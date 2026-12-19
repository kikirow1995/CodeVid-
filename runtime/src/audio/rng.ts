/**
 * Deterministic randomness for audio. Every random decision (note choice, droplet timing,
 * sfx variation, noise buffers) derives from a seed so live playback, headless checks and
 * offline export hear the same piece.
 */

/** 32-bit avalanche mix (murmur3 finalizer). */
export function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function toInt(v: number): number {
  if (!Number.isFinite(v)) return 0;
  // Keep fractional seeds distinct (0.5 vs 0.25) without overflowing.
  return Number.isInteger(v) ? v | 0 : Math.floor(v * 65536) | 0;
}

/** Hash any number of numbers into an unsigned 32-bit seed. */
export function hash32(...values: number[]): number {
  let h = 0x9e3779b9;
  for (let i = 0; i < values.length; i++) h = mix32(h ^ (toInt(values[i]) + Math.imul(i + 1, 0x7f4a7c15)));
  return h;
}

export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return mix32(h);
}

/** mulberry32 — tiny, fast, good enough for audio decisions. */
export class Prng {
  private s: number;
  constructor(seed: number) {
    this.s = toInt(seed) ^ 0x6d2b79f5;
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
  /** Inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }
  /** Pick by weights (non-negative). */
  weighted<T>(items: readonly T[], weights: readonly number[]): T {
    let total = 0;
    for (let i = 0; i < items.length; i++) total += Math.max(0, weights[i] ?? 0);
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= Math.max(0, weights[i] ?? 0);
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  sign(): 1 | -1 {
    return this.next() < 0.5 ? -1 : 1;
  }
  /** Approximately normal (sum of 3 uniforms), mean 0, sd ≈ 1. */
  gauss(): number {
    return (this.next() + this.next() + this.next() - 1.5) * 2;
  }
  /** Exponentially distributed interval with the given mean. */
  exp(mean: number): number {
    return -Math.log(1 - this.next() * 0.999999) * mean;
  }
}

/** Smooth 1D value noise in [-1, 1] (cosine-interpolated lattice). Pure function of (x, seed). */
export function valueNoise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = mix32(hash32(seed, i)) / 4294967295;
  const b = mix32(hash32(seed, i + 1)) / 4294967295;
  const u = (1 - Math.cos(f * Math.PI)) * 0.5;
  return (a + (b - a) * u) * 2 - 1;
}

/** Two-octave fractal value noise in roughly [-1, 1]. */
export function fbmNoise(x: number, seed: number): number {
  return valueNoise(x, seed) * 0.66 + valueNoise(x * 2.03 + 17.3, seed + 101) * 0.34;
}
