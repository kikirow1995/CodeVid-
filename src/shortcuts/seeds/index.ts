/**
 * All built-in shortcuts, installed by ShortcutService.ensureSeeded(). This module is loaded
 * lazily (dynamic import) so the seed bodies live in their own chunk.
 */
import { THREE_D_SEEDS } from './code-3d';
import { DATA_SEEDS } from './code-data';
import { GAME_SEEDS } from './code-game';
import { MEDIA_SEEDS } from './code-media';
import { SCENERY_SEEDS } from './code-scenery';
import { TEXT_SEEDS } from './code-text';
import { PROMPT_SEEDS } from './prompts';
import { RECIPE_SEEDS } from './recipes';
import { STYLE_SEEDS } from './styles';
import { INTERACTIVE_TEMPLATES } from './templates-interactive';
import { VIDEO_TEMPLATES } from './templates-video';
import type { SeedShortcut } from './types';

export const BUILTIN_SEEDS: readonly SeedShortcut[] = [
  ...TEXT_SEEDS, ...MEDIA_SEEDS, ...DATA_SEEDS, ...SCENERY_SEEDS, ...GAME_SEEDS, ...THREE_D_SEEDS,
  ...VIDEO_TEMPLATES, ...INTERACTIVE_TEMPLATES,
  ...RECIPE_SEEDS, ...PROMPT_SEEDS, ...STYLE_SEEDS,
];
export type { SeedShortcut } from './types';
