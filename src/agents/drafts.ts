/**
 * Shortcut drafts from agents (save_shortcut, inline SHORTCUT blocks, the librarian) are checked
 * and tidied here before they reach the shortcut service, so agents get a precise error they can
 * act on. The service still runs its own validation (syntax, example run, dedupe).
 */
import { parseExpressionAt } from 'acorn';
import { checkFile } from './lint';
import type { ShortcutDraft } from '../services';
import type { ShortcutKind } from '../types';
import { normalizePath } from './paths';
import { containsSecret } from './secrets';
import { truncate, utf8Bytes } from './util';

export const SHORTCUT_KINDS: ShortcutKind[] = ['code', 'template', 'recipe', 'prompt', 'style', 'preference'];

const MAX_CONTENT_BYTES = 64 * 1024;
const MAX_TEMPLATE_BYTES = 256 * 1024;

export type DraftResult = { ok: true; draft: ShortcutDraft } | { ok: false; error: string };

/** "glow title" / "glow-title" / "GlowTitle" → "glowTitle". Empty when nothing usable remains. */
export function camelName(raw: string): string {
  const words = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return '';
  const name = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  const clean = name.replace(/^[0-9]+/, '');
  return clean.slice(0, 48);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Validate and normalise a draft. `files` may be a path→content object or a [{path, content}] list. */
export function sanitizeDraft(raw: unknown, secrets: string[] = []): DraftResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'A shortcut must be an object with name, kind, title, description, whenToUse, tags and content.' };
  const r = raw as Record<string, unknown>;

  const kind = str(r.kind).toLowerCase() as ShortcutKind;
  if (!SHORTCUT_KINDS.includes(kind)) return { ok: false, error: `kind must be one of ${SHORTCUT_KINDS.join(', ')}.` };

  const name = /^[a-z][A-Za-z0-9]*$/.test(str(r.name)) ? str(r.name).slice(0, 48) : camelName(str(r.name));
  if (!name) return { ok: false, error: 'name must be a camelCase identifier such as "neonTitle" (for code shortcuts it becomes CV.lib.<name>).' };

  const title = truncate(str(r.title) || name, 80);
  const description = truncate(str(r.description), 600);
  if (!description) return { ok: false, error: 'description is required: one or two sentences on what it does.' };
  const whenToUse = truncate(str(r.whenToUse) || description, 600);
  const tags = (Array.isArray(r.tags) ? r.tags : typeof r.tags === 'string' ? r.tags.split(',') : [])
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().toLowerCase().slice(0, 24))
    .filter(Boolean)
    .slice(0, 8);

  const content = typeof r.content === 'string' ? r.content.trim() : '';
  if (!content) return { ok: false, error: 'content is required.' };
  if (utf8Bytes(content) > MAX_CONTENT_BYTES) return { ok: false, error: `content is too large (max ${MAX_CONTENT_BYTES / 1024} KB). Keep shortcuts focused.` };

  const draft: ShortcutDraft = { name, kind, title, description, whenToUse, tags, content };
  const example = typeof r.example === 'string' ? r.example.trim() : '';
  const params = typeof r.params === 'string' ? r.params.trim() : '';
  if (example) draft.example = example;
  if (params) draft.params = params;

  if (kind === 'code') {
    const err = functionExpressionError(content);
    if (err) return { ok: false, error: `content of a code shortcut must be one JavaScript function expression, e.g. "function (text, opts = {}) { … }": ${err}` };
    // A wrong name in here would break every project that uses the shortcut later.
    const wrong = checkFile('content.js', `(${content.replace(/;\s*$/, '')}\n)`).filter((i) => i.severity === 'error');
    if (wrong.length) return { ok: false, error: `content uses names CV doesn't have:\n${wrong.map((i) => `- line ${i.line}: ${i.message}`).join('\n')}` };
  }
  if (kind === 'style') {
    try {
      const parsed: unknown = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    } catch {
      return { ok: false, error: 'content of a style shortcut must be a JSON object (palette, fonts, fx, motion, music…).' };
    }
  }
  if (kind === 'template') {
    const files = templateFiles(r.files);
    if ('error' in files) return { ok: false, error: files.error };
    if (!files.files['index.html']) return { ok: false, error: 'A template needs its complete project in files, including index.html.' };
    draft.files = files.files;
  }

  const all = [name, title, description, whenToUse, content, example, params, ...Object.values(draft.files ?? {})].join('\n');
  if (containsSecret(all, secrets)) return { ok: false, error: 'The shortcut contains an API key. Remove it — keys must never be stored in the library.' };
  return { ok: true, draft };
}

function templateFiles(raw: unknown): { files: Record<string, string> } | { error: string } {
  const entries: [unknown, unknown][] = Array.isArray(raw)
    ? raw.map((f) => (f && typeof f === 'object' ? [(f as Record<string, unknown>).path, (f as Record<string, unknown>).content] : [undefined, undefined]))
    : raw && typeof raw === 'object'
      ? Object.entries(raw as Record<string, unknown>)
      : [];
  if (!entries.length) return { error: 'A template needs files: the complete starter project (index.html, main.js, …).' };
  const files: Record<string, string> = {};
  let total = 0;
  for (const [p, c] of entries) {
    const path = normalizePath(p);
    if (!path.ok) return { error: `Template file: ${path.error}` };
    if (typeof c !== 'string') return { error: `Template file ${path.path} needs its content as a string.` };
    total += utf8Bytes(c);
    files[path.path] = c;
  }
  if (total > MAX_TEMPLATE_BYTES) return { error: `The template is too large (max ${MAX_TEMPLATE_BYTES / 1024} KB in all).` };
  return { files };
}

/** null when `code` is exactly one function or arrow function expression. */
export function functionExpressionError(code: string): string | null {
  const src = code.trim().replace(/;+\s*$/, '');
  try {
    const node = parseExpressionAt(src, 0, { ecmaVersion: 'latest' }) as unknown as { type: string; end: number };
    if (node.type !== 'FunctionExpression' && node.type !== 'ArrowFunctionExpression') return `it is a ${node.type}, not a function.`;
    const rest = src.slice(node.end).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim();
    if (rest) return 'there is more code after the function; put helpers inside it.';
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'it does not parse.';
  }
}
