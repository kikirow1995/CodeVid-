/** FxName → WebGL implementation. */
import type { FxName } from '../../../api';
import type { GLPassImpl } from '../renderer';
import { BLURRY_PASSES } from './blurry';
import { COLOR_PASSES } from './color';
import { FILM_PASSES } from './film';
import { LENS_PASSES } from './lens';
import { PAINT_PASSES } from './paint';
import { RETRO_PASSES } from './retro';
import { STYLIZE_PASSES } from './stylize';

export const GL_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  ...BLURRY_PASSES,
  ...PAINT_PASSES,
  ...STYLIZE_PASSES,
  ...COLOR_PASSES,
  ...LENS_PASSES,
  ...RETRO_PASSES,
  ...FILM_PASSES,
};
