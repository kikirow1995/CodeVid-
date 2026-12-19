/** CV.math — scalar helpers, 2D vectors and curves. Pure and allocation-light. */
import type { MathApi, Vec2 } from '../api';

const TAU = Math.PI * 2;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function clamp(v: number, min = 0, max = 1): number {
  if (min > max) {
    const s = min;
    min = max;
    max = s;
  }
  return v < min ? min : v > max ? max : v;
}

function map(v: number, inMin: number, inMax: number, outMin: number, outMax: number, doClamp = false): number {
  const d = inMax - inMin;
  let t = d === 0 ? 0 : (v - inMin) / d;
  if (doClamp) t = t < 0 ? 0 : t > 1 ? 1 : t;
  return outMin + (outMax - outMin) * t;
}

const norm = (v: number, min: number, max: number): number => (max === min ? 0 : (v - min) / (max - min));

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp(e1 === e0 ? (x < e0 ? 0 : 1) : (x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

const fract = (x: number): number => x - Math.floor(x);

function mod(a: number, n: number): number {
  if (n === 0) return 0;
  return ((a % n) + n) % n;
}

function wrap(v: number, min: number, max: number): number {
  const r = max - min;
  return r === 0 ? min : min + mod(v - min, r);
}

function pingpong(t: number, length: number): number {
  if (length <= 0) return 0;
  const m = mod(t, length * 2);
  return length - Math.abs(m - length);
}

/** Exponential smoothing toward b that behaves the same at any frame rate. */
const damp = (a: number, b: number, lambda: number, dt: number): number => lerp(a, b, 1 - Math.exp(-lambda * dt));

function approach(v: number, target: number, step: number): number {
  const s = Math.abs(step);
  return v < target ? Math.min(v + s, target) : Math.max(v - s, target);
}

const vec2 = {
  add: (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y }),
  sub: (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y }),
  scale: (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s }),
  len: (a: Vec2): number => Math.hypot(a.x, a.y),
  norm: (a: Vec2): Vec2 => {
    const l = Math.hypot(a.x, a.y);
    return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
  },
  dot: (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y,
  rotate: (a: Vec2, rad: number): Vec2 => {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
  },
  lerp: (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }),
  fromAngle: (rad: number, len = 1): Vec2 => ({ x: Math.cos(rad) * len, y: Math.sin(rad) * len }),
};

/** Centripetal-free (uniform) Catmull-Rom through all points; t∈[0,1] spans the whole curve. */
function spline(points: Vec2[], t: number): Vec2 {
  const n = points ? points.length : 0;
  if (n === 0) return { x: 0, y: 0 };
  if (n === 1) return { x: points[0].x, y: points[0].y };
  const tt = clamp(t, 0, 1) * (n - 1);
  const i = Math.min(n - 2, Math.floor(tt));
  const u = tt - i;
  const p0 = points[Math.max(0, i - 1)];
  const p1 = points[i];
  const p2 = points[i + 1];
  const p3 = points[Math.min(n - 1, i + 2)];
  const u2 = u * u;
  const u3 = u2 * u;
  const cr = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
  return { x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y) };
}

function bezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

export const math: MathApi = Object.freeze({
  TAU,
  lerp,
  clamp,
  map,
  norm,
  smoothstep,
  fract,
  mod,
  wrap,
  pingpong,
  damp,
  approach,
  dist: (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x2 - x1, y2 - y1),
  angle: (x1: number, y1: number, x2: number, y2: number) => Math.atan2(y2 - y1, x2 - x1),
  rad: (deg: number) => (deg * Math.PI) / 180,
  deg: (rad: number) => (rad * 180) / Math.PI,
  vec2: Object.freeze(vec2),
  spline,
  bezier,
});
