/**
 * Bridge protocol between the app (host) and the sandboxed preview iframe (frame).
 *
 * Shared by the runtime (runtime/src/**) and the app (src/preview/**). Keep it free of
 * runtime/app imports other than types from ./api.
 *
 * Lifecycle
 *   1. Host creates <iframe sandbox="allow-scripts allow-pointer-lock" src="preview.html">.
 *   2. preview.html's bootstrap posts { type: 'cv:boot-ready' }.
 *   3. Host posts { type: 'host:load', html, boot }. The bootstrap stores `boot` on
 *      window.__CV_BOOT__ and replaces the document with `html` (document.open/write/close).
 *      document.open() removes all window event listeners, so the runtime attaches its own.
 *   4. The runtime (inlined first in <head> of `html`) creates window.CV synchronously,
 *      posts 'cv:ready', waits for DOMContentLoaded + CV.start() preloads + font/asset holds
 *      (bounded by a timeout), renders the first frame and posts 'cv:started'.
 *   5. Depending on boot.mode:
 *        interactive → real-time loop; 'cv:time' about 4×/s; obeys 'host:control'.
 *        headless    → virtual time, steps as fast as possible, captures frames,
 *                      posts one 'cv:headless-result' and stops.
 *        record      → renders the piece from t=0 and posts 'cv:record-progress' …
 *                      'cv:record-result' (or 'cv:record-error').
 *   6. Restart / backward seek = the host reloads the iframe (fresh document) with
 *      boot.startAt (+ boot.paused); the runtime fast-forwards in virtual time to startAt.
 *
 * Security: the frame has an opaque origin. Host accepts messages only when
 * event.source === iframe.contentWindow AND msg.channel === boot.channel (except
 * 'cv:boot-ready', which has no channel yet). The frame accepts messages only from
 * window.parent. Never put secrets into boot or html.
 *
 * Inlining rule: whenever JS text is inlined into `html` inside <script>…</script>,
 * replace every "</script" with "<\/script" (case-insensitive) first.
 */

import type { AspectName, StyleId } from './api';

export const BRIDGE_VERSION = 1 as const;

export type BootMode = 'interactive' | 'headless' | 'record';

export interface BootAsset {
  /** Name used by CV.asset(name) / CV.load.*(name), e.g. "hero.png" or "voice/line-1.mp3". */
  name: string;
  mime: string;
  kind: 'image' | 'video' | 'audio' | 'other';
  size: number;
  /** Raw bytes (structured-cloned; the host keeps its own copy). */
  buffer: ArrayBuffer;
}

export interface HeadlessOptions {
  /**
   * Seconds of virtual time to simulate. Default: min(CV.duration ?? 6, 20), extended to the last
   * explicit capture time (never past CV.duration). Capture times past the end are taken at the
   * end, with a warning.
   */
  duration?: number;
  /** Clock times (s) at which to capture frames. Default: 4 frames at 10%, 37%, 63%, 95% of duration. */
  captureTimes?: number[];
  /** Captured frame height in px (width follows the stage aspect). Default 360. */
  captureHeight?: number;
  /** Default 'image/jpeg'. */
  format?: 'image/jpeg' | 'image/png' | 'image/webp';
  /** 0–1. Default 0.8. */
  quality?: number;
  /** Simulation rate. Default 30. */
  fps?: number;
  /** Synthesize taps / key presses so games and interactive pieces get past title screens. Default true. */
  simulateInput?: boolean;
  /** Give up after this many real milliseconds (report timedOut). Default 25000. */
  timeoutMs?: number;
}

export interface RecordBootOptions {
  /** realtime = MediaRecorder while playing (what you see); smooth = frame-stepped, frame-exact encode. */
  method: 'realtime' | 'smooth';
  /** Default 30. */
  fps: number;
  /** Output height in px; width follows the stage aspect (rounded to even). Default 1080. */
  height: number;
  /** Seconds. Default CV.duration, else 10. */
  duration?: number;
  includeAudio: boolean;
  /** 'auto' = MP4 (H.264/AAC) when encodable, else WebM. */
  container: 'auto' | 'mp4' | 'webm';
  /** Bits per second. Default chosen from resolution (≈ 8 Mbps at 1080p30). */
  videoBitrate?: number;
  /**
   * Games (CV.game) are played by the deterministic autopilot during the export so the video
   * shows gameplay instead of the title screen. Default true; false = no synthesized input.
   */
  simulateInput?: boolean;
}

export interface CVBoot {
  v: typeof BRIDGE_VERSION;
  /** Random id per load; every frame→host message after boot carries it. */
  channel: string;
  mode: BootMode;
  aspect: AspectName;
  /** Seed for CV.random / CV.noise (stable per project unless the user reshuffles). */
  seed: number;
  muted: boolean;
  /** Master volume 0–1. */
  volume: number;
  /** Start playing as soon as ready (interactive mode). */
  autoplay: boolean;
  /** Start paused (after fast-forwarding to startAt). */
  paused?: boolean;
  /** Fast-forward to this clock time before showing (seek-by-reload). */
  startAt?: number;
  /** Project's chosen style (CV.style.apply is still up to project code). */
  style?: StyleId;
  /** Requested duration in seconds from the run request (CV.duration() in code wins). */
  durationHint?: number;
  title?: string;
  assets: BootAsset[];
  headless?: HeadlessOptions;
  record?: RecordBootOptions;
  /** Show the FPS meter and extra logs. */
  debug?: boolean;
  /** Names of CV.lib shortcut libraries inlined in the document (diagnostics only). */
  libs?: string[];
  /** Wall-clock ms at boot: base for the virtual Date.now(). */
  epoch: number;
  device?: { touch: boolean; reducedMotion: boolean; pixelRatio: number };
}

// ─────────────────────────────── Reports ───────────────────────────────

export interface PreviewUsage {
  three: boolean;
  audio: boolean;
  /** Lines spoken by the device's own voice (voice.say without an asset): heard in previews only. */
  speech?: boolean;
  game: boolean;
  movie: boolean;
  /** FX pass names in the final chain. */
  fx: string[];
  style?: string;
  /** True when the piece draws through the CV stage (exports exactly). */
  stage: boolean;
  /** Canvas elements the piece created outside the CV stage. */
  extraCanvases: number;
}

export interface PreviewInfoReport {
  version: string;
  mode: BootMode;
  stage: { width: number; height: number; aspect: number } | null;
  duration: number | undefined;
  uses: PreviewUsage;
  /** Asset names requested by code but not found among boot.assets. */
  assetsMissing: string[];
  /** Fonts requested via CV.fonts.load that failed (offline / blocked). */
  fontsFailed: string[];
}

export interface SerializedError {
  message: string;
  stack?: string;
  /** File name from the stack / sourceURL (e.g. "main.js"), when known. */
  source?: string;
  line?: number;
  column?: number;
  kind: 'error' | 'unhandledrejection' | 'console' | 'runtime' | 'timeout' | 'start';
  /** Clock time when it happened. */
  t: number;
  /** Number of identical occurrences folded into this one. */
  count?: number;
}

export interface LogEntry {
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
  t: number;
}

export interface CapturedFrame {
  t: number;
  blob: Blob;
  width: number;
  height: number;
}

export interface HeadlessReport {
  /** No uncaught errors, started in time, at least one non-blank frame. */
  ok: boolean;
  info: PreviewInfoReport;
  errors: SerializedError[];
  logs: LogEntry[];
  frames: CapturedFrame[];
  stats: {
    /** Seconds of virtual time simulated. */
    simulated: number;
    frames: number;
    avgFrameMs: number;
    maxFrameMs: number;
    /** Real time the run took. */
    realMs: number;
    /** Captured frames that were a single flat color (nothing visible). */
    blankFrames: number;
    /** Real ms from boot to 'started'. */
    startMs: number;
  };
  timedOut: boolean;
}

// ─────────────────────────────── Messages ───────────────────────────────

/** Frame → host. */
export type FrameMessage =
  | { type: 'cv:boot-ready'; v: typeof BRIDGE_VERSION }
  | { type: 'cv:ready'; channel: string; info: PreviewInfoReport }
  | { type: 'cv:started'; channel: string; info: PreviewInfoReport }
  | { type: 'cv:log'; channel: string; entry: LogEntry }
  | { type: 'cv:error'; channel: string; error: SerializedError }
  | { type: 'cv:time'; channel: string; time: number; duration: number | undefined; playing: boolean; fps: number; frame: number }
  | { type: 'cv:ended'; channel: string }
  /** AudioContext needs a gesture inside the frame (the runtime shows a tap-to-start overlay). */
  | { type: 'cv:audio-locked'; channel: string; locked: boolean }
  | { type: 'cv:capture-result'; channel: string; id: string; frame?: CapturedFrame; error?: string }
  | { type: 'cv:headless-result'; channel: string; report: HeadlessReport }
  | { type: 'cv:record-progress'; channel: string; progress: number; stage: 'preparing' | 'video' | 'audio' | 'finalizing' }
  | {
      type: 'cv:record-result'; channel: string; blob: Blob; mime: string; duration: number; width: number; height: number; method: 'realtime' | 'smooth'; fps: number;
      /** 'unsupported': the piece has sound, but this browser could not put it in the file. */
      audio?: 'included' | 'none' | 'unsupported';
      /** Lines spoken by the device's own voice are not in the file. */
      speechMissing?: boolean;
    }
  | { type: 'cv:record-error'; channel: string; message: string }
  /** The piece asked for a clean restart/backward seek: host reloads the frame with these boot overrides. */
  | { type: 'cv:request-reload'; channel: string; startAt: number; paused: boolean };

export type ControlAction = 'play' | 'pause' | 'toggle' | 'restart' | 'seek' | 'mute' | 'unmute' | 'volume' | 'rate' | 'debug';

/** Host → frame. */
export type HostMessage =
  | { type: 'host:load'; html: string; boot: CVBoot }
  | { type: 'host:control'; channel: string; action: ControlAction; value?: number }
  | { type: 'host:capture'; channel: string; id: string; height?: number; format?: 'image/jpeg' | 'image/png' | 'image/webp'; quality?: number }
  | { type: 'host:record-stop'; channel: string };

export type FrameMessageType = FrameMessage['type'];
export type HostMessageType = HostMessage['type'];

/** Escape JS text for inlining inside <script>…</script>. */
export function escapeInlineScript(js: string): string {
  return js.replace(/<\/(script)/gi, '<\\/$1');
}
