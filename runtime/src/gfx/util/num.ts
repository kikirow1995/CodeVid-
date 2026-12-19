/** Small numeric helpers shared by the gfx module (no allocations). */

export const TAU = Math.PI * 2;

/** `v` when it is a finite number, else `def`. */
export function num(v: unknown, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-9));
  return t * t * (3 - 2 * t);
}

/** [min,max] tuple from loose input (number, [a,b], {min,max}); falls back to def. */
export function range(v: unknown, def: [number, number]): [number, number] {
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v];
  if (Array.isArray(v) && v.length) {
    const a = num(v[0], def[0]);
    const b = num(v.length > 1 ? v[1] : v[0], a);
    return [a, b];
  }
  return [def[0], def[1]];
}

/** Uniform scale of a 2D transform (sqrt of |det|); used to keep shadows in design units. */
export function matrixScale(m: { a: number; b: number; c: number; d: number }): number {
  const s = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  return s > 0 && Number.isFinite(s) ? s : 1;
}
