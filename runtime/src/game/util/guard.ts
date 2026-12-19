/** Input validation helpers for values coming from AI-written project code. */

export type WarnFn = (key: string, message: string) => void;

/** Finite number or the default; optionally clamped. */
export function num(v: unknown, def: number, min = -Infinity, max = Infinity): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return def;
  return n < min ? min : n > max ? max : n;
}

/** Like num() but warns once (by key) when a value was given and had to be replaced. */
export function numW(warn: WarnFn, key: string, v: unknown, def: number, min = -Infinity, max = Infinity): number {
  if (v === undefined || v === null) return def;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) {
    warn(key, `${key}: expected a number, got ${describe(v)} — using ${def}`);
    return def;
  }
  if (n < min || n > max) {
    const c = n < min ? min : max;
    warn(key + ':range', `${key}: ${n} is out of range [${min}, ${max}] — clamped to ${c}`);
    return c;
  }
  return n;
}

export function bool(v: unknown, def: boolean): boolean {
  return typeof v === 'boolean' ? v : v === undefined || v === null ? def : !!v;
}

export function str(v: unknown, def: string): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? def : String(v);
}

export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v);
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'undefined') return String(v);
  return typeof v;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Frame-rate independent exponential approach (lambda per second). */
export function damp(a: number, b: number, lambda: number, dt: number): number {
  return b + (a - b) * Math.exp(-lambda * dt);
}

/** Move v toward target by at most step. */
export function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(v + step, target) : Math.max(v - step, target);
}
