/** Small shared helpers for the audio module (validation, warn-once, math). */
import type { BusName } from '../api';

export type LogFn = (level: 'log' | 'info' | 'warn' | 'error' | 'debug', ...args: unknown[]) => void;
export type WarnFn = (key: string, message?: string) => void;

/** Warn once per distinct key (AI-written code tends to repeat a mistake every frame). */
export function createWarnOnce(log: LogFn, prefix: string, limit = 200): WarnFn {
  const seen = new Set<string>();
  return (key, message) => {
    if (seen.has(key) || seen.size >= limit) return;
    seen.add(key);
    try {
      log('warn', `[${prefix}] ${message ?? key}`);
    } catch {
      /* logging must never break audio */
    }
  };
}

export const BUSES: readonly BusName[] = ['music', 'sfx', 'voice', 'ambience'];

export function isBus(v: unknown): v is BusName {
  return v === 'music' || v === 'sfx' || v === 'voice' || v === 'ambience';
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** A finite number or the fallback (also accepts numeric strings). */
export function num(v: unknown, fallback: number): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export function freqToMidi(f: number): number {
  return 69 + 12 * Math.log2(Math.max(1e-6, f) / 440);
}

/** Levenshtein distance (small strings only — name suggestions). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array<number>(n + 1);
  let cur = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/** Resolve a user-provided name against a known list: exact, normalized, alias, then closest match. */
export function resolveName<T extends string>(
  input: unknown,
  names: readonly T[],
  aliases: Record<string, T>,
): { name: T; exact: boolean } | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if ((names as readonly string[]).includes(raw)) return { name: raw as T, exact: true };
  const norm = raw.toLowerCase().replace(/[\s_]+/g, '-').replace(/\.(mp3|wav|ogg)$/, '');
  if ((names as readonly string[]).includes(norm)) return { name: norm as T, exact: false };
  const squashed = norm.replace(/-/g, '');
  for (const n of names) if (n.replace(/-/g, '') === squashed) return { name: n, exact: false };
  if (aliases[norm]) return { name: aliases[norm], exact: false };
  if (aliases[squashed]) return { name: aliases[squashed], exact: false };
  for (const [k, v] of Object.entries(aliases)) if (norm.includes(k)) return { name: v, exact: false };
  for (const n of names) if (norm.includes(n) || (norm.length >= 4 && n.includes(norm))) return { name: n, exact: false };
  let best: T | null = null;
  let bestD = Infinity;
  for (const n of names) {
    const d = editDistance(norm, n);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  if (best && bestD <= Math.max(1, Math.floor(best.length / 3))) return { name: best, exact: false };
  return null;
}
