/**
 * Transition painter (k.services.transition): paints progress p∈[0,1] from `from` to `to`
 * onto a 2D context (identity transform, buffer px). Pure: the same inputs give the same
 * picture, so scene composers can scrub and export transitions frame-exactly.
 *
 * Direction convention: the name says where things MOVE — wipeLeft's edge travels to the
 * left, slideLeft pushes both pictures to the left (new one enters from the right).
 *
 * `timing` tells live players (fx.transition) when the scene switch may happen:
 *   'start' — both pictures are visible during the transition (switch immediately);
 *   'mid'   — only `from` is visible before p = 0.5 and only `to` after (switch at the midpoint).
 */
import type { TransitionName } from '../../api';
import { hash1 } from '../gl/passes/util';
import { Scratch, sourceSize, type Buf, type Size } from './scratch';

type Img = CanvasImageSource;
type Paint = (c: CanvasRenderingContext2D, p: number, from: Img, to: Img, w: number, h: number) => void;

export interface TransitionDef {
  timing: 'start' | 'mid';
  paint: Paint;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const inOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const inOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2;
const inCubic = (x: number) => x * x * x;
const outCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const scratch = new Scratch();

function full(c: CanvasRenderingContext2D, img: Img, w: number, h: number): void {
  c.drawImage(img, 0, 0, w, h);
}

function cover(c: CanvasRenderingContext2D, color: string, alpha: number, w: number, h: number): void {
  if (alpha <= 0.001) return;
  c.save();
  c.globalAlpha = Math.min(1, alpha);
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  c.restore();
}

/** Draw img scaled/rotated about the frame center. */
function drawAbout(c: CanvasRenderingContext2D, img: Img, w: number, h: number, scale: number, angle = 0, alpha = 1): void {
  if (alpha <= 0.001) return;
  c.save();
  c.globalAlpha = alpha;
  c.translate(w / 2, h / 2);
  if (angle) c.rotate(angle);
  c.scale(scale, scale);
  c.drawImage(img, -w / 2, -h / 2, w, h);
  c.restore();
}

/** Copy `img` into scratch slot, ready to be masked with destination-in. */
function masked(slot: number, img: Img, w: number, h: number): Buf | null {
  const b = scratch.get(slot, w, h);
  if (!b) return null;
  b.ctx.globalCompositeOperation = 'copy';
  b.ctx.drawImage(img, 0, 0, w, h);
  b.ctx.globalCompositeOperation = 'destination-in';
  return b;
}

// ─────────────────────────────── wipes ───────────────────────────────

function wipe(dir: 'left' | 'right' | 'up' | 'down'): Paint {
  return (c, p, from, to, w, h) => {
    const e = inOutCubic(p);
    full(c, from, w, h);
    if (e <= 0) return;
    if (e >= 1) return full(c, to, w, h);
    const horiz = dir === 'left' || dir === 'right';
    const dim = horiz ? w : h;
    const f = dim * 0.09;
    const b = masked(0, to, w, h);
    if (!b) return full(c, e < 0.5 ? from : to, w, h);
    // `to` is revealed behind an edge moving in `dir`; the gradient runs transparent → opaque.
    const forward = dir === 'right' || dir === 'down';
    const pos = forward ? -f / 2 + e * (dim + f) : dim + f / 2 - e * (dim + f);
    const a = forward ? pos + f / 2 : pos - f / 2;
    const z = forward ? pos - f / 2 : pos + f / 2;
    const g = horiz ? b.ctx.createLinearGradient(a, 0, z, 0) : b.ctx.createLinearGradient(0, a, 0, z);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    b.ctx.fillStyle = g;
    b.ctx.fillRect(0, 0, w, h);
    c.drawImage(b.canvas, 0, 0);
  };
}

// ─────────────────────────────── iris ───────────────────────────────

function iris(c: CanvasRenderingContext2D, under: Img, over: Img, radius: number, w: number, h: number): void {
  full(c, under, w, h);
  if (radius <= 0.5) return;
  const R = Math.hypot(w, h) / 2;
  if (radius >= R + 2) return full(c, over, w, h);
  const b = masked(0, over, w, h);
  if (!b) return;
  const f = Math.max(1.5, R * 0.018);
  const g = b.ctx.createRadialGradient(w / 2, h / 2, Math.max(0, radius - f), w / 2, h / 2, radius);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  b.ctx.fillStyle = g;
  b.ctx.fillRect(0, 0, w, h);
  // soft shadow just outside the opening gives the iris depth (fades out as the hole closes)
  const sh = c.createRadialGradient(w / 2, h / 2, radius * 0.98, w / 2, h / 2, radius + R * 0.08);
  sh.addColorStop(0, 'rgba(0,0,0,0.35)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  c.save();
  c.globalAlpha = Math.min(1, radius / (R * 0.15));
  c.fillStyle = sh;
  c.fillRect(0, 0, w, h);
  c.restore();
  c.drawImage(b.canvas, 0, 0);
}

// ─────────────────────────────── zooms / slides / spin (motion blurred) ───────────────────────────────

/** Radial zoom blur of img at `scale` into scratch slot 1 (opaque running average). */
function zoomBlurred(img: Img, w: number, h: number, scale: number, spread: number): Buf | null {
  const b = scratch.get(1, w, h);
  if (!b) return null;
  const n = spread > 0.004 ? 4 : 1;
  for (let i = 0; i < n; i++) drawAbout(b.ctx, img, w, h, scale * (1 + (spread * i) / Math.max(1, n - 1)), 0, 1 / (i + 1));
  return b;
}

const zoomIn: Paint = (c, p, from, to, w, h) => {
  drawAbout(c, to, w, h, 1 + 0.2 * (1 - outCubic(p)));
  const a = 1 - smooth(0.3, 0.85, p);
  if (a <= 0.001) return;
  const e = inCubic(p);
  const b = zoomBlurred(from, w, h, 1 + 2.2 * e, 0.12 * Math.min(1, p * 2.5));
  if (!b) return;
  c.save();
  c.globalAlpha = a;
  c.drawImage(b.canvas, 0, 0);
  c.restore();
};

const zoomOut: Paint = (c, p, from, to, w, h) => {
  const t = zoomBlurred(to, w, h, 1 + 0.6 * (1 - outCubic(p)), 0.08 * (1 - p));
  if (t) c.drawImage(t.canvas, 0, 0);
  else full(c, to, w, h);
  const a = 1 - smooth(0.2, 0.8, p);
  drawAbout(c, from, w, h, 1 - 0.7 * inCubic(p), 0, a);
};

function slide(dir: 1 | -1): Paint {
  return (c, p, from, to, w, h) => {
    const e = inOutCubic(p);
    const b = scratch.get(1, w, h);
    const dst = b ? b.ctx : c;
    const dx = -dir * e * w;
    dst.drawImage(from, dx, 0, w, h);
    dst.drawImage(to, dx + dir * w, 0, w, h);
    if (!b) return;
    // directional motion blur proportional to the push speed
    const speed = (inOutCubic(Math.min(1, p + 0.01)) - inOutCubic(Math.max(0, p - 0.01))) / 0.02;
    const blurPx = speed * w * 0.008;
    c.drawImage(b.canvas, 0, 0);
    if (blurPx < 0.75) return;
    c.save();
    // offsets ±b, ±b/2 averaged with equal weights (running average over the unshifted copy)
    for (let i = 0; i < 4; i++) {
      c.globalAlpha = 1 / (i + 2);
      c.drawImage(b.canvas, (i & 1 ? -blurPx : blurPx) * (i < 2 ? 1 : 0.5), 0);
    }
    c.restore();
  };
}

const spin: Paint = (c, p, from, to, w, h) => {
  const first = p < 0.5;
  const q = first ? inCubic(p * 2) : 1 - outCubic((p - 0.5) * 2);
  const img = first ? from : to;
  const angle = (first ? 1 : -1) * q * Math.PI * 0.5;
  // Zoom in as it turns, never less than what keeps the rotated frame covering the canvas.
  const cs = Math.abs(Math.cos(angle));
  const sn = Math.abs(Math.sin(angle));
  const fit = Math.max(cs + (sn * h) / w, (sn * w) / h + cs) * 1.03;
  const scale = Math.max(1 + q * 1.4, fit);
  const b = scratch.get(1, w, h);
  const dst = b ? b.ctx : c;
  dst.fillStyle = '#000';
  dst.fillRect(0, 0, w, h);
  const blur = Math.sin(Math.PI * p) * 0.09;
  const n = blur > 0.01 ? 5 : 1;
  for (let i = 0; i < n; i++) {
    const off = n > 1 ? (i / (n - 1) - 0.5) * blur * (first ? 1 : -1) : 0;
    drawAbout(dst, img, w, h, scale, angle + off, 1 / (i + 1));
  }
  if (b) c.drawImage(b.canvas, 0, 0);
};

// ─────────────────────────────── glitch ───────────────────────────────

const fromSize: Size = { w: 0, h: 0 };
const toSize: Size = { w: 0, h: 0 };

/** Deterministic random for slice i, field k of a glitch bucket. */
function gr(bucket: number, i: number, k: number): number {
  return hash1(bucket * 977 + i * 31 + k);
}

const glitch: Paint = (c, p, from, to, w, h) => {
  const g = Math.sin(Math.PI * p);
  const bucket = Math.floor(p * 24);
  const base = p < 0.5 ? from : to;
  const m = scratch.get(0, w, h);
  if (!m) return full(c, base, w, h);
  m.ctx.globalCompositeOperation = 'copy';
  m.ctx.drawImage(base, 0, 0, w, h);
  m.ctx.globalCompositeOperation = 'source-over';
  sourceSize(from, w, h, fromSize);
  sourceSize(to, w, h, toSize);
  const slices = 6 + Math.floor(g * 16);
  for (let i = 0; i < slices; i++) {
    const sy = gr(bucket, i, 1) * h;
    const r2 = gr(bucket, i, 2);
    const sh = (0.015 + 0.1 * r2 * r2) * h;
    const useTo = gr(bucket, i, 3) < p;
    const size = useTo ? toSize : fromSize;
    const ky = size.h / h;
    const kx = size.w / w;
    const dx = (gr(bucket, i, 4) - 0.5) * 0.3 * w * g;
    m.ctx.drawImage(useTo ? to : from, 0, sy * ky, w * kx, sh * ky, dx, sy, w, sh);
    if (gr(bucket, i, 5) < 0.25 * g) {
      m.ctx.fillStyle = gr(bucket, i, 6) < 0.5 ? 'rgba(255,0,170,0.55)' : 'rgba(0,255,230,0.5)';
      m.ctx.fillRect(gr(bucket, i, 7) * w, sy, (0.05 + 0.3 * gr(bucket, i, 8)) * w, Math.max(2, sh * 0.25));
    }
  }
  const split = g * 0.018 * w;
  if (split < 0.75) return c.drawImage(m.canvas, 0, 0);
  const ch = scratch.get(2, w, h);
  if (!ch) return c.drawImage(m.canvas, 0, 0);
  c.save();
  // green stays put, red and blue are re-added shifted
  c.drawImage(m.canvas, 0, 0);
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = '#00ff00';
  c.fillRect(0, 0, w, h);
  c.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 2; k++) {
    ch.ctx.globalCompositeOperation = 'copy';
    ch.ctx.drawImage(m.canvas, 0, 0);
    ch.ctx.globalCompositeOperation = 'multiply';
    ch.ctx.fillStyle = k === 0 ? '#ff0000' : '#0000ff';
    ch.ctx.fillRect(0, 0, w, h);
    c.drawImage(ch.canvas, k === 0 ? split : -split, 0);
  }
  c.restore();
};

// ─────────────────────────────── dissolve ───────────────────────────────

const MASK_W = 192;
let dissolveField: { w: number; h: number; values: Float32Array; image: ImageData | null; canvas: HTMLCanvasElement | null } | null = null;

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const at = (i: number, j: number) => hash1((i * 73856093) ^ (j * 19349663) ^ seed);
  const a = at(xi, yi);
  const b = at(xi + 1, yi);
  const c2 = at(xi, yi + 1);
  const d = at(xi + 1, yi + 1);
  return a + (b - a) * u + (c2 - a) * v + (a - b - c2 + d) * u * v;
}

/** Seeded organic noise, rank-normalized so the revealed area grows linearly with p. */
function dissolveMask(aspect: number) {
  const mh = Math.max(8, Math.round(MASK_W / Math.max(0.2, Math.min(5, aspect))));
  if (dissolveField && dissolveField.h === mh) return dissolveField;
  const n = MASK_W * mh;
  const values = new Float32Array(n);
  for (let y = 0; y < mh; y++)
    for (let x = 0; x < MASK_W; x++) {
      let v = 0;
      let amp = 0.55;
      let f = 0.045;
      for (let o = 0; o < 4; o++) {
        v += amp * valueNoise(x * f, y * f, 1337 + o * 101);
        amp *= 0.5;
        f *= 2.1;
      }
      values[y * MASK_W + x] = v + hash1(y * MASK_W + x + 99991) * 0.12;
    }
  const order = Array.from(values.keys()).sort((a, b) => values[a] - values[b]);
  for (let i = 0; i < n; i++) values[order[i]] = i / (n - 1);
  let canvas: HTMLCanvasElement | null = null;
  let image: ImageData | null = null;
  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = MASK_W;
    canvas.height = mh;
    image = canvas.getContext('2d')?.createImageData(MASK_W, mh) ?? null;
  }
  dissolveField = { w: MASK_W, h: mh, values, image, canvas };
  return dissolveField;
}

const dissolve: Paint = (c, p, from, to, w, h) => {
  full(c, from, w, h);
  const e = inOutSine(p);
  if (e <= 0) return;
  if (e >= 1) return full(c, to, w, h);
  const field = dissolveMask(w / h);
  const mctx = field.canvas?.getContext('2d');
  const b = mctx && field.image ? masked(0, to, w, h) : null;
  if (!b || !mctx || !field.image) {
    c.save();
    c.globalAlpha = e;
    full(c, to, w, h);
    c.restore();
    return;
  }
  const band = 0.07;
  const thr = -band + e * (1 + 2 * band);
  const data = field.image.data;
  const vals = field.values;
  for (let i = 0; i < vals.length; i++) {
    data[i * 4 + 3] = Math.round(255 * clamp01((thr - vals[i]) / band + 0.5));
  }
  mctx.putImageData(field.image, 0, 0);
  b.ctx.imageSmoothingEnabled = true;
  b.ctx.drawImage(field.canvas!, 0, 0, w, h);
  c.drawImage(b.canvas, 0, 0);
};

// ─────────────────────────────── blinds / pixelate ───────────────────────────────

const blinds: Paint = (c, p, from, to, w, h) => {
  full(c, from, w, h);
  const n = 9;
  const slat = h / n;
  const stagger = 0.55;
  c.save();
  c.beginPath();
  let any = false;
  for (let i = 0; i < n; i++) {
    const local = clamp01(p * (1 + stagger) - (i / (n - 1)) * stagger);
    const hh = slat * inOutCubic(local);
    if (hh <= 0.25) continue;
    any = true;
    c.rect(0, i * slat + (slat - hh) / 2, w, Math.min(slat + 0.5, hh + 0.5));
  }
  if (any) {
    c.clip();
    full(c, to, w, h);
  }
  c.restore();
};

const pixelate: Paint = (c, p, from, to, w, h) => {
  const q = p < 0.5 ? p * 2 : (1 - p) * 2;
  const img = p < 0.5 ? from : to;
  const block = 1 + (Math.max(w, h) / 20 - 1) * inCubic(q);
  if (block < 1.5) return full(c, img, w, h);
  const sw = Math.max(1, Math.ceil(w / block));
  const sh = Math.max(1, Math.ceil(h / block));
  const b = scratch.get(3, sw, sh);
  if (!b) return full(c, img, w, h);
  b.ctx.drawImage(img, 0, 0, sw, sh);
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(b.canvas, 0, 0, sw, sh, 0, 0, sw * block, sh * block);
  c.restore();
};

// ─────────────────────────────── table ───────────────────────────────

export const TRANSITIONS: Record<TransitionName, TransitionDef> = {
  cut: { timing: 'mid', paint: (c, p, from, to, w, h) => full(c, p < 0.5 ? from : to, w, h) },
  fade: {
    timing: 'mid',
    paint: (c, p, from, to, w, h) => {
      full(c, p < 0.5 ? from : to, w, h);
      cover(c, '#000', p < 0.5 ? inOutSine(p * 2) : 1 - inOutSine((p - 0.5) * 2), w, h);
    },
  },
  fadeWhite: {
    timing: 'mid',
    paint: (c, p, from, to, w, h) => {
      full(c, p < 0.5 ? from : to, w, h);
      cover(c, '#fff', p < 0.5 ? inOutSine(p * 2) : 1 - inOutSine((p - 0.5) * 2), w, h);
    },
  },
  crossfade: {
    timing: 'start',
    paint: (c, p, from, to, w, h) => {
      full(c, from, w, h);
      const a = inOutSine(p);
      if (a <= 0) return;
      c.save();
      c.globalAlpha = a;
      full(c, to, w, h);
      c.restore();
    },
  },
  wipeLeft: { timing: 'start', paint: wipe('left') },
  wipeRight: { timing: 'start', paint: wipe('right') },
  wipeUp: { timing: 'start', paint: wipe('up') },
  wipeDown: { timing: 'start', paint: wipe('down') },
  circleIn: {
    timing: 'start',
    paint: (c, p, from, to, w, h) => iris(c, from, to, inOutCubic(p) * (Math.hypot(w, h) / 2 + 4), w, h),
  },
  circleOut: {
    timing: 'start',
    paint: (c, p, from, to, w, h) => iris(c, to, from, (1 - inOutCubic(p)) * (Math.hypot(w, h) / 2 + 4), w, h),
  },
  zoomIn: { timing: 'start', paint: zoomIn },
  zoomOut: { timing: 'start', paint: zoomOut },
  slideLeft: { timing: 'start', paint: slide(1) },
  slideRight: { timing: 'start', paint: slide(-1) },
  glitch: { timing: 'start', paint: glitch },
  dissolve: { timing: 'start', paint: dissolve },
  blinds: { timing: 'start', paint: blinds },
  pixelate: { timing: 'mid', paint: pixelate },
  flash: {
    timing: 'mid',
    paint: (c, p, from, to, w, h) => {
      full(c, p < 0.5 ? from : to, w, h);
      cover(c, '#fff', p < 0.5 ? Math.pow(p * 2, 2.5) : Math.pow(1 - (p - 0.5) * 2, 1.6), w, h);
    },
  },
  spin: { timing: 'mid', paint: spin },
};

export const TRANSITION_NAMES = Object.keys(TRANSITIONS) as TransitionName[];

export function resolveTransition(name: unknown): TransitionName | undefined {
  if (typeof name !== 'string') return undefined;
  if (name in TRANSITIONS) return name as TransitionName;
  const key = name.trim().toLowerCase().replace(/[\s_-]/g, '');
  const hit = TRANSITION_NAMES.find((n) => n.toLowerCase() === key);
  if (hit) return hit;
  const aliases: Record<string, TransitionName> = {
    fadeblack: 'fade',
    fadetoblack: 'fade',
    dip: 'fade',
    dipwhite: 'fadeWhite',
    fadetowhite: 'fadeWhite',
    whitefade: 'fadeWhite',
    cross: 'crossfade',
    mix: 'crossfade',
    dissolvecross: 'crossfade',
    wipe: 'wipeLeft',
    slide: 'slideLeft',
    push: 'slideLeft',
    pushleft: 'slideLeft',
    pushright: 'slideRight',
    iris: 'circleIn',
    irisin: 'circleIn',
    irisout: 'circleOut',
    circle: 'circleIn',
    zoom: 'zoomIn',
    rotate: 'spin',
    pixel: 'pixelate',
    pixels: 'pixelate',
    none: 'cut',
    hardcut: 'cut',
  };
  return aliases[key];
}

/** Paint a transition frame. Never throws; unknown names fall back to crossfade (reported via onUnknown). */
export function paintTransition(
  ctx: CanvasRenderingContext2D,
  name: TransitionName,
  p: number,
  from: Img,
  to: Img,
  width: number,
  height: number,
  onUnknown?: (name: unknown) => void,
): void {
  const resolved = resolveTransition(name);
  if (!resolved) onUnknown?.(name);
  const def = TRANSITIONS[resolved ?? 'crossfade'];
  const w = Number.isFinite(width) && width > 0 ? width : ctx.canvas.width;
  const h = Number.isFinite(height) && height > 0 ? height : ctx.canvas.height;
  const t = Number.isFinite(p) ? clamp01(p) : 0;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  try {
    def.paint(ctx, t, from, to, w, h);
  } catch {
    // A broken source (e.g. a detached video) must not kill the frame: fall back to a plain cut.
    try {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(t < 0.5 ? from : to, 0, 0, w, h);
    } catch {
      /* nothing drawable */
    }
  }
  ctx.restore();
}
