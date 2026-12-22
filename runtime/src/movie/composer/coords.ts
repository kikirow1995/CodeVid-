/**
 * Positions as AI-written specs give them: design units (number or numeric string, "120px"),
 * a percentage of the stage ("25%"), or a named anchor (left/center/right, top/middle/bottom, floor).
 * Pure — unit tested.
 */
import type { Theme } from './theme';

/** Named horizontal anchors as fractions of the stage width (thirds read well for anything centred). */
const X_NAMES: Record<string, number> = { left: 0.25, center: 0.5, centre: 0.5, middle: 0.5, right: 0.75 };
/** Named vertical anchors as fractions of the visible band (inside a letterbox when there is one). */
const Y_NAMES: Record<string, number> = { top: 0.22, upper: 0.3, center: 0.5, centre: 0.5, middle: 0.5, lower: 0.7, bottom: 0.76 };

const PERCENT = /^(-?\d+(?:\.\d+)?)\s*%$/;
const PIXELS = /^(-?\d+(?:\.\d+)?)\s*(?:px|u)?$/;

/** The parts of the theme positions depend on. */
export type Frame = Pick<Theme, 'W' | 'H' | 'top' | 'bottom' | 'floor'>;

/** A coordinate on one axis, or undefined when the value is not a position. */
export function coordOf(v: unknown, axis: 'x' | 'y', th: Frame): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  if (!s) return undefined;
  const pct = PERCENT.exec(s);
  if (pct) return (Number(pct[1]) / 100) * (axis === 'x' ? th.W : th.H);
  const px = PIXELS.exec(s);
  if (px) return Number(px[1]);
  if (axis === 'x') {
    const f = X_NAMES[s];
    return f === undefined ? undefined : f * th.W;
  }
  if (s === 'floor' || s === 'ground') return th.floor;
  const f = Y_NAMES[s];
  return f === undefined ? undefined : th.top + f * (th.bottom - th.top);
}

/** Text-only refinement: "left"/"right" mean "left-aligned at the margin" rather than "centred in a third". */
export function textAnchorOf(v: unknown): 'left' | 'right' | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  return s === 'left' || s === 'start' ? 'left' : s === 'right' || s === 'end' ? 'right' : undefined;
}
