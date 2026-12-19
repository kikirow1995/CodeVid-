/**
 * Minimal color math for procedural art (sprites, tiles, default entity looks).
 * Pure functions on CSS strings; unknown strings resolve through a canvas context in the
 * browser, else fall back (the caller supplies the fallback color).
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', gray: '#808080', grey: '#808080',
  cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', brown: '#a52a2a', gold: '#ffd700',
  silver: '#c0c0c0', navy: '#000080', teal: '#008080', maroon: '#800000', olive: '#808000', violet: '#ee82ee',
  indigo: '#4b0082', coral: '#ff7f50', salmon: '#fa8072', crimson: '#dc143c', tomato: '#ff6347', skyblue: '#87ceeb',
  turquoise: '#40e0d0', tan: '#d2b48c', beige: '#f5f5dc', khaki: '#f0e68c', orchid: '#da70d6', plum: '#dda0dd',
  hotpink: '#ff69b4', deeppink: '#ff1493', royalblue: '#4169e1', dodgerblue: '#1e90ff', steelblue: '#4682b4',
  forestgreen: '#228b22', seagreen: '#2e8b57', limegreen: '#32cd32', darkgreen: '#006400', chocolate: '#d2691e',
  sienna: '#a0522d', peru: '#cd853f', firebrick: '#b22222', darkred: '#8b0000', slategray: '#708090',
  lightgray: '#d3d3d3', darkgray: '#a9a9a9', whitesmoke: '#f5f5f5', ivory: '#fffff0', lavender: '#e6e6fa',
  mintcream: '#f5fffa', goldenrod: '#daa520', orangered: '#ff4500', darkorange: '#ff8c00', midnightblue: '#191970',
  rebeccapurple: '#663399', springgreen: '#00ff7f', chartreuse: '#7fff00', lightblue: '#add8e6', transparent: '#00000000',
};

const cache = new Map<string, Rgba | null>();
let probe: CanvasRenderingContext2D | null | undefined;

function probeCtx(): CanvasRenderingContext2D | null {
  if (probe !== undefined) return probe;
  try {
    probe = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  } catch {
    probe = null;
  }
  return probe;
}

function parseHex(h: string): Rgba | null {
  const s = h.slice(1);
  if (!/^[0-9a-f]+$/i.test(s)) return null;
  if (s.length === 3 || s.length === 4) {
    const v = s.split('').map((c) => parseInt(c + c, 16));
    return { r: v[0]!, g: v[1]!, b: v[2]!, a: s.length === 4 ? v[3]! / 255 : 1 };
  }
  if (s.length === 6 || s.length === 8) {
    const n = (i: number) => parseInt(s.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: s.length === 8 ? n(6) / 255 : 1 };
  }
  return null;
}

function parseFn(s: string): Rgba | null {
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(s);
  if (!m) return null;
  const parts = m[2]!.replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const val = (p: string, scale: number) => (p.endsWith('%') ? (parseFloat(p) / 100) * scale : parseFloat(p));
  const a = parts[3] !== undefined ? val(parts[3], 1) : 1;
  if (m[1]!.startsWith('rgb')) {
    const r = val(parts[0]!, 255), g = val(parts[1]!, 255), b = val(parts[2]!, 255);
    if (![r, g, b, a].every(Number.isFinite)) return null;
    return { r, g, b, a };
  }
  const h = parseFloat(parts[0]!), sat = parseFloat(parts[1]!) / 100, l = parseFloat(parts[2]!) / 100;
  if (![h, sat, l, a].every(Number.isFinite)) return null;
  return { ...hslToRgb(h, sat, l), a };
}

/** Parse any CSS color; null when it cannot be understood. */
export function parseColor(c: unknown): Rgba | null {
  if (typeof c !== 'string') return null;
  const key = c.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit !== undefined) return hit ? { ...hit } : null;
  let out: Rgba | null = null;
  if (key.startsWith('#')) out = parseHex(key);
  else if (NAMED[key]) out = parseHex(NAMED[key]!);
  else out = parseFn(key);
  if (!out) {
    const ctx = probeCtx();
    if (ctx) {
      ctx.fillStyle = '#010203';
      ctx.fillStyle = c;
      const norm = String(ctx.fillStyle);
      if (norm !== '#010203' || key === '#010203') out = norm.startsWith('#') ? parseHex(norm) : parseFn(norm);
    }
  }
  if (cache.size > 512) cache.clear();
  cache.set(key, out);
  return out ? { ...out } : null;
}

export function toCss(c: Rgba): string {
  const r = Math.round(clamp255(c.r)), g = Math.round(clamp255(c.g)), b = Math.round(clamp255(c.b));
  if (c.a >= 1) return '#' + hex2(r) + hex2(g) + hex2(b);
  return `rgba(${r},${g},${b},${Math.round(Math.max(0, c.a) * 1000) / 1000})`;
}

function hex2(n: number): string {
  return (n < 16 ? '0' : '') + n.toString(16);
}
function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  h = (((h % 360) + 360) % 360) / 360;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: f(h + 1 / 3) * 255, g: f(h) * 255, b: f(h - 1 / 3) * 255 };
}

/** Resolve a color or return the fallback (both CSS strings). */
export function resolve(c: unknown, fallback: string): string {
  return parseColor(c) ? (c as string) : fallback;
}

function rgbaOr(c: string): Rgba {
  return parseColor(c) ?? { r: 128, g: 128, b: 128, a: 1 };
}

/** Adjust lightness (−1…1), saturation (−1…1) and hue (degrees) in HSL. */
export function adjust(c: string, dl: number, ds = 0, dh = 0): string {
  const x = rgbaOr(c);
  const hsl = rgbToHsl(x.r, x.g, x.b);
  const rgb = hslToRgb(hsl.h + dh, hsl.s + ds, hsl.l + dl);
  return toCss({ ...rgb, a: x.a });
}

export function lighten(c: string, amount: number): string {
  return adjust(c, amount);
}
export function darken(c: string, amount: number): string {
  return adjust(c, -amount);
}

/** Linear sRGB mix (cheap; good enough for shading). */
export function mix(a: string, b: string, t: number): string {
  const x = rgbaOr(a), y = rgbaOr(b);
  return toCss({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t, a: x.a + (y.a - x.a) * t });
}

export function withAlpha(c: string, a: number): string {
  const x = rgbaOr(c);
  return toCss({ ...x, a: Math.max(0, Math.min(1, a)) });
}

/** Perceived luminance 0–1. */
export function luma(c: string): number {
  const x = rgbaOr(c);
  return (0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b) / 255;
}

/**
 * Pixel-art style ramp: shadows shift toward cool hues, highlights toward warm ones —
 * gives procedural art the hand-painted look instead of flat "darker/lighter".
 */
export function ramp(base: string): { outline: string; dark: string; base: string; light: string; shine: string } {
  const x = rgbaOr(base);
  const hsl = rgbToHsl(x.r, x.g, x.b);
  const towardCool = hsl.h > 60 && hsl.h < 240 ? 12 : -14;
  const towardWarm = -towardCool * 0.7;
  const make = (dl: number, ds: number, dh: number) => {
    const rgb = hslToRgb(hsl.h + dh, hsl.s + ds, Math.max(0, Math.min(1, hsl.l + dl)));
    return toCss({ ...rgb, a: 1 });
  };
  return {
    outline: make(-Math.min(0.62, hsl.l * 0.82), 0.05, towardCool * 1.6),
    dark: make(-Math.min(0.2, hsl.l * 0.45), 0.04, towardCool),
    base: toCss({ ...x, a: 1 }),
    light: make(Math.min(0.14, (1 - hsl.l) * 0.5), -0.04, towardWarm),
    shine: make(Math.min(0.3, (1 - hsl.l) * 0.85), -0.12, towardWarm * 1.4),
  };
}
