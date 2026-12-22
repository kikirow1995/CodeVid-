/**
 * Half-written prompts and unsaved code edits survive a reload: an update, the phone closing the
 * app in the background, a new version of the page inside Claude. They stay in this browser
 * (localStorage, best effort). Only the stores named here are kept, never a key being typed.
 */
import { effect } from '@preact/signals';
import { appReady, projectList } from '../app/state';
import type { ID } from '../types';
import { draftChoice, draftPrompt } from './projects/create-flow';
import { KIND_CHOICES, type KindChoiceId } from './projects/kinds';
import { codeDrafts, composerDraft, followComposerDrafts, type CodeDraft, type ComposerDraft } from './studio/store';

export const DRAFTS_KEY = 'codevid:drafts';
const SAVE_MS = 400;
/** A page back this soon was reloaded, not reopened: it returns to its screen as well. */
const RELOAD_MS = 20_000;

interface Kept {
  at: number;
  route?: string;
  create?: { text: string; choice: KindChoiceId | null };
  composer: Record<ID, ComposerDraft>;
  code: Record<ID, Record<string, CodeDraft>>;
}

export interface KeepDraftsOptions {
  store?: Pick<Storage, 'getItem' | 'setItem'>;
  /**
   * Inside Claude a reloaded page starts without its #address, so the screen is remembered here.
   * Elsewhere the browser keeps the address.
   */
  keepRoute?: boolean;
  now?: () => number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What was stored, taking only what has the right shape (another version may have written it). */
function parse(raw: string | null): Kept {
  const kept: Kept = { at: 0, composer: {}, code: {} };
  let v: unknown;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return kept;
  }
  if (!isObject(v)) return kept;
  if (typeof v.at === 'number') kept.at = v.at;
  if (typeof v.route === 'string' && v.route.startsWith('#/')) kept.route = v.route;
  if (isObject(v.create) && typeof v.create.text === 'string') {
    const { text, choice } = v.create;
    kept.create = { text, choice: KIND_CHOICES.find((k) => k.id === choice)?.id ?? null };
  }
  for (const [id, d] of Object.entries(isObject(v.composer) ? v.composer : {})) {
    if (!isObject(d) || typeof d.text !== 'string') continue;
    const attachments = Array.isArray(d.attachments) ? d.attachments.filter((a): a is ID => typeof a === 'string') : [];
    kept.composer[id] = { text: d.text, attachments, overrides: isObject(d.overrides) ? d.overrides : null };
  }
  for (const [id, files] of Object.entries(isObject(v.code) ? v.code : {})) {
    const good = Object.entries(isObject(files) ? files : {}).filter(
      (e): e is [string, CodeDraft & Record<string, unknown>] => isObject(e[1]) && typeof e[1].text === 'string' && typeof e[1].base === 'number',
    );
    if (good.length) kept.code[id] = Object.fromEntries(good.map(([path, { text, base }]) => [path, { text, base }]));
  }
  return kept;
}

function browserStore(): KeepDraftsOptions['store'] {
  try {
    return window.localStorage;
  } catch {
    return undefined; // Storage is blocked (private modes, some embeds).
  }
}

/** Put back what was kept, then keep every change. Call once, before the app renders. */
export function keepDrafts({ store = browserStore(), keepRoute = false, now = Date.now }: KeepDraftsOptions = {}): void {
  if (!store) return;
  const read = () => {
    try {
      return parse(store.getItem(DRAFTS_KEY));
    } catch {
      return parse(null);
    }
  };

  const kept = read();
  if (kept.create) {
    draftPrompt.value = kept.create.text;
    draftChoice.value = kept.create.choice;
  }
  for (const [id, d] of Object.entries(kept.composer)) composerDraft(id).value = d;
  codeDrafts.value = kept.code;
  if (keepRoute && kept.route && !location.hash && now() - kept.at < RELOAD_MS) history.replaceState(history.state, '', kept.route);

  /** This window changed a draft. A second window that changed none must not write over the first's. */
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const composers = new Map<ID, ComposerDraft>();

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const next: Kept = dirty ? { at: now(), composer: {}, code: {} } : { ...read(), at: now() };
    if (keepRoute) next.route = location.hash;
    if (dirty) {
      // Drafts of deleted projects go with them. Until the list has loaded, keep them all.
      const known = appReady.peek() ? new Set(projectList.peek().map((p) => p.id)) : null;
      const alive = ([id]: [ID, unknown]) => !known || known.has(id);
      if (draftPrompt.peek()) next.create = { text: draftPrompt.peek(), choice: draftChoice.peek() };
      next.composer = Object.fromEntries([...composers].filter(([, d]) => d.text || d.attachments.length || d.overrides).filter(alive));
      next.code = Object.fromEntries(Object.entries(codeDrafts.peek()).filter(([, files]) => Object.keys(files).length).filter(alive));
    }
    for (const part of [next, { ...next, code: {} }]) {
      try {
        store.setItem(DRAFTS_KEY, JSON.stringify(part));
        return;
      } catch {
        // No room: the words matter more than the code edits, which can be large.
      }
    }
  };
  const changed = () => {
    dirty = true;
    timer ??= setTimeout(save, SAVE_MS);
  };
  const follow = (read: () => void) => {
    let first = true;
    effect(() => {
      read();
      if (first) first = false;
      else changed();
    });
  };

  follow(() => void (draftPrompt.value, draftChoice.value));
  follow(() => void codeDrafts.value);
  followComposerDrafts((id, draft) => follow(() => composers.set(id, draft.value)));

  const leaving = () => {
    if (dirty || keepRoute) save();
  };
  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leaving();
  });
}
