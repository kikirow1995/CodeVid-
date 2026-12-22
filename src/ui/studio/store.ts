/**
 * Studio-local UI state that must survive tab switches (and re-entering the same project):
 * the live preview's state, composer drafts, unsaved code edits and chat scroll position.
 */
import { signal, type Signal } from '@preact/signals';
import type { ID } from '../../types';
import type { PreviewController, PreviewState } from '../../services';
import type { RunOverrides } from './lib/run-config';

// ───────────── preview player ─────────────

/** Latest state reported by the mounted preview (null when nothing is mounted). */
export const previewState = signal<PreviewState | null>(null);
/** Real time (performance.now) of the latest state report — for smooth scrubber extrapolation. */
export const previewStateAt = { current: 0 };
/** The mounted controller (one studio at a time). */
export const previewController: { current: PreviewController | null } = { current: null };
/** Player expanded to the full viewport. */
export const theater = signal(false);

// ───────────── composer ─────────────

export interface ComposerDraft {
  text: string;
  /** Asset ids attached to the next message. */
  attachments: ID[];
  /** Per-run overrides chosen in the run settings sheet. */
  overrides: RunOverrides | null;
}

const drafts = new Map<ID, Signal<ComposerDraft>>();
let onNewDraft: ((projectId: ID, draft: Signal<ComposerDraft>) => void) | null = null;

export function composerDraft(projectId: ID): Signal<ComposerDraft> {
  let s = drafts.get(projectId);
  if (!s) {
    s = signal<ComposerDraft>({ text: '', attachments: [], overrides: null });
    drafts.set(projectId, s);
    onNewDraft?.(projectId, s);
  }
  return s;
}

/** Every composer draft, now and as new ones appear (for ui/keep-drafts.ts). */
export function followComposerDrafts(fn: (projectId: ID, draft: Signal<ComposerDraft>) => void): void {
  onNewDraft = fn;
  drafts.forEach((s, id) => fn(id, s));
}

// ───────────── code editor ─────────────

export interface CodeDraft {
  text: string;
  /** updatedAt of the file revision the edit started from (0 = the file didn't exist). */
  base: number;
}

/** Unsaved edits: projectId → path → edit. */
export const codeDrafts = signal<Record<ID, Record<string, CodeDraft>>>({});

/** `base` counts for the first edit of a file only: later ones belong to the same revision. */
export function setCodeDraft(projectId: ID, path: string, text: string | undefined, base = 0): void {
  const cur = codeDrafts.peek()[projectId] ?? {};
  const next = { ...cur };
  if (text === undefined) delete next[path];
  else next[path] = { text, base: cur[path]?.base ?? base };
  codeDrafts.value = { ...codeDrafts.peek(), [projectId]: next };
}

/** File open in the Code tab, per project. */
export const openFile = signal<Record<ID, string | undefined>>({});

// ───────────── chat ─────────────

export interface ChatScroll {
  top: number;
  /** Follow new content (the user is at the bottom). */
  stick: boolean;
}

export const chatScroll = new Map<ID, ChatScroll>();

/** Ask the chat feed to scroll to the latest item (e.g. after tapping the run pill). */
export const chatJumpRequest = signal(0);

// ───────────── history ─────────────

/** Expanded past-run cards in the history tab / chat. */
export const expandedRuns = signal<Record<ID, boolean>>({});

export function toggleRunExpanded(runId: ID, value?: boolean): void {
  const cur = !!expandedRuns.value[runId];
  expandedRuns.value = { ...expandedRuns.value, [runId]: value ?? !cur };
}
