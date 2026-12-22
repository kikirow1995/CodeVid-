/**
 * Assembles the stable system prompt for a building role:
 *
 *   preamble (same for every role) → CV reference (same for every role in a run) → role identity
 *   → working instructions
 *
 * The shared preamble + reference prefix lets agents of one run reuse the same prompt cache.
 */
import type { RunDecision } from '../../types';
import { inlineProtocol } from './inline';
import { kindGuide } from './kinds';
import { type BuildRole, INTEGRATOR_RULES, ROLE_IDENTITY, STUDIO, TEAM_RULES, WORKER_ROLES } from './roles';
import {
  CODE_RULES,
  FILE_TOOLS,
  FINAL_NOTE,
  MEDIA,
  META_TOOL,
  PROJECT_FORMAT,
  QUALITY_BAR,
  SAVE_SHORTCUT_INLINE,
  SAVE_SHORTCUT_TOOLS,
  SHORTCUTS_INLINE,
  SHORTCUTS_TOOLS,
  VERIFY_INLINE,
  VERIFY_TOOLS,
  VERIFY_WORKER,
} from './sections';

export interface SystemPromptOptions {
  role: BuildRole;
  kind: RunDecision['kind'];
  protocol: 'tools' | 'inline';
  /** Inline protocol: the light read tools are offered. */
  readTools?: boolean;
  /** Agents may save shortcuts (settings.learning.autoLearn). Default true. */
  learning?: boolean;
  /** Packed CV reference (see reference.ts). */
  reference: string;
}

export const PREAMBLE = `${STUDIO}

You are one of the agents that build these pieces. The CodeVid runtime reference comes first; your role and how to work follow it.`;

export function isWorkerRole(role: string): boolean {
  return (WORKER_ROLES as readonly string[]).includes(role);
}

/** Everything except the reference (also used to measure the budget left for it). */
export function systemInstructions(o: Omit<SystemPromptOptions, 'reference'>): { head: string; tail: string } {
  const tools = o.protocol === 'tools';
  const worker = isWorkerRole(o.role);
  const learning = o.learning ?? true;
  const files = tools ? (worker ? FILE_TOOLS : `${FILE_TOOLS}\n\n${META_TOOL}`) : inlineProtocol(o.readTools ?? true, learning);
  const shortcuts = tools ? SHORTCUTS_TOOLS : SHORTCUTS_INLINE;
  const saving = tools ? SAVE_SHORTCUT_TOOLS : SAVE_SHORTCUT_INLINE;
  const tail = [
    ROLE_IDENTITY[o.role],
    PROJECT_FORMAT,
    kindGuide(o.kind),
    QUALITY_BAR,
    CODE_RULES,
    files,
    learning ? `${shortcuts}\n${saving}` : shortcuts,
    MEDIA,
    worker ? TEAM_RULES : o.role === 'integrator' ? INTEGRATOR_RULES : '',
    worker ? VERIFY_WORKER : tools ? VERIFY_TOOLS : VERIFY_INLINE,
    worker ? '' : FINAL_NOTE,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { head: PREAMBLE, tail };
}

export function buildSystemPrompt(o: SystemPromptOptions): string {
  const { head, tail } = systemInstructions(o);
  return [head, o.reference, tail].filter(Boolean).join('\n\n');
}
