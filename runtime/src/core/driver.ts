/**
 * Frame driver: runs the frame pipeline (kernel.ts header) from a real-time rAF loop (interactive)
 * or by manual stepping (headless / record / fast-forward). Manual steps are serialized and await
 * barriers (e.g. <video> seeks) before rendering.
 */
import type { Off } from '../api';
import type { FrameDriver, KernelEvent, RealTime } from '../kernel';
import type { ClockImpl } from './clock';
import type { MediaDriver } from './media';
import type { PhaseLists } from './phases';
import type { StageImpl } from './stage';
import type { VirtualTime } from './time';
import type { Timers } from './timers';
import { clamp, isNum } from './util';

export interface DriverHost {
  readonly real: RealTime;
  readonly clock: ClockImpl;
  readonly phases: PhaseLists;
  readonly timers: Timers;
  readonly vtime: VirtualTime;
  readonly media: MediaDriver;
  stage(): StageImpl | null;
  reportError(err: unknown, kind?: 'error' | 'runtime'): void;
  emit(ev: KernelEvent): void;
  yieldNow(): Promise<void>;
}

const MAX_REAL_DT = 0.1;
const BARRIER_CAP_MS = 2000;
const FF_YIELD_MS = 40;

export class Driver implements FrameDriver {
  private _manual: boolean;
  private ffDepth = 0;
  private looping = false;
  private loopHandle = 0;
  private lastTs = -1;
  private _fps = 0;
  private needsRender = false;
  private barriers: ((t: number) => Promise<void> | void)[] = [];
  private frameEnds: ((t: number, frame: number) => void)[] = [];
  private queue: Promise<void> = Promise.resolve();
  private inFrameEnd = false;
  private halted = false;
  private readonly onError = (err: unknown) => this.host.reportError(err, 'error');

  constructor(
    private host: DriverHost,
    manual: boolean,
  ) {
    this._manual = manual;
  }

  get manual(): boolean {
    return this._manual || this.ffDepth > 0;
  }

  get fps(): number {
    return this._fps;
  }

  /** True while frame-end hooks run (captures read the freshly rendered frame). */
  get inFrame(): boolean {
    return this.inFrameEnd;
  }

  setManual(on: boolean): void {
    const next = !!on;
    if (next !== this._manual) {
      this._manual = next;
      // DOM media follows: virtual playback while stepping, real playback in the real-time loop.
      if (this.ffDepth === 0) {
        if (next) this.host.media.beginVirtual(false);
        else this.host.media.endVirtual();
      }
    }
    if (!next) this.startLoop();
  }

  /** Stop everything (headless run finished). */
  halt(): void {
    this.halted = true;
    if (this.loopHandle) this.host.real.caf(this.loopHandle);
    this.loopHandle = 0;
    this.looping = false;
  }

  requestRender(): void {
    this.needsRender = true;
  }

  addBarrier(fn: (t: number) => Promise<void> | void): Off {
    this.barriers = [...this.barriers, fn];
    return () => {
      this.barriers = this.barriers.filter((b) => b !== fn);
    };
  }

  onFrameEnd(fn: (t: number, frame: number) => void): Off {
    this.frameEnds = [...this.frameEnds, fn];
    return () => {
      this.frameEnds = this.frameEnds.filter((f) => f !== fn);
    };
  }

  step(dt: number, render = true): Promise<void> {
    const d = isNum(dt) && dt > 0 ? dt : 0;
    return this.enqueue(() => this.stepNow(d, render !== false));
  }

  advanceTo(t: number, fps = 30): Promise<void> {
    return this.enqueue(() => this.fastForward(t, fps));
  }

  /** The real-time loop (interactive / record-realtime). Runs even when the project never uses CV. */
  startLoop(): void {
    // `looping` means "a tick is scheduled": never schedule two loops.
    if (this.looping || this.halted || this._manual || this.ffDepth > 0) return;
    this.looping = true;
    this.lastTs = -1;
    this.loopHandle = this.host.real.raf(this.tick);
  }

  /**
   * First frame of the piece: full pipeline at t=0 without advancing. With `startAt` (seek-by-reload)
   * the t=0 update and user rAF still run, then virtual time fast-forwards and renders at startAt.
   */
  async renderFirst(startAt = 0): Promise<void> {
    await this.enqueue(async () => {
      this.simulate(0, true);
      if (isNum(startAt) && startAt > 0) {
        this.runUserFrames();
        await this.fastForward(startAt, 30);
        return;
      }
      await this.runBarriers();
      this.render(0, true);
      this.frameEnd();
    });
  }

  // ───────────── internals ─────────────

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(job, job);
    this.queue = run.catch((err) => this.host.reportError(err, 'runtime'));
    return run;
  }

  private tick = (ts: number): void => {
    this.loopHandle = 0;
    this.looping = false;
    if (this._manual || this.ffDepth > 0 || this.halted) return;
    this.looping = true;
    this.loopHandle = this.host.real.raf(this.tick);
    const last = this.lastTs;
    this.lastTs = ts;
    const raw = last < 0 ? 1 / 60 : (ts - last) / 1000;
    if (raw > 0 && last >= 0) {
      const inst = 1 / raw;
      this._fps = this._fps ? this._fps * 0.9 + inst * 0.1 : inst;
    }
    const clock = this.host.clock;
    try {
      const dt = clamp(raw, 0, MAX_REAL_DT) * clock.rate;
      if (clock.playing && dt > 0) {
        this.needsRender = false;
        this.simulate(dt, true);
        this.render(dt, true);
        this.frameEnd();
      } else if (this.needsRender) {
        this.needsRender = false;
        this.simulate(0, false);
        this.render(0, false);
        this.frameEnd();
      }
    } catch (err) {
      this.host.reportError(err, 'runtime');
    }
  };

  /** Pipeline steps 1–4. */
  private simulate(dt: number, update: boolean): void {
    const { clock, timers, phases } = this.host;
    if (dt > 0) clock.advance(dt);
    else clock.hold();
    if (update) {
      timers.run(); // also on the first frame: CV.after(0, fn) fires at t = 0
      const stage = this.host.stage();
      if (stage) phases.update.run(stage.ctx, clock.time, clock.dt, stage.resetCtx, this.onError);
      else phases.update.run(null as unknown as CanvasRenderingContext2D, clock.time, clock.dt, null, this.onError);
    }
  }

  /** Pipeline steps 5–8. */
  private render(dt: number, userFrames: boolean): void {
    const { clock, phases } = this.host;
    const t = clock.time;
    const stage = this.host.stage();
    if (stage) {
      stage.beginFrame();
      phases.draw.run(stage.ctx, t, dt, stage.resetCtx, this.onError);
    }
    if (userFrames) this.runUserFrames();
    if (stage) {
      phases.post.run(stage.ctx, t, dt, stage.resetCtx, this.onError);
      stage.present(t, dt);
      phases.overlay.run(stage.displayCtx, t, dt, stage.resetCtx, this.onError);
    }
  }

  private runUserFrames(): void {
    this.host.vtime.runFrameCallbacks(this.host.clock.engineTime * 1000, this.onError);
  }

  /** Step 9. */
  private frameEnd(): void {
    const { clock } = this.host;
    this.inFrameEnd = true;
    try {
      for (const fn of this.frameEnds) {
        try {
          fn(clock.time, clock.frame);
        } catch (err) {
          this.host.reportError(err, 'runtime');
        }
      }
      this.host.emit('frame');
    } finally {
      this.inFrameEnd = false;
    }
  }

  private async runBarriers(): Promise<void> {
    const t = this.host.clock.time;
    const pending: Promise<void>[] = [];
    const media = this.host.media.sync();
    if (media) pending.push(media);
    for (const b of this.barriers) {
      try {
        const r = b(t);
        if (r && typeof (r as Promise<void>).then === 'function') pending.push((r as Promise<void>).catch((err) => this.host.reportError(err, 'runtime')));
      } catch (err) {
        this.host.reportError(err, 'runtime');
      }
    }
    if (!pending.length) return;
    await new Promise<void>((resolve) => {
      const timer = this.host.real.setTimeout(resolve, BARRIER_CAP_MS);
      Promise.all(pending).then(() => {
        this.host.real.clearTimeout(timer);
        resolve();
      });
    });
  }

  private async stepNow(dt: number, render: boolean): Promise<void> {
    this.simulate(dt, true);
    if (render) {
      await this.runBarriers();
      this.render(dt, dt > 0);
      this.frameEnd();
    } else if (dt > 0) {
      // Hand-written rAF loops are often the simulation itself: keep them in step.
      this.runUserFrames();
    }
  }

  private async fastForward(target: number, fps: number): Promise<void> {
    const { clock, media, real } = this.host;
    let to = isNum(target) ? Math.max(0, target) : clock.time;
    const d = clock.duration;
    if (d !== undefined) to = Math.min(to, clock.loop ? Math.max(0, d - 1e-6) : d);
    if (!(to > clock.time + 1e-9)) {
      await this.stepNow(0, true);
      return;
    }
    const step = 1 / clamp(isNum(fps) ? fps : 30, 1, 240);
    // Headless/record already drive media virtually; interactive switches for the jump only.
    const ownsMedia = !this._manual;
    this.ffDepth++;
    if (this.loopHandle) this.host.real.caf(this.loopHandle);
    this.loopHandle = 0;
    this.looping = false;
    clock.setFastForwarding(true);
    this.host.emit('ffstart');
    if (ownsMedia) media.beginVirtual(false);
    try {
      try {
        let lastYield = real.now();
        let guard = 0;
        while (to - clock.time > step + 1e-9 && guard++ < 1e7) {
          const before = clock.time;
          this.simulate(step, true);
          this.runUserFrames();
          if (!(clock.time > before)) break; // clamped at the end or wrapped: nothing more to reach
          if (real.now() - lastYield > FF_YIELD_MS) {
            await this.host.yieldNow();
            lastYield = real.now();
          }
        }
      } finally {
        clock.setFastForwarding(false);
      }
      // The landing step: when it is one nominal frame, use the exact step (not `to - time`, which
      // differs in the last float bits) so dt-integrating sims (particles, physics, rAF loops)
      // see the same dt sequence as a run from 0 and land on identical state.
      const rest = to - clock.time;
      const last = Math.abs(rest - step) < 1e-6 ? step : rest;
      await this.stepNow(last > 1e-9 ? last : 0, true);
    } finally {
      if (ownsMedia) media.endVirtual();
      this.ffDepth--;
      this.host.emit('ffend');
      if (this.ffDepth === 0) this.startLoop();
    }
  }
}
