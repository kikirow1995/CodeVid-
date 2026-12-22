/**
 * Easing: the 31 named eases, springs, steps and a CSS-exact cubic-bezier solver, plus a tolerant
 * name parser so GSAP ('power2.out', 'back.out(2)'), easings.net ('easeInOutCubic'), CSS
 * ('ease-in-out', 'cubic-bezier(…)', 'steps(4)') and Tween.js ('Quadratic.InOut') spellings all work.
 */
import type { Ease, EaseApi, EaseFn, EaseName } from '../api';
import { isNum, type WarnFn } from './util';

const PI = Math.PI;
const C1 = 1.70158;
const C2 = C1 * 1.525;
const C3 = C1 + 1;
const C4 = (2 * PI) / 3;
const C5 = (2 * PI) / 4.5;

function outBounce(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

export const EASES: Record<EaseName, EaseFn> = {
  linear: (x) => x,
  inQuad: (x) => x * x,
  outQuad: (x) => 1 - (1 - x) * (1 - x),
  inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
  inCubic: (x) => x * x * x,
  outCubic: (x) => 1 - Math.pow(1 - x, 3),
  inOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  inQuart: (x) => x * x * x * x,
  outQuart: (x) => 1 - Math.pow(1 - x, 4),
  inOutQuart: (x) => (x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2),
  inQuint: (x) => x * x * x * x * x,
  outQuint: (x) => 1 - Math.pow(1 - x, 5),
  inOutQuint: (x) => (x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2),
  inSine: (x) => 1 - Math.cos((x * PI) / 2),
  outSine: (x) => Math.sin((x * PI) / 2),
  inOutSine: (x) => -(Math.cos(PI * x) - 1) / 2,
  inExpo: (x) => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10)),
  outExpo: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  inOutExpo: (x) =>
    x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2,
  inCirc: (x) => 1 - Math.sqrt(1 - Math.pow(Math.min(1, x), 2)),
  outCirc: (x) => Math.sqrt(1 - Math.pow(Math.max(0, x) - 1, 2)),
  inOutCirc: (x) =>
    x < 0.5 ? (1 - Math.sqrt(1 - Math.pow(2 * x, 2))) / 2 : (Math.sqrt(1 - Math.pow(-2 * x + 2, 2)) + 1) / 2,
  inBack: (x) => C3 * x * x * x - C1 * x * x,
  outBack: (x) => 1 + C3 * Math.pow(x - 1, 3) + C1 * Math.pow(x - 1, 2),
  inOutBack: (x) =>
    x < 0.5
      ? (Math.pow(2 * x, 2) * ((C2 + 1) * 2 * x - C2)) / 2
      : (Math.pow(2 * x - 2, 2) * ((C2 + 1) * (x * 2 - 2) + C2) + 2) / 2,
  inElastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * C4)),
  outElastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * C4) + 1),
  inOutElastic: (x) =>
    x <= 0
      ? 0
      : x >= 1
        ? 1
        : x < 0.5
          ? -(Math.pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * C5)) / 2
          : (Math.pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * C5)) / 2 + 1,
  inBounce: (x) => 1 - outBounce(1 - x),
  outBounce,
  inOutBounce: (x) => (x < 0.5 ? (1 - outBounce(1 - 2 * x)) / 2 : (1 + outBounce(2 * x - 1)) / 2),
};

export const EASE_NAMES = Object.keys(EASES) as EaseName[];

/** CSS cubic-bezier(x1, y1, x2, y2) — the same Newton/bisection solver browsers use. */
export function bezier(x1: number, y1: number, x2: number, y2: number): EaseFn {
  x1 = Math.min(1, Math.max(0, isNum(x1) ? x1 : 0));
  x2 = Math.min(1, Math.max(0, isNum(x2) ? x2 : 1));
  y1 = isNum(y1) ? y1 : 0;
  y2 = isNum(y2) ? y2 : 1;
  if (x1 === y1 && x2 === y2) return EASES.linear;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  const solveX = (x: number): number => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-7) return t;
      const d = slopeX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 40 && lo < hi; i++) {
      const v = sampleX(t);
      if (Math.abs(v - x) < 1e-7) return t;
      if (x > v) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };
  return (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solveX(x)));
}

/** steps(n): n equal jumps; 'start' jumps at the beginning of each interval (CSS jump-start). */
export function steps(n: number, position: 'start' | 'end' = 'end'): EaseFn {
  const k = Math.max(1, Math.round(isNum(n) ? n : 1));
  return position === 'start'
    ? (x) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.min(1, Math.ceil(x * k) / k))
    : (x) => (x >= 1 ? 1 : x <= 0 ? 0 : Math.floor(x * k) / k);
}

/**
 * Damped spring (unit mass) mapped onto [0,1]: t = 1 is the moment the motion settles within
 * 0.1 %, and the residual is blended out so the ease ends exactly at 1.
 */
export function spring(stiffness = 100, damping = 10): EaseFn {
  const k = isNum(stiffness) && stiffness > 0 ? stiffness : 100;
  const c = isNum(damping) && damping >= 0 ? damping : 10;
  const w0 = Math.sqrt(k);
  const zeta = c / (2 * w0);
  let x: (t: number) => number;
  let decay: number;
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const a = zeta * w0;
    x = (t) => 1 - Math.exp(-a * t) * (Math.cos(wd * t) + (a / wd) * Math.sin(wd * t));
    decay = a;
  } else if (zeta === 1) {
    x = (t) => 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    decay = w0 * 0.6;
  } else {
    const s = w0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -zeta * w0 + s;
    const r2 = -zeta * w0 - s;
    x = (t) => 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
    decay = -r1;
  }
  const settle = Math.min(60, Math.log(1000) / Math.max(1e-3, decay));
  const end = x(settle);
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return x(t * settle) + (1 - end) * t;
  };
}

function backWith(overshoot: number, dir: 'in' | 'out' | 'inout'): EaseFn {
  const s = overshoot;
  const s2 = s * 1.525;
  if (dir === 'in') return (x) => (s + 1) * x * x * x - s * x * x;
  if (dir === 'out') return (x) => 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
  return (x) =>
    x < 0.5
      ? (Math.pow(2 * x, 2) * ((s2 + 1) * 2 * x - s2)) / 2
      : (Math.pow(2 * x - 2, 2) * ((s2 + 1) * (x * 2 - 2) + s2) + 2) / 2;
}

function elasticWith(amplitude: number, period: number, dir: 'in' | 'out' | 'inout'): EaseFn {
  const a = Math.max(1, amplitude);
  const p = Math.max(0.05, period);
  const s = (p / (2 * PI)) * Math.asin(1 / a);
  const out: EaseFn = (x) =>
    x <= 0 ? 0 : x >= 1 ? 1 : a * Math.pow(2, -10 * x) * Math.sin(((x - s) * (2 * PI)) / p) + 1;
  if (dir === 'out') return out;
  if (dir === 'in') return (x) => 1 - out(1 - x);
  return (x) => (x < 0.5 ? (1 - out(1 - 2 * x)) / 2 : (1 + out(2 * x - 1)) / 2);
}

const FAMILY: Record<string, string> = {
  power0: 'linear',
  none: 'linear',
  linear: 'linear',
  power1: 'Quad',
  quad: 'Quad',
  quadratic: 'Quad',
  power2: 'Cubic',
  cubic: 'Cubic',
  power3: 'Quart',
  quart: 'Quart',
  quartic: 'Quart',
  power4: 'Quint',
  quint: 'Quint',
  quintic: 'Quint',
  strong: 'Quint',
  sine: 'Sine',
  sinusoidal: 'Sine',
  expo: 'Expo',
  exponential: 'Expo',
  circ: 'Circ',
  circular: 'Circ',
  back: 'Back',
  elastic: 'Elastic',
  bounce: 'Bounce',
};

const CSS_EASES: Record<string, () => EaseFn> = {
  ease: () => bezier(0.25, 0.1, 0.25, 1),
  'ease-in': () => bezier(0.42, 0, 1, 1),
  'ease-out': () => bezier(0, 0, 0.58, 1),
  'ease-in-out': () => bezier(0.42, 0, 0.58, 1),
  'step-start': () => steps(1, 'start'),
  'step-end': () => steps(1, 'end'),
};

/** Framer/CSS-style generic names without a family. */
const GENERIC: Record<string, string> = { easein: 'ease-in', easeout: 'ease-out', easeinout: 'ease-in-out' };

/** Lowercase canonical names without separators → canonical ('inoutcubic' → 'inOutCubic'). */
const LOOSE = new Map<string, EaseName>(EASE_NAMES.map((n) => [n.toLowerCase(), n]));

const parsedCache = new Map<string, EaseFn | null>();

function nums(argStr: string | undefined): number[] {
  if (!argStr) return [];
  return argStr
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

/** Parse any supported ease spelling; null when unknown. */
export function parseEase(name: string): EaseFn | null {
  const hit = parsedCache.get(name);
  if (hit !== undefined) return hit;
  const fn = parseUncached(name.trim());
  if (parsedCache.size > 500) parsedCache.clear();
  parsedCache.set(name, fn);
  return fn;
}

function parseUncached(raw: string): EaseFn | null {
  if ((EASES as Record<string, EaseFn>)[raw]) return (EASES as Record<string, EaseFn>)[raw];
  const s = raw.toLowerCase();
  if (CSS_EASES[s]) return CSS_EASES[s]();
  let m = /^cubic-bezier\(([^)]*)\)$/.exec(s);
  if (m) {
    const n = nums(m[1]);
    return n.length === 4 ? bezier(n[0], n[1], n[2], n[3]) : null;
  }
  m = /^steps\(\s*(\d+)\s*(?:,\s*([a-z-]+)\s*)?\)$/.exec(s);
  if (m) return steps(Number(m[1]), m[2] && /start/.test(m[2]) ? 'start' : 'end');
  m = /^spring(?:\(([^)]*)\))?$/.exec(s);
  if (m) {
    const n = nums(m[1]);
    return spring(n[0], n[1]);
  }
  // GSAP / Phaser / Tween.js: family[.dir][(params)] — e.g. power2.out, back.inOut(1.7), Quadratic.InOut, Sine.easeIn
  m = /^([a-z]+[0-4]?)(?:\.(?:ease)?(in|out|inout|in-out|in_out))?(?:\(([^)]*)\))?$/.exec(s);
  if (m && FAMILY[m[1]]) {
    const fam = FAMILY[m[1]];
    if (fam === 'linear') return EASES.linear;
    const dir = (m[2] || 'out').replace(/[-_]/g, '') as 'in' | 'out' | 'inout';
    const params = nums(m[3]);
    if (fam === 'Back' && params.length) return backWith(params[0], dir);
    if (fam === 'Elastic' && params.length) return elasticWith(params[0], params[1] ?? 0.3, dir);
    const key = (dir === 'in' ? 'in' : dir === 'out' ? 'out' : 'inOut') + fam;
    return (EASES as Record<string, EaseFn>)[key] ?? null;
  }
  // easings.net / kebab / snake: easeInOutCubic, ease-in-out-cubic, in_out_cubic, OutCubic
  let loose = s.replace(/[-_\s.]/g, '');
  const generic = GENERIC[loose];
  if (generic) return CSS_EASES[generic]();
  if (loose.startsWith('ease') && loose.length > 4) loose = loose.slice(4);
  const canon = LOOSE.get(loose);
  if (canon) return EASES[canon];
  // family-first spellings: cubicInOut, quadout
  m = /^([a-z]+?)(inout|in|out)$/.exec(loose);
  if (m && FAMILY[m[1]] && FAMILY[m[1]] !== 'linear') {
    const key = (m[2] === 'in' ? 'in' : m[2] === 'out' ? 'out' : 'inOut') + FAMILY[m[1]];
    return (EASES as Record<string, EaseFn>)[key] ?? null;
  }
  return null;
}

/** Resolve an Ease (name or function) to a function; unknown names warn once and use `fallback`. */
export function resolveEase(e: Ease | undefined | null, fallback: EaseFn, warn?: WarnFn): EaseFn {
  if (typeof e === 'function') return e;
  if (typeof e === 'string' && e) {
    const fn = parseEase(e);
    if (fn) return fn;
    warn?.(`ease:${e}`, `CV.ease: unknown ease "${e}" — using the default. Names: ${EASE_NAMES.join(', ')}`);
    return fallback;
  }
  if (e != null) warn?.(`ease-type:${typeof e}`, `CV.ease: ease must be a name or a function (got ${typeof e})`);
  return fallback;
}

/** Build the CV.ease namespace. `defaultEase` is consulted on every get(undefined). */
export function createEaseApi(defaultEase: () => EaseFn, warn: WarnFn): EaseApi {
  const api: Record<string, unknown> = { ...EASES };
  // The names most other libraries use: CV.ease.easeOutBack(t).
  for (const name of EASE_NAMES) if (name !== 'linear') api[`ease${name[0].toUpperCase()}${name.slice(1)}`] = EASES[name];
  api.get = (e: Ease | undefined) => (e === undefined || e === null ? defaultEase() : resolveEase(e, defaultEase(), warn));
  api.spring = spring;
  api.steps = (n: number) => steps(n);
  api.bezier = bezier;
  api.names = EASE_NAMES.slice();
  return Object.freeze(api) as unknown as EaseApi;
}
