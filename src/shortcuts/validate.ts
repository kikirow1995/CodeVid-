/**
 * Shortcut validation: names, required fields, size caps, kind-specific checks (code must be
 * ONE function/object expression, templates need an entry file and safe paths, JSON kinds must
 * parse), a secret scan, and an optional headless run of a code shortcut's example.
 *
 * Syntax checks use acorn — the app's CSP forbids eval/new Function.
 */
import { parse, type Node as AcornNode, type Options as AcornOptions } from 'acorn';
import type { PreviewProject, PreviewService, ShortcutDraft } from '../services';
import type { HeadlessReport } from '../types';
import { referencedNames } from './references';
import { formatKb, isPlainRecord, isShortcutKind, normalizeLine, normalizeTags, normalizeText, utf8Bytes } from './util';

export const NAME_PATTERN = /^[a-z][a-zA-Z0-9]{2,47}$/;
/** CV.lib.define is a method, and Object.prototype members must not be shadowed. */
const RESERVED_NAMES = new Set([
  'define',
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
]);

export const LIMITS = {
  contentBytes: 24 * 1024,
  templateBytes: 300 * 1024,
  exampleBytes: 12 * 1024,
  paramsBytes: 4 * 1024,
  title: 120,
  description: 800,
  whenToUse: 800,
  templateFiles: 60,
  pathLength: 200,
} as const;

const ACORN: AcornOptions = { ecmaVersion: 'latest', sourceType: 'script', locations: true };

/** Key formats that must never end up in a shortcut (they are shared, exported and inlined into previews). */
const SECRET_PATTERNS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]{16,}/, 'an Anthropic API key'],
  [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/, 'an OpenAI API key'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}\b/, 'a fal API key'],
  [/\bsk_[0-9a-f]{48}\b/, 'an ElevenLabs API key'],
];

export class ShortcutValidationError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.length === 1 ? problems[0] : `Shortcut is not valid:\n• ${problems.join('\n• ')}`);
    this.name = 'ShortcutValidationError';
    this.problems = problems;
  }
}

// ───────────────────────────── names ─────────────────────────────

export function isValidName(name: string): boolean {
  return NAME_PATTERN.test(name) && !RESERVED_NAMES.has(name);
}

/** "Lower third (news)" → "lowerThirdNews"; '' when nothing usable is left. */
export function toCamelName(text: string): string {
  const words = (text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let name = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  name = name.replace(/^[^a-z]+/, '');
  if (name.length < 3) return '';
  return name.slice(0, 48);
}

/** A valid, free variant of `base` ("lowerThird" → "lowerThird2"), falling back to the title. */
export function suggestFreeName(base: string, isTaken: (name: string) => boolean, title?: string): string {
  let root = isValidName(base) ? base : toCamelName(base) || toCamelName(title || '') || 'shortcut';
  if (RESERVED_NAMES.has(root)) root += 'Lib';
  if (!isTaken(root)) return root;
  root = root.replace(/\d+$/, '') || root;
  if (root.length < 3) root = (root + 'lib').slice(0, 3);
  for (let i = 2; i < 10000; i++) {
    const suffix = String(i);
    const candidate = root.slice(0, 48 - suffix.length) + suffix;
    if (!isTaken(candidate)) return candidate;
  }
  return 'shortcut' + Math.floor(Math.random() * 1e9).toString(36);
}

// ───────────────────────────── drafts ─────────────────────────────

/** Coerce arbitrary input (model/tool JSON, imports, forms) into a clean draft. */
export function normalizeDraft(input: unknown): ShortcutDraft {
  const d = isPlainRecord(input) ? input : {};
  const draft: ShortcutDraft = {
    name: normalizeLine(d.name),
    kind: (isShortcutKind(d.kind) ? d.kind : normalizeLine(d.kind)) as ShortcutDraft['kind'],
    title: normalizeLine(d.title),
    description: normalizeText(d.description).trim(),
    whenToUse: normalizeText(d.whenToUse).trim(),
    tags: normalizeTags(d.tags),
    content: normalizeText(d.content),
  };
  if (isPlainRecord(d.files)) {
    const files: Record<string, string> = {};
    for (const [path, value] of Object.entries(d.files)) {
      const text = typeof value === 'string' ? value : isPlainRecord(value) && typeof value.content === 'string' ? value.content : null;
      if (text === null) continue;
      files[path.trim().replace(/^\.\//, '')] = normalizeText(text) + '\n';
    }
    draft.files = files;
  }
  const example = normalizeText(d.example);
  if (example) draft.example = example;
  const params = normalizeText(d.params);
  if (params) draft.params = params;
  return draft;
}

export interface ValidateOptions {
  /** Name collision check (the service handles same-name versioning before calling this). */
  isNameTaken?: (name: string) => boolean;
  /** Code shortcuts must ship an example that calls them (AI-made and built-in ones). */
  requireExample?: boolean;
}

/** Every problem with a draft, as human-readable sentences (empty = valid). */
export function validateDraft(d: ShortcutDraft, opts: ValidateOptions = {}): string[] {
  const problems: string[] = [];
  if (!d.name) problems.push('Add a name (camelCase, e.g. "lowerThird").');
  else if (!NAME_PATTERN.test(d.name))
    problems.push(`Name "${d.name.slice(0, 60)}" must be camelCase: start with a lowercase letter, letters/digits only, 3–48 characters (e.g. "${toCamelName(d.name) || 'lowerThird'}").`);
  else if (RESERVED_NAMES.has(d.name)) problems.push(`"${d.name}" is reserved; choose another name.`);
  else if (opts.isNameTaken?.(d.name)) problems.push(`The name "${d.name}" is already taken.`);

  if (!isShortcutKind(d.kind)) problems.push(`Kind must be one of code, template, recipe, prompt, style or preference (got "${String(d.kind).slice(0, 30)}").`);
  if (!d.title) problems.push('Add a title.');
  else if (d.title.length > LIMITS.title) problems.push(`Title is too long (max ${LIMITS.title} characters).`);
  if (!d.description) problems.push('Add a description (one or two sentences: what it does).');
  else if (d.description.length > LIMITS.description) problems.push(`Description is too long (max ${LIMITS.description} characters).`);
  if (!d.whenToUse) problems.push('Add "when to use" (when an agent should reach for it).');
  else if (d.whenToUse.length > LIMITS.whenToUse) problems.push(`"When to use" is too long (max ${LIMITS.whenToUse} characters).`);
  if (!d.content.trim()) problems.push(d.kind === 'code' ? 'Add the code (a function expression).' : 'Add the content.');

  const contentBytes = utf8Bytes(d.content);
  if (contentBytes > LIMITS.contentBytes) problems.push(`Content is ${formatKb(contentBytes)}; the limit is ${formatKb(LIMITS.contentBytes)}.`);
  if (d.example && utf8Bytes(d.example) > LIMITS.exampleBytes) problems.push(`Example is ${formatKb(utf8Bytes(d.example))}; the limit is ${formatKb(LIMITS.exampleBytes)}.`);
  if (d.params && utf8Bytes(d.params) > LIMITS.paramsBytes) problems.push(`Parameter docs are too long (max ${formatKb(LIMITS.paramsBytes)}).`);

  switch (d.kind) {
    case 'code':
      problems.push(...checkCodeDraft(d, opts));
      break;
    case 'template':
      problems.push(...checkTemplateFiles(d.files));
      break;
    case 'style':
      if (d.content.trim()) {
        const err = jsonProblem(d.content);
        if (err) problems.push(`Style content must be a JSON object: ${err}`);
      }
      break;
    default:
      if (d.files && Object.keys(d.files).length) problems.push('Only template shortcuts can have files.');
      break;
  }
  const secret = findSecret(d);
  if (secret) problems.push(`This shortcut seems to contain ${secret}. Remove it — keys belong in Settings only.`);
  return problems;
}

function jsonProblem(text: string): string | null {
  try {
    const v: unknown = JSON.parse(text);
    return isPlainRecord(v) ? null : 'expected an object { … }';
  } catch (e) {
    return e instanceof Error ? e.message : 'invalid JSON';
  }
}

export function findSecret(d: Pick<ShortcutDraft, 'content' | 'example' | 'params' | 'files' | 'description' | 'whenToUse'>): string | null {
  const texts = [d.content, d.example || '', d.params || '', d.description, d.whenToUse, ...Object.values(d.files || {})];
  for (const text of texts) for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) return what;
  return null;
}

// ───────────────────────────── code ─────────────────────────────

const ONE_EXPRESSION =
  'Code must be ONE function expression (e.g. "function lowerThird(opts) { … }") or object literal, with no statements around it — it is inlined as CV.lib.define(name, (code)).';

export type CodeForm =
  | { ok: true; form: 'function'; params: number; async: boolean }
  | { ok: true; form: 'object'; keys: string[] }
  | { ok: false; message: string; line?: number; column?: number };

function syntaxMessage(e: unknown): { message: string; line?: number; column?: number } {
  const err = e as { message?: string; loc?: { line: number; column: number } };
  const message = String(err?.message || 'syntax error').replace(/\s*\(\d+:\d+\)$/, '');
  return { message, line: err?.loc?.line, column: err?.loc?.column };
}

/**
 * The preview inlines code as `CV.lib.define(name, (CODE\n))` after trimming trailing
 * whitespace and semicolons; mirror that exactly so a trailing `// comment` or `;` is fine.
 */
export function normalizeLibCode(content: string): string {
  return content.replace(/[\s;]+$/, '');
}

/**
 * The preview inlines code shortcuts as CV.lib.define("name", (CODE)), so CODE must parse as
 * exactly one function (or arrow) expression or object literal inside parentheses.
 */
export function checkCodeSyntax(content: string): CodeForm {
  let program;
  const code = normalizeLibCode(content);
  try {
    program = parse('(' + code + '\n)', ACORN);
  } catch (e) {
    if (checkScriptSyntax(content).ok) return { ok: false, message: ONE_EXPRESSION };
    const m = syntaxMessage(e);
    return { ok: false, message: `Syntax error: ${m.message}`, line: m.line, column: m.line === 1 && m.column ? m.column - 1 : m.column };
  }
  const body = program.body;
  if (body.length !== 1 || body[0].type !== 'ExpressionStatement') return { ok: false, message: ONE_EXPRESSION };
  const expr = (body[0] as unknown as { expression: AcornNode }).expression as AcornNode & {
    params?: unknown[];
    async?: boolean;
    properties?: { type: string; key?: { type: string; name?: string; value?: unknown }; computed?: boolean }[];
  };
  if (expr.type === 'FunctionExpression' || expr.type === 'ArrowFunctionExpression') {
    return { ok: true, form: 'function', params: expr.params?.length || 0, async: !!expr.async };
  }
  if (expr.type === 'ObjectExpression') {
    const keys: string[] = [];
    for (const p of expr.properties || []) {
      if (p.type !== 'Property' || p.computed || !p.key) continue;
      if (p.key.type === 'Identifier' && p.key.name) keys.push(p.key.name);
      else if (p.key.type === 'Literal' && (typeof p.key.value === 'string' || typeof p.key.value === 'number')) keys.push(String(p.key.value));
    }
    return { ok: true, form: 'object', keys };
  }
  return { ok: false, message: `Code must be a function expression or an object literal (got ${expr.type.replace(/Expression$/, '').toLowerCase() || 'something else'}).` };
}

/** Classic-script syntax check (examples, template .js files). */
export function checkScriptSyntax(source: string): { ok: true } | { ok: false; message: string; line?: number; column?: number } {
  try {
    parse(source, ACORN);
    return { ok: true };
  } catch (e) {
    return { ok: false, ...syntaxMessage(e) };
  }
}

function checkCodeDraft(d: ShortcutDraft, opts: ValidateOptions): string[] {
  const problems: string[] = [];
  if (d.content.trim()) {
    const form = checkCodeSyntax(d.content);
    if (!form.ok) problems.push(form.line ? `${form.message} (line ${form.line})` : form.message);
  }
  if (d.example) {
    const ex = checkScriptSyntax(d.example);
    if (!ex.ok) problems.push(`Example: syntax error: ${ex.message}${ex.line ? ` (line ${ex.line})` : ''}`);
    else if (isValidName(d.name) && !referencedNames(d.example).includes(d.name)) problems.push(`The example should call CV.lib.${d.name}(…).`);
  } else if (opts.requireExample) {
    problems.push(`Add an example: a short project script that calls CV.lib.${d.name || 'name'}(…).`);
  }
  if (d.files && Object.keys(d.files).length) problems.push('Only template shortcuts can have files.');
  return problems;
}

// ───────────────────────────── templates ─────────────────────────────

export function isSafeProjectPath(path: string): boolean {
  if (!path || path.length > LIMITS.pathLength) return false;
  if (path.startsWith('/') || path.endsWith('/') || path.includes('\\') || path.includes('//')) return false;
  if (!/^[A-Za-z0-9._\-/ ]+$/.test(path)) return false;
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..' && seg.trim() === seg);
}

export function checkTemplateFiles(files: Record<string, string> | undefined): string[] {
  if (!files || !Object.keys(files).length) return ['A template needs its project files (index.html and/or .js files).'];
  const problems: string[] = [];
  const paths = Object.keys(files);
  if (paths.length > LIMITS.templateFiles) problems.push(`Templates can have at most ${LIMITS.templateFiles} files.`);
  const bad = paths.filter((p) => !isSafeProjectPath(p));
  if (bad.length) problems.push(`Invalid file path(s): ${bad.slice(0, 5).map((p) => JSON.stringify(p.slice(0, 80))).join(', ')} (relative POSIX paths, no "..").`);
  if (!paths.includes('index.html') && !paths.some((p) => p.endsWith('.js'))) problems.push('A template needs index.html or a .js entry file.');
  let total = 0;
  for (const p of paths) total += utf8Bytes(files[p]);
  if (total > LIMITS.templateBytes) problems.push(`Template files total ${formatKb(total)}; the limit is ${formatKb(LIMITS.templateBytes)}.`);
  for (const p of paths) {
    if (p.endsWith('.js')) {
      const r = checkScriptSyntax(files[p]);
      if (!r.ok) problems.push(`${p}: syntax error: ${r.message}${r.line ? ` (line ${r.line})` : ''}`);
    } else if (p.endsWith('.json')) {
      try {
        JSON.parse(files[p]);
      } catch (e) {
        problems.push(`${p}: invalid JSON (${e instanceof Error ? e.message : 'parse error'})`);
      }
    }
  }
  return problems;
}

// ───────────────────────────── API compatibility ─────────────────────────────

/** Why replacing `oldCode` with `newCode` would break projects that call it (null = compatible). */
export function apiBreak(oldCode: string, newCode: string): string | null {
  const a = checkCodeSyntax(oldCode);
  const b = checkCodeSyntax(newCode);
  if (!a.ok || !b.ok) return null;
  if (a.form !== b.form) return `it changes from ${a.form === 'function' ? 'a function' : 'an object'} to ${b.form === 'function' ? 'a function' : 'an object'}`;
  if (a.form === 'object' && b.form === 'object') {
    const missing = a.keys.filter((k) => !b.keys.includes(k));
    if (missing.length) return `it removes ${missing.slice(0, 6).join(', ')}`;
  }
  if (a.form === 'function' && b.form === 'function' && b.params < a.params) return `it takes fewer parameters (${a.params} → ${b.params})`;
  return null;
}

// ───────────────────────────── runtime check ─────────────────────────────

export interface RuntimeCheck {
  status: 'ok' | 'failed' | 'skipped';
  errors: string[];
  warnings: string[];
  /** Why the check was skipped. */
  reason?: string;
}

const FATAL_KINDS = new Set(['error', 'unhandledrejection', 'runtime', 'start']);

/** The project used to try a code shortcut: define it, then run its example. */
export function codeCheckProject(d: Pick<ShortcutDraft, 'name' | 'content' | 'example'>, now: number): PreviewProject {
  const main = `CV.lib.define(${JSON.stringify(d.name)}, (${normalizeLibCode(d.content)}\n));\n${d.example || ''}\n`;
  return {
    id: `shortcut-check-${d.name}`,
    title: `Shortcut check: ${d.name}`,
    aspect: '16:9',
    style: 'auto',
    durationSec: 3,
    files: { 'main.js': { path: 'main.js', content: main, updatedAt: now } },
    assets: [],
    seed: 1,
  };
}

function describeError(e: { message: string; source?: string; line?: number }): string {
  const where = e.source && e.line ? ` (${e.source}:${e.line})` : '';
  return `${e.message}`.slice(0, 300) + where;
}

/**
 * Run the example of a code shortcut headlessly. Only definite runtime errors fail the check;
 * a missing/broken preview, a timeout or a cancelled run skip it.
 */
export async function runtimeCheck(
  preview: PreviewService | undefined,
  d: Pick<ShortcutDraft, 'name' | 'content' | 'example'>,
  opts: { timeoutMs?: number; now?: number; signal?: AbortSignal } = {},
): Promise<RuntimeCheck> {
  if (!preview) return { status: 'skipped', errors: [], warnings: [], reason: 'preview unavailable' };
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const run = preview.runHeadless(codeCheckProject(d, opts.now ?? Date.now()), {
      duration: 3,
      captureTimes: [1.5],
      captureHeight: 144,
      simulateInput: true,
      timeoutMs,
      signal: ctrl.signal,
    });
    const timeout = new Promise<'timeout'>((resolve) => {
      // The preview enforces timeoutMs itself; this guards against a preview that never answers.
      timer = setTimeout(() => resolve('timeout'), timeoutMs + Math.min(5000, timeoutMs / 4));
    });
    const report = await Promise.race([run, timeout]);
    if (report === 'timeout') {
      ctrl.abort();
      run.catch(() => undefined);
      return { status: 'skipped', errors: [], warnings: [], reason: 'timed out' };
    }
    return interpretReport(report);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return { status: 'skipped', errors: [], warnings: [], reason: reason.slice(0, 200) };
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

export function interpretReport(report: HeadlessReport): RuntimeCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const e of report.errors || []) {
    if (FATAL_KINDS.has(e.kind)) errors.push(describeError(e));
    else warnings.push(describeError(e));
  }
  if (report.timedOut && !errors.length) return { status: 'skipped', errors, warnings, reason: 'timed out' };
  if (report.info?.assetsMissing?.length) warnings.push(`Missing assets: ${report.info.assetsMissing.slice(0, 5).join(', ')}`);
  return { status: errors.length ? 'failed' : 'ok', errors: [...new Set(errors)].slice(0, 5), warnings: [...new Set(warnings)].slice(0, 5) };
}
