/**
 * Where captions go on the stage: used by the captions themselves, and by movies, whose characters
 * stand clear of them.
 */
import type { CaptionStyle } from '../api';
import { num } from './util/num';

/** Most lines shown at once; longer cues are split into pages. */
export const CAPTION_LINES = 2;

export interface CaptionBox {
  size: number;
  maxWidth: number;
  /** Of one line, as a multiple of the size. */
  lineHeight: number;
  position: 'top' | 'center' | 'bottom';
  /** From the edge of the stage to the box. */
  margin: number;
  /** Space between the box and its text. */
  padX: number;
  padY: number;
}

export function captionBox(s: CaptionStyle, W: number, H: number): CaptionBox {
  const size = Math.max(8, num(s.size, Math.round(Math.min(W, H) * 0.05)));
  const position = s.position === 'top' || s.position === 'center' ? s.position : 'bottom';
  const box = s.box !== false;
  return {
    size,
    maxWidth: Math.max(size * 4, num(s.maxWidth, Math.min(W * 0.8, size * 21))),
    lineHeight: num(s.lineHeight, 1.25),
    position,
    margin: num(s.margin, position === 'center' ? 0 : H > W ? H * 0.2 : H * 0.08),
    padX: box ? size * 0.5 : 0,
    padY: box ? size * 0.24 : 0,
  };
}

/** Top edge of a full caption at the bottom of the stage. */
export function captionTop(b: CaptionBox, H: number): number {
  return H - b.margin - b.padY * 2 - CAPTION_LINES * b.lineHeight * b.size;
}
