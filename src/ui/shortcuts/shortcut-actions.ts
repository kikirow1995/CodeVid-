/** Library operations with human-readable feedback. Every function resolves (never rejects). */
import type { ID, ProjectKind, Shortcut } from '../../types';
import type { ShortcutDraft, ShortcutSaveResult } from '../../services';
import { actions } from '../../app/actions';
import { IMPORT_NOTE } from '../../shortcuts';
import { confirmDialog } from '../kit';
import { library, shortcutService } from './library-store';
import { duplicateDraft } from './shortcut-utils';

const UNAVAILABLE = 'The shortcut library isn’t available right now. Reload the app and try again.';

function message(e: unknown, fallback: string): string {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return m && m.length < 400 ? m : fallback;
}

/** "Proposed update of "lowerThird"" → "lowerThird" (pending proposals that replace an existing shortcut). */
export function proposalTarget(s: Pick<Shortcut, 'status' | 'history'>): string | undefined {
  if (s.status !== 'pending') return undefined;
  const note = s.history?.[0]?.note ?? '';
  return /^Proposed update of "([^"]+)"/.exec(note)?.[1];
}

/** A waiting update that came with an imported file rather than from Claude's own learning. */
export function isImportedProposal(s: Pick<Shortcut, 'status' | 'history'>): boolean {
  return s.status === 'pending' && (s.history?.[0]?.note ?? '').endsWith(IMPORT_NOTE);
}

export async function setStatus(s: Shortcut, status: Shortcut['status']): Promise<Shortcut | null> {
  const svc = shortcutService();
  if (!svc) {
    actions.toast(UNAVAILABLE, 'error');
    return null;
  }
  try {
    const saved = await svc.update(s.id, { status });
    if (status === 'active' && s.status === 'pending') {
      actions.haptic('success');
      actions.toast(saved.id !== s.id ? `Approved: “${saved.title}” updated to version ${saved.version}.` : `Approved. Claude can use “${saved.title}” now.`, 'success');
    } else if (status === 'archived') {
      actions.toast(`Archived “${s.title}”. Claude won’t use it.`, 'info', {
        action: { label: 'Undo', run: () => void setStatus({ ...s, status: 'archived' }, s.status) },
      });
    } else if (status === 'active') {
      actions.toast(`“${saved.title}” is active again.`, 'success');
    }
    return saved;
  } catch (e) {
    actions.toast(message(e, 'Couldn’t update the shortcut. Please try again.'), 'error');
    return null;
  }
}

export async function deleteShortcut(s: Shortcut): Promise<boolean> {
  const svc = shortcutService();
  if (!svc) {
    actions.toast(UNAVAILABLE, 'error');
    return false;
  }
  const builtin = s.createdBy === 'builtin';
  const ok = await confirmDialog({
    title: `Delete “${s.title}”?`,
    message:
      s.kind === 'code'
        ? `Projects that call CV.lib.${s.name} will stop working until Claude rewrites them.${builtin ? ' A deleted built-in doesn’t come back with app updates; archive it instead if you might want it later.' : ''}`
        : builtin
          ? 'A deleted built-in doesn’t come back with app updates. Archive it instead if you might want it later.'
          : 'Claude won’t be able to use it any more. This can’t be undone.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return false;
  try {
    await svc.remove(s.id);
    actions.haptic('medium');
    actions.toast(`Deleted “${s.title}”.`, 'info');
    return true;
  } catch (e) {
    actions.toast(message(e, 'Couldn’t delete the shortcut. Please try again.'), 'error');
    return false;
  }
}

/** Save a new shortcut; the result's reason is shown when the library merged or rejected it. */
export async function createShortcut(draft: ShortcutDraft): Promise<ShortcutSaveResult> {
  const svc = shortcutService();
  if (!svc) return { action: 'rejected', reason: UNAVAILABLE };
  try {
    return await svc.save(draft, { createdBy: 'user', status: 'active' });
  } catch (e) {
    return { action: 'rejected', reason: message(e, 'Couldn’t save the shortcut. Please try again.') };
  }
}

export async function updateShortcut(id: ID, patch: Partial<ShortcutDraft> & { note?: string }): Promise<{ shortcut?: Shortcut; error?: string }> {
  const svc = shortcutService();
  if (!svc) return { error: UNAVAILABLE };
  try {
    return { shortcut: await svc.update(id, patch) };
  } catch (e) {
    return { error: message(e, 'Couldn’t save your changes. Please try again.') };
  }
}

export async function duplicateShortcut(s: Shortcut): Promise<Shortcut | null> {
  const taken = library.peek().map((x) => x.name);
  const result = await createShortcut(duplicateDraft(s, taken));
  if (result.action === 'created' && result.shortcut) {
    actions.toast(`Duplicated as “${result.shortcut.title}”.`, 'success');
    return result.shortcut;
  }
  actions.toast(result.reason || 'Couldn’t duplicate the shortcut.', result.action === 'rejected' ? 'error' : 'info');
  return result.shortcut ?? null;
}

export async function restoreVersion(s: Shortcut, version: number): Promise<boolean> {
  const entry = s.history?.find((h) => h.version === version);
  if (!entry) return false;
  const ok = await confirmDialog({
    title: `Restore version ${version}?`,
    message: `The content goes back to version ${version} as a new version ${s.version + 1}. Title, description and tags stay as they are.`,
    confirmLabel: 'Restore',
  });
  if (!ok) return false;
  const { error } = await updateShortcut(s.id, { content: entry.content, note: `Restored version ${version}` });
  if (error) {
    actions.toast(error, 'error');
    return false;
  }
  actions.toast(`Restored version ${version}.`, 'success');
  return true;
}

const PROJECT_KINDS: readonly ProjectKind[] = ['video', 'graphic', 'scene', 'movie', 'game', 'environment'];

export async function startFromTemplate(s: Shortcut): Promise<void> {
  try {
    const kind = s.tags.map((t) => t.toLowerCase()).find((t): t is ProjectKind => (PROJECT_KINDS as readonly string[]).includes(t));
    const project = await actions.createProject({ templateShortcutId: s.id, title: s.title.slice(0, 80), ...(kind ? { kind } : {}) });
    actions.haptic('light');
    actions.navigate({ name: 'studio', projectId: project.id });
  } catch (e) {
    actions.toast(message(e, 'Couldn’t create the project. Please try again.'), 'error');
  }
}

/**
 * What an import did, for the toast. Items that would change an existing shortcut are counted in
 * `added` and in `proposed`: they wait in the review inbox and change nothing until approved.
 */
export function importSummary(r: { added: number; updated: number; skipped: number; proposed?: number }): { text: string; tone: 'success' | 'info' } {
  const proposed = r.proposed ?? 0;
  const added = Math.max(0, r.added - proposed);
  const parts = [added && `${added} added`, r.updated && `${r.updated} updated`, r.skipped && `${r.skipped} skipped`].filter(Boolean);
  const review = proposed
    ? `${proposed} would change ${proposed === 1 ? 'a shortcut' : 'shortcuts'} you already have: review ${proposed === 1 ? 'it' : 'them'} in the Learning inbox before ${proposed === 1 ? 'it is' : 'they are'} used.`
    : '';
  const main = parts.length ? `Imported shortcuts: ${parts.join(', ')}.` : review ? '' : 'Nothing new to import.';
  return { text: [main, review].filter(Boolean).join(' '), tone: added || r.updated || proposed ? 'success' : 'info' };
}

export async function importLibrary(file: File): Promise<void> {
  const svc = shortcutService();
  if (!svc) {
    actions.toast(UNAVAILABLE, 'error');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    actions.toast('That file is too large to be a shortcuts export.', 'error');
    return;
  }
  try {
    const result = await svc.importJson(await file.text());
    const { text, tone } = importSummary(result);
    actions.toast(text, tone, result.proposed ? { timeoutMs: 8000 } : undefined);
  } catch (e) {
    actions.toast(message(e, 'That file isn’t a CodeVid shortcuts export.'), 'error');
  }
}

export async function exportLibrary(): Promise<void> {
  const svc = shortcutService();
  if (!svc) {
    actions.toast(UNAVAILABLE, 'error');
    return;
  }
  try {
    const json = await svc.exportJson();
    const date = new Date().toISOString().slice(0, 10);
    await actions.saveFile(new Blob([json], { type: 'application/json' }), `codevid-shortcuts-${date}.json`);
  } catch (e) {
    actions.toast(message(e, 'Couldn’t export your shortcuts.'), 'error');
  }
}
