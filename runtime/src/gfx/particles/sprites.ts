import { pathRoundRect } from '../draw/geometry';
import { css, darken, lighten, sampleRamp, type Rgba } from '../util/color';
import { TAU } from '../util/num';
import { mulberry32 } from '../util/rng';

/**
 * Pre-rendered particle sprites. Each shape has a painter that draws it in one color; an emitter
 * gets a look-up table of sprites (16 steps along its color ramp, or one per palette color plus a
 * darker "back side" for fluttering shapes). Drawing a particle is then a single drawImage.
 * Sprites are cached globally by shape + colors, so many emitters share them.
 */

export type SpriteShape =
  | 'circle' | 'square' | 'line' | 'star' | 'spark' | 'triangle' | 'heart' | 'image'
  | 'dot' | 'glow' | 'sparkle' | 'leaf' | 'petal' | 'coin' | 'bubble' | 'puff' | 'shard' | 'ring';

export const SPRITE_SHAPES: readonly SpriteShape[] = [
  'circle', 'square', 'line', 'star', 'spark', 'triangle', 'heart', 'image',
  'dot', 'glow', 'sparkle', 'leaf', 'petal', 'coin', 'bubble', 'puff', 'shard', 'ring',
];

/** Sprite pixel size and aspect (w/h) per shape. Stretched shapes are drawn along velocity. */
export const SPRITE_INFO: Record<SpriteShape, { px: number; aspect: number; stretched?: boolean }> = {
  circle: { px: 64, aspect: 1 },
  dot: { px: 32, aspect: 1 },
  glow: { px: 64, aspect: 1 },
  square: { px: 32, aspect: 1 },
  triangle: { px: 48, aspect: 1 },
  star: { px: 64, aspect: 1 },
  sparkle: { px: 64, aspect: 1 },
  heart: { px: 64, aspect: 1 },
  leaf: { px: 64, aspect: 1 },
  petal: { px: 64, aspect: 1 },
  coin: { px: 64, aspect: 1 },
  bubble: { px: 64, aspect: 1 },
  puff: { px: 128, aspect: 1 },
  shard: { px: 48, aspect: 1 },
  ring: { px: 128, aspect: 1 },
  spark: { px: 64, aspect: 4, stretched: true },
  line: { px: 64, aspect: 8, stretched: true },
  image: { px: 64, aspect: 1 },
};

type Painter = (c: CanvasRenderingContext2D, s: number, col: Rgba, variant: number) => void;

const rgba = (c: Rgba, a = 1) => css(c, a);

function radial(c: CanvasRenderingContext2D, s: number, col: Rgba, stops: [number, number][]): void {
  const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (const [o, a] of stops) g.addColorStop(o, rgba(col, a));
  c.fillStyle = g;
  c.fillRect(0, 0, s, s);
}

const PAINTERS: Record<SpriteShape, Painter> = {
  circle: (c, s, col) =>
    radial(c, s, col, [
      [0, 1],
      [0.2, 0.9],
      [0.42, 0.62],
      [0.62, 0.3],
      [0.82, 0.08],
      [1, 0],
    ]),
  dot: (c, s, col) =>
    radial(c, s, col, [
      [0, 1],
      [0.45, 0.95],
      [0.7, 0.45],
      [1, 0],
    ]),
  glow: (c, s, col) => {
    radial(c, s, col, [
      [0, 0.85],
      [0.15, 0.55],
      [0.35, 0.22],
      [0.6, 0.07],
      [1, 0],
    ]);
    const core = lighten(col, 0.7);
    const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.12);
    g.addColorStop(0, rgba(core, 1));
    g.addColorStop(1, rgba(core, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
  },
  square: (c, s, col, variant) => {
    c.fillStyle = rgba(variant ? darken(col, 0.28) : col);
    const p = s * 0.06;
    c.beginPath();
    pathRoundRect(c, p, p, s - 2 * p, s - 2 * p, s * 0.08);
    c.fill();
    if (!variant) {
      c.fillStyle = 'rgba(255,255,255,0.18)';
      c.fillRect(p, p, s - 2 * p, (s - 2 * p) * 0.35);
    }
  },
  triangle: (c, s, col, variant) => {
    c.fillStyle = rgba(variant ? darken(col, 0.25) : col);
    c.beginPath();
    c.moveTo(s / 2, s * 0.08);
    c.lineTo(s * 0.94, s * 0.86);
    c.lineTo(s * 0.06, s * 0.86);
    c.closePath();
    c.fill();
  },
  star: (c, s, col) => {
    c.shadowColor = rgba(col, 0.9);
    c.shadowBlur = s * 0.12;
    c.fillStyle = rgba(lighten(col, 0.25));
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = (i % 2 ? 0.17 : 0.38) * s;
      c.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
    }
    c.closePath();
    c.fill();
  },
  sparkle: (c, s, col) => {
    radial(c, s, col, [
      [0, 0.75],
      [0.12, 0.35],
      [0.3, 0.08],
      [0.5, 0],
    ]);
    const hot = lighten(col, 0.65);
    c.fillStyle = rgba(hot);
    const m = s / 2;
    const ray = (len: number, wid: number) => {
      c.beginPath();
      c.moveTo(m, m - len);
      c.quadraticCurveTo(m + wid * 0.25, m - wid * 0.25, m + len, m);
      c.quadraticCurveTo(m + wid * 0.25, m + wid * 0.25, m, m + len);
      c.quadraticCurveTo(m - wid * 0.25, m + wid * 0.25, m - len, m);
      c.quadraticCurveTo(m - wid * 0.25, m - wid * 0.25, m, m - len);
      c.closePath();
      c.fill();
    };
    ray(s * 0.48, s * 0.22);
    c.globalAlpha = 0.55;
    c.translate(m, m);
    c.rotate(Math.PI / 4);
    c.translate(-m, -m);
    ray(s * 0.26, s * 0.14);
  },
  spark: (c, s, col) => {
    // drawn along +x: transparent tail on the left, hot head on the right
    const w = s;
    const h = s / 4;
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, rgba(col, 0));
    g.addColorStop(0.55, rgba(col, 0.55));
    g.addColorStop(0.9, rgba(lighten(col, 0.6), 1));
    g.addColorStop(1, rgba(lighten(col, 0.6), 0.6));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, h / 2);
    c.quadraticCurveTo(w * 0.7, h * 0.08, w * 0.94, h * 0.14);
    c.arc(w * 0.94, h / 2, h * 0.36, -Math.PI / 2, Math.PI / 2);
    c.quadraticCurveTo(w * 0.7, h * 0.92, 0, h / 2);
    c.fill();
  },
  line: (c, s, col) => {
    const w = s;
    const h = s / 8;
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, rgba(col, 0));
    g.addColorStop(0.6, rgba(col, 0.7));
    g.addColorStop(1, rgba(col, 1));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, h / 2);
    c.lineTo(w * 0.96, h * 0.12);
    c.arc(w * 0.96, h / 2, h * 0.38, -Math.PI / 2, Math.PI / 2);
    c.closePath();
    c.fill();
  },
  heart: (c, s, col) => {
    const m = s / 2;
    const path = () => {
      c.beginPath();
      c.moveTo(m, s * 0.84);
      c.bezierCurveTo(s * 0.12, s * 0.56, s * 0.02, s * 0.3, s * 0.24, s * 0.18);
      c.bezierCurveTo(s * 0.38, s * 0.1, m, s * 0.2, m, s * 0.3);
      c.bezierCurveTo(m, s * 0.2, s * 0.62, s * 0.1, s * 0.76, s * 0.18);
      c.bezierCurveTo(s * 0.98, s * 0.3, s * 0.88, s * 0.56, m, s * 0.84);
      c.closePath();
    };
    const g = c.createLinearGradient(0, s * 0.15, 0, s * 0.85);
    g.addColorStop(0, rgba(lighten(col, 0.25)));
    g.addColorStop(1, rgba(darken(col, 0.12)));
    c.fillStyle = g;
    path();
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.45)';
    c.beginPath();
    c.ellipse(s * 0.33, s * 0.3, s * 0.07, s * 0.045, -0.6, 0, TAU);
    c.fill();
  },
  leaf: (c, s, col, variant) => {
    const base = variant ? darken(col, 0.25) : col;
    const g = c.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, rgba(lighten(base, 0.18)));
    g.addColorStop(1, rgba(darken(base, 0.2)));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(s * 0.5, s * 0.04);
    c.bezierCurveTo(s * 0.86, s * 0.22, s * 0.86, s * 0.66, s * 0.5, s * 0.9);
    c.bezierCurveTo(s * 0.14, s * 0.66, s * 0.14, s * 0.22, s * 0.5, s * 0.04);
    c.fill();
    c.strokeStyle = rgba(darken(base, 0.35), 0.75);
    c.lineWidth = s * 0.025;
    c.beginPath();
    c.moveTo(s * 0.5, s * 0.1);
    c.lineTo(s * 0.5, s * 0.97);
    for (let i = 0; i < 3; i++) {
      const y = s * (0.28 + i * 0.17);
      c.moveTo(s * 0.5, y + s * 0.06);
      c.lineTo(s * 0.33, y - s * 0.02);
      c.moveTo(s * 0.5, y + s * 0.06);
      c.lineTo(s * 0.67, y - s * 0.02);
    }
    c.stroke();
  },
  petal: (c, s, col, variant) => {
    const base = variant ? darken(col, 0.12) : col;
    const g = c.createRadialGradient(s * 0.5, s * 0.85, 0, s * 0.5, s * 0.5, s * 0.55);
    g.addColorStop(0, rgba(lighten(base, 0.5)));
    g.addColorStop(1, rgba(base));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(s * 0.5, s * 0.94);
    c.bezierCurveTo(s * 0.1, s * 0.7, s * 0.12, s * 0.18, s * 0.38, s * 0.08);
    c.lineTo(s * 0.5, s * 0.2);
    c.lineTo(s * 0.62, s * 0.08);
    c.bezierCurveTo(s * 0.88, s * 0.18, s * 0.9, s * 0.7, s * 0.5, s * 0.94);
    c.fill();
  },
  coin: (c, s, _col, variant) => {
    const m = s / 2;
    const r = s * 0.46;
    const edge = variant ? '#b9831a' : '#c8901c';
    c.fillStyle = edge;
    c.beginPath();
    c.arc(m, m, r, 0, TAU);
    c.fill();
    const g = c.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, variant ? '#f0c24a' : '#fff1a6');
    g.addColorStop(0.5, variant ? '#e2aa2c' : '#ffd23f');
    g.addColorStop(1, variant ? '#b47c16' : '#e0a21f');
    c.fillStyle = g;
    c.beginPath();
    c.arc(m, m, r * 0.84, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(160,100,10,0.65)';
    c.lineWidth = s * 0.04;
    c.beginPath();
    c.arc(m, m, r * 0.6, 0, TAU);
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.beginPath();
    c.ellipse(m - r * 0.35, m - r * 0.38, r * 0.22, r * 0.12, -0.7, 0, TAU);
    c.fill();
  },
  bubble: (c, s, col) => {
    const m = s / 2;
    const g = c.createRadialGradient(m, m, s * 0.3, m, m, s * 0.48);
    g.addColorStop(0, rgba(col, 0.04));
    g.addColorStop(0.75, rgba(col, 0.28));
    g.addColorStop(0.93, rgba(lighten(col, 0.4), 0.85));
    g.addColorStop(1, rgba(col, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(m, m, s * 0.48, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath();
    c.ellipse(m - s * 0.15, m - s * 0.17, s * 0.09, s * 0.05, -0.75, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.4)';
    c.beginPath();
    c.arc(m + s * 0.2, m + s * 0.18, s * 0.03, 0, TAU);
    c.fill();
  },
  puff: (c, s, col, variant) => {
    // soft cloudy blob: a few overlapping soft circles placed by a seeded RNG
    const rnd = mulberry32(1337 + variant * 101);
    for (let i = 0; i < 9; i++) {
      const a = rnd() * TAU;
      const d = rnd() * s * 0.16;
      const r = s * (0.2 + rnd() * 0.16);
      const x = s / 2 + Math.cos(a) * d;
      const y = s / 2 + Math.sin(a) * d;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(col, 0.34));
      g.addColorStop(0.55, rgba(col, 0.2));
      g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
    }
  },
  shard: (c, s, col, variant) => {
    const rnd = mulberry32(7 + variant * 13);
    c.fillStyle = rgba(variant ? darken(col, 0.25) : col);
    c.beginPath();
    const n = 5 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd() * 0.5;
      const r = s * (0.28 + rnd() * 0.2);
      c.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
    }
    c.closePath();
    c.fill();
    c.strokeStyle = rgba(lighten(col, 0.25), 0.6);
    c.lineWidth = s * 0.03;
    c.stroke();
  },
  ring: (c, s, col) => {
    const m = s / 2;
    const g = c.createRadialGradient(m, m, s * 0.36, m, m, s * 0.5);
    g.addColorStop(0, rgba(col, 0));
    g.addColorStop(0.55, rgba(col, 0.9));
    g.addColorStop(1, rgba(col, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
  },
  image: () => undefined,
};

export interface SpriteSet {
  /** Sprites by LUT index (ramp: 16 steps; palette: colors × [front, back]). */
  sprites: HTMLCanvasElement[];
  /** Sprite aspect (w/h) and whether it is a velocity-stretched streak. */
  aspect: number;
  stretched: boolean;
  steps: number;
  palette: boolean;
}

const cache = new Map<string, SpriteSet>();
const RAMP_STEPS = 16;

/** Build (or fetch) the sprite table for a shape + colors. Returns null without a DOM canvas. */
export function spriteSet(shape: SpriteShape, colors: Rgba[], byParticle: boolean): SpriteSet | null {
  const key = `${shape}|${byParticle ? 'p' : 'r'}|${colors.map((c) => `${c.r | 0},${c.g | 0},${c.b | 0},${c.a.toFixed(2)}`).join(';')}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const info = SPRITE_INFO[shape] || SPRITE_INFO.circle;
  const painter = PAINTERS[shape] || PAINTERS.circle;
  const w = info.stretched ? info.px : info.px;
  const h = info.stretched ? Math.max(4, Math.round(info.px / info.aspect)) : info.px;
  const list: HTMLCanvasElement[] = [];
  const make = (col: Rgba, variant: number): HTMLCanvasElement | null => {
    try {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const c = cv.getContext('2d');
      if (!c) return null;
      painter(c, w, col, variant);
      return cv;
    } catch {
      return null;
    }
  };
  if (byParticle) {
    for (const col of colors) {
      const front = make(col, 0);
      const back = make(col, 1);
      if (!front || !back) return null;
      list.push(front, back);
    }
  } else {
    const steps = colors.length > 1 ? RAMP_STEPS : 1;
    for (let i = 0; i < steps; i++) {
      const col = steps === 1 ? colors[0] : sampleRamp(colors, i / (steps - 1));
      const s = make(col, 0);
      if (!s) return null;
      list.push(s);
    }
  }
  const set: SpriteSet = {
    sprites: list,
    aspect: info.stretched ? info.aspect : 1,
    stretched: !!info.stretched,
    steps: list.length,
    palette: byParticle,
  };
  if (cache.size > 96) cache.clear();
  cache.set(key, set);
  return set;
}
