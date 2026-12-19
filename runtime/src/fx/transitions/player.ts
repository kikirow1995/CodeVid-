/**
 * fx.transition(name, duration, onMidpoint): live transitions over whatever the piece renders.
 *
 *  1. The current display (last finished frame) is snapshotted as `from`.
 *  2. onMidpoint runs immediately for 'start'-timed transitions, or in the update phase of the
 *     first frame at p ≥ 0.5 for 'mid'-timed ones (cut, fade, fadeWhite, flash, pixelate, spin),
 *     so the new content renders underneath while the old picture is still on screen.
 *  3. Each rendered frame, the overlay phase paints painter(p, from = snapshot, to = live frame)
 *     onto the display. Progress follows the clock (pause/seek/export safe).
 *  4. The promise resolves in the update phase once p ≥ 1 (also during fast-forward).
 * A new transition finishes the running one first. Seeking back before its start finishes it.
 */
import type { TransitionName } from '../../api';
import type { Kernel } from '../../kernel';
import { didYouMean, type WarnFn } from '../warn';
import { TRANSITIONS, paintTransition, resolveTransition } from './painter';

interface Running {
  name: TransitionName;
  start: number;
  dur: number;
  timing: 'start' | 'mid';
  onMidpoint?: () => void;
  midDone: boolean;
  resolve: () => void;
}

interface Buf {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

function makeBuf(): Buf | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : null;
}

function copyInto(buf: Buf, src: HTMLCanvasElement): void {
  if (buf.canvas.width !== src.width || buf.canvas.height !== src.height) {
    buf.canvas.width = Math.max(1, src.width);
    buf.canvas.height = Math.max(1, src.height);
  }
  buf.ctx.setTransform(1, 0, 0, 1, 0, 0);
  buf.ctx.globalAlpha = 1;
  buf.ctx.globalCompositeOperation = 'copy';
  buf.ctx.drawImage(src, 0, 0);
  buf.ctx.globalCompositeOperation = 'source-over';
}

export class TransitionPlayer {
  private run: Running | null = null;
  private snap: Buf | null = null;
  private live: Buf | null = null;
  /** Consecutive play() calls that interrupted a transition right after it started. */
  private rapid = 0;

  constructor(
    private readonly k: Kernel,
    private readonly warn: WarnFn,
  ) {}

  get active(): boolean {
    return !!this.run;
  }

  play(name: unknown, duration: unknown, onMidpoint: unknown): Promise<void> {
    const resolved = resolveTransition(name);
    if (!resolved) this.warn(`tr:${String(name)}`, `unknown transition '${String(name)}'${didYouMean(name, Object.keys(TRANSITIONS))} — using crossfade. Available: ${Object.keys(TRANSITIONS).join(', ')}`);
    const tname = resolved ?? 'crossfade';
    let dur = 0.6;
    if (duration !== undefined && duration !== null) {
      if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) dur = Math.min(duration, 30);
      else this.warn(`trdur:${String(duration)}`, `transition duration ${JSON.stringify(duration)} is not a number of seconds — using 0.6`);
    }
    const mid = typeof onMidpoint === 'function' ? (onMidpoint as () => void) : undefined;
    if (onMidpoint !== undefined && onMidpoint !== null && !mid) this.warn('trmid', 'fx.transition: onMidpoint must be a function — ignored');
    if (this.run && this.k.clock.time - this.run.start < 0.05) {
      if (++this.rapid === 3) {
        this.warn('trspam', 'fx.transition() is called on (almost) every frame, so it restarts each time and nothing moves — call it once (from CV.after/CV.every or when your state changes), not from onUpdate/onDraw');
      }
    } else this.rapid = 0;
    if (this.run) this.finish(this.run);

    return new Promise<void>((resolve) => {
      const run: Running = { name: tname, start: this.k.clock.time, dur, timing: TRANSITIONS[tname].timing, onMidpoint: mid, midDone: false, resolve };
      const stage = this.k.currentStage;
      let snapped = false;
      if (stage && dur > 0) {
        try {
          this.snap ??= makeBuf();
          if (this.snap) {
            copyInto(this.snap, stage.display);
            snapped = true;
          }
        } catch {
          snapped = false;
        }
      }
      if (!snapped || dur <= 0) {
        // Nothing on screen to transition from: just switch.
        this.callMid(run);
        resolve();
        return;
      }
      this.run = run;
      if (run.timing === 'start') this.callMid(run);
    });
  }

  private callMid(run: Running): void {
    if (run.midDone) return;
    run.midDone = true;
    if (!run.onMidpoint) return;
    try {
      run.onMidpoint();
    } catch (err) {
      this.k.reportError(err, 'error');
    }
  }

  private finish(run: Running): void {
    this.callMid(run);
    if (this.run === run) this.run = null;
    run.resolve();
  }

  /** Update phase: fire the midpoint, resolve when done. */
  update(t: number): void {
    const run = this.run;
    if (!run) return;
    if (t < run.start - 1e-6) return this.finish(run);
    const p = run.dur > 0 ? (t - run.start) / run.dur : 1;
    if (!run.midDone && p >= 0.5 - 1e-9) this.callMid(run);
    if (p >= 1 - 1e-9) this.finish(run);
  }

  /** The clock jumped (seek/loop restart). */
  rewind(t: number): void {
    if (this.run && t < this.run.start - 1e-6) this.finish(this.run);
  }

  /** Overlay phase: paint the transition over the freshly rendered display. */
  overlay(ctx: CanvasRenderingContext2D, t: number): void {
    const run = this.run;
    if (!run || !this.snap) return;
    let p = run.dur > 0 ? (t - run.start) / run.dur : 1;
    if (p >= 1 || p < 0) return;
    if (run.timing === 'mid' && !run.midDone && p >= 0.5) p = 0.4999;
    const display = ctx.canvas;
    const w = display.width;
    const h = display.height;
    let to: CanvasImageSource = this.snap.canvas;
    if (run.timing === 'start' || p >= 0.5) {
      this.live ??= makeBuf();
      if (!this.live) return;
      copyInto(this.live, display);
      to = this.live.canvas;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    paintTransition(ctx, run.name, p, this.snap.canvas, to, w, h);
    ctx.restore();
  }
}
