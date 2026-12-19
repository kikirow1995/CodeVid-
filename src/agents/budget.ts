/**
 * Prompt size budgets. API mode has a large context window, so prompts are bounded only to keep
 * cost sensible. Claude-account mode has a hard request limit (capabilities.maxInputBytes, e.g.
 * 256 KiB) that covers the folded system prompt and the conversation, so the CV reference and the
 * project context are sized to fit it, with room kept for the adapter and tool rounds.
 */
import type { ConnectionCapabilities } from '../services';

/** Context section of a user turn in API mode (file contents beyond it are listed, not inlined). */
export const API_CONTEXT_BYTES = 240 * 1024;
/** read_file chunk sizes (Claude-account tool results are capped at about 32 KB). */
export const API_READ_LIMIT = 60_000;
export const INLINE_READ_LIMIT = 24_000;

type Caps = Pick<ConnectionCapabilities, 'maxInputBytes' | 'toolRounds'>;

export function isLimited(caps: Caps): boolean {
  return Number.isFinite(caps.maxInputBytes) && caps.maxInputBytes > 0;
}

/** Bytes kept free for adapter overhead, answer instructions and tool-round results. */
export function reserveBytes(caps: Caps): number {
  if (!isLimited(caps)) return 0;
  const total = caps.maxInputBytes;
  const toolRounds = caps.toolRounds > 0 ? Math.min(40 * 1024, total * 0.15) : 0;
  return Math.round(total * 0.06 + toolRounds + 2048);
}

/** Bytes for the CV reference inside system prompts; undefined = the full reference (API mode). */
export function referenceBudget(caps: Caps, instructionBytes: number): number | undefined {
  if (!isLimited(caps)) return undefined;
  const room = caps.maxInputBytes - reserveBytes(caps) - instructionBytes;
  return Math.max(8 * 1024, Math.floor(room * 0.45));
}

/** Bytes for the context section of a user turn, given the system prompt and the rest of the turn. */
export function contextBudget(caps: Caps, systemBytes: number, turnBytes: number, apiBytes = API_CONTEXT_BYTES): number {
  if (!isLimited(caps)) return apiBytes;
  return Math.max(4 * 1024, caps.maxInputBytes - reserveBytes(caps) - systemBytes - turnBytes - 512);
}
