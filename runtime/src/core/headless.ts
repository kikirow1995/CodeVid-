/**
 * Headless runner: steps the piece in virtual time at a fixed fps, rendering every frame, synthesizes
 * input, captures frames at the requested times (grabbed synchronously at frame end), detects blank
 * frames and posts exactly one cv:headless-result (a partial one on timeout).
 */
import type { CapturedFrame, HeadlessReport, SerializedError } from '../bridge-protocol';
import { finishCapture, grabFrame, type CaptureResult } from './capture';
import { clamp, isNum } from './util';
import type { CoreKernel } from './kernel-impl';

const UNCAUGHT: ReadonlySet<SerializedError['kind']> = new Set(['error', 'unhandledrejection', 'start', 'runtime']);

export class HeadlessRunner {
  private posted = false;
  private frames: CapturedFrame[] = [];
  private blank = 0;
  private captures: Promise<void>[] = [];
  private stepped = 0;
  private sumMs = 0;
  private maxMs = 0;
  private simulated = 0;
  private startedAt = -1;
  private readonly timeoutMs: number;

  constructor(private k: CoreKernel) {
    const o = k.boot.headless ?? {};
    this.timeoutMs = isNum(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 25000;
    // Watchdog: a hung start or an endless await still produces a (partial) report.
    k.real.setTimeout(() => {
      if (!this.posted) void this.finish(true);
    }, this.timeoutMs + 250);
  }

  /** Start-up finished (first frame rendered): run the simulation. */
  async run(): Promise<void> {
    const k = this.k;
    this.startedAt = k.real.now();
    const o = k.boot.headless ?? {};
    const fps = clamp(isNum(o.fps) ? o.fps : 30, 1, 120);
    const t0 = k.clock.time;
    const explicit = Array.isArray(o.captureTimes) && o.captureTimes.some(isNum) ? o.captureTimes.filter(isNum) : null;
    const pieceLen = k.clock.duration ?? k.boot.durationHint;
    let duration = isNum(o.duration) && o.duration > 0 ? o.duration : Math.min(pieceLen ?? 6, 20);
    if (!(isNum(o.duration) && o.duration > 0) && explicit) {
      // Without headless.duration, explicit capture times past the default 20 s window extend
      // the simulation (never past the piece's own end).
      const lastAsk = Math.max(...explicit);
      duration = Math.max(duration, Math.min(lastAsk, pieceLen ?? lastAsk));
    }
    const asked = explicit ?? [0.1, 0.37, 0.63, 0.95].map((f) => f * duration);
    // A non-looping piece stops at its end: capture times past it show the final frame.
    const end = k.clock.duration !== undefined && !k.clock.loop ? Math.min(duration, k.clock.duration) : duration;
    const late = asked.filter((t) => t > end + 1e-6);
    if (late.length) {
      k.log(
        'warn',
        `[headless] capture time${late.length > 1 ? 's' : ''} ${late.map((t) => `${+t.toFixed(2)} s`).join(', ')} ${late.length > 1 ? 'are' : 'is'} past the ${
          end < duration ? 'end of the piece' : 'simulated duration'
        } (${+end.toFixed(2)} s) — captured at ${+end.toFixed(2)} s instead${end < duration ? '' : ' (pass headless.duration to simulate longer)'}`,
      );
    }
    const times = asked.map((t) => clamp(t, 0, end)).sort((a, b) => a - b);
    const height = isNum(o.captureHeight) && o.captureHeight >= 16 ? Math.round(o.captureHeight) : 360;
    const opts = { height, format: o.format ?? 'image/jpeg', quality: isNum(o.quality) ? o.quality : 0.8 };
    const simulate = o.simulateInput !== false;
    k.currentStage?.setRenderHeight(height);

    let next = 0;
    let lastFrame = -1;
    const grabDue = (t: number, frame: number) => {
      while (next < times.length && times[next] <= t + 1e-6) {
        next++;
        if (frame === lastFrame) continue; // two capture times on one frame: one image
        lastFrame = frame;
        this.grab(t, opts);
      }
    };
    grabDue(k.clock.time, k.clock.frame);
    const offEnd = k.driver.onFrameEnd(grabDue);

    const total = Math.max(0, Math.round((duration - t0) * fps));
    try {
      for (let i = 0; i < total; i++) {
        if (this.posted) return;
        if (k.real.now() - k.bootReal > this.timeoutMs) {
          await this.finish(true);
          return;
        }
        if (simulate && k.services.simulateInput) {
          try {
            k.services.simulateInput(k.clock.time, k.clock.frame);
          } catch (err) {
            k.reportError(err, 'error');
          }
        }
        const s = k.real.now();
        await k.driver.step(1 / fps, true);
        const ms = k.real.now() - s;
        this.stepped++;
        this.sumMs += ms;
        if (ms > this.maxMs) this.maxMs = ms;
        this.simulated = (i + 1) / fps;
        // Let tasks run between frames (load/message handlers, rejection events, decodes) so
        // they land near the virtual time they belong to instead of after the whole run.
        await k.yieldNow();
      }
      // Capture times the frame grid did not reach (rounding at the very end, or a non-looping
      // piece that stopped at its end): one image of the final frame, labelled with its real time.
      if (next < times.length) {
        next = times.length;
        if (k.clock.frame !== lastFrame) this.grab(k.clock.time, opts);
      }
    } finally {
      offEnd();
    }
    await this.finish(false);
  }

  private grab(t: number, opts: { height: number; format: string; quality: number }): void {
    const k = this.k;
    const src = k.captureSource();
    const grabbed = grabFrame(src, opts.height);
    const job = Promise.resolve(grabbed)
      .then((g) => finishCapture(g, t, opts, true))
      .then((r: CaptureResult) => {
        this.frames.push(r.frame);
        if (r.blank) this.blank++;
        if (r.error) k.log('warn', `[headless capture] ${r.error}`);
      })
      .catch((err) => k.reportError(err, 'runtime'));
    this.captures.push(job);
  }

  private async finish(timedOut: boolean): Promise<void> {
    if (this.posted) return;
    this.posted = true;
    const k = this.k;
    if (timedOut && !this.frames.length && !this.captures.length && this.startedAt >= 0) {
      this.grab(k.clock.time, { height: k.boot.headless?.captureHeight ?? 360, format: 'image/jpeg', quality: 0.8 });
    }
    await Promise.race([Promise.all(this.captures), new Promise((r) => k.real.setTimeout(() => r(undefined), 3000))]);
    k.driver.halt();
    const frames = this.frames.slice().sort((a, b) => a.t - b.t);
    const errors = k.diag.errors.map((e) => ({ ...e }));
    const started = this.startedAt >= 0;
    const nonBlank = frames.length - this.blank;
    const report: HeadlessReport = {
      ok: started && !errors.some((e) => UNCAUGHT.has(e.kind)) && nonBlank > 0,
      info: k.info(),
      errors,
      logs: k.diag.logs.slice(),
      frames,
      stats: {
        simulated: Math.round(this.simulated * 1000) / 1000,
        frames: this.stepped,
        avgFrameMs: this.stepped ? Math.round((this.sumMs / this.stepped) * 100) / 100 : 0,
        maxFrameMs: Math.round(this.maxMs * 100) / 100,
        realMs: Math.round(k.real.now() - k.bootReal),
        blankFrames: this.blank,
        startMs: started ? Math.round(this.startedAt - k.bootReal) : -1,
      },
      timedOut,
    };
    k.post({ type: 'cv:headless-result', channel: k.boot.channel, report });
  }
}
