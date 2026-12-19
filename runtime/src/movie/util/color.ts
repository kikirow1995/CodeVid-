/**
 * Minimal colour toolkit for precomputing shades (cel shadows, outlines, palettes). Parsing
 * supports hex/rgb()/hsl() directly and named colours through a cached 2D context when one
 * exists (so it also works in tests without canvas rendering).
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00',
  orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', brown: '#a52a2a', gray: '#808080', grey: '#808080',
  cyan: '#00ffff', magenta: '#ff00ff', gold: '#ffd700', silver: '#c0c0c0', navy: '#000080', teal: '#008080',
  lime: '#00ff00', maroon: '#800000', olive: '#808000', coral: '#ff7f50', salmon: '#fa8072', beige: '#f5f5dc',
  tan: '#d2b48c', crimson: '#dc143c', indigo: '#4b0082', violet: '#ee82ee', turquoise: '#40e0d0', orchid: '#da70d6',
  skyblue: '#87ceeb', hotpink: '#ff69b4', tomato: '#ff6347', khaki: '#f0e68c', lavender: '#e6e6fa', chocolate: '#d2691e',
  transparent: 'rgba(0,0,0,0)',
};

let probe: CanvasRenderingContext2D | null | undefined;
function probeCtx(): CanvasRenderingContext2D | null {
  if (probe !== undefined) return probe;
  probe = null;
  try {
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      if (ctx && typeof ctx.fillStyle === 'string') probe = ctx;
    }
  } catch {
    probe = null;
  }
  return probe;
}

const cache = new Map<string, Rgb | null>();

function hue2rgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function parseRaw(input: string): Rgb | null {
  const s = input.trim().toLowerCase();
  if (s[0] === '#') {
    const h = s.slice(1);
    if (/^[0-9a-f]{3,4}$/.test(h)) {
      const v = h.split('').map((c) => parseInt(c + c, 16));
      return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] / 255 : 1 };
    }
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(h)) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length > 6 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(s);
  if (fn) {
    const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const val = (p: string, scale: number) => (p.endsWith('%') ? (parseFloat(p) / 100) * scale : parseFloat(p));
    const a = parts.length > 3 ? val(parts[3], 1) : 1;
    if (fn[1].startsWith('rgb')) {
      const r = val(parts[0], 255);
      const g = val(parts[1], 255);
      const b = val(parts[2], 255);
      if (![r, g, b, a].every(Number.isFinite)) return null;
      return { r, g, b, a };
    }
    const h = (((parseFloat(parts[0]) % 360) + 360) % 360) / 360;
    const sat = parseFloat(parts[1]) / 100;
    const l = parseFloat(parts[2]) / 100;
    if (![h, sat, l, a].every(Number.isFinite)) return null;
    if (sat === 0) return { r: l * 255, g: l * 255, b: l * 255, a };
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
    const p = 2 * l - q;
    return { r: hue2rgb(p, q, h + 1 / 3) * 255, g: hue2rgb(p, q, h) * 255, b: hue2rgb(p, q, h - 1 / 3) * 255, a };
  }
  if (NAMED[s]) return parseRaw(NAMED[s]);
  const ctx = probeCtx();
  if (ctx) {
    ctx.fillStyle = '#010203';
    ctx.fillStyle = s;
    const out = String(ctx.fillStyle);
    if (out !== '#010203' || s.replace(/\s/g, '') === '#010203') return parseRaw(out);
  }
  return null;
}

/** Parse a CSS colour; returns null when unparseable. */
export function parseColor(c: unknown): Rgb | null {
  if (typeof c !== 'string' || !c) return null;
  let v = cache.get(c);
  if (v === undefined) {
    v = parseRaw(c);
    if (cache.size > 512) cache.clear();
    cache.set(c, v);
  }
  return v ? { r: v.r, g: v.g, b: v.b, a: v.a } : null;
}

export function isColor(c: unknown): c is string {
  return parseColor(c) !== null;
}

function hex2(n: number): string {
  const v = Math.max(0, Math.min(255, Math.round(n)));
  return (v < 16 ? '0' : '') + v.toString(16);
}

export function toCss(c: Rgb): string {
  if (c.a >= 0.999) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${Math.max(0, Math.min(1, c.a)).toFixed(3)})`;
}

/** Linear mix in sRGB (adequate for shading); invalid inputs fall back to `a`/`b`. */
function mixRaw(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca) return cb ? toCss(cb) : '#000000';
  if (!cb) return toCss(ca);
  return toCss({ r: ca.r + (cb.r - ca.r) * t, g: ca.g + (cb.g - ca.g) * t, b: ca.b + (cb.b - ca.b) * t, a: ca.a + (cb.a - ca.a) * t });
}

/**
 * Memoised colour mix (a → b by t, clamped to 0–1 and quantised to 1/256 so the cache stays bounded).
 * Lookups go through nested maps, so the per-frame drawing code allocates nothing once warm.
 */
const mixMemo = new Map<string, Map<string, Map<number, string>>>();
export function mix(a: string, b: string, t: number): string {
  const q = t > 0 ? (t < 1 ? Math.round(t * 256) : 256) : 0;
  let byB = mixMemo.get(a);
  if (!byB) {
    if (mixMemo.size > 1024) mixMemo.clear();
    byB = new Map();
    mixMemo.set(a, byB);
  }
  let byT = byB.get(b);
  if (!byT) {
    byT = new Map();
    byB.set(b, byT);
  }
  let v = byT.get(q);
  if (v === undefined) {
    v = mixRaw(a, b, q / 256);
    byT.set(q, v);
  }
  return v;
}

export function withAlpha(c: string, a: number): string {
  const v = parseColor(c) || { r: 0, g: 0, b: 0, a: 1 };
  return toCss({ ...v, a: v.a * a });
}

export function darken(c: string, amount: number): string {
  return mix(c, '#000000', amount);
}

export function lighten(c: string, amount: number): string {
  return mix(c, '#ffffff', amount);
}

/** Relative luminance 0–1 (WCAG). */
export function luminance(c: string): number {
  const v = parseColor(c);
  if (!v) return 0;
  const f = (x: number) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(v.r) + 0.7152 * f(v.g) + 0.0722 * f(v.b);
}

/** Rotate hue / adjust saturation & lightness (HSL space) — used for seeded colour variety. */
export function adjustHsl(c: string, dh: number, ds: number, dl: number): string {
  const v = parseColor(c);
  if (!v) return c;
  const r = v.r / 255;
  const g = v.g / 255;
  const b = v.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  const nh = ((((h * 360 + dh) % 360) + 360) % 360).toFixed(1);
  const ns = Math.max(0, Math.min(100, s * 100 + ds)).toFixed(1);
  const nl = Math.max(0, Math.min(100, l * 100 + dl)).toFixed(1);
  const out = parseRaw(`hsl(${nh},${ns}%,${nl}%)`);
  return out ? toCss({ ...out, a: v.a }) : c;
}
