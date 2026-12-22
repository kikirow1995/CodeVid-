/**
 * Learning after a run: credit the shortcuts the run used (a win or a loss by the final check), then let the
 * librarian — a cheap model with structured output — propose up to three new library entries
 * from the finished project. Learning never fails a run; problems are logged.
 */
import type { ShortcutIndexEntry } from '../types';
import { contextBudget, isLimited } from './budget';
import { sanitizeDraft } from './drafts';
import { modelOfFamilies, resolveEffort } from './models';
import { LIBRARIAN_SCHEMA, LIBRARIAN_SYSTEM } from './prompts/librarian';
import { ROLE_TITLES } from './prompts/roles';
import { currentProject, type RunContext } from './run-context';
import { scrubSecrets } from './secrets';
import { AgentTracker, previewInput } from './tracker';
import { CancelledError, friendlyError, isCancelled, parseLooseJson, truncate, truncateBytes, uniq, utf8Bytes, withTimeout } from './util';

const MAX_ENTRIES = 3;
const FILES_BYTES_API = 120 * 1024;

/** The run's outcome for shortcut stats: none when no check ran. */
function qaOutcome(rc: RunContext): 'win' | 'loss' | undefined {
  const qa = rc.store.get().qa;
  if (rc.lastCheck?.ran !== true || !qa) return undefined;
  return qa.ok ? 'win' : 'loss';
}

/**
 * Usage stats for the shortcuts this run used: CV.lib references in the files it wrote (references
 * elsewhere in the project are earlier runs' use) and get_shortcut reads. A win when the final
 * check passed, a loss when it ran and failed.
 */
export async function recordShortcutUse(rc: RunContext): Promise<void> {
  const files = currentProject(rc).files;
  const written = Object.fromEntries([...rc.changedFiles].filter((path) => files[path]).map((path) => [path, files[path]]));
  let referenced: string[] = [];
  try {
    referenced = rc.deps.shortcuts.referencedIn(written);
  } catch {
    referenced = [];
  }
  const names = uniq([...referenced, ...rc.usedShortcuts]);
  if (!names.length) return;
  try {
    await rc.deps.shortcuts.recordUse(names, qaOutcome(rc));
  } catch (e) {
    rc.log('warn', `Couldn't update shortcut stats: ${truncate(friendlyError(e), 160)}`);
  }
}

export async function runLibrarian(rc: RunContext): Promise<void> {
  if (!rc.settings.learning.autoLearn || rc.changedFiles.size === 0) return;
  if (rc.lastCheck?.ran && rc.lastCheck.errors.length > 0) {
    rc.log('info', 'Skipped learning: the piece still has errors, so nothing in it is proven yet.');
    return;
  }
  rc.store.setStatus('learning');
  const model = modelOfFamilies(rc.models, ['sonnet', 'haiku'], rc.decision.workerModel);
  const effort = resolveEffort(rc.models, model, 'medium', rc.caps.efforts);
  const t = new AgentTracker(rc.store, { role: 'librarian', title: ROLE_TITLES.librarian, model, effort }, { showThinking: false });
  t.start();
  try {
    let index: ShortcutIndexEntry[] = [];
    try {
      index = await rc.deps.shortcuts.index({ query: rc.request.prompt.slice(0, 2000), limit: 60 });
    } catch {
      index = [];
    }
    const prompt = librarianPrompt(rc, index);
    const res = await withTimeout(150_000, rc.signal, (signal) =>
      rc.connection.complete({ model, effort, system: LIBRARIAN_SYSTEM, prompt, jsonSchema: LIBRARIAN_SCHEMA, maxTokens: 16_000, signal }),
    );
    rc.store.addCallUsage(res.modelUsed || model, res.usage, t.id);
    const raw = res.json ?? parseLooseJson(res.text);
    const proposals = raw && typeof raw === 'object' && Array.isArray((raw as { shortcuts?: unknown }).shortcuts) ? ((raw as { shortcuts: unknown[] }).shortcuts) : [];
    const saved: string[] = [];
    const status = rc.settings.learning.requireApproval ? 'pending' : 'active';
    for (const item of proposals.slice(0, MAX_ENTRIES)) {
      const checked = sanitizeDraft(item, rc.secrets());
      if (!checked.ok) {
        rc.log('info', `Librarian proposal skipped: ${truncate(checked.error, 160)}`);
        continue;
      }
      const d = checked.draft;
      const callId = t.syntheticStart('save_shortcut', previewInput('save_shortcut', { kind: d.kind, name: d.name, title: d.title }));
      try {
        const r = await rc.deps.shortcuts.save(d, { createdBy: 'ai', projectId: rc.request.projectId, runId: rc.runId, status });
        if (r.action === 'rejected' || !r.shortcut) {
          t.syntheticEnd(callId, `Not saved${r.reason ? `: ${truncate(r.reason, 120)}` : ''}`, true);
          continue;
        }
        rc.hooks.shortcutSaved({ id: r.shortcut.id, name: r.shortcut.name, action: r.action });
        saved.push(r.shortcut.name);
        t.syntheticEnd(callId, `${r.action === 'created' ? 'Saved' : r.action === 'updated' ? 'Updated' : 'Merged'} ${r.shortcut.kind} “${r.shortcut.name}”${status === 'pending' ? ' (waiting for approval)' : ''}`, false);
      } catch (e) {
        if (isCancelled(e, rc.signal)) throw new CancelledError();
        t.syntheticEnd(callId, truncate(scrubSecrets(friendlyError(e), rc.secrets()), 160), true);
      }
    }
    t.setText(saved.length ? `Added to the library: ${saved.join(', ')}.` : 'Nothing new worth saving from this run.');
    t.setStatus('done');
  } catch (e) {
    t.settleOpenCalls('error');
    if (isCancelled(e, rc.signal)) {
      t.setStatus('cancelled');
      throw new CancelledError();
    }
    const why = scrubSecrets(friendlyError(e), rc.secrets());
    t.setStatus('error', why);
    rc.log('warn', `Learning skipped: ${truncate(why, 200)}`);
  }
}

/** The librarian's user turn: request, outcome, media, the library index and the project files. */
export function librarianPrompt(rc: RunContext, index: ShortcutIndexEntry[]): string {
  const project = currentProject(rc);
  const run = rc.store.get();
  const outcome: string[] = [`Kind: ${rc.decision.kind} · style ${project.style} · ${project.aspect}${project.durationSec ? ` · ${project.durationSec} s` : ''}`];
  if (rc.lastCheck?.ran) outcome.push(rc.lastCheck.errors.length ? `Automatic check: ${rc.lastCheck.errors.length} error(s) remain.` : 'Automatic check: runs without errors.');
  else outcome.push('Automatic check: did not run.');
  if (run.qa?.review) outcome.push(`Visual review: ${run.qa.review.pass ? 'passed' : 'asked for changes'} — ${run.qa.review.summary}`);
  if (project.rating) outcome.push(`The user rated the previous result ${project.rating > 0 ? 'thumbs up' : 'thumbs down'}.`);
  const feedback = project.messages.filter((m) => m.role === 'system' && /^Feedback/i.test(m.text)).slice(-3);
  for (const f of feedback) outcome.push(truncate(f.text, 300));

  const media = rc.media.jobs().map((j) => `- ${j.assetName} (${j.capability}, ${j.status})${project.assets.find((a) => a.id === j.assetId)?.prompt ? `: ${truncate(project.assets.find((a) => a.id === j.assetId)?.prompt ?? '', 300)}` : ''}`);
  const used = uniq([...rc.usedShortcuts]);
  const lib = index.map((e) => `- [${e.kind}] ${e.name} — ${e.title}`).join('\n');

  const head = [
    `<request>\n${rc.request.prompt.trim()}\n</request>`,
    `<outcome>\n${outcome.join('\n')}\n</outcome>`,
    media.length ? `<generated_media>\n${media.join('\n')}\n</generated_media>` : '',
    used.length ? `<shortcuts_used>\n${used.join(', ')}\n</shortcuts_used>` : '',
    `<library_index>\n${lib || '(empty)'}\n</library_index>`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const tail = 'Propose up to three library entries that would help similar future requests, or none.';
  const budget = isLimited(rc.caps) ? contextBudget(rc.caps, utf8Bytes(LIBRARIAN_SYSTEM), utf8Bytes(head) + utf8Bytes(tail) + 2048) : FILES_BYTES_API;
  return `${head}\n\n${projectFiles(project.files, budget)}\n\n${tail}`;
}

function projectFiles(files: Record<string, { path: string; content: string }>, maxBytes: number): string {
  const order = Object.values(files).sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
  const blocks: string[] = [];
  let left = maxBytes - 64;
  for (const f of order) {
    const block = `<file path="${f.path}">\n${f.content}${f.content.endsWith('\n') ? '' : '\n'}</file>`;
    const size = utf8Bytes(block);
    if (size <= left) {
      blocks.push(block);
      left -= size;
    } else if (left > 2048) {
      blocks.push(truncateBytes(block, left, '\n…[truncated]\n</file>'));
      left = 0;
    }
  }
  return `<project_files>\n${blocks.join('\n')}\n</project_files>`;
}

function rank(path: string): number {
  return path === 'main.js' ? 0 : path === 'index.html' ? 1 : path.endsWith('.js') ? 2 : 3;
}
