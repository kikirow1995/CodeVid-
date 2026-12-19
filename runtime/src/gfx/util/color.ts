/**
 * Color parsing/mixing for gfx internals (particle ramps, sprite tints, neon cores).
 * Parsing is cached; anything exotic is normalized through a 2D context's fillStyle,
 * so every CSS color the browser understands works. Mixing happens in OKLab (perceptual).
 */

export interface Rgba {
  r: number; // 0–255
  g: number;
  b: number;
  a: number; // 0–1
}

const cache = new Map<string, Rgba | null>();
let normCtx: CanvasRenderingContext2D | null | undefined;

const NAMED: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', orange: '#ffa500',
  purple: '#800080', pink: '#ffc0cb', gray: '#808080', grey: '#808080', gold: '#ffd700', silver: '#c0c0c0',
  transparent: '#00000000',
};

function hexByte(s: string, i: number, len: 1 | 2): number {
  const v = parseInt(len === 1 ? s[i] + s[i] : s.slice(i, i + 2), 16);
  return Number.isFinite(v) ? v : 0;
}

function parseHex(s: string): Rgba | null {
  const h = s.slice(1);
  if (!/^[0-9a-f]+$/i.test(h)) return null;
  if (h.length === 3 || h.length === 4) {
    return { r: hexByte(h, 0, 1), g: hexByte(h, 1, 1), b: hexByte(h, 2, 1), a: h.length === 4 ? hexByte(h, 3, 1) / 255 : 1 };
  }
  if (h.length === 6 || h.length === 8) {
    return { r: hexByte(h, 0, 2), g: hexByte(h, 2, 2), b: hexByte(h, 4, 2), a: h.length === 8 ? hexByte(h, 6, 2) / 255 : 1 };
  }
  return null;
}

function parseFunc(s: string): Rgba | null {
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/i.exec(s);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const pct = (p: string, scale: number) => (p.endsWith('%') ? (parseFloat(p) / 100) * scale : parseFloat(p));
  let a = parts.length > 3 ? pct(parts[3], 1) : 1;
  if (!Number.isFinite(a)) a = 1;
  if (m[1].toLowerCase().startsWith('rgb')) {
    const r = pct(parts[0], 255);
    const g = pct(parts[1], 255);
    const b = pct(parts[2], 255);
    if (![r, g, b].every(Number.isFinite)) return null;
    return { r, g, b, a };
  }
  const h = (((parseFloat(parts[0]) % 360) + 360) % 360) / 360;
  const sat = parseFloat(parts[1]) / 100;
  const l = parseFloat(parts[2]) / 100;
  if (![h, sat, l].every(Number.isFinite)) return null;
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const hue = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: hue(h + 1 / 3) * 255, g: hue(h) * 255, b: hue(h - 1 / 3) * 255, a };
}

function viaCanvas(s: string): Rgba | null {
  if (normCtx === undefined) {
    try {
      normCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    } catch {
      normCtx = null;
    }
  }
  if (!normCtx) return null;
  normCtx.fillStyle = '#010203';
  normCtx.fillStyle = s;
  const out = String(normCtx.fillStyle);
  if (out === '#010203' && s.replace(/\s/g, '').toLowerCase() !== '#010203') return null;
  return out.startsWith('#') ? parseHex(out) : parseFunc(out);
}

/** Parse any CSS color to RGBA (0–255, alpha 0–1). Returns null when it is not a color. */
export function parseColor(input: unknown): Rgba | null {
  if (typeof input !== 'string') return null;
  const hit = cache.get(input);
  if (hit !== undefined) return hit;
  const s = input.trim().toLowerCase();
  let out: Rgba | null = null;
  if (s.startsWith('#')) out = parseHex(s);
  else if (/^(rgb|hsl)a?\(/.test(s)) out = parseFunc(s);
  else if (NAMED[s]) out = parseHex(NAMED[s]);
  if (!out) out = viaCanvas(input);
  if (cache.size > 512) cache.clear();
  cache.set(input, out);
  return out;
}

export function isColor(input: unknown): boolean {
  return parseColor(input) !== null;
}

export function css(c: Rgba, alphaMul = 1): string {
  const a = Math.max(0, Math.min(1, c.a * alphaMul));
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${+a.toFixed(4)})`;
}

// ── OKLab mixing ──

const toLin = (c: number) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLin = (c: number) => {
  if (!(c > 0)) return 0;
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};

function toOklab(c: Rgba): [number, number, number] {
  const r = toLin(c.r);
  const g = toLin(c.g);
  const b = toLin(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab(L: number, A: number, B: number, a: number): Rgba {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const cl = (v: number) => Math.max(0, Math.min(255, fromLin(v)));
  return {
    r: cl(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: cl(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: cl(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a,
  };
}

/** Perceptual mix of two parsed colors. */
export function mixRgba(a: Rgba, b: Rgba, t: number): Rgba {
  const la = toOklab(a);
  const lb = toOklab(b);
  return fromOklab(la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t, a.a + (b.a - a.a) * t);
}

/** Sample a multi-stop ramp (stops evenly spaced) at t∈[0,1]. */
export function sampleRamp(stops: Rgba[], t: number): Rgba {
  if (!stops.length) return { r: 255, g: 255, b: 255, a: 1 };
  if (stops.length === 1 || t <= 0) return stops[0];
  if (t >= 1) return stops[stops.length - 1];
  const f = t * (stops.length - 1);
  const i = Math.floor(f);
  return mixRgba(stops[i], stops[i + 1], f - i);
}

/** Parse a list of colors, dropping invalid entries (falls back to `def` when none survive). */
export function parseList(list: unknown, def: string[]): Rgba[] {
  const src = Array.isArray(list) ? list : typeof list === 'string' ? [list] : [];
  const out: Rgba[] = [];
  for (const c of src) {
    const p = parseColor(c);
    if (p) out.push(p);
  }
  if (out.length) return out;
  return def.map((c) => parseColor(c) || { r: 255, g: 255, b: 255, a: 1 });
}

export function lighten(c: Rgba, amount: number): Rgba {
  return mixRgba(c, { r: 255, g: 255, b: 255, a: c.a }, amount);
}

export function darken(c: Rgba, amount: number): Rgba {
  return mixRgba(c, { r: 0, g: 0, b: 0, a: c.a }, amount);
}
