/**
 * OWNER: shortcuts agent (A5). Public surface of the self-improving shortcut library.
 *
 *   createShortcutService(deps) → ShortcutService (src/services.ts)
 *
 * Built-ins (code, templates, recipes, prompts, styles) are installed by ensureSeeded();
 * agents retrieve with index()/search(), learn with save(); previews inline code shortcuts
 * through referencedIn()/codeFor(). See ./service.ts for the behaviour of each method.
 */
import type { PreviewService, ShortcutService, Storage } from '../services';
import { ShortcutLibrary, type ShortcutServiceOptions } from './service';

export interface ShortcutServiceDeps {
  storage: Storage;
  /** For validating code shortcuts with a headless run (lazy; may be undefined in tests). */
  preview?: () => PreviewService | undefined;
  /** Optional overrides (tests): seeds, clock, runtime-check budget, log sink. */
  seeds?: ShortcutServiceOptions['seeds'];
  now?: ShortcutServiceOptions['now'];
  runtimeCheckMs?: number;
  log?: ShortcutServiceOptions['log'];
  /** Called after each change made through this service (not after refresh()): tell other windows. */
  onLocalChange?: () => void;
}

export function createShortcutService(deps: ShortcutServiceDeps): ShortcutService {
  return new ShortcutLibrary(deps);
}

export { IMPORT_NOTE, ShortcutLibrary } from './service';
export type { ShortcutServiceOptions } from './service';
export { referencedIn, referencedNames } from './references';
export {
  ShortcutValidationError,
  NAME_PATTERN,
  LIMITS as SHORTCUT_LIMITS,
  isValidName,
  suggestFreeName,
  toCamelName,
  normalizeDraft,
  validateDraft,
  checkCodeSyntax,
  checkScriptSyntax,
  checkTemplateFiles,
  codeCheckProject,
} from './validate';
export { SearchIndex, searchShortcuts, mostUseful, usefulness, FIELD_WEIGHTS } from './search';
export { tokenize, stem, splitWords } from './tokenize';
export { similarity, findDuplicate, SIMILARITY_THRESHOLD } from './dedupe';
export { SHORTCUT_KINDS } from './util';
export type { SeedShortcut } from './seeds/types';
