/**
 * Visual defaults for a movie: colours, fonts and type scale derived from the active CV style
 * (when the fx module provides one) and the stage size. Everything is relative to the stage so
 * a 9:16 short and a 16:9 explainer both get balanced typography and safe margins.
 */
import type { StyleDef } from '../../api';
import { isColor, luminance, mix } from '../util/color';
import type { TStyle } from './text';

export interface Theme {
  /** Stage design size. */
  W: number;
  H: number;
  /** Type unit: min(W, H) / 1080 — 1 on standard stages. */
  u: number;
  /** Title-safe margins (design units). */
  mx: number;
  my: number;
  ink: string;
  inkOnLight: string;
  accent: string;
  palette: string[];
  bg: string;
  display: string;
  body: string;
  /** Style outline hint (0 = none). */
  outline: number;
  /** Visible band when a letterbox pass crops the frame (else 0 / H). */
  top: number;
  bottom: number;
  /** Where characters stand by default (feet), and the ground line follows. */
  floor: number;
}

/** Letterbox ratio from a style's fx chain (or a chain that has a letterbox pass), if any. */
function letterboxRatio(style: StyleDef | undefined, chainHasLetterbox: boolean): number | undefined {
  const fx = style && Array.isArray(style.fx) ? style.fx : [];
  for (const p of fx) {
    if (p === 'letterbox') return 2.39;
    if (p && typeof p === 'object' && (p as { name?: unknown }).name === 'letterbox') {
      const r = Number((p as { ratio?: unknown }).ratio);
      return r > 0.2 && r < 10 ? r : 2.39;
    }
  }
  return chainHasLetterbox ? 2.39 : undefined;
}

const DEFAULT_FONT = "Inter, 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif";
const DEFAULT_PALETTE = ['#5b8cff', '#ff6b8b', '#ffc94d', '#38d9a9', '#a77bff', '#ff8f4d', '#4dd2ff'];

/** `clearFrom`: height from which the bottom of the stage is taken (by captions). */
export function makeTheme(style: StyleDef | undefined, W: number, H: number, chainHasLetterbox = false, clearFrom = H): Theme {
  const u = Math.max(0.3, Math.min(W, H) / 1080);
  const ratio = letterboxRatio(style, chainHasLetterbox);
  const bar = ratio !== undefined && W / H < ratio ? (H - W / ratio) / 2 : 0;
  const palette = style && Array.isArray(style.palette) ? style.palette.filter(isColor) : [];
  const bg = style && isColor(style.background) ? style.background : '#141a33';
  const dark = luminance(bg) < 0.35;
  let ink = style && isColor(style.ink) ? style.ink : dark ? '#ffffff' : '#16131f';
  // Guard against a style whose ink would vanish on its own background.
  if (Math.abs(luminance(ink) - luminance(bg)) < 0.25) ink = dark ? '#ffffff' : '#16131f';
  return {
    W,
    H,
    u,
    mx: Math.round(W * 0.06),
    my: Math.round(H * 0.07),
    ink,
    inkOnLight: '#16131f',
    accent: style && isColor(style.accent) ? style.accent : '#ffc94d',
    palette: palette.length >= 3 ? palette : DEFAULT_PALETTE,
    bg,
    display: (style && style.fonts && style.fonts.display) || DEFAULT_FONT,
    body: (style && style.fonts && style.fonts.body) || DEFAULT_FONT,
    outline: style && typeof style.outline === 'number' ? style.outline : 0,
    top: bar,
    bottom: H - bar,
    // Portrait: captions sit a fifth of the way up (above social-app UI), so characters stand
    // just above them instead of having captions across their faces. Landscape: above the captions,
    // with room for a camera that moves in.
    floor: H > W ? H * 0.7 : Math.min(H * 0.9, H - bar - H * 0.035, clearFrom - H * 0.03),
  };
}

/** Base text style for a role at the theme's type scale. */
export function baseText(th: Theme, role: 'title' | 'subtitle' | 'body' | 'label' | 'counter' | 'name' | 'role', ink: string): TStyle {
  const display = role === 'title' || role === 'counter' || role === 'name';
  const size = { title: 104, subtitle: 40, body: 58, label: 28, counter: 150, name: 46, role: 30 }[role] * th.u;
  return {
    family: display ? th.display : th.body,
    size,
    weight: role === 'title' || role === 'counter' ? '800' : role === 'name' ? '700' : role === 'subtitle' || role === 'role' ? '500' : '600',
    italic: false,
    color: ink,
    align: 'center',
    lineHeight: role === 'title' ? 1.08 : 1.22,
    letterSpacing: role === 'title' ? -0.01 * size : role === 'role' || role === 'label' ? 0.02 * size : 0,
    uppercase: false,
    maxWidth: th.W - th.mx * 2,
    stroke: null,
    shadow: null,
    glow: null,
    alpha: 1,
  };
}

/** Readable ink for text over a background colour. */
export function inkFor(bgLum: number, th: Theme): string {
  if (bgLum < 0.45) return luminance(th.ink) > 0.5 ? th.ink : '#ffffff';
  return luminance(th.ink) < 0.3 ? th.ink : th.inkOnLight;
}

/** Soft text shadow that lifts type off busy backgrounds without looking dated. */
export function softShadow(th: Theme, strength = 1): { color: string; blur: number; x: number; y: number } {
  return { color: `rgba(8,6,20,${(0.38 * strength).toFixed(2)})`, blur: 22 * th.u, x: 0, y: 5 * th.u };
}

export function paletteColor(th: Theme, i: number, bgLum?: number): string {
  const p = bgLum === undefined ? th.palette : paletteFor(th, bgLum);
  return p[((i % p.length) + p.length) % p.length];
}

const paletteCache = new Map<string, string[]>();

/**
 * The palette colours that stand out on a background of luminance bgLum — style palettes often
 * include their own background colour, which would make an invisible bar or shape.
 */
export function paletteFor(th: Theme, bgLum: number): string[] {
  const lum = Math.round(bgLum * 20) / 20;
  const key = `${th.palette.join()}|${lum}`;
  let out = paletteCache.get(key);
  if (!out) {
    out = th.palette.filter((c) => Math.abs(luminance(c) - lum) >= 0.2);
    if (out.length < 2) out = th.palette.length ? th.palette.slice() : DEFAULT_PALETTE.slice();
    if (paletteCache.size > 64) paletteCache.clear();
    paletteCache.set(key, out);
  }
  return out;
}

/** Slightly deeper variant of a colour for gradients/bars. */
export function deepen(c: string, amount = 0.22): string {
  return mix(c, '#000000', amount);
}
