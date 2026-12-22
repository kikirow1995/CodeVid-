/**
 * The EVENT LOG: every sound the piece schedules becomes a record with its clock start time,
 * parameters and automation (volume changes, fades, stop). Live playback, offline export and
 * the analyser estimates are all derived from these records, which is what makes an export
 * reproduce exactly what played in the preview.
 *
 * Pure data + pure timeline functions (no Web Audio here).
 */
import type { AmbienceName, BusName } from '../api';
import type { Composer } from './music/compose';
import type { Plan } from './music/plan';
import type { SfxParams } from './sfx';

export type RecKind = 'sfx' | 'tone' | 'buffer' | 'ambience' | 'music' | 'speech';

export interface TimePoint {
  t: number;
  v: number;
}

interface RecBase {
  id: number;
  kind: RecKind;
  bus: BusName;
  /** Clock seconds. */
  start: number;
  /**
   * Clock time from which the record may be heard: its start, or later when it was created
   * after its start (a long sound scheduled in the past joins at the right offset — the same
   * offset in the preview and in the export).
   */
  from: number;
  /** Created before the piece started (kept across loop restarts; runtime records are re-made). */
  setup: boolean;
  /** Volume at the start, then logged changes (each ramps over VOL_RAMP). */
  vol: number;
  volPts: TimePoint[];
  fadeIn: number;
  /** Stop request: clock time (Infinity = none) and fade length. */
  stopT: number;
  stopFade: number;
  /** A stop scheduled during setup (bed crossfades, ambience duration): restored on loop restarts. */
  setupStop?: { t: number; fade: number };
  /** Long sounds resume at an offset after a resync; short ones are dropped when late. */
  long: boolean;
}

export interface SfxRec extends RecBase {
  kind: 'sfx';
  p: SfxParams;
  dur: number;
}

export interface ToneRec extends RecBase {
  kind: 'tone';
  freq: number;
  dur: number;
  wave: OscillatorType;
  attack: number;
  release: number;
}

export interface BufferRec extends RecBase {
  kind: 'buffer';
  /** Asset name ('' for a direct AudioBuffer). */
  source: string;
  /** Decoded audio; null while decoding (or when decoding failed — then `failed`). */
  buffer: AudioBuffer | null;
  failed: boolean;
  offset: number;
  /** Clock seconds to play (Infinity = to the end of the source, or forever when looping). */
  length: number;
  loop: boolean;
  /** Playback rate at the start, then logged changes (applied as steps). */
  rate: number;
  ratePts: TimePoint[];
  pan: number;
  fadeOut: number;
  /** Gain that evens out the source's own loudness (spoken lines; 1 = as it is). */
  trim: number;
  /** Voice lines: speaker for level(speaker). */
  speaker?: string;
}

export interface AmbienceRec extends RecBase {
  kind: 'ambience';
  name: AmbienceName;
  seed: number;
}

export interface MusicRec extends RecBase {
  kind: 'music';
  /** Lazily built (needs the clock duration, which projects often set after calling music()). */
  plan: () => Plan;
  composer: () => Composer;
  /** Intensity at the start, then logged changes (step function, sampled per bar). */
  intensity: number;
  intPts: TimePoint[];
}

/** Device speech (preview only): timing and lip-sync only, never rendered. */
export interface SpeechRec extends RecBase {
  kind: 'speech';
  text: string;
  dur: number;
  voice: string;
  rate: number;
  pitch: number;
  speaker?: string;
}

export type Rec = SfxRec | ToneRec | BufferRec | AmbienceRec | MusicRec | SpeechRec;

/** Seconds over which a logged volume change ramps (click-free, identical live and offline). */
export const VOL_RAMP = 0.05;

// ───────────────────────────── timelines ─────────────────────────────

/** Natural end of a record in clock seconds (Infinity while unknown or endless). */
export function naturalEnd(r: Rec): number {
  switch (r.kind) {
    case 'sfx':
    case 'tone':
    case 'speech':
      return r.start + r.dur;
    case 'music': {
      const p = r.plan();
      return p.endless ? Infinity : p.end;
    }
    case 'ambience':
      return Infinity;
    case 'buffer': {
      if (r.failed) return r.start;
      if (r.length !== Infinity) return r.start + r.length;
      if (r.loop || !r.buffer) return Infinity;
      return r.start + bufferPlayTime(r, r.buffer.duration - Math.min(r.offset, r.buffer.duration));
    }
  }
}

/** Clock seconds at which the record is silent (natural end or the end of its stop fade). */
export function effectiveEnd(r: Rec): number {
  return Math.min(naturalEnd(r), r.stopT + r.stopFade);
}

/** Clock time needed to play `sourceSeconds` of a buffer record (rate changes integrated). */
function bufferPlayTime(r: BufferRec, sourceSeconds: number): number {
  let t = r.start;
  let rate = Math.max(0.01, r.rate);
  let left = sourceSeconds;
  for (const p of r.ratePts) {
    if (p.t <= t) {
      rate = Math.max(0.01, p.v);
      continue;
    }
    const can = (p.t - t) * rate;
    if (can >= left) return t + left / rate - r.start;
    left -= can;
    t = p.t;
    rate = Math.max(0.01, p.v);
  }
  return t + left / rate - r.start;
}

/** Playback rate of a buffer record at clock time t. */
export function rateAt(r: BufferRec, t: number): number {
  let v = r.rate;
  for (const p of r.ratePts) if (p.t <= t) v = p.v;
  return Math.max(0.01, v);
}

/** Source position (seconds into the buffer, before loop wrapping) at clock time t. */
export function sourcePos(r: BufferRec, t: number): number {
  let pos = r.offset;
  let at = r.start;
  let rate = Math.max(0.01, r.rate);
  for (const p of r.ratePts) {
    if (p.t >= t) break;
    if (p.t > at) {
      pos += (p.t - at) * rate;
      at = p.t;
    }
    rate = Math.max(0.01, p.v);
  }
  return pos + Math.max(0, t - at) * rate;
}

/** Volume (0…) of a record at clock time t (changes ramp linearly over VOL_RAMP). */
export function volumeAt(r: Rec, t: number): number {
  let v = r.vol;
  for (const p of r.volPts) {
    if (p.t >= t) break;
    const k = Math.min(1, (t - p.t) / VOL_RAMP);
    v = v + (p.v - v) * k;
  }
  return v;
}

/** Fade gain 0–1 at clock time t: fade-in, fade-out before a natural end, stop fade. */
export function fadeAt(r: Rec, t: number): number {
  if (t < r.start) return 0;
  let g = 1;
  if (r.fadeIn > 0 && t < r.start + r.fadeIn) g = Math.min(g, (t - r.start) / r.fadeIn);
  if (r.kind === 'buffer' && r.fadeOut > 0) {
    const end = naturalEnd(r);
    if (end !== Infinity && t > end - r.fadeOut) g = Math.min(g, Math.max(0, (end - t) / r.fadeOut));
  }
  if (t >= r.stopT) g = Math.min(g, r.stopFade > 0 ? Math.max(0, 1 - (t - r.stopT) / r.stopFade) : 0);
  return g;
}

/** Corner times of the fade/volume timelines (for piecewise-linear automation). */
function corners(r: Rec, which: 'fade' | 'volume'): number[] {
  const out: number[] = [];
  if (which === 'volume') {
    for (const p of r.volPts) out.push(p.t, p.t + VOL_RAMP);
    return out;
  }
  out.push(r.start, r.start + r.fadeIn);
  if (r.kind === 'buffer' && r.fadeOut > 0) {
    const end = naturalEnd(r);
    if (end !== Infinity) out.push(end - r.fadeOut, end);
  }
  if (r.stopT !== Infinity) out.push(r.stopT, r.stopT + r.stopFade);
  return out;
}

/** Clock time from which a fade or volume timeline no longer changes (its last corner). */
export function settledAt(r: Rec, which: 'fade' | 'volume'): number {
  return Math.max(r.start, ...corners(r, which));
}

/**
 * Piecewise-linear breakpoints of a record's fade or volume timeline over [from, to]. The same
 * breakpoints drive live automation and offline export, so both shape sound identically.
 */
export function breakpoints(r: Rec, which: 'fade' | 'volume', from: number, to: number): TimePoint[] {
  const f = which === 'fade' ? fadeAt : volumeAt;
  const times = [from];
  for (const c of corners(r, which)) if (c > from && c < to) times.push(c);
  times.push(to);
  times.sort((a, b) => a - b);
  const pts: TimePoint[] = [];
  let last = -Infinity;
  for (const t of times) {
    if (t - last < 1e-6) continue;
    last = t;
    pts.push({ t, v: f(r, t) });
  }
  return pts;
}

/** Whether the record is audible at clock time t (timeline only). */
export function activeAt(r: Rec, t: number): boolean {
  return t >= r.from && t < effectiveEnd(r);
}

/** Step-function lookup (last point at or before t). */
export function stepAt(v0: number, pts: readonly TimePoint[], t: number): number {
  let v = v0;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].t > t) break;
    v = pts[i].v;
  }
  return v;
}

/** Append a change to a point list (replacing a change at the same instant, skipping no-ops). */
export function pushPoint(pts: TimePoint[], current: number, t: number, v: number): void {
  const last = pts[pts.length - 1];
  if (last && Math.abs(last.t - t) < 1e-9) {
    last.v = v;
    return;
  }
  if (Math.abs(current - v) < 1e-9) return;
  pts.push({ t, v });
}
