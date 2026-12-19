/**
 * Ducking timeline (pure): spans that lower a bus for a while. The same function drives live
 * automation, offline export automation and the analyser estimates.
 */
import type { BusName } from '../api';

export interface DuckSpan {
  bus: BusName;
  /** Clock seconds: ramp down starts here… */
  start: number;
  /** …holds the reduced gain until here… */
  end: number;
  /** …then recovers over `release`. Gain while ducked (0–1). */
  amount: number;
  attack: number;
  release: number;
  setup: boolean;
  /**
   * Set for ducks under device-speech lines (`voice.say` without an asset). Device speech is
   * preview-only, so the export mix (offline render, and live audio while recording) skips these
   * ducks instead of dipping the music under silence.
   */
  speech?: boolean;
}

/** The spans that apply to an exported mix: device-speech ducks are dropped (see DuckSpan.speech). */
export function exportDucks(spans: readonly DuckSpan[]): DuckSpan[] {
  return spans.filter((s) => !s.speech);
}

function shape(s: DuckSpan, t: number): number {
  if (t <= s.start) return 1;
  if (t < s.start + s.attack) return 1 + (s.amount - 1) * ((t - s.start) / s.attack);
  if (t <= s.end) return s.amount;
  if (t < s.end + s.release) return s.amount + (1 - s.amount) * ((t - s.end) / s.release);
  return 1;
}

export function duckValue(spans: readonly DuckSpan[], bus: BusName, t: number): number {
  let v = 1;
  for (const s of spans) if (s.bus === bus && t > s.start && t < s.end + s.release) v = Math.min(v, shape(s, t));
  return v;
}

/**
 * Piecewise-linear breakpoints of the combined duck curve over [from, to]. Exact: every span is
 * linear between corners, so the curve's only other kinks are where the lowest span changes.
 */
export function duckBreakpoints(spans: readonly DuckSpan[], bus: BusName, from: number, to: number): { t: number; v: number }[] {
  const rel: DuckSpan[] = [];
  for (const s of spans) if (s.bus === bus && s.end + s.release > from && s.start < to) rel.push(s);
  const times = new Set<number>([from, to]);
  for (const s of rel) {
    for (const c of [s.start, s.start + s.attack, s.end, s.end + s.release]) if (c > from && c < to) times.add(c);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const pts: { t: number; v: number }[] = [];
  const v0: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    pts.push({ t: a, v: duckValue(rel, bus, a) });
    const b = sorted[i + 1];
    if (b === undefined || rel.length < 2 || b - a < 1e-9) continue;
    for (let j = 0; j < rel.length; j++) {
      v0[j] = shape(rel[j], a);
      slope[j] = (shape(rel[j], b) - v0[j]) / (b - a);
    }
    // Walk the lower envelope of the lines: slopes only decrease along it, so at most one
    // switch per line.
    let t = a;
    for (let guard = 0; guard < rel.length; guard++) {
      let cur = 0;
      let cv = Infinity;
      for (let j = 0; j < rel.length; j++) {
        const v = v0[j] + slope[j] * (t - a);
        if (v < cv - 1e-12 || (Math.abs(v - cv) <= 1e-12 && slope[j] < slope[cur])) {
          cur = j;
          cv = v;
        }
      }
      let next = b;
      for (let j = 0; j < rel.length; j++) {
        if (slope[j] >= slope[cur] - 1e-12) continue;
        const tc = t + (v0[j] + slope[j] * (t - a) - cv) / (slope[cur] - slope[j]);
        if (tc > t + 1e-9 && tc < next) next = tc;
      }
      if (next >= b - 1e-9) break;
      pts.push({ t: next, v: v0[cur] + slope[cur] * (next - a) });
      t = next;
    }
  }
  // Drop redundant collinear points.
  const out: { t: number; v: number }[] = [];
  for (const p of pts) {
    const n = out.length;
    if (n >= 2) {
      const a = out[n - 2];
      const b = out[n - 1];
      const slope1 = (b.v - a.v) / Math.max(1e-9, b.t - a.t);
      const slope2 = (p.v - b.v) / Math.max(1e-9, p.t - b.t);
      if (Math.abs(slope1 - slope2) < 1e-6) out[n - 1] = p;
      else out.push(p);
    } else out.push(p);
  }
  return out;
}
