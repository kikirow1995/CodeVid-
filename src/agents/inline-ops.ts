/**
 * Applies inline-protocol operations (Claude-account mode) with the same rules the API-mode
 * tools enforce: valid paths, file ownership in teams, size limits, no API keys in files, exact
 * edits, media requests through the run's MediaManager, shortcuts through the library.
 */
import { applyEdits } from './edit';
import { sanitizeDraft } from './drafts';
import type { InlineOp } from './inline-protocol';
import { checkFile, formatIssue } from './lint';
import { checkContentSize, extensionOf, normalizePath, ownershipError } from './paths';
import { containsSecret, scrubSecrets } from './secrets';
import type { ToolEnv } from './tools';
import { countLines, friendlyError, truncate } from './util';

export type OpOutcome =
  | { ok: true; summary: string; path?: string; preview?: string; note?: string }
  | { ok: false; error: string };

/** Tool name and input an inline operation is shown as in the activity feed. */
export function opAsToolCall(op: InlineOp): { name: string; input: Record<string, unknown> } {
  switch (op.type) {
    case 'file':
      return { name: 'write_file', input: { path: op.path, content: op.content } };
    case 'edit':
      return { name: 'edit_file', input: { path: op.path, find: op.edits[0]?.find ?? '', replace: op.edits[0]?.replace ?? '' } };
    case 'delete':
      return { name: 'delete_file', input: { path: op.path } };
    case 'media':
      return { name: `generate_${op.capability}`, input: op.request ?? {} };
    case 'shortcut':
      return { name: 'save_shortcut', input: op.draft ?? {} };
  }
}

/** Stable identity of an operation: a re-sent stream repeats operations already applied. */
export function opSignature(op: InlineOp): string {
  switch (op.type) {
    case 'file':
      return `file:${op.path}:${op.content.length}:${hash(op.content)}`;
    case 'edit':
      return `edit:${op.path}:${hash(JSON.stringify(op.edits))}`;
    case 'delete':
      return `delete:${op.path}`;
    case 'media':
      return `media:${op.capability}:${hash(op.raw)}`;
    case 'shortcut':
      return `shortcut:${hash(op.raw)}`;
  }
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export async function applyInlineOp(op: InlineOp, env: ToolEnv): Promise<OpOutcome> {
  try {
    switch (op.type) {
      case 'file':
        return await writeOp(env, op.path, op.content);
      case 'edit':
        return await editOp(env, op);
      case 'delete':
        return await deleteOp(env, op.path);
      case 'media':
        return await mediaOp(env, op);
      case 'shortcut':
        return await shortcutOp(env, op);
    }
  } catch (e) {
    return { ok: false, error: scrubSecrets(friendlyError(e), env.secrets()) };
  }
}

function checkPath(env: ToolEnv, raw: string): { path: string } | { error: string } {
  const p = normalizePath(raw);
  if (!p.ok) return { error: p.error };
  const own = ownershipError(p.path, env.owned);
  if (own) return { error: own };
  return { path: p.path };
}

function lintNote(path: string, content: string): string | undefined {
  const ext = extensionOf(path);
  if (ext !== '.js' && ext !== '.html') return undefined;
  const errors = checkFile(path, content).filter((i) => i.severity === 'error');
  return errors.length ? errors.slice(0, 4).map(formatIssue).join('\n') : undefined;
}

async function writeOp(env: ToolEnv, rawPath: string, content: string): Promise<OpOutcome> {
  const c = checkPath(env, rawPath);
  if ('error' in c) return { ok: false, error: `FILE ${rawPath}: ${c.error}` };
  const size = checkContentSize(c.path, content);
  if (size) return { ok: false, error: `FILE ${c.path}: ${size}` };
  if (containsSecret(content, env.secrets())) return { ok: false, error: `FILE ${c.path}: the content contains an API key. Keys must never be written into project files.` };
  const existed = !!env.projects.get(env.projectId)?.files[c.path];
  await env.projects.writeFile(env.projectId, c.path, content);
  env.hooks.fileChanged(c.path, 'write');
  const note = lintNote(c.path, content);
  return {
    ok: true,
    path: c.path,
    summary: `${existed ? 'Rewrote' : 'Wrote'} ${c.path} (${countLines(content)} lines)${note ? ' — has errors' : ''}`,
    preview: `${c.path}\n${content.slice(0, 300)}`.trimEnd(),
    note,
  };
}

async function editOp(env: ToolEnv, op: Extract<InlineOp, { type: 'edit' }>): Promise<OpOutcome> {
  const c = checkPath(env, op.path);
  if ('error' in c) return { ok: false, error: `EDIT ${op.path}: ${c.error}` };
  if (op.error) return { ok: false, error: `EDIT ${c.path}: ${op.error}` };
  const file = env.projects.get(env.projectId)?.files[c.path];
  if (!file) return { ok: false, error: `EDIT ${c.path}: the file doesn't exist. Create it with a FILE block.` };
  if (op.edits.some((e) => containsSecret(e.replace, env.secrets()))) return { ok: false, error: `EDIT ${c.path}: the replacement contains an API key. Keys must never be written into project files.` };
  const r = applyEdits(file.content, op.edits.map((e) => ({ find: e.find, replace: e.replace })));
  if (!r.ok) return { ok: false, error: `EDIT ${c.path}: ${r.error}` };
  const size = checkContentSize(c.path, r.content);
  if (size) return { ok: false, error: `EDIT ${c.path}: ${size}` };
  await env.projects.writeFile(env.projectId, c.path, r.content);
  env.hooks.fileChanged(c.path, 'edit');
  const note = lintNote(c.path, r.content);
  const n = op.edits.length;
  return { ok: true, path: c.path, summary: `Edited ${c.path}${n > 1 ? ` (${n} changes)` : ''}${note ? ' — has errors' : ''}`, note };
}

async function deleteOp(env: ToolEnv, rawPath: string): Promise<OpOutcome> {
  const c = checkPath(env, rawPath);
  if ('error' in c) return { ok: false, error: `DELETE ${rawPath}: ${c.error}` };
  if (!env.projects.get(env.projectId)?.files[c.path]) return { ok: true, summary: `${c.path} was already gone` };
  await env.projects.deleteFile(env.projectId, c.path);
  env.hooks.fileChanged(c.path, 'delete');
  return { ok: true, path: c.path, summary: `Deleted ${c.path}` };
}

async function mediaOp(env: ToolEnv, op: Extract<InlineOp, { type: 'media' }>): Promise<OpOutcome> {
  if (op.error || !op.request) return { ok: false, error: `MEDIA ${op.capability}: ${op.error ?? 'missing request'}` };
  const r = await env.media.start(op.capability, op.request);
  if (!r.ok) return { ok: false, error: `MEDIA ${op.capability}: ${r.error}` };
  const asked = typeof op.request.name === 'string' ? op.request.name.trim() : '';
  const name = r.job.assetName;
  // The asset name decides what the code must reference: tell the agent when it changed.
  const note = asked && asked !== name ? `The ${op.capability} asset "${asked}" was created as "${name}" (that name was taken or needed another extension). Reference it as "${name}".` : undefined;
  return { ok: true, summary: `Generating ${op.capability} ${name}`, note };
}

async function shortcutOp(env: ToolEnv, op: Extract<InlineOp, { type: 'shortcut' }>): Promise<OpOutcome> {
  // The user turned off learning from builds: skip the block (nothing for the agent to fix).
  if (!env.learning()) return { ok: true, summary: 'Not saved: learning from builds is off in Settings' };
  if (op.error || !op.draft) return { ok: false, error: `SHORTCUT: ${op.error ?? 'missing JSON'}` };
  const checked = sanitizeDraft(op.draft, env.secrets());
  if (!checked.ok) return { ok: false, error: `SHORTCUT: ${checked.error}` };
  const status = env.shortcutStatus();
  const res = await env.shortcuts.save(checked.draft, { createdBy: 'ai', projectId: env.projectId, runId: env.runId, status });
  if (res.action === 'rejected' || !res.shortcut) return { ok: false, error: `SHORTCUT ${checked.draft.name}: the library rejected it${res.reason ? ` — ${truncate(res.reason, 200)}` : ''}.` };
  env.hooks.shortcutSaved({ id: res.shortcut.id, name: res.shortcut.name, action: res.action });
  return { ok: true, summary: `${res.action === 'created' ? 'Saved' : res.action === 'updated' ? 'Updated' : 'Merged'} shortcut ${res.shortcut.name}` };
}
