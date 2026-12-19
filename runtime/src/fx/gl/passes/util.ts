/** CPU-side helpers shared by pass implementations. */

/** Deterministic integer hash → [0,1) (same frame time ⇒ same value on every run). */
export function hash1(n: number): number {
  let x = Math.floor(n) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  x = Math.imul(x ^ 0x9e3779b9, 0x27d4eb2d);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

export const DEG = Math.PI / 180;

/** Wrap clock time for shader use (keeps float precision; periodic effects use a long period). */
export function shaderTime(t: number): number {
  return t % 1000;
}

/** Index of the time slot of length 1/rate containing t (stable at exact boundaries). */
export function slot(t: number, rate: number): number {
  return Math.floor(t * rate + 1e-6);
}

/** Two deterministic noise-domain offsets for frame `n` (keeps hash inputs small). */
export function seedOffset(n: number, out: Float32Array): Float32Array {
  out[0] = hash1(n * 2 + 1) * 397;
  out[1] = hash1(n * 2 + 2) * 397;
  return out;
}
