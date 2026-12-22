/**
 * Movie timing: voice-line placement inside scenes, scene durations, scene start times and
 * the transition windows (centred on scene boundaries, so they never add to the length).
 * Pure functions — unit tested.
 */
import type { NElement, NMovie, NScene, NVoice } from './spec';
import { coordOf, type Frame } from './coords';
import { isObj, toNum, type Warn } from '../util/validate';

/** Silence between consecutive voice lines that have no explicit `at`. */
export const VOICE_GAP = 0.25;
/** Where the first untimed line of a scene starts (lets the transition settle). */
export const FIRST_LINE_AT = 0.4;
/** Breathing room after the last line before the scene may end. */
export const VOICE_TAIL = 0.8;
export const MIN_SCENE = 3;
/** Element timings never stretch a scene past this (an `out: 999` means "stay", not "wait 16 minutes"). */
export const MAX_AUTO_SCENE = 60;

const DEFAULT_FRAME: Frame = { W: 1920, H: 1080, top: 0, bottom: 1080, floor: 972 };

/** Place the scene's voice lines; returns the end of the last line (0 when silent). */
export function layoutVoice(scene: NScene, durationOf: (line: NVoice) => number): number {
  let cursor = FIRST_LINE_AT;
  let end = 0;
  for (const line of scene.voice) {
    const d = durationOf(line);
    line.duration = d > 0 && Number.isFinite(d) ? d : 1;
    line.start = line.at !== undefined ? line.at : cursor;
    cursor = line.start + line.duration + VOICE_GAP;
    end = Math.max(end, line.start + line.duration);
  }
  return end;
}

/**
 * When a character's walkTo route ends, estimated with the speeds the character element uses
 * (0.78 heights/s walking, 2 running; default height 360) — so a scene timed from its content
 * does not cut a walk short.
 */
export function walkEnd(el: NElement, frame: Frame = DEFAULT_FRAME): number {
  const raw = el.raw;
  const walk = raw.walkTo ?? raw.path ?? raw.moves;
  if (walk === undefined || walk === null || el.type !== 'character') return 0;
  const spec = isObj(raw.character) ? raw.character : isObj(raw.spec) ? raw.spec : {};
  const h = toNum(spec.height);
  const sc = toNum(raw.scale);
  const height = (h !== undefined && h >= 40 ? h : 360) * (sc !== undefined && sc > 0 ? sc : 1);
  let x = coordOf(raw.x, 'x', frame) ?? frame.W / 2;
  let y = coordOf(raw.y, 'y', frame) ?? frame.floor;
  let t = 0;
  let end = 0;
  for (const w of Array.isArray(walk) ? walk : [walk]) {
    const o: Record<string, unknown> = isObj(w) ? w : { x: w };
    const tx = coordOf(o.x, 'x', frame);
    if (tx === undefined) continue;
    const ty = coordOf(o.y, 'y', frame) ?? y;
    const at = toNum(o.at ?? o.time ?? o.start);
    const sp = toNum(o.speed);
    const speed = sp !== undefined && sp > 0 ? sp : height * (o.run === true || o.action === 'run' ? 2.0 : 0.78);
    const t0 = at !== undefined ? Math.max(0, at) : t;
    t = t0 + Math.hypot(tx - x, ty - y) / speed;
    x = tx;
    y = ty;
    end = Math.max(end, t);
  }
  return end > 0 ? end + 0.6 : 0;
}

/** Latest moment the scene's elements need: entrances get time to be seen, exits time to finish. */
export function elementsEnd(scene: NScene, frame: Frame = DEFAULT_FRAME): number {
  let end = 0;
  for (const el of scene.elements) {
    if (Number.isFinite(el.in)) end = Math.max(end, el.in + 1.2);
    if (el.out !== undefined && Number.isFinite(el.out)) end = Math.max(end, el.out + 0.6);
    for (const a of el.animate) end = Math.max(end, a.at + a.duration + 0.3);
    end = Math.max(end, walkEnd(el, frame));
  }
  for (const s of scene.sfx) end = Math.max(end, s.at + 0.5);
  return end;
}

/** Lay out the whole movie in place; returns the total duration. */
export function layoutMovie(m: NMovie, durationOf: (line: NVoice) => number, warn?: Warn, frame: Frame = DEFAULT_FRAME): number {
  let t = 0;
  for (const sc of m.scenes) {
    const voiceEnd = layoutVoice(sc, durationOf);
    const voiceNeed = voiceEnd > 0 ? voiceEnd + VOICE_TAIL : 0;
    const elEnd = elementsEnd(sc, frame);
    let need = Math.max(MIN_SCENE, voiceNeed, elEnd);
    if (elEnd > MAX_AUTO_SCENE && elEnd > voiceNeed && sc.explicitDuration === undefined) {
      need = Math.max(MIN_SCENE, voiceNeed, MAX_AUTO_SCENE);
      warn?.(`scene-long-${sc.id}`, `CV.movie: scene "${sc.id}" has element timings out to ${elEnd.toFixed(0)}s — capped at ${MAX_AUTO_SCENE}s (in/out/at are seconds from the scene start). Give the scene a duration if it really is that long.`);
    }
    if (sc.explicitDuration !== undefined) {
      sc.duration = sc.explicitDuration;
      if (voiceEnd > sc.explicitDuration + 0.05 && warn) {
        warn(`voice-cut-${sc.id}`, `CV.movie: scene "${sc.id}" lasts ${sc.explicitDuration}s but its voice lines run to ${voiceEnd.toFixed(1)}s — they will be cut off. Remove duration to time the scene from its voice.`);
      }
    } else sc.duration = need;
    if (warn) {
      for (const el of sc.elements) {
        if (Number.isFinite(el.in) && el.in >= sc.duration) {
          warn(`el-late-${sc.id}-${el.id}`, `CV.movie: element "${el.id}" in scene "${sc.id}" comes in at ${el.in}s but the scene lasts ${sc.duration.toFixed(1)}s — it will never show (times are seconds from the scene start).`);
        }
      }
    }
    sc.start = t;
    sc.end = t + sc.duration;
    t = sc.end;
  }
  const scenes = m.scenes;
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    if (i === 0) {
      // Only an explicit transition on the first scene plays (from black).
      const tr = sc.transition;
      sc.tIn = tr && tr.type !== 'cut' && tr.duration > 0.01 ? { type: tr.type, duration: Math.min(tr.duration, sc.duration * 0.5) } : null;
      continue;
    }
    const tr = sc.transition || m.transition;
    const d = Math.min(tr.duration, 0.5 * Math.min(scenes[i - 1].duration, sc.duration));
    sc.tIn = tr.type === 'cut' || d <= 0.01 ? null : { type: tr.type, duration: d };
  }
  return t;
}

/** What to draw at time t: one scene, or a transition between two (from = -1 → from black). */
export interface FrameScenes {
  /** Scene drawn alone (or the incoming scene during a transition). */
  to: number;
  /** Outgoing scene during a transition, -1 for the intro from black, -2 when no transition. */
  from: number;
  /** Transition progress 0–1. */
  p: number;
  /** Index of the scene whose nominal span contains t. */
  nominal: number;
}

export function frameScenes(scenes: readonly NScene[], t: number, out: FrameScenes): FrameScenes {
  const n = scenes.length;
  out.from = -2;
  out.p = 0;
  if (n === 0) {
    out.to = -1;
    out.nominal = -1;
    return out;
  }
  // Binary search for the nominal scene.
  let lo = 0;
  let hi = n - 1;
  if (t <= scenes[0].start) hi = 0;
  else if (t >= scenes[n - 1].start) lo = hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (scenes[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  const i = lo;
  out.nominal = i;
  out.to = i;
  const cur = scenes[i];
  // Into this scene?
  const tin = cur.tIn;
  if (tin) {
    if (i === 0) {
      if (t < cur.start + tin.duration) {
        out.from = -1;
        out.p = Math.max(0, (t - cur.start) / tin.duration);
      }
    } else if (t < cur.start + tin.duration / 2) {
      out.from = i - 1;
      out.p = (t - (cur.start - tin.duration / 2)) / tin.duration;
    }
  }
  // Out of this scene into the next?
  if (out.from === -2 && i + 1 < n) {
    const next = scenes[i + 1];
    const tn = next.tIn;
    if (tn && t >= next.start - tn.duration / 2) {
      out.from = i;
      out.to = i + 1;
      out.p = (t - (next.start - tn.duration / 2)) / tn.duration;
    }
  }
  if (out.p < 0) out.p = 0;
  else if (out.p > 1) out.p = 1;
  return out;
}

/** Time window in which a scene is drawn (its own span plus half of each adjacent transition). */
export function sceneWindow(scenes: readonly NScene[], i: number): { start: number; end: number } {
  const sc = scenes[i];
  const before = sc.tIn && i > 0 ? sc.tIn.duration / 2 : 0;
  const next = scenes[i + 1];
  const after = next && next.tIn ? next.tIn.duration / 2 : 0;
  return { start: sc.start - before, end: sc.end + after };
}
