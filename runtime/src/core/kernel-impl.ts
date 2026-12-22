/**
 * The core kernel (kernel.ts contract): time virtualization, errors/console bridge, host bridge,
 * assets, clock, frame driver, stage, start-up and the core part of window.CV. Modules plug in
 * through this object; the CV object it builds becomes window.CV in finalize().
 */
import type { CVApi, Ease, EaseFn, Off, Phase, Rng, StageOptions } from '../api';
import type { CVBoot, CapturedFrame, FrameMessage, HostMessage, HostMessageType, PreviewInfoReport, PreviewUsage, SerializedError } from '../bridge-protocol';
import { ORDER, UPDATE_ORDER, type Kernel, type KernelEvent, type KernelServices, type Mode, type PhaseFn, type PostProcessor, type RealTime, type StageInternal } from '../kernel';
import { Assets } from './assets';
import { Bridge } from './bridge';
import { findCaptureSource, finishCapture, grabFrame, type CaptureOptions, type CaptureResult } from './capture';
import { ClockImpl } from './clock';
import { createColorApi, type ColorInternal } from './color';
import { installCoreApi } from './cv-api';
import { createDebug, type DebugApi } from './debug';
import { Diagnostics, projectCaller } from './diagnostics';
import { Driver } from './driver';
import { EASES, resolveEase } from './ease';
import { HeadlessRunner } from './headless';
import { createLib } from './lib';
import { createLoaders } from './load';
import { LoadTracker } from './loads';
import { MediaDriver } from './media';
import { createNoise, type NoiseInternal } from './noise';
import { createPhaseLists, type PhaseLists } from './phases';
import { SeededRng } from './rng';
import { seedMathRandom } from './seeded-random';
import { StageImpl } from './stage';
import { StartSequence } from './start';
import { installVirtualTime, type VirtualTime } from './time';
import { Timers } from './timers';
import { TweenSystem } from './tweens';
import { UserTimers } from './user-timers';
import { createYield, deferred, isNum, VERSION, type LogLevel } from './util';

const VALID_PHASES = new Set<Phase>(['update', 'draw', 'post', 'overlay']);
const MAX_WARN_KEYS = 2000;

export class CoreKernel implements Kernel {
  readonly boot: CVBoot;
  readonly mode: Mode;
  readonly cv = {} as CVApi;
  /** Opened without a host (exported standalone HTML / direct file). */
  readonly standalone: boolean;
  /** Real performance.now() when the kernel was created. */
  readonly bootReal: number;
  readonly real: RealTime;
  readonly vtime: VirtualTime;
  readonly userTimers: UserTimers;
  readonly loads: LoadTracker;
  readonly bridge: Bridge;
  readonly diag: Diagnostics;
  readonly clock: ClockImpl;
  readonly media: MediaDriver;
  readonly phases: PhaseLists = createPhaseLists();
  readonly timers: Timers;
  readonly color: ColorInternal;
  readonly random: Rng;
  readonly noise: NoiseInternal;
  readonly tweens: TweenSystem;
  readonly driver: Driver;
  readonly assets: Assets;
  readonly loaders: ReturnType<typeof createLoaders>;
  readonly lib: CVApi['lib'];
  readonly debug: DebugApi;
  readonly startSeq: StartSequence;
  readonly services: KernelServices = {};
  readonly uses: PreviewUsage = { three: false, audio: false, game: false, movie: false, fx: [], stage: false, extraCanvases: 0 };
  get drawing(): boolean {
    return this.driver.drawing;
  }
  readonly fontsFailed: string[] = [];
  readonly started: Promise<void>;
  readonly yieldNow = createYield();

  private _stage: StageImpl | null = null;
  private pp: PostProcessor | null = null;
  private events = new Map<KernelEvent, (() => void)[]>();
  private warned = new Set<string>();
  private _started = false;
  /** Until the t = 0 frame has run: timers and timelines made now belong to the piece's timeline. */
  private loading = true;
  private finalized = false;
  private resolveStarted: () => void;
  private rngCounter = 0;
  private headless: HeadlessRunner | null = null;

  constructor(boot: CVBoot) {
    this.boot = boot;
    this.mode = boot.mode === 'headless' || boot.mode === 'record' ? boot.mode : 'interactive';
    this.bootReal = performance.now();
    let hosted = false;
    try {
      hosted = window.parent !== window;
    } catch {
      hosted = false;
    }
    this.standalone = !hosted || boot.channel === 'standalone';

    // 1. Time virtualization first: project scripts must only ever see engine time.
    const epoch = isNum(boot.epoch) ? boot.epoch : Date.now();
    this.vtime = installVirtualTime(() => (this.clock ? this.clock.engineTime * 1000 : 0), epoch);
    this.real = this.vtime.real;

    // 2. Bridge + diagnostics (errors during the rest of start-up are reported too).
    this.bridge = new Bridge(this);
    this.diag = new Diagnostics({
      post: (m) => this.bridge.post(m),
      channel: boot.channel,
      time: () => (this.clock ? this.clock.time : 0),
      realNow: () => this.real.now(),
    });
    this.diag.installConsole();
    this.diag.installGlobalHandlers();
    this.loads = new LoadTracker(this.real, this.warn);
    this.userTimers = new UserTimers({
      real: this.real,
      engineMs: () => (this.clock ? this.clock.engineTime * 1000 : 0),
      stepping: () => !!this.driver && this.driver.stepping,
      onError: (err) => this.reportError(err, 'error'),
      onDelayed: (name, ms) => this.hintTimer(name, ms),
    });
    this.userTimers.install(window);
    seedMathRandom(isNum(boot.seed) ? boot.seed : 1, (site) =>
      this.warn(
        'math-random',
        `[CodeVid] Math.random() in ${site.file}:${site.line} gives the same numbers on every run here — use CV.random or CV.rng('name'), which stay in step when other code changes`,
      ),
    );

    // 3. Clock, media, timers, tweens.
    this.clock = new ClockImpl({
      mode: this.mode,
      standalone: this.standalone,
      isStarted: () => this._started,
      emit: (ev) => this.emit(ev),
      isManual: () => !!this.driver && this.driver.manual,
      advanceTo: (t) => this.driver.advanceTo(t),
      requestReload: (startAt, paused) => this.post({ type: 'cv:request-reload', channel: boot.channel, startAt, paused }),
      reloadPage: () => this.reloadPage(),
      onPlayState: (playing) => this.media.onPlayState(playing),
      onSeekDone: () => this.bridge.sendTime(true),
      onRewind: (span) => {
        this.timers.rewind();
        this.tweens.rewind();
        this.media.rewind(span);
      },
      onEnded: () => this.post({ type: 'cv:ended', channel: boot.channel }),
      onDurationChange: () => {
        this.bridge.sendTime(true);
        this.driver?.requestRender();
      },
      warn: this.warn,
    });
    this.media = new MediaDriver({
      real: this.real,
      time: () => this.clock.time,
      engineTime: () => this.clock.engineTime,
      isVirtual: () => this.driver.manual,
      deterministic: () => this.mode !== 'interactive' || !this._started,
      playing: () => this.clock.playing,
      after: (seconds, fn) => void this.timers.after(seconds, fn),
    });
    const onUserError = (err: unknown) => this.reportError(err, 'error');
    this.timers = new Timers(() => this.clock, () => this.loading, onUserError, this.warn);
    this.random = new SeededRng(isNum(boot.seed) ? boot.seed : 1);
    this.noise = createNoise(isNum(boot.seed) ? boot.seed : 1);
    this.color = createColorApi({ random: () => this.random, warn: this.warn });
    this.tweens = new TweenSystem({
      clock: this.clock,
      color: this.color,
      warn: this.warn,
      onError: onUserError,
      defaultEase: this.defaultEase,
      resolveEase: (e: Ease | undefined) => resolveEase(e, this.defaultEase(), this.warn),
      nextRng: () => this.deriveRng(),
      loading: () => this.loading,
    });
    this.phases.update.add(() => this.tweens.update(), -1000);

    // 4. Frame driver (manual stepping in virtual modes).
    this.driver = new Driver(
      {
        real: this.real,
        clock: this.clock,
        phases: this.phases,
        timers: this.timers,
        vtime: this.vtime,
        userTimers: this.userTimers,
        loads: this.loads,
        media: this.media,
        stage: () => this._stage,
        reportError: (err, kind) => this.reportError(err, kind ?? 'runtime'),
        emit: (ev) => this.emit(ev),
        onFirstFrame: () => {
          this.loading = false;
        },
        yieldNow: this.yieldNow,
      },
      this.mode !== 'interactive',
    );

    // 5. Assets, loaders, start-up, helpers.
    this.startSeq = new StartSequence(this);
    const holdHost = {
      hold: (p: Promise<unknown>, label: string) => this.hold(p, label),
      requestRender: () => this.driver.requestRender(),
      warn: this.warn,
    };
    this.assets = new Assets(boot.assets, holdHost);
    this.loaders = createLoaders({
      ...holdHost,
      assets: this.assets,
      audioContext: () => {
        const a = (this.cv as { audio?: { ctx?: BaseAudioContext } }).audio;
        return a && a.ctx ? a.ctx : null;
      },
      registerVideo: (v) => this.media.register(v),
      real: this.real,
    });
    this.lib = createLib(this.warn);
    this.debug = createDebug(this);

    const d = deferred();
    this.started = d.promise;
    this.resolveStarted = d.resolve;

    installCoreApi(this);
    this.bridge.install();
  }

  // ───────────── Kernel: CV object ─────────────

  define<K extends keyof CVApi>(key: K, value: CVApi[K]): void {
    this.noteOverwrite(key);
    Object.defineProperty(this.cv, key, { value, enumerable: true, writable: false, configurable: true });
  }

  defineGetter<K extends keyof CVApi>(key: K, get: () => CVApi[K]): void {
    this.noteOverwrite(key);
    Object.defineProperty(this.cv, key, { get, enumerable: true, configurable: true });
  }

  private noteOverwrite(key: PropertyKey): void {
    if (Object.prototype.hasOwnProperty.call(this.cv, key)) this.warn(`define:${String(key)}`, `[CodeVid] CV.${String(key)} is defined twice — the later definition wins`);
  }

  // ───────────── Kernel: phases & events ─────────────

  on(phase: Phase, fn: PhaseFn, order?: number): Off {
    if (!VALID_PHASES.has(phase) || typeof fn !== 'function') {
      this.warn(`k.on:${String(phase)}`, `[CodeVid] on(phase, fn): invalid phase "${String(phase)}" or handler`);
      return () => {};
    }
    const o = isNum(order) ? order : phase === 'update' ? UPDATE_ORDER.user : ORDER.user;
    const off = this.phases[phase].add(fn, o);
    if (phase !== 'update') this.driver.requestRender();
    return off;
  }

  onEvent(event: KernelEvent, fn: () => void): Off {
    if (typeof fn !== 'function') return () => {};
    this.events.set(event, [...(this.events.get(event) ?? []), fn]);
    return () => {
      const list = this.events.get(event);
      if (list) this.events.set(event, list.filter((f) => f !== fn));
    };
  }

  emit(event: KernelEvent): void {
    const list = this.events.get(event);
    if (!list) return;
    for (const fn of list) {
      try {
        fn();
      } catch (err) {
        this.reportError(err, 'error');
      }
    }
  }

  /** Run a user callback, reporting (not throwing) its errors. */
  guard(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.reportError(err, 'error');
    }
  }

  // ───────────── Kernel: stage ─────────────

  stage(opts?: StageOptions): StageInternal {
    if (!this._stage) {
      this._stage = new StageImpl(
        {
          bootAspect: this.boot.aspect,
          realSetTimeout: (fn, ms) => this.real.setTimeout(fn, ms),
          addDraw: (fn, order) => this.phases.draw.add(fn, order),
          postProcessor: () => this.pp,
          onChange: () => {
            this.emit('stage');
            this.emit('resize');
          },
          requestRender: () => this.driver.requestRender(),
          parseColor: (c) => this.color.tryParse(c),
          reportError: (err) => this.reportError(err, 'runtime'),
          warn: this.warn,
        },
        opts && typeof opts === 'object' ? opts : undefined,
        this.mode === 'headless' ? this.headlessHeight() : null,
      );
      this.uses.stage = true;
      this.emit('stage');
      this.driver.requestRender();
    } else if (opts && typeof opts === 'object') {
      this._stage.configure(opts);
    }
    return this._stage;
  }

  get currentStage(): StageInternal | null {
    return this._stage;
  }

  setPostProcessor(pp: PostProcessor | null): void {
    this.pp = typeof pp === 'function' ? pp : null;
    this._stage?.updateDisplay();
    this.driver.requestRender();
  }

  requestRender(): void {
    this.driver.requestRender();
  }

  private headlessHeight(): number {
    const h = this.boot.headless?.captureHeight;
    return isNum(h) && h >= 16 ? Math.round(h) : 360;
  }

  // ───────────── Kernel: capture ─────────────

  captureSource(): HTMLCanvasElement | null {
    return findCaptureSource({
      stageDisplay: () => (this._stage ? this._stage.display : null),
      isStageCanvas: (c) => !!this._stage && this._stage.root.contains(c),
      time: () => this.clock.time,
    });
  }

  capture(opts?: { height?: number; format?: string; quality?: number }): Promise<CapturedFrame> {
    return this.captureNow(opts ?? {}).then((r) => r.frame);
  }

  /** Copy the current frame now (synchronously for canvases), then encode. */
  captureNow(opts: CaptureOptions): Promise<CaptureResult> {
    const t = this.clock.time;
    try {
      const grabbed = grabFrame(this.captureSource(), opts.height);
      return Promise.resolve(grabbed).then((g) => finishCapture(g, t, opts, false));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  // ───────────── Kernel: info, logging, errors, bridge ─────────────

  info(): PreviewInfoReport {
    const st = this._stage;
    this.uses.extraCanvases = this.countExtraCanvases();
    return {
      version: VERSION,
      mode: this.mode,
      stage: st ? { width: st.width, height: st.height, aspect: st.aspect } : null,
      duration: this.clock.duration,
      uses: { ...this.uses, fx: Array.isArray(this.uses.fx) ? [...this.uses.fx] : [] },
      assetsMissing: [...this.assets.missing],
      fontsFailed: [...this.fontsFailed],
    };
  }

  private countExtraCanvases(): number {
    const st = this._stage;
    const composites = new Set(st ? st.composites.map((c) => c.source) : []);
    let n = 0;
    for (const c of Array.from(document.getElementsByTagName('canvas'))) {
      if (st && st.root.contains(c)) continue;
      if (composites.has(c)) continue;
      n++;
    }
    return n;
  }

  log(level: LogLevel, ...args: unknown[]): void {
    const lv: LogLevel = level === 'info' || level === 'warn' || level === 'error' || level === 'debug' ? level : 'log';
    try {
      this.diag.log(lv, args, true);
    } catch {
      /* logging must never throw */
    }
  }

  /** Warn once per distinct key (validation messages for project code). */
  readonly warn = (key: string, message: string): void => {
    if (this.warned.has(key)) return;
    if (this.warned.size >= MAX_WARN_KEYS) return;
    this.warned.add(key);
    this.log('warn', message);
  };

  /** One hint per piece: a hand-written delay works, but knows nothing about pause, seek and loops. */
  private hintTimer(name: 'setTimeout' | 'setInterval', ms: number): void {
    if (ms < 100 || this.warned.has('user-timer')) return;
    const site = projectCaller(new Error().stack);
    if (!site) return;
    const s = Math.round(ms) / 1000;
    this.warn(
      'user-timer',
      `[CodeVid] ${name}(…, ${Math.round(ms)}) in ${site.file}:${site.line} ignores pause and loops in the preview — use ${name === 'setInterval' ? `CV.every(${s}, fn)` : `CV.after(${s}, fn)`}`,
    );
  }

  reportError(err: unknown, kind: SerializedError['kind'] = 'runtime'): void {
    try {
      const rec = this.diag.report(err, kind);
      if (rec.count === 1) this.diag.console.error(`[CodeVid] ${kind} error:`, err);
    } catch {
      /* never throw from error reporting */
    }
  }

  post(msg: FrameMessage): void {
    this.bridge.post(msg);
  }

  onHost<T extends HostMessageType>(type: T, fn: (msg: Extract<HostMessage, { type: T }>) => void): Off {
    return this.bridge.onHost(type, fn);
  }

  // ───────────── Kernel: start-up ─────────────

  hold(p: Promise<unknown>, label: string): void {
    if (this.startSeq.finished) this.loads.add(p, label);
    else this.startSeq.hold(p, label);
  }

  get isStarted(): boolean {
    return this._started;
  }

  /** Default tween ease: the applied style's ease, else outCubic. */
  readonly defaultEase = (): EaseFn => {
    try {
      const e = this.services.styles?.current()?.ease;
      if (e) return resolveEase(e, EASES.outCubic, this.warn);
    } catch {
      /* styles service misbehaving: fall back */
    }
    return EASES.outCubic;
  };

  /** Unseeded CV.rng(): derived from the boot seed + a counter (stable across reloads). */
  deriveRng(): Rng {
    return new SeededRng(`${isNum(this.boot.seed) ? this.boot.seed : 1}:${++this.rngCounter}`);
  }

  finalize(): void {
    if (this.finalized) return;
    this.finalized = true;
    try {
      (window as { CV?: CVApi }).CV = this.cv;
    } catch (err) {
      this.reportError(err, 'runtime');
    }
    if (this.mode === 'headless') this.headless = new HeadlessRunner(this);
    this.post({ type: 'cv:ready', channel: this.boot.channel, info: this.info() });
    const begin = () => void this.startUp();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
    else this.real.setTimeout(begin, 0);
  }

  /**
   * Standalone page: start over by reloading. Not when this page itself came from a reload and
   * has barely run: a piece that restarts right after starting would reload for ever.
   */
  private reloadPage(): boolean {
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (nav?.type === 'reload' && this.clock.engineTime < 1) return false;
      location.reload();
      return true;
    } catch {
      return false;
    }
  }

  private async startUp(): Promise<void> {
    try {
      await this.startSeq.run();
    } catch (err) {
      this.reportError(err, 'runtime');
    }
    try {
      this.media.alignToStart();
      if (this.boot.muted) this.media.setMuted(true);
      const startAt = isNum(this.boot.startAt) && this.boot.startAt > 0 ? this.boot.startAt : 0;
      await this.driver.renderFirst(startAt);
    } catch (err) {
      this.reportError(err, 'runtime');
    }
    this.loading = false;
    this._started = true;
    this.resolveStarted();
    this.emit('start');
    this.emit('started');
    this.post({ type: 'cv:started', channel: this.boot.channel, info: this.info() });
    if (this.boot.debug) this.debug.fps(true);
    try {
      this.dispatchMode();
    } catch (err) {
      this.reportError(err, 'runtime');
    }
  }

  private dispatchMode(): void {
    if (this.mode === 'headless') {
      this.clock.play();
      void this.headless?.run().catch((err) => this.reportError(err, 'runtime'));
      return;
    }
    if (this.mode === 'record') {
      if (this.cv.recorder) return; // the recorder takes over the driver from here
      const message = 'Recording is unavailable: the recorder module did not load';
      this.log('error', `[CodeVid] ${message}`);
      this.post({ type: 'cv:record-error', channel: this.boot.channel, message });
      this.driver.setManual(false);
      this.clock.play();
      return;
    }
    if (!this.boot.paused && this.boot.autoplay !== false && !this.clock.startPaused) this.clock.play();
    else this.media.onPlayState(false);
    this.driver.startLoop();
    this.bridge.sendTime(true);
  }
}

export function createKernel(boot: CVBoot): Kernel {
  return new CoreKernel(boot);
}
