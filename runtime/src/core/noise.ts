/**
 * CV.noise — seeded simplex noise (2D/3D, after Stefan Gustavson) plus fbm, ridged multifractal,
 * curl (divergence-free flow) and worley (cellular) noise. No allocations except curl2's result
 * (pass `out` to reuse a vector).
 */
import type { NoiseApi, Vec2 } from '../api';
import { SeededRng, seedToNumber } from './rng';

const GRAD3 = new Float64Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

export interface NoiseInternal extends NoiseApi {
  curl2(x: number, y: number, eps?: number, out?: Vec2): Vec2;
}

export function createNoise(initialSeed: number): NoiseInternal {
  const perm = new Uint8Array(512);
  const permMod12 = new Uint8Array(512);
  // A point (x, y, z) in and its noise out. JavaScript engines wrap every fraction that is passed to
  // or returned from a large function in an object; per particle and frame that is a lot of garbage.
  const io = new Float64Array(4);
  let cellSeed = 0;

  function seed(n: number): void {
    const s = seedToNumber(n);
    const rng = new SeededRng(s ^ 0x5eed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = rng.int(0, i);
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) {
      perm[i] = p[i & 255];
      permMod12[i] = perm[i] % 12;
    }
    cellSeed = rng.u32() | 0;
  }

  function simplex2(x: number, y: number): number {
    io[0] = x;
    io[1] = y;
    sample2();
    return io[3];
  }

  function sample2(): void {
    const xin = io[0];
    const yin = io[1];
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
      const g = permMod12[ii + perm[jj]] * 3;
      t0 *= t0;
      n += t0 * t0 * (GRAD3[g] * x0 + GRAD3[g + 1] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const g = permMod12[ii + i1 + perm[jj + j1]] * 3;
      t1 *= t1;
      n += t1 * t1 * (GRAD3[g] * x1 + GRAD3[g + 1] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const g = permMod12[ii + 1 + perm[jj + 1]] * 3;
      t2 *= t2;
      n += t2 * t2 * (GRAD3[g] * x2 + GRAD3[g + 1] * y2);
    }
    io[3] = 70 * n;
  }

  function simplex3(x: number, y: number, z: number): number {
    io[0] = x;
    io[1] = y;
    io[2] = z;
    sample3();
    return io[3];
  }

  function sample3(): void {
    const xin = io[0];
    const yin = io[1];
    const zin = io[2];
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const z0 = zin - (k - t);
    // Simplex corner offsets by coordinate rank (branchy but allocation-free).
    let i1 = 0, j1 = 0, k1 = 0, i2 = 0, j2 = 0, k2 = 0;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; i2 = 1; j2 = 1; }
      else if (x0 >= z0) { i1 = 1; i2 = 1; k2 = 1; }
      else { k1 = 1; i2 = 1; k2 = 1; }
    } else if (y0 < z0) { k1 = 1; j2 = 1; k2 = 1; }
    else if (x0 < z0) { j1 = 1; j2 = 1; k2 = 1; }
    else { j1 = 1; i2 = 1; j2 = 1; }
    const x1 = x0 - i1 + G3;
    const y1 = y0 - j1 + G3;
    const z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3;
    const y2 = y0 - j2 + 2 * G3;
    const z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3;
    const y3 = y0 - 1 + 3 * G3;
    const z3 = z0 - 1 + 3 * G3;
    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;
    let n = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) {
      const g = permMod12[ii + perm[jj + perm[kk]]] * 3;
      t0 *= t0;
      n += t0 * t0 * (GRAD3[g] * x0 + GRAD3[g + 1] * y0 + GRAD3[g + 2] * z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) {
      const g = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3;
      t1 *= t1;
      n += t1 * t1 * (GRAD3[g] * x1 + GRAD3[g + 1] * y1 + GRAD3[g + 2] * z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) {
      const g = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3;
      t2 *= t2;
      n += t2 * t2 * (GRAD3[g] * x2 + GRAD3[g + 1] * y2 + GRAD3[g + 2] * z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) {
      const g = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3;
      t3 *= t3;
      n += t3 * t3 * (GRAD3[g] * x3 + GRAD3[g + 1] * y3 + GRAD3[g + 2] * z3);
    }
    io[3] = 32 * n;
  }

  const octaveCount = (o: number | undefined) => Math.max(1, Math.min(12, Math.round(o ?? 4) || 4));

  function fbm2(x: number, y: number, octaves?: number, lacunarity = 2, gain = 0.5): number {
    const o = octaveCount(octaves);
    let sum = 0;
    let amp = 1;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < o; i++) {
      sum += amp * simplex2(x * freq + i * 17.13, y * freq - i * 9.71);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return norm > 0 ? sum / norm : 0;
  }

  function fbm3(x: number, y: number, z: number, octaves?: number, lacunarity = 2, gain = 0.5): number {
    const o = octaveCount(octaves);
    let sum = 0;
    let amp = 1;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < o; i++) {
      sum += amp * simplex3(x * freq + i * 17.13, y * freq - i * 9.71, z * freq + i * 3.33);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Ridged multifractal in [0,1]: sharp crests (mountain ridges, lightning, marble). */
  function ridged2(x: number, y: number, octaves?: number): number {
    const o = octaveCount(octaves);
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    let weight = 1;
    for (let i = 0; i < o; i++) {
      let s = 1 - Math.abs(simplex2(x * freq + i * 31.7, y * freq + i * 11.3));
      s *= s;
      s *= weight;
      weight = Math.min(1, Math.max(0, s * 2));
      sum += s * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return norm > 0 ? Math.min(1, sum / norm) : 0;
  }

  /** Curl of the simplex potential: a divergence-free vector (magnitude ≈ 0–3) for flow fields. */
  function curl2(x: number, y: number, eps = 1e-3, out?: Vec2): Vec2 {
    const e = eps > 0 ? eps : 1e-3;
    const dx = (simplex2(x + e, y) - simplex2(x - e, y)) / (2 * e);
    const dy = (simplex2(x, y + e) - simplex2(x, y - e)) / (2 * e);
    const v = out ?? { x: 0, y: 0 };
    v.x = dy;
    v.y = -dx;
    return v;
  }

  /** Distance to the nearest feature point (one jittered point per unit cell), clamped to [0,1]. */
  function worley2(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let best = 8;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = xi + ox;
        const cy = yi + oy;
        let h = (Math.imul(cx, 374761393) + Math.imul(cy, 668265263) + cellSeed) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        const fx = cx + (h & 0xffff) / 65536 - x;
        const fy = cy + ((h >>> 16) & 0xffff) / 65536 - y;
        const d = fx * fx + fy * fy;
        if (d < best) best = d;
      }
    }
    return Math.min(1, Math.sqrt(best));
  }

  seed(initialSeed);
  return { seed, simplex2, simplex3, fbm2, fbm3, ridged2, curl2, worley2 };
}
