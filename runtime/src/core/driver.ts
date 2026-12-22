/**
 * Frame driver: runs the frame pipeline (kernel.ts header) from a real-time rAF loop (interactive)
 * or by manual stepping (headless / record / fast-forward). Manual steps are serialized and await
 * barriers (e.g. <video> seeks) before rendering.
 */
import type { Off } from '../api';
import type { FrameDriver, KernelEvent, RealTime } from '../kernel';
import type { ClockImpl } from './clock';
import type { LoadTracker } from './loads';
import type { MediaDriver } from './media';
import type { PhaseLists } from './phases';
import type { StageImpl } from './stage';
import type { VirtualTime } from './time';
import type { Timers } from './timers';
import type { UserTimers } from './user-timers';
import { clamp, isNum } from './util';

export interface DriverHost {
  readonly real: RealTime;
  readonly clock: ClockImpl;
  readonly phases: PhaseLists;
  readonly timers: Timers;
  readonly vtime: VirtualTime;
  readonly userTimers: UserTimers;
  readonly loads: LoadTracker;
  readonly media: MediaDriver;
  /** The t = 0 frame has run (what the piece makes from here on is not part of its set-up). */
  onFirstFrame(): void;
  stage(): StageImpl | null;
  reportError(err: unknown, kind?: 'error' | 'runtime'): void;
  emit(ev: KernelEvent): void;
  yieldNow(): Promise<void>;
}

const MAX_REAL_DT = 0.1;
const BARRIER_CAP_MS = 2000;
/** Longest wait for one load (image decode, font, model) before frames go on without it. */
const LOAD_CAP_MS = 4500;
/** …and before the first frame of a live preview, which would rather appear. */
const LIVE_LOAD_CAP_MS = 1500;
/** Times one frame is rendered again because drawing it started new loads. */
const MAX_REDRAWS = 3;
const FF_YIELD_MS = 40;

export class Driver implements FrameDriver {
  private _manual: boolean;
  private ffDepth = 0;
  private looping = false;
  private loopHandle = 0;
  private lastTs = -1;
  private _fps = 0;
  private needsRender = false;
  private needsUserFrames = false;
  /** The piece has begun: from here on engine time is what its code sees. */
  private begun = false;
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

  /** Frames are being stepped and the piece has begun (window timers follow the engine clock). */
  get stepping(): boolean {
    return this.begun && this.manual;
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
      if (next && this.begun) this.host.userTimers.toEngine();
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

  /** `userFrames`: also run the queued requestAnimationFrame callbacks (the clock stands still). */
  requestRender(userFrames = false): void {
    this.needsRender = true;
    if (userFrames) this.needsUserFrames = true;
  }

  trackLoad(p: Promise<unknown>, label: string): void {
    this.host.loads.add(p, label);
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
      this.begun = true;
      if (this._manual) this.host.userTimers.toEngine();
      this.simulate(0, true);
      if (isNum(startAt) && startAt > 0) {
        this.runUserFrames();
        this.host.onFirstFrame();
        await this.fastForward(startAt, 30);
        return;
      }
      await this.runBarriers();
      await this.renderLoaded(0, true);
      this.host.onFirstFrame();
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
        this.needsRender = this.needsUserFrames = false;
        this.simulate(dt, true);
        this.render(dt, true);
        this.frameEnd();
      } else if (this.needsRender) {
        const userFrames = this.needsUserFrames || this.stageNeedsUserFrames;
        this.needsRender = this.needsUserFrames = false;
        this.simulate(0, false);
        this.render(0, userFrames);
        this.frameEnd();
      }
    } catch (err) {
      this.host.reportError(err, 'runtime');
    }
  };

  /** Pipeline steps 1–4. Returns true when a timer fired (its promises may have work waiting). */
  private simulate(dt: number, update: boolean): boolean {
    const { clock, timers, userTimers, phases } = this.host;
    let fired = false;
    if (dt > 0) clock.advance(dt);
    else clock.hold();
    if (update) {
      const cv = timers.run(); // also on the first frame: CV.after(0, fn) fires at t = 0
      fired = userTimers.run() + cv > 0;
      const stage = this.host.stage();
      if (stage) phases.update.run(stage.ctx, clock.time, clock.dt, stage.resetCtx, this.onError);
      else phases.update.run(null as unknown as CanvasRenderingContext2D, clock.time, clock.dt, null, this.onError);
    }
    return fired;
  }

  /** Pipeline steps 5–8 are running. */
  drawing = false;

  /** Pipeline steps 5–8. */
  private render(dt: number, userFrames: boolean): void {
    const { clock, phases } = this.host;
    const t = clock.time;
    const stage = this.host.stage();
    this.drawing = true;
    try {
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
    } finally {
      this.drawing = false;
    }
  }

  /**
   * Stepped rendering: a picture first drawn by name starts decoding during the draw, so wait for
   * it and draw the same moment again (no time passes).
   */
  private async renderLoaded(dt: number, userFrames: boolean): Promise<void> {
    const { loads } = this.host;
    this.render(dt, userFrames);
    for (let i = 0; i < MAX_REDRAWS && loads.size; i++) {
      await loads.settle(this.loadCap);
      this.render(0, userFrames && this.stageNeedsUserFrames);
    }
  }

  private get loadCap(): number {
    return this._manual ? LOAD_CAP_MS : LIVE_LOAD_CAP_MS;
  }

  /** A new render clears the stage, and hand-written loops may be what draws on it. */
  private get stageNeedsUserFrames(): boolean {
    return !!this.host.stage() && this.host.vtime.pending() > 0;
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
    if (this.host.loads.size) await this.host.loads.settle(this.loadCap);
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
    const fired = this.simulate(dt, true);
    if (render) {
      if (fired) await this.host.yieldNow();
      await this.runBarriers();
      await this.renderLoaded(dt, dt > 0);
      this.frameEnd();
    } else if (dt > 0) {
      // Hand-written rAF loops are often the simulation itself: keep them in step.
      this.runUserFrames();
    }
  }

  private async fastForward(target: number, fps: number): Promise<void> {
    const { clock, media, real, loads } = this.host;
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
    this.host.userTimers.toEngine();
    clock.setFastForwarding(true);
    this.host.emit('ffstart');
    if (ownsMedia) media.beginVirtual(false);
    try {
      try {
        let lastYield = real.now();
        let guard = 0;
        while (to - clock.time > step + 1e-9 && guard++ < 1e7) {
          const before = clock.time;
          const fired = this.simulate(step, true);
          this.runUserFrames();
          if (!(clock.time > before)) break; // clamped at the end or wrapped: nothing more to reach
          // Code that awaits a timer or a load continues on the step it would have continued on.
          if (loads.size) await loads.settle(this.loadCap);
          if (fired || real.now() - lastYield > FF_YIELD_MS) {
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
