/**
 * FX pass registry: every FxName with its documented parameters, defaults, safe ranges and
 * canonical chain position. Pure data — shared by the GL renderer, the 2D fallback, the
 * chain (spec validation) and the docs.
 *
 * Units: "px" parameters are pixels at a 1080p reference (scaled to the actual buffer by
 * min(width, height) / 1080), so a look is identical in the phone preview and the export.
 */
import type { FxName } from '../api';

export type ParamValue = number | string | boolean;

export interface ParamMeta {
  kind: 'number' | 'color';
  def: number | string;
  /** Clamp range applied when the value is read (the live object is never rewritten). */
  min?: number;
  max?: number;
  doc: string;
}

export interface PassMeta {
  name: FxName;
  /** Canonical chain position (lower runs first). Overridable per pass with { order }. */
  rank: number;
  params: Record<string, ParamMeta>;
  /** Param that generic `amount`/`strength`/`intensity` keys map to ('mix' when none). */
  amountParam: string;
  /** Has a Canvas2D implementation used when WebGL is unavailable. */
  fallback2d: boolean;
  doc: string;
}

const num = (def: number, min: number, max: number, doc: string): ParamMeta => ({ kind: 'number', def, min, max, doc });
const col = (def: string, doc: string): ParamMeta => ({ kind: 'color', def, doc });

/** Params every pass accepts. */
export const COMMON_PARAMS: Record<string, ParamMeta> = {
  mix: num(1, 0, 1, 'blend of the pass over its input (tween 0→1 to fade a look in)'),
  enabled: num(1, 0, 1, 'false/0 skips the pass'),
};

function pass(name: FxName, rank: number, params: Record<string, ParamMeta>, doc: string, opts: { amount?: string; fallback2d?: boolean } = {}): PassMeta {
  return { name, rank, params, doc, amountParam: opts.amount ?? 'mix', fallback2d: !!opts.fallback2d };
}

export const PASSES: Record<FxName, PassMeta> = {
  // ── source / softening (run first) ──
  blur: pass('blur', 10, { radius: num(8, 0, 120, 'gaussian radius, px') }, 'Separable gaussian blur.'),
  kuwahara: pass('kuwahara', 11, { radius: num(5, 1, 16, 'brush size, px') }, 'Painterly oil-paint smoothing that keeps edges.'),
  watercolor: pass(
    'watercolor',
    12,
    {
      bleed: num(0.5, 0, 1, 'wobbly pigment edges + soft washes'),
      paper: num(0.5, 0, 1, 'paper texture + granulation'),
      edges: num(0.5, 0, 1, 'dark pigment pooling at shape edges'),
    },
    'Watercolor painting on textured paper.',
  ),
  sharpen: pass('sharpen', 13, { amount: num(0.5, 0, 3, 'unsharp-mask strength'), radius: num(1, 0.5, 4, 'detail radius, px') }, 'Crisp detail (unsharp mask).', { amount: 'amount' }),
  tiltShift: pass(
    'tiltShift',
    14,
    {
      focus: num(0.55, 0, 1, 'vertical center of the sharp band (0 top, 1 bottom)'),
      band: num(0.12, 0, 0.5, 'half-height of the sharp band (fraction of height)'),
      blur: num(10, 0, 60, 'max blur radius, px'),
    },
    'Miniature/diorama focus band.',
  ),
  // ── stylize ──
  pixelate: pass('pixelate', 20, { size: num(10, 1, 200, 'block size, px') }, 'Chunky square pixels (mosaic).'),
  cel: pass('cel', 21, { levels: num(4, 2, 16, 'shading bands'), edge: num(0.6, 0, 1, 'ink edge strength') }, 'Toon shading: banded light + ink edges.'),
  posterize: pass('posterize', 22, { levels: num(5, 2, 64, 'lightness bands (chroma and hue step with it)') }, 'Flat color bands, hue-preserving.'),
  halftone: pass(
    'halftone',
    23,
    {
      size: num(9, 2, 100, 'dot cell, px'),
      angle: num(45, -360, 360, 'screen angle, degrees (CMY screens offset from it)'),
      cmyk: num(1, 0, 1, '1 = CMYK print dots, 0 = black dots on paper'),
    },
    'Print halftone dots.',
  ),
  outline: pass(
    'outline',
    24,
    {
      thickness: num(1.5, 0.5, 8, 'line width, px'),
      color: col('#111111', 'ink color'),
      threshold: num(0.25, 0, 1, 'edge sensitivity (lower = more lines)'),
    },
    'Ink lines on edges.',
  ),
  dither: pass('dither', 25, { levels: num(4, 2, 32, 'values per channel'), scale: num(2, 1, 32, 'dither pixel size, px') }, 'Ordered Bayer 8×8 dithering.'),
  // ── color ──
  grade: pass(
    'grade',
    30,
    {
      exposure: num(0, -4, 4, 'brightness in photographic stops (+1 = twice as bright)'),
      contrast: num(1.08, 0, 3, '1 = neutral (smooth S-curve, never clips)'),
      saturation: num(1.06, 0, 3, '1 = neutral, 0 = gray'),
      temperature: num(0, -1, 1, '+ warm / - cool'),
      tint: num(0, -1, 1, '+ magenta / - green'),
      lift: num(0, -0.5, 0.5, 'raise (+) or crush (-) blacks'),
      gamma: num(1, 0.2, 5, '>1 brightens midtones'),
      gain: num(1, 0, 4, 'highlight multiplier'),
      shadows: col('#808080', 'split-tone color pushed into shadows (gray = none)'),
      highlights: col('#808080', 'split-tone color pushed into highlights (gray = none)'),
      toning: num(0.5, 0, 2, 'split-tone strength'),
    },
    'Color grade (defaults = gentle polish).',
  ),
  hue: pass('hue', 31, { shift: num(0, -100000, 100000, 'hue rotation, degrees'), speed: num(0, -3600, 3600, 'degrees per second (animated cycle)') }, 'Hue rotation (luma-preserving).'),
  mono: pass('mono', 32, { amount: num(1, 0, 1, 'desaturation 0–1') }, 'Black & white (luminance).', { amount: 'amount', fallback2d: true }),
  sepia: pass('sepia', 33, { amount: num(1, 0, 1, 'toning strength 0–1') }, 'Warm antique toning.', { amount: 'amount', fallback2d: true }),
  noir: pass('noir', 34, { contrast: num(1.4, 0.5, 3, 'S-curve strength'), grain: num(0.2, 0, 1, 'built-in film grain') }, 'High-contrast film noir B&W.', { fallback2d: true }),
  duotone: pass('duotone', 35, { dark: col('#1b1446', 'shadow color'), light: col('#ffc26b', 'highlight color') }, 'Two-color gradient map.'),
  invert: pass('invert', 36, { amount: num(1, 0, 1, 'inversion 0–1') }, 'Photographic negative.', { amount: 'amount', fallback2d: true }),
  // ── light ──
  bloom: pass(
    'bloom',
    40,
    {
      strength: num(0.6, 0, 3, 'glow intensity'),
      threshold: num(0.7, 0, 1, 'brightness where glow starts'),
      radius: num(1, 0.1, 2, 'glow spread'),
    },
    'Soft glow around highlights (multi-level).',
    { amount: 'strength' },
  ),
  // ── lens / signal ──
  lens: pass('lens', 50, { distortion: num(0.15, -1, 1, '+ barrel / - pincushion'), dispersion: num(0.3, 0, 1, 'color fringing toward edges') }, 'Lens distortion + dispersion.'),
  chromatic: pass('chromatic', 51, { amount: num(0.3, 0, 3, 'edge color fringing') }, 'Radial chromatic aberration.', { amount: 'amount' }),
  rgbShift: pass('rgbShift', 52, { amount: num(6, 0, 200, 'channel offset, px'), angle: num(0, -360, 360, 'shift direction, degrees (0 = horizontal)') }, 'Offset red/blue channels.', { amount: 'amount' }),
  glitch: pass('glitch', 53, { amount: num(0.5, 0, 1, 'burst frequency + strength'), blocks: num(0.5, 0, 1, 'displaced block density') }, 'Digital glitch bursts (deterministic in time).', { amount: 'amount' }),
  vhs: pass(
    'vhs',
    54,
    {
      wobble: num(0.5, 0, 1, 'horizontal line jitter'),
      noise: num(0.5, 0, 1, 'tape noise + dropouts'),
      bleed: num(0.5, 0, 1, 'chroma smear'),
      tracking: num(0.5, 0, 1, 'rolling tracking band'),
    },
    'Worn VHS tape.',
  ),
  scanlines: pass('scanlines', 55, { intensity: num(0.3, 0, 1, 'line darkness'), count: num(270, 20, 2000, 'lines over the frame height') }, 'CRT scanlines (anti-aliased).', { amount: 'intensity' }),
  // ── film / frame (run last) ──
  vignette: pass(
    'vignette',
    60,
    { amount: num(0.35, 0, 1, 'edge darkening'), softness: num(0.5, 0, 1, 'falloff width'), color: col('#000000', 'edge color') },
    'Darkened edges.',
    { amount: 'amount', fallback2d: true },
  ),
  grain: pass(
    'grain',
    61,
    { amount: num(0.06, 0, 1, 'grain strength'), size: num(1.6, 0.5, 8, 'grain size, px'), fps: num(24, 0, 60, 'grain refresh rate (0 = static)') },
    'Film grain (strongest in midtones).',
    { amount: 'amount', fallback2d: true },
  ),
  crt: pass(
    'crt',
    65,
    {
      curvature: num(0.25, 0, 1, 'screen bulge'),
      scanlines: num(0.4, 0, 1, 'scanline darkness'),
      mask: num(0.3, 0, 1, 'RGB phosphor mask'),
      glow: num(0.35, 0, 1, 'phosphor glow'),
    },
    'Curved CRT tube.',
  ),
  letterbox: pass(
    'letterbox',
    70,
    { ratio: num(2.39, 0.2, 5, 'target aspect (bars top/bottom, or sides when narrower)'), color: col('#000000', 'bar color'), amount: num(1, 0, 1, 'bar slide-in 0–1') },
    'Cinema bars.',
    { amount: 'amount', fallback2d: true },
  ),
  flash: pass(
    'flash',
    71,
    {
      amount: num(0.8, 0, 1, 'peak strength'),
      rate: num(1, 0, 30, 'flashes per second (0 = steady wash; bpm/60 to sync)'),
      decay: num(6, 0.5, 50, 'how fast each flash fades'),
      color: col('#ffffff', 'flash color'),
    },
    'Strobe / light wash (screen blend).',
    { amount: 'amount', fallback2d: true },
  ),
};

export const FX_NAMES = Object.keys(PASSES) as FxName[];

export function isFxName(name: unknown): name is FxName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(PASSES, name);
}

/** Generic keys AI code uses for "how strong". */
export const AMOUNT_ALIASES = ['amount', 'strength', 'intensity', 'value', 'level', 'opacity', 'power'];
/** Generic keys for "how big". */
export const SIZE_ALIASES = ['size', 'radius', 'scale', 'pixelSize', 'blockSize', 'px', 'width', 'thickness', 'spread'];

/** Case-insensitive lookup for pass names ('RGBShift', 'tilt-shift', 'filmGrain' → canonical). */
const NAME_ALIASES: Record<string, FxName> = {
  rgbshift: 'rgbShift',
  'rgb-shift': 'rgbShift',
  rgbsplit: 'rgbShift',
  tiltshift: 'tiltShift',
  'tilt-shift': 'tiltShift',
  filmgrain: 'grain',
  noise: 'grain',
  chromaticaberration: 'chromatic',
  aberration: 'chromatic',
  ca: 'chromatic',
  grayscale: 'mono',
  greyscale: 'mono',
  blackandwhite: 'mono',
  bw: 'mono',
  colorgrade: 'grade',
  colorgrading: 'grade',
  lut: 'grade',
  glow: 'bloom',
  pixel: 'pixelate',
  pixelart: 'pixelate',
  scanline: 'scanlines',
  oilpaint: 'kuwahara',
  paint: 'kuwahara',
  cartoon: 'cel',
  toon: 'cel',
  edges: 'outline',
  ink: 'outline',
  bars: 'letterbox',
  cinemabars: 'letterbox',
  distortion: 'lens',
  fisheye: 'lens',
  negative: 'invert',
  huerotate: 'hue',
  strobe: 'flash',
};

export function resolveFxName(name: unknown): FxName | undefined {
  if (isFxName(name)) return name;
  if (typeof name !== 'string') return undefined;
  const key = name.trim().toLowerCase().replace(/[\s_]/g, '');
  for (const n of FX_NAMES) if (n.toLowerCase() === key) return n;
  return NAME_ALIASES[key] ?? NAME_ALIASES[key.replace(/-/g, '')];
}
