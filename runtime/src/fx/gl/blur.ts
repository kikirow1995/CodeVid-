/**
 * Gaussian blur helper: downsample (alias-free box halving) until sigma ≤ 2.5 texels, then a
 * separable 9-fetch linear-sampled gaussian at that resolution. Cost is bounded regardless of
 * radius; the result is upsampled for free by bilinear filtering where it is read.
 */
import { DOWN_FS, GAUSS_FS } from './glsl';
import type { GLRenderer } from './renderer';
import type { Target, Tex } from './targets';

const W = new Float32Array(5);
const O = new Float32Array(5);
const G = new Float32Array(9);

/** Fill W/O with linear-sampled gaussian weights for `sigma` (texels). */
function gaussWeights(sigma: number): void {
  const s2 = 2 * sigma * sigma;
  let total = 0;
  for (let i = 0; i < 9; i++) {
    G[i] = Math.exp(-(i * i) / s2);
    total += i === 0 ? G[i] : 2 * G[i];
  }
  W[0] = G[0] / total;
  O[0] = 0;
  for (let k = 1; k < 5; k++) {
    const a = 2 * k - 1;
    const b = 2 * k;
    const w = G[a] + G[b];
    W[k] = w / total;
    O[k] = w > 1e-8 ? (a * G[a] + b * G[b]) / w : a;
  }
}

/** Halve `input` `levels` times. Returns a pooled target (caller releases) or null on failure. */
export function downsample(r: GLRenderer, input: Tex, levels: number): Target | null {
  const prog = r.program('down', DOWN_FS);
  if (!prog) return null;
  let cur: Tex = input;
  let owned: Target | null = null;
  for (let i = 0; i < levels; i++) {
    const t = r.temp(Math.max(1, Math.ceil(cur.w / 2)), Math.max(1, Math.ceil(cur.h / 2)));
    if (!t) break;
    r.simple(prog, cur, t);
    if (owned) r.release(owned);
    owned = t;
    cur = t;
  }
  return owned;
}

/**
 * Blur `input` by `radiusPx` (pixels of `input`; ≈ 2σ). Returns a pooled target, possibly at
 * reduced resolution (caller releases), or null when the radius is too small to matter.
 */
export function blur(r: GLRenderer, input: Tex, radiusPx: number, maxDownLevels = 4): Target | null {
  const sigma = radiusPx / 2;
  if (!(sigma >= 0.35)) return null;
  const prog = r.program('gauss', GAUSS_FS);
  if (!prog) return null;
  let levels = 0;
  while (sigma / (1 << levels) > 2.5 && levels < maxDownLevels && Math.min(input.w, input.h) >> (levels + 1) >= 4) levels++;
  const small = levels > 0 ? downsample(r, input, levels) : null;
  const src: Tex = small ?? input;
  const s = sigma / (small ? input.w / small.w : 1);
  gaussWeights(Math.max(0.35, s));
  const a = r.temp(src.w, src.h);
  const b = r.temp(src.w, src.h);
  if (!a || !b) {
    r.release(a);
    r.release(b);
    r.release(small);
    return null;
  }
  r.begin(prog, a);
  r.bind(prog, 'uSrc', src, 0);
  prog.f2('uDir', 1 / src.w, 0);
  prog.f1v('uW', W);
  prog.f1v('uO', O);
  r.draw();
  r.release(small);
  r.begin(prog, b);
  r.bind(prog, 'uSrc', a, 0);
  prog.f2('uDir', 0, 1 / src.h);
  prog.f1v('uW', W);
  prog.f1v('uO', O);
  r.draw();
  r.release(a);
  return b;
}
