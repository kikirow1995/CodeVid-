/**
 * Validation and defaults for record requests (boot.record from the host, or
 * CV.recorder.record() from project code). Pure: no DOM, no kernel.
 */
import type { RecordBootOptions } from '../bridge-protocol';
import { evenRound } from '../export/shared';

export type RecordMethod = 'realtime' | 'smooth';
export type ContainerPref = 'auto' | 'mp4' | 'webm';

export interface ResolvedRecord {
  method: RecordMethod;
  fps: number;
  /** Even output height in px. */
  height: number;
  /** Seconds. */
  duration: number;
  includeAudio: boolean;
  container: ContainerPref;
  videoBitrate?: number;
}

export const RECORD_DEFAULTS = {
  method: 'smooth' as RecordMethod,
  fps: 30,
  height: 1080,
  duration: 10,
  includeAudio: true,
  container: 'auto' as ContainerPref,
};

export const LIMITS = {
  fps: [1, 120] as const,
  height: [144, 3840] as const,
  /** Ten minutes: the rendered sound is held in memory (about 23 MB per minute). */
  duration: [0.1, 600] as const,
  bitrate: [200_000, 100_000_000] as const,
};

type Warn = (message: string) => void;

const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function clamp(v: number, [lo, hi]: readonly [number, number], label: string, warn: Warn): number {
  if (v < lo || v > hi) {
    const c = Math.min(hi, Math.max(lo, v));
    warn(`${label} ${v} is out of range; using ${c}`);
    return c;
  }
  return v;
}

/** A positive number, or the fallback (warning when a value was given but unusable). */
function num(v: unknown, fallback: number, label: string, warn: Warn): number {
  if (v === undefined || v === null) return fallback;
  if (isPositive(v)) return v;
  warn(`${label} must be a positive number (got ${String(v)}); using ${fallback}`);
  return fallback;
}

/**
 * Length of the recording: explicit request, else the piece's CV.duration, else the run's
 * duration hint, else 10 s; clamped to LIMITS.duration.
 */
export function resolveDuration(
  requested: unknown,
  clockDuration: number | undefined,
  durationHint: number | undefined,
  warn: Warn,
): number {
  let d: number = RECORD_DEFAULTS.duration;
  if (requested !== undefined && requested !== null) {
    if (isPositive(requested)) d = requested;
    else warn(`record duration must be a positive number (got ${String(requested)}); using the piece length`);
  }
  if (!isPositive(requested)) {
    if (isPositive(clockDuration)) d = clockDuration;
    else if (isPositive(durationHint)) d = durationHint;
  }
  return clamp(d, LIMITS.duration, 'record duration', warn);
}

export function resolveRecordOptions(
  input: Partial<RecordBootOptions> | undefined | null,
  ctx: { clockDuration?: number; durationHint?: number },
  warn: Warn,
): ResolvedRecord {
  const o = (input && typeof input === 'object' ? input : {}) as Partial<RecordBootOptions>;
  let method = RECORD_DEFAULTS.method;
  if (o.method === 'realtime' || o.method === 'smooth') method = o.method;
  else if (o.method !== undefined) warn(`record method "${String(o.method)}" is unknown; using "smooth"`);

  let container = RECORD_DEFAULTS.container;
  if (o.container === 'auto' || o.container === 'mp4' || o.container === 'webm') container = o.container;
  else if (o.container !== undefined) warn(`record container "${String(o.container)}" is unknown; using "auto"`);

  const fps = clamp(num(o.fps, RECORD_DEFAULTS.fps, 'record fps', warn), LIMITS.fps, 'record fps', warn);
  const height = evenRound(clamp(num(o.height, RECORD_DEFAULTS.height, 'record height', warn), LIMITS.height, 'record height', warn));
  const duration = resolveDuration(o.duration, ctx.clockDuration, ctx.durationHint, warn);
  const includeAudio = o.includeAudio !== false;

  const out: ResolvedRecord = { method, fps, height, duration, includeAudio, container };
  if (o.videoBitrate !== undefined && o.videoBitrate !== null) {
    if (isPositive(o.videoBitrate)) out.videoBitrate = Math.round(clamp(o.videoBitrate, LIMITS.bitrate, 'record videoBitrate', warn));
    else warn(`record videoBitrate must be a positive number (got ${String(o.videoBitrate)}); using the default`);
  }
  return out;
}

/** Number of frames for a duration at fps (at least 1). */
export function frameCount(duration: number, fps: number): number {
  return Math.max(1, Math.round(duration * fps));
}
