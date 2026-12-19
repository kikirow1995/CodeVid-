/**
 * CV.color — CSS color parsing (every syntax; exotic ones normalized through a 1×1 canvas),
 * perceptual mixing in OKLab, OKLCH lightness/chroma edits with gamut mapping, ramps and palettes.
 * RGBA convention: r/g/b 0–255, a 0–1.
 */
import type { Color, ColorApi, PaletteName, RGBA, Rng } from '../api';
import { NAMED_COLORS, PALETTES } from './color-data';
import { clamp, isNum, type WarnFn } from './util';

/** Premultiplied OKLab + alpha: [L·a, a·a, b·a, alpha]. */
export type LabA = Float64Array;

export interface ColorInternal extends ColorApi {
  /** Cached parse result — shared, do not mutate. Null when the input is not a color. */
  tryParse(c: unknown): Readonly<RGBA> | null;
  /** Premultiplied OKLab of a color (for fast tween interpolation). */
  toLab(c: Readonly<RGBA>): LabA;
  /** Interpolate two premultiplied OKLab colors to a CSS string. */
  lerpLab(a: LabA, b: LabA, t: number): string;
}

// ───────────────────────────── color science ─────────────────────────────

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** sRGB bytes → OKLab, written to out[0..2]. */
function rgbToOklab(r: number, g: number, b: number, out: Float64Array | number[]): void {
  const lr = toLinear(r / 255);
  const lg = toLinear(g / 255);
  const lb = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** OKLab → sRGB bytes (unclamped, may be out of gamut), written to out[0..2]. */
function oklabToRgb(L: number, A: number, B: number, out: Float64Array | number[]): void {
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  out[0] = toGamma(lr) * 255;
  out[1] = toGamma(lg) * 255;
  out[2] = toGamma(lb) * 255;
}

const tmp3 = new Float64Array(3);

function inGamut(L: number, A: number, B: number): boolean {
  oklabToRgb(L, A, B, tmp3);
  return tmp3[0] >= -0.5 && tmp3[0] <= 255.5 && tmp3[1] >= -0.5 && tmp3[1] <= 255.5 && tmp3[2] >= -0.5 && tmp3[2] <= 255.5;
}

/** OKLCH → sRGB with chroma reduced (hue and lightness kept) until it fits the sRGB gamut. */
function oklchToRgbMapped(L: number, C: number, H: number, alpha: number): RGBA {
  L = clamp(L, 0, 1);
  C = Math.max(0, C);
  const cos = Math.cos(H);
  const sin = Math.sin(H);
  if (!inGamut(L, C * cos, C * sin)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(L, mid * cos, mid * sin)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  oklabToRgb(L, C * cos, C * sin, tmp3);
  return { r: clamp(tmp3[0], 0, 255), g: clamp(tmp3[1], 0, 255), b: clamp(tmp3[2], 0, 255), a: alpha };
}

function hslToRgb(h: number, s: number, l: number, a: number): RGBA {
  h = (((h % 360) + 360) % 360) / 360;
  s = clamp(s, 0, 1);
  l = clamp(l, 0, 1);
  const k = (n: number) => (n + h * 12) % 12;
  const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255, a };
}

const hex2 = (v: number): string => {
  const n = Math.round(clamp(v, 0, 255));
  return (n < 16 ? '0' : '') + n.toString(16);
};

export function cssOf(c: Readonly<RGBA>): string {
  const a = isNum(c.a) ? clamp(c.a, 0, 1) : 1;
  if (a >= 1) return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b);
  return `rgba(${Math.round(clamp(c.r, 0, 255))}, ${Math.round(clamp(c.g, 0, 255))}, ${Math.round(clamp(c.b, 0, 255))}, ${Math.round(a * 1000) / 1000})`;
}

// ───────────────────────────── parsing ─────────────────────────────

function parseHue(tok: string): number {
  const m = /^(-?[\d.]+(?:e-?\d+)?)(deg|rad|grad|turn)?$/.exec(tok);
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  switch (m[2]) {
    case 'rad':
      return (v * 180) / Math.PI;
    case 'grad':
      return v * 0.9;
    case 'turn':
      return v * 360;
    default:
      return v;
  }
}

/** A component: "50%" → 0.5·pctScale, "none" → 0, plain numbers as-is. */
function comp(tok: string | undefined, pctScale: number): number {
  if (tok === undefined) return NaN;
  if (tok === 'none') return 0;
  if (tok.endsWith('%')) return (parseFloat(tok) / 100) * pctScale;
  return parseFloat(tok);
}

function alphaComp(tok: string | undefined): number {
  if (tok === undefined) return 1;
  const v = comp(tok, 1);
  return isNum(v) ? clamp(v, 0, 1) : NaN;
}

function splitArgs(inner: string): string[] {
  return inner
    .trim()
    .split(/\s*[,/]\s*|\s+/)
    .filter(Boolean);
}

function parseHex(h: string): RGBA | null {
  if (!/^[0-9a-f]+$/.test(h)) return null;
  if (h.length === 3 || h.length === 4) {
    const v = h.split('').map((c) => parseInt(c + c, 16));
    return { r: v[0], g: v[1], b: v[2], a: h.length === 4 ? v[3] / 255 : 1 };
  }
  if (h.length === 6 || h.length === 8) {
    const n = parseInt(h.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  return null;
}

function parseString(raw: string): RGBA | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s[0] === '#') return parseHex(s.slice(1));
  const named = NAMED_COLORS.get(s);
  if (named !== undefined) return { r: (named >> 16) & 255, g: (named >> 8) & 255, b: named & 255, a: 1 };
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const fm = /^([a-z]+)\((.*)\)$/.exec(s);
  if (fm) {
    const args = splitArgs(fm[2]);
    switch (fm[1]) {
      case 'rgb':
      case 'rgba': {
        const r = comp(args[0], 255);
        const g = comp(args[1], 255);
        const b = comp(args[2], 255);
        const a = alphaComp(args[3]);
        if ([r, g, b, a].every(isNum)) return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a };
        return null;
      }
      case 'hsl':
      case 'hsla': {
        const h = args[0] === 'none' ? 0 : parseHue(args[0] ?? '');
        const sat = comp(args[1], 100) / 100;
        const lig = comp(args[2], 100) / 100;
        const a = alphaComp(args[3]);
        if ([h, sat, lig, a].every(isNum)) return hslToRgb(h, sat, lig, a);
        return null;
      }
      case 'oklch': {
        const L = comp(args[0], 1);
        const C = comp(args[1], 0.4);
        const H = args[2] === 'none' ? 0 : parseHue(args[2] ?? '');
        const a = alphaComp(args[3]);
        if ([L, C, H, a].every(isNum)) return oklchToRgbMapped(L, C, (H * Math.PI) / 180, a);
        return null;
      }
      case 'oklab': {
        const L = comp(args[0], 1);
        const A = comp(args[1], 0.4);
        const B = comp(args[2], 0.4);
        const a = alphaComp(args[3]);
        if ([L, A, B, a].every(isNum)) return oklchToRgbMapped(L, Math.hypot(A, B), Math.atan2(B, A), a);
        return null;
      }
      default:
        return null;
    }
  }
  // Bare hex without '#' (a frequent slip): only the unambiguous 6/8-digit forms.
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return parseHex(s);
  return null;
}

let probeCtx: CanvasRenderingContext2D | null | undefined;

/** Let the browser parse anything else (lab(), lch(), hwb(), color(display-p3 …)). */
function parseWithCanvas(s: string): RGBA | null {
  if (probeCtx === undefined) {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      probeCtx = c.getContext('2d', { willReadFrequently: true });
    } catch {
      probeCtx = null;
    }
  }
  const ctx = probeCtx;
  if (!ctx) return null;
  try {
    ctx.fillStyle = '#010203';
    ctx.fillStyle = s;
    if (ctx.fillStyle === '#010203') return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  } catch {
    return null;
  }
}

// ───────────────────────────── API ─────────────────────────────

export function createColorApi(opts: { random: () => Rng; warn: WarnFn }): ColorInternal {
  const cache = new Map<string, Readonly<RGBA> | null>();
  const BLACK: Readonly<RGBA> = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });

  function tryParse(c: unknown): Readonly<RGBA> | null {
    if (typeof c === 'string') {
      let hit = cache.get(c);
      if (hit !== undefined) return hit;
      const parsed = parseString(c) ?? parseWithCanvas(c);
      hit = parsed ? Object.freeze(parsed) : null;
      if (cache.size > 2048) cache.clear();
      cache.set(c, hit);
      return hit;
    }
    if (typeof c === 'number' && Number.isFinite(c)) {
      const n = Math.max(0, Math.floor(c)) & 0xffffff;
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    }
    if (c && typeof c === 'object') {
      const o = c as Partial<RGBA> & { [k: number]: unknown };
      if (isNum(o.r) && isNum(o.g) && isNum(o.b)) {
        return { r: clamp(o.r, 0, 255), g: clamp(o.g, 0, 255), b: clamp(o.b, 0, 255), a: isNum(o.a) ? clamp(o.a, 0, 1) : 1 };
      }
      if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every(isNum)) {
        const [r, g, b, a] = c as number[];
        return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: isNum(a) ? clamp(a, 0, 1) : 1 };
      }
    }
    return null;
  }

  function parseOrWarn(c: unknown, where: string): Readonly<RGBA> {
    const p = tryParse(c);
    if (p) return p;
    const shown = typeof c === 'string' ? `"${c}"` : String(c);
    opts.warn(`color:${shown}`, `CV.color.${where}: ${shown} is not a CSS color — using black`);
    return BLACK;
  }

  function toLab(c: Readonly<RGBA>): LabA {
    const out = new Float64Array(4);
    rgbToOklab(c.r, c.g, c.b, out);
    const a = isNum(c.a) ? c.a : 1;
    out[0] *= a;
    out[1] *= a;
    out[2] *= a;
    out[3] = a;
    return out;
  }

  function lerpLab(a: LabA, b: LabA, t: number): string {
    const alpha = a[3] + (b[3] - a[3]) * t;
    if (alpha <= 1e-6) return 'rgba(0, 0, 0, 0)';
    const L = (a[0] + (b[0] - a[0]) * t) / alpha;
    const A = (a[1] + (b[1] - a[1]) * t) / alpha;
    const B = (a[2] + (b[2] - a[2]) * t) / alpha;
    oklabToRgb(L, A, B, tmp3);
    return cssOf({ r: tmp3[0], g: tmp3[1], b: tmp3[2], a: alpha });
  }

  function mix(a: Color, b: Color, t: number, space: 'rgb' | 'oklab' = 'oklab'): string {
    const A = parseOrWarn(a, 'mix');
    const B = parseOrWarn(b, 'mix');
    const k = isNum(t) ? clamp(t, 0, 1) : 0.5;
    if (space === 'rgb') {
      const alpha = A.a + (B.a - A.a) * k;
      if (alpha <= 1e-6) return 'rgba(0, 0, 0, 0)';
      const ch = (x: number, y: number) => (x * A.a + (y * B.a - x * A.a) * k) / alpha;
      return cssOf({ r: ch(A.r, B.r), g: ch(A.g, B.g), b: ch(A.b, B.b), a: alpha });
    }
    return lerpLab(toLab(A), toLab(B), k);
  }

  /** Apply an OKLCH edit and gamut-map the result. */
  function editLch(c: Color, where: string, edit: (lch: { L: number; C: number; H: number }) => void): string {
    const p = parseOrWarn(c, where);
    const lab = [0, 0, 0];
    rgbToOklab(p.r, p.g, p.b, lab);
    const lch = { L: lab[0], C: Math.hypot(lab[1], lab[2]), H: Math.atan2(lab[2], lab[1]) };
    edit(lch);
    return cssOf(oklchToRgbMapped(lch.L, lch.C, lch.H, p.a));
  }

  const amt = (v: number, def: number) => (isNum(v) ? v : def);

  function ramp(stops: Color[]): (t: number) => string {
    const list = Array.isArray(stops) && stops.length ? stops : ['#000', '#fff'];
    const labs = list.map((s) => toLab(parseOrWarn(s, 'ramp')));
    const n = labs.length;
    const STEPS = 256;
    const memo: (string | undefined)[] = new Array(STEPS + 1);
    return (t: number) => {
      const idx = Math.round((isNum(t) ? clamp(t, 0, 1) : 0) * STEPS);
      let s = memo[idx];
      if (s === undefined) {
        if (n === 1) s = lerpLab(labs[0], labs[0], 0);
        else {
          const x = (idx / STEPS) * (n - 1);
          const i = Math.min(n - 2, Math.floor(x));
          s = lerpLab(labs[i], labs[i + 1], x - i);
        }
        memo[idx] = s;
      }
      return s;
    };
  }

  const palettes = Object.freeze(
    Object.fromEntries(Object.entries(PALETTES).map(([k, v]) => [k, Object.freeze(v.slice())])),
  ) as unknown as Record<PaletteName, string[]>;
  const paletteKeys = new Map(Object.keys(PALETTES).map((k) => [k.toLowerCase(), k as PaletteName]));

  const api: ColorInternal = {
    parse: (c: Color) => ({ ...parseOrWarn(c, 'parse') }),
    css: (c: RGBA) => cssOf(parseOrWarn(c, 'css')),
    mix,
    lighten: (c, amount) => editLch(c, 'lighten', (l) => (l.L += amt(amount, 0.1))),
    darken: (c, amount) => editLch(c, 'darken', (l) => (l.L -= amt(amount, 0.1))),
    saturate: (c, amount) => editLch(c, 'saturate', (l) => (l.C *= Math.max(0, 1 + amt(amount, 0.2)))),
    alpha: (c, a) => cssOf({ ...parseOrWarn(c, 'alpha'), a: isNum(a) ? clamp(a, 0, 1) : 1 }),
    hsl: (h, s, l, a = 1) => {
      const frac = isNum(s) && isNum(l) && s <= 1 && l <= 1;
      const sat = isNum(s) ? (frac ? s : s / 100) : 0.7;
      const lig = isNum(l) ? (frac ? l : l / 100) : 0.5;
      return cssOf(hslToRgb(isNum(h) ? h : 0, sat, lig, isNum(a) ? clamp(a, 0, 1) : 1));
    },
    ramp,
    palette: (name: PaletteName) => {
      const key = typeof name === 'string' ? paletteKeys.get(name.toLowerCase()) : undefined;
      if (!key) {
        opts.warn(`palette:${String(name)}`, `CV.color.palette: unknown palette "${String(name)}" — using "sunset". Names: ${Object.keys(PALETTES).join(', ')}`);
        return PALETTES.sunset.slice();
      }
      return PALETTES[key].slice();
    },
    palettes,
    random: (rng?: Rng) => {
      const r = rng && typeof rng.next === 'function' ? rng : opts.random();
      const L = 0.66 + r.next() * 0.16;
      const C = 0.11 + r.next() * 0.08;
      const H = r.next() * Math.PI * 2;
      return cssOf(oklchToRgbMapped(L, C, H, 1));
    },
    tryParse,
    toLab,
    lerpLab,
  };
  return api;
}
