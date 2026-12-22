/**
 * Runtime KERNEL — the internal contract between runtime modules.
 *
 * api.ts is the public surface (window.CV). This file is how modules plug into each
 * other. The core (runtime/src/core) implements Kernel; every other module exports an
 * installer `installX(k: Kernel): void` that defines its part of window.CV via k.define().
 *
 * Install order (runtime/src/index.ts):
 *   createKernel(boot)       core: time virtualization, errors/console, bridge, assets, clock,
 *                            frame driver, stage, loop, and CV.{version, mode, stage, current,
 *                            clock, duration, on, onUpdate, onDraw, after, every, start,
 *                            timeline, tween, ease, math, rng, random, noise, color, asset,
 *                            assets, load, lib, debug}
 *   installGfx(k)            CV.{draw, fonts, text, add, remove, group, shape, sprite, node,
 *                            particles, camera, scenes, captions}; provides services.gfx
 *   installFx(k)             CV.{fx, style}; provides services.transition, services.styles
 *   installAudio(k)          CV.{audio, voice}; provides services.voiceLevel
 *   installGame(k)           CV.{game, input, controllers, tilemap, ai, hud, sprites, save};
 *                            provides services.simulateInput
 *   installMovie(k)          CV.{character, movie}
 *   installRecorder(k)       CV.recorder; handles boot.mode === 'record'
 *   k.finalize()             window.CV = k.cv; posts 'cv:ready'; schedules start
 * Add-on bundles loaded after codevid.js read the kernel from window.__CV_KERNEL__:
 *   codevid-3d.js            CV.three (+ window.THREE)
 *   codevid-export.js        window.__CV_EXPORT__ (frame-exact encoder used by the recorder)
 *
 * Each installer is wrapped in try/catch by index.ts: a failing module reports an error
 * and leaves its CV namespace undefined instead of killing the runtime.
 *
 * ───────────────────────────── Frame pipeline (one engine frame) ─────────────────────────────
 *   1. clock advances (if playing) — loop wrap emits 'restart', reaching a non-looping end emits 'end'
 *   2. due CV.after/CV.every timers fire
 *   3. timelines/tweens evaluate at clock time
 *   4. phase 'update' handlers (ascending order): game fixed-step (order -100), CV.onUpdate (0),
 *      display-list node updates (100), camera (200)
 *   5. [render frames only] stage clear (ORDER.clear) then phase 'draw' handlers ascending:
 *      background layer, stage.composite() sources, world layer (camera applied), CV.onDraw,
 *      fx layer, ui layer, CV.scenes transitions, debug
 *   6. [render frames only] user requestAnimationFrame callbacks (engine timestamp)
 *   7. [render frames only] phase 'post' handlers, then the post-processor (FX) writes the display canvas
 *   8. [render frames only] phase 'overlay' handlers draw on the DISPLAY canvas, above the FX
 *      chain: CV.fx.transition + flash/fade overlays (order 0), then captions (ORDER.captions),
 *      so burned-in captions stay crisp and readable whatever the look (touch-control hints
 *      are DOM and not drawn here)
 *   9. frame-end hooks (capture, recording, 'cv:time' throttle)
 *
 * ───────────────────────────── Time virtualization (core) ─────────────────────────────
 * In ALL modes the core replaces requestAnimationFrame / cancelAnimationFrame /
 * performance.now / Date.now so they follow the ENGINE clock (monotonic seconds that only
 * advance while playing, scaled by rate, stepped exactly in headless/record and during
 * fast-forward). Paused ⇒ user rAF callbacks are not called. setTimeout/setInterval are NOT
 * virtualized (projects use CV.after/CV.every). In virtual modes the core also drives
 * document.getAnimations() (CSS/WAAPI) and <video> elements frame-by-frame. Runtime
 * internals that need real time use k.real.*.
 */

import type {
  CVApi,
  CaptionsApi,
  Clock,
  ClockEvent,
  Node2D,
  Off,
  Phase,
  Stage,
  StageOptions,
  StyleDef,
  StyleId,
  TransitionName,
} from './api';
import type {
  CVBoot,
  CapturedFrame,
  FrameMessage,
  HostMessage,
  HostMessageType,
  PreviewInfoReport,
  PreviewUsage,
  SerializedError,
} from './bridge-protocol';

export type Mode = CVBoot['mode'];

/** Draw orders for phase handlers (lower first). Modules use these, not magic numbers. */
export const ORDER = {
  clear: -100000,
  background: -2000,
  /** Default order of stage.composite() sources (3D worlds sit under 2D world nodes). */
  composite: -1000,
  world: 0,
  /** Default order for CV.onDraw / CV.on('draw') — after world nodes. */
  user: 100,
  fx: 1000,
  ui: 2000,
  captions: 3000,
  debug: 100000,
} as const;

/** Update-phase orders. */
export const UPDATE_ORDER = {
  game: -100,
  user: 0,
  nodes: 100,
  camera: 200,
} as const;

export type PhaseFn = (ctx: CanvasRenderingContext2D, t: number, dt: number) => void;

export type KernelEvent = ClockEvent | 'ffstart' | 'ffend' | 'started' | 'stage' | 'frame';

export interface KernelClock extends Clock {
  /** Monotonic engine seconds (drives performance.now / rAF; never jumps back). */
  readonly engineTime: number;
  /** True while the driver fast-forwards (no rendering, audio must not play — log only). */
  readonly fastForwarding: boolean;
  /** Set by CV.duration(seconds). Undefined = open-ended. */
  setDuration(seconds: number | undefined): void;
}

export interface StageInternal extends Stage {
  /** The visible canvas: === canvas when no post-processor is active, else the 2D output canvas. */
  readonly display: HTMLCanvasElement;
  /** Buffer size in device px. */
  readonly bufferWidth: number;
  readonly bufferHeight: number;
  /** Apply the base design-unit transform to a context of a buffer-sized canvas. */
  applyBaseTransform(ctx: CanvasRenderingContext2D): void;
  /** Force the buffer height in px (record/headless/capture). null = fit the viewport. */
  setRenderHeight(px: number | null): void;
  /** Registered composite sources, sorted by order. */
  readonly composites: ReadonlyArray<{ source: HTMLCanvasElement; order: number; alpha: number }>;
  /** Make a buffer-sized offscreen 2D canvas (for transitions, snapshots, scene renders). */
  createBuffer(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
}

/**
 * Post-processor (FX module): receives the finished 2D stage canvas and returns a canvas
 * (usually WebGL) that the kernel copies onto the display canvas; return null to pass through.
 */
export type PostProcessor = (src: HTMLCanvasElement, t: number, dt: number) => HTMLCanvasElement | null;

export interface AssetRecord {
  name: string;
  mime: string;
  kind: 'image' | 'video' | 'audio' | 'other';
  size: number;
  /** blob: URL (created at boot). */
  url: string;
  blob: Blob;
  buffer: ArrayBuffer;
}

export interface AssetRegistry {
  /**
   * Tolerant lookup: exact name, then case-insensitive, then basename, then basename without
   * extension. Records unknown names in `missing` (reported to the host).
   */
  get(name: string): AssetRecord | undefined;
  has(name: string): boolean;
  list(): AssetRecord[];
  readonly missing: ReadonlySet<string>;
  /**
   * Synchronous decoded-image access for per-frame drawing (CV.draw.image('hero.png'), sprites,
   * tiles): returns the decoded image when ready; otherwise starts decoding (holding 'started'
   * if the piece has not started yet) and returns undefined so the caller skips this frame.
   */
  imageSync(name: string): CanvasImageSource | undefined;
}

/** Internal services modules provide to each other (all optional — check before use). */
export interface KernelServices {
  /** gfx: render a node (with its transform, alpha, blend) / advance it; used by the movie composer. */
  gfx?: {
    renderNode(ctx: CanvasRenderingContext2D, node: Node2D, t: number): void;
    updateNode(node: Node2D, dt: number, t: number): void;
    /** Detach a node from its layer/parent without destroying it. */
    detach(node: Node2D): void;
  };
  /** fx: paint transition progress p∈[0,1] from `from` to `to` (both buffer-sized) onto ctx (identity transform, buffer px). */
  transition?: (
    ctx: CanvasRenderingContext2D,
    name: TransitionName,
    p: number,
    from: CanvasImageSource,
    to: CanvasImageSource,
    width: number,
    height: number,
  ) => void;
  /** fx: style registry. Core tweens default to styles.current()?.ease (else 'outCubic') when vars.ease is unset. */
  styles?: { get(id: StyleId): StyleDef; current(): StyleDef | undefined };
  /** audio: speech loudness 0–1 for lip sync. */
  voiceLevel?: (speaker?: string) => number;
  /** game: synthesize input for headless checks (called once per simulated frame). */
  simulateInput?: (t: number, frame: number) => void;
  /** core/gfx: caption track (same object as CV.captions). */
  captions?: CaptionsApi;
  /**
   * fx: canonical transition name for a loosely written one ('wipe', 'iris', 'Fade-To-Black'…),
   * or undefined when unknown. Lets CV.scenes / the movie composer accept the same aliases as
   * CV.fx.transition.
   */
  resolveTransition?: (name: unknown) => TransitionName | undefined;
}

export interface FrameDriver {
  /** True while frames are stepped manually (headless/record/fast-forward). */
  readonly manual: boolean;
  /** Stop/start the real-time rAF loop. */
  setManual(on: boolean): void;
  /** Advance the clock by dt seconds (playing or not) and run the pipeline; render=false skips steps 5–8. */
  step(dt: number, render?: boolean): Promise<void>;
  /** Fast-forward to clock time t at `fps` (default 30) without rendering; renders the final frame. */
  advanceTo(t: number, fps?: number): Promise<void>;
  /** Awaited before every rendered manual frame (e.g. <video> seeks). */
  addBarrier(fn: (t: number) => Promise<void> | void): Off;
  /**
   * A load that changes what is drawn. Stepped frames wait for it (bounded), and a frame that
   * started it is rendered again once it is in. Real-time playback is not held up.
   */
  trackLoad(p: Promise<unknown>, label: string): void;
  /** Called after every rendered frame. */
  onFrameEnd(fn: (t: number, frame: number) => void): Off;
  /** Measured real-time FPS (interactive). */
  readonly fps: number;
}

export interface RealTime {
  now(): number;
  dateNow(): number;
  setTimeout(fn: () => void, ms?: number): number;
  clearTimeout(id: number): void;
  setInterval(fn: () => void, ms?: number): number;
  clearInterval(id: number): void;
  raf(fn: FrameRequestCallback): number;
  caf(id: number): void;
}

export interface Kernel {
  readonly boot: CVBoot;
  readonly mode: Mode;
  /** The CV object under construction (becomes window.CV in finalize()). */
  readonly cv: CVApi;
  /** Define a CV namespace/function (enumerable, non-writable). */
  define<K extends keyof CVApi>(key: K, value: CVApi[K]): void;
  defineGetter<K extends keyof CVApi>(key: K, get: () => CVApi[K]): void;

  readonly clock: KernelClock;
  /** Register a phase handler. Orders: see ORDER / UPDATE_ORDER. */
  on(phase: Phase, fn: PhaseFn, order?: number): Off;
  /** Kernel events: clock events plus 'ffstart'/'ffend' (fast-forward), 'started', 'stage' (created/resized), 'frame' (after each rendered frame). */
  onEvent(event: KernelEvent, fn: () => void): Off;

  /** Get (creating with defaults/options) THE stage. Calling with options reconfigures it. */
  stage(opts?: StageOptions): StageInternal;
  /** The stage if one was created, else null (does not create). */
  readonly currentStage: StageInternal | null;
  /** Install/remove the post-processor (FX). */
  setPostProcessor(pp: PostProcessor | null): void;
  /**
   * The canvas to capture/record: the stage display canvas if a stage exists, else the
   * largest visible <canvas> in the document, else null (DOM-only piece).
   */
  captureSource(): HTMLCanvasElement | null;
  /** Capture the current frame (core implements; DOM-only pieces use an SVG foreignObject fallback). */
  capture(opts?: { height?: number; format?: string; quality?: number }): Promise<CapturedFrame>;

  readonly assets: AssetRegistry;
  readonly services: KernelServices;
  readonly real: RealTime;
  /** Usage flags reported in PreviewInfoReport (modules set their flags). */
  readonly uses: PreviewUsage;
  /** A frame is being drawn: draw, the project's requestAnimationFrame callbacks, post or overlay. */
  readonly drawing: boolean;
  /** Fonts that failed to load (gfx fonts module appends). */
  readonly fontsFailed: string[];
  info(): PreviewInfoReport;

  log(level: 'log' | 'info' | 'warn' | 'error' | 'debug', ...args: unknown[]): void;
  reportError(err: unknown, kind?: SerializedError['kind']): void;
  post(msg: FrameMessage): void;
  onHost<T extends HostMessageType>(type: T, fn: (msg: Extract<HostMessage, { type: T }>) => void): Off;

  /**
   * Delay 'started' until p settles (bounded by the start timeout). Once start-up is over, stepped
   * frames wait for it instead (driver.trackLoad).
   */
  hold(p: Promise<unknown>, label: string): void;
  /** Resolves when the piece has started (first frame rendered). */
  readonly started: Promise<void>;

  readonly driver: FrameDriver;

  /**
   * Ask for one more rendered frame even while the clock is paused (FX params, a style or
   * captions changed while paused). Cheap; repeated calls before the next frame coalesce.
   */
  requestRender(): void;

  /** Called once by index.ts after all installers ran. */
  finalize(): void;
}

declare global {
  interface Window {
    __CV_BOOT__?: CVBoot;
    __CV_KERNEL__?: Kernel;
    __CV_EXPORT__?: ExportBundle;
  }
}

// ───────────────────────────── Export bundle (codevid-export.js) ─────────────────────────────

export interface ExportVideoOptions {
  width: number;
  height: number;
  fps: number;
  /** 'mov': QuickTime with uncompressed sound, for browsers without an audio encoder ('auto' picks it when needed). */
  container: 'mp4' | 'mov' | 'webm' | 'auto';
  videoBitrate?: number;
  /** Rendered audio to mux (optional). */
  audio?: AudioBuffer | null;
  /**
   * Reserve an audio track whose samples arrive later through FrameEncoder.setAudio() (the
   * recorder renders audio after the video pass). Ignored when `audio` is given.
   */
  audioLater?: boolean;
  /** Seconds between key frames. Default 2. */
  keyFrameInterval?: number;
  /** CSS color painted behind every frame (for transparent canvases). Default none (black). */
  background?: string;
}

export interface FrameEncoder {
  /** Read these two after finish(): a file without sound may use another container. */
  readonly mime: string;
  readonly container: 'mp4' | 'mov' | 'webm';
  /** Encoded frame size (even, long side ≤ 3840). */
  readonly width?: number;
  readonly height?: number;
  /** 'avc' | 'hevc' | 'vp9' | 'vp8' | 'av1'. */
  readonly videoCodec?: string;
  /** 'aac' | 'opus' | 'vorbis' | 'pcm-s16', or null without an audio track (settled by finish()). */
  readonly audioCodec?: string | null;
  readonly videoBitrate?: number;
  /** Frames added so far. */
  readonly frames?: number;
  /** Add the canvas's current pixels as the frame at `timestamp` seconds lasting `duration`. */
  addFrame(canvas: HTMLCanvasElement, timestamp: number, duration: number): Promise<void>;
  /** Audio to mux at finish() (with audioLater); trimmed/padded to the video length. null = no audio track. */
  setAudio?(buffer: AudioBuffer | null): void;
  finish(): Promise<Blob>;
  cancel(): Promise<void>;
}

export interface ExportBundle {
  /** Bundle version (matches CV.version of the same build). */
  readonly version?: string;
  /** Best encodable configuration on this device, or null if WebCodecs encoding is unavailable. */
  probe(opts: { width: number; height: number; fps: number; container: 'mp4' | 'mov' | 'webm' | 'auto'; audio: boolean }): Promise<{ container: 'mp4' | 'mov' | 'webm'; videoCodec: string; audioCodec: string | null } | null>;
  createEncoder(opts: ExportVideoOptions): Promise<FrameEncoder>;
  /**
   * Convert a MediaRecorder blob (e.g. WebM) to a fast-start MP4 when possible (H.264 is copied,
   * other codecs are re-encoded, at a constant `frameRate` when given); returns the input when not.
   */
  toMp4(blob: Blob, opts?: { onProgress?: (p: number) => void; frameRate?: number }): Promise<{ blob: Blob; mime: string }>;
  /** Remux a MediaRecorder WebM (no duration/cues) into a seekable WebM; returns the input on failure. */
  fixWebm?(blob: Blob): Promise<{ blob: Blob; mime: string }>;
}
