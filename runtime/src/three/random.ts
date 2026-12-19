/**
 * Seeded randomness for procedural generation. Uses the core's CV.rng when present (same
 * generator as the rest of the piece) and a local mulberry32 otherwise. Noise is a private
 * seeded 2D simplex so terrains never disturb the shared CV.noise permutation.
 */
import type { Kernel } from '../kernel';
import { hashString } from './util';

export interface Random {
  next(): number;
  float(min: number, max: number): number;
  int(min: number, max: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Approximately normal (mean 0, sd 1). */
  gauss(): number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic random source for `seed` (number or string). */
export function makeRandom(k: Kernel | null, seed: number | string): Random {
  const numeric = typeof seed === 'number' && Number.isFinite(seed) ? seed : hashString(String(seed));
  let next: () => number;
  const coreRng = k?.cv && typeof k.cv.rng === 'function' ? safeCoreRng(k, numeric) : null;
  if (coreRng) next = coreRng;
  else next = mulberry32(numeric);
  const r: Random = {
    next,
    float: (min, max) => min + (max - min) * next(),
    int: (min, max) => Math.floor(min + (max - min + 1) * next()),
    chance: (p) => next() < p,
    pick: (items) => items[Math.min(items.length - 1, Math.floor(next() * items.length))],
    gauss: () => {
      // Irwin–Hall approximation: cheap, bounded, deterministic.
      let s = 0;
      for (let i = 0; i < 4; i++) s += next();
      return (s - 2) * 1.7320508;
    },
  };
  return r;
}

function safeCoreRng(k: Kernel, seed: number): (() => number) | null {
  try {
    const rng = k.cv.rng(seed);
    if (rng && typeof rng.next === 'function') {
      const v = rng.next();
      if (typeof v === 'number' && v >= 0 && v < 1) return () => rng.next();
    }
  } catch {
    /* fall back to the local generator */
  }
  return null;
}

// ───────────────────────────── Seeded 2D simplex noise ─────────────────────────────

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];

export interface Noise2 {
  /** Simplex noise in [-1, 1]. */
  simplex(x: number, y: number): number;
  /** Fractal sum normalised to about [-1, 1]. */
  fbm(x: number, y: number, octaves?: number, lacunarity?: number, gain?: number): number;
  /** Ridged multifractal in [0, 1] (sharp crests). */
  ridged(x: number, y: number, octaves?: number): number;
}

export function makeNoise(rand: Random): Noise2 {
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand.next() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const simplex = (xin: number, yin: number): number => {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const g = (perm[ii + perm[jj]] & 7) * 2;
      t0 *= t0;
      n += t0 * t0 * (GRAD[g] * x0 + GRAD[g + 1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const g = (perm[ii + i1 + perm[jj + j1]] & 7) * 2;
      t1 *= t1;
      n += t1 * t1 * (GRAD[g] * x1 + GRAD[g + 1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const g = (perm[ii + 1 + perm[jj + 1]] & 7) * 2;
      t2 *= t2;
      n += t2 * t2 * (GRAD[g] * x2 + GRAD[g + 1] * y2);
    }
    return 70 * n;
  };

  return {
    simplex,
    fbm(x, y, octaves = 5, lacunarity = 2, gain = 0.5) {
      let sum = 0;
      let amp = 1;
      let norm = 0;
      let f = 1;
      for (let o = 0; o < octaves; o++) {
        sum += amp * simplex(x * f + o * 17.31, y * f - o * 9.73);
        norm += amp;
        amp *= gain;
        f *= lacunarity;
      }
      return sum / norm;
    },
    ridged(x, y, octaves = 5) {
      let sum = 0;
      let amp = 0.5;
      let f = 1;
      let prev = 1;
      let norm = 0;
      for (let o = 0; o < octaves; o++) {
        let n = 1 - Math.abs(simplex(x * f + o * 13.1, y * f + o * 7.7));
        n *= n;
        sum += n * amp * prev;
        norm += amp;
        prev = n;
        amp *= 0.5;
        f *= 2;
      }
      return sum / norm;
    },
  };
}
