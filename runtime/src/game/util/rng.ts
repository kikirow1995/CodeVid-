/**
 * Small seeded PRNG + hashing used by generators, AI, sprites and the input simulator.
 * Kept local (instead of k.cv.rng) so these pieces are pure, testable without a kernel and
 * never disturb the project's shared RNG stream.
 */

/** 32-bit string/number hash (FNV-1a over the UTF-16 code units). */
export function hashSeed(seed: unknown): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    // Mix integers and fractions alike so nearby seeds diverge.
    let h = Math.floor(seed * 2654435761) ^ Math.floor(seed);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return (h ^ (h >>> 16)) >>> 0;
  }
  const s = String(seed ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic hash of integer coordinates → [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Deterministic hash of one integer → [0, 1). */
export function hash1(x: number, seed = 0): number {
  return hash2(x, 0x9e37, seed);
}

/** mulberry32 stream with the convenience methods the module needs. */
export class Rand {
  private s: number;
  readonly seed: number;
  constructor(seed: unknown) {
    this.seed = hashSeed(seed);
    this.s = this.seed || 0x6d2b79f5;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  float(min = 0, max = 1): number {
    return min + (max - min) * this.next();
  }
  /** Inclusive integer range. */
  int(min: number, max: number): number {
    if (max < min) [min, max] = [max, min];
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)] as T;
  }
  sign(): 1 | -1 {
    return this.next() < 0.5 ? -1 : 1;
  }
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = items[i] as T;
      items[i] = items[j] as T;
      items[j] = tmp;
    }
    return items;
  }
}
