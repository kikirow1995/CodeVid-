/**
 * CSS color → linear-free sRGB floats [0,1] for shader uniforms and 2D fallbacks.
 * Handles hex, rgb()/rgba(), hsl()/hsla() and named colors without a canvas (tests, workers);
 * anything else (oklab(), color(), rare names) is normalized through a 2D canvas when one
 * exists. Results are cached because tweened colors arrive as new strings every frame.
 */

export type RGB = [number, number, number];

const NAMED: Record<string, number> = {
  black: 0x000000, white: 0xffffff, red: 0xff0000, green: 0x008000, lime: 0x00ff00, blue: 0x0000ff,
  yellow: 0xffff00, cyan: 0x00ffff, aqua: 0x00ffff, magenta: 0xff00ff, fuchsia: 0xff00ff,
  gray: 0x808080, grey: 0x808080, silver: 0xc0c0c0, maroon: 0x800000, olive: 0x808000,
  purple: 0x800080, teal: 0x008080, navy: 0x000080, orange: 0xffa500, pink: 0xffc0cb,
  gold: 0xffd700, brown: 0xa52a2a, coral: 0xff7f50, crimson: 0xdc143c, indigo: 0x4b0082,
  violet: 0xee82ee, turquoise: 0x40e0d0, salmon: 0xfa8072, tomato: 0xff6347, khaki: 0xf0e68c,
  beige: 0xf5f5dc, ivory: 0xfffff0, lavender: 0xe6e6fa, chocolate: 0xd2691e, tan: 0xd2b48c,
  skyblue: 0x87ceeb, hotpink: 0xff69b4, deeppink: 0xff1493, orangered: 0xff4500,
  darkred: 0x8b0000, darkblue: 0x00008b, darkgreen: 0x006400, darkgray: 0xa9a9a9, darkgrey: 0xa9a9a9,
  lightgray: 0xd3d3d3, lightgrey: 0xd3d3d3, dimgray: 0x696969, dimgrey: 0x696969, slategray: 0x708090,
  midnightblue: 0x191970, royalblue: 0x4169e1, steelblue: 0x4682b4, dodgerblue: 0x1e90ff,
  deepskyblue: 0x00bfff, seagreen: 0x2e8b57, forestgreen: 0x228b22, limegreen: 0x32cd32,
  goldenrod: 0xdaa520, firebrick: 0xb22222, sienna: 0xa0522d, peru: 0xcd853f, plum: 0xdda0dd,
  orchid: 0xda70d6, wheat: 0xf5deb3, linen: 0xfaf0e6, snow: 0xfffafa, whitesmoke: 0xf5f5f5,
  rebeccapurple: 0x663399, mintcream: 0xf5fffa, honeydew: 0xf0fff0, aquamarine: 0x7fffd4,
};

const cache = new Map<string, RGB | null>();
const numCache = new Map<number, RGB>();
let probe: CanvasRenderingContext2D | null | undefined;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hexToRgb(hex: string): RGB | null {
  let h = hex.slice(1);
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).replace(/./g, (c) => c + c);
  else if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6 || !/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function channel(s: string, scale: number): number {
  const v = parseFloat(s);
  if (!Number.isFinite(v)) return NaN;
  return s.trim().endsWith('%') ? v / 100 : v / scale;
}

function hslToRgb(h: number, s: number, l: number): RGB {
  h = (((h % 360) + 360) % 360) / 360;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function parseFunctional(str: string): RGB | null {
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(str);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  if (m[1].startsWith('rgb')) {
    const rgb: RGB = [channel(parts[0], 255), channel(parts[1], 255), channel(parts[2], 255)];
    return rgb.every(Number.isFinite) ? [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])] : null;
  }
  const h = parseFloat(parts[0]) * (parts[0].endsWith('turn') ? 360 : parts[0].endsWith('rad') ? 180 / Math.PI : 1);
  const s = channel(parts[1], 100);
  const l = channel(parts[2], 100);
  if (![h, s, l].every(Number.isFinite)) return null;
  return hslToRgb(h, clamp01(s), clamp01(l));
}

function viaCanvas(str: string): RGB | null {
  if (probe === undefined) {
    probe = null;
    try {
      if (typeof document !== 'undefined') probe = document.createElement('canvas').getContext('2d');
    } catch {
      probe = null;
    }
  }
  if (!probe) return null;
  // Two different sentinels detect strings the canvas rejected (it keeps the previous value).
  probe.fillStyle = '#010203';
  probe.fillStyle = str;
  const a = String(probe.fillStyle);
  probe.fillStyle = '#030201';
  probe.fillStyle = str;
  const b = String(probe.fillStyle);
  if (a !== b) return null;
  return a.startsWith('#') ? hexToRgb(a) : parseFunctional(a.replace(/\s+/g, ' ').toLowerCase());
}

/** Parse a CSS color; returns null when it is not a color. */
export function parseColor(input: unknown): RGB | null {
  if (typeof input === 'number' && Number.isFinite(input)) {
    const n = Math.max(0, Math.min(0xffffff, Math.round(input)));
    let rgb = numCache.get(n);
    if (!rgb) {
      if (numCache.size > 512) numCache.clear();
      rgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      numCache.set(n, rgb);
    }
    return rgb;
  }
  if (typeof input !== 'string') return null;
  const hit = cache.get(input);
  if (hit !== undefined) return hit;
  const str = input.trim().toLowerCase();
  let rgb: RGB | null = null;
  if (str.startsWith('#')) rgb = hexToRgb(str);
  else if (str in NAMED) {
    const n = NAMED[str];
    rgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  } else rgb = parseFunctional(str) ?? viaCanvas(input);
  if (cache.size > 512) cache.clear();
  cache.set(input, rgb);
  return rgb;
}

/** Parse with a fallback (never null). */
export function colorOr(input: unknown, fallback: RGB): RGB {
  return parseColor(input) ?? fallback;
}

const cssCache = new WeakMap<RGB, string>();

/** Opaque CSS string for a (cached) parsed color — allocation-free for repeated per-frame use. */
export function cssOf(c: RGB): string {
  let css = cssCache.get(c);
  if (css === undefined) {
    css = rgbToCss(c);
    cssCache.set(c, css);
  }
  return css;
}

export function rgbToCss(c: RGB, alpha = 1): string {
  const r = Math.round(clamp01(c[0]) * 255);
  const g = Math.round(clamp01(c[1]) * 255);
  const b = Math.round(clamp01(c[2]) * 255);
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${clamp01(alpha)})`;
}
