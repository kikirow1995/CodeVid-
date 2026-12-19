/**
 * Tolerant readers for values coming from AI-written specs. Every reader returns a usable
 * value; callers decide whether a fallback deserves a warning.
 */

export type Warn = (key: string, message: string) => void;

/** Warn-once sink: the same key is reported a single time (bounded). */
export function createWarn(log: (msg: string) => void, prefix: string): Warn {
  const seen = new Set<string>();
  return (key, message) => {
    if (seen.has(key) || seen.size > 400) return;
    seen.add(key);
    log(`${prefix} ${message}`);
  };
}

export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Finite number (numeric strings like "2.5" or "3s" accepted) or undefined. */
export function toNum(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function num(v: unknown, fallback: number): number {
  const n = toNum(v);
  return n === undefined ? fallback : n;
}

export function numIn(v: unknown, fallback: number, min: number, max: number): number {
  const n = toNum(v);
  if (n === undefined) return fallback;
  return n < min ? min : n > max ? max : n;
}

export function str(v: unknown, fallback: string): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

export function clamp(v: number, min = 0, max = 1): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Case/separator-insensitive lookup of `v` among `options` ('lower-third' → 'lowerThird'). */
export function pick<T extends string>(v: unknown, options: readonly T[], aliases?: Record<string, T>): T | undefined {
  if (typeof v !== 'string') return undefined;
  const key = v.replace(/[\s_-]/g, '').toLowerCase();
  if (aliases && aliases[key]) return aliases[key];
  for (const o of options) if (o.toLowerCase() === key) return o;
  return undefined;
}

/** Call user code without letting it break the frame; report each callback's first failure. */
export function safeCall(report: (err: unknown) => void, reported: WeakSet<object>, fn: Function, self: unknown, args: unknown[]): unknown {
  try {
    return fn.apply(self, args);
  } catch (err) {
    if (!reported.has(fn)) {
      reported.add(fn);
      report(err);
    }
    return undefined;
  }
}
