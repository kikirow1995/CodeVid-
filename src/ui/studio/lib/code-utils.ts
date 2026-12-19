/** Code tab helpers: file stats, ordering, path validation, syntax checks, error matching. */
import * as acorn from 'acorn';
import type { ProjectFile } from '../../../types';
import type { PreviewError } from '../../../types';
import { normalizeSourcePath } from './run-format';

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined;
const statsCache = new WeakMap<ProjectFile, { bytes: number; lines: number }>();

export function countLines(text: string): number {
  if (!text) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.endsWith('\n') ? n - 1 : n;
}

export function byteLength(text: string): number {
  return encoder ? encoder.encode(text).length : text.length;
}

/** Size and line count (cached per file revision object). */
export function fileStats(file: ProjectFile): { bytes: number; lines: number } {
  let s = statsCache.get(file);
  if (!s) {
    s = { bytes: byteLength(file.content), lines: countLines(file.content) };
    statsCache.set(file, s);
  }
  return s;
}

const TYPE_ORDER: Record<string, number> = { html: 0, css: 1, js: 2, mjs: 2, json: 3 };

/** index.html first, main.js last among scripts (matches load order), then by type and name. */
export function sortPaths(paths: readonly string[]): string[] {
  const rank = (p: string) => {
    if (p === 'index.html') return -2;
    if (p === 'main.js') return 2.5;
    const ext = extOf(p);
    return TYPE_ORDER[ext] ?? 4;
  };
  return [...paths].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function extOf(path: string): string {
  const base = path.split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function languageOf(path: string): 'html' | 'css' | 'js' | 'json' | 'md' | 'text' {
  const ext = extOf(path);
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'js';
  if (ext === 'json') return 'json';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return 'text';
}

/** Validates a new project file path (POSIX, relative, no "..", sensible characters). Returns an error or null. */
export function validateNewPath(raw: string, existing: readonly string[]): string | null {
  const path = raw.trim();
  if (!path) return 'Enter a file name, e.g. scene.js';
  if (path.startsWith('/')) return 'Use a relative path without a leading "/"';
  if (path.includes('\\')) return 'Use "/" to separate folders';
  if (path.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return 'Folders can’t be empty, "." or ".."';
  if (!/^[\w.\- /]+$/.test(path)) return 'Use letters, numbers, dashes, dots and underscores';
  if (path.length > 120) return 'That path is too long';
  if (!extOf(path)) return 'Add an extension, e.g. .js, .css or .html';
  if (existing.includes(path)) return 'A file with that name already exists';
  return null;
}

/** Starter content for a new file, so it's obvious where code goes. */
export function starterContent(path: string): string {
  switch (languageOf(path)) {
    case 'js':
      return `// ${path}\n// Classic script: shares one global scope with the other project files. Use CV time (t, dt) for animation.\n`;
    case 'css':
      return `/* ${path} */\n`;
    case 'html':
      return '<!-- markup inside <body> -->\n';
    case 'json':
      return '{}\n';
    default:
      return '';
  }
}

/** Preview errors that point into `path`. */
export function errorsForFile(errors: readonly PreviewError[], path: string): PreviewError[] {
  return errors.filter((e) => !!e.source && normalizeSourcePath(e.source) === path);
}

export interface SyntaxProblem {
  line: number;
  column: number;
  message: string;
}

type AcornLike = { parse(code: string, opts: Record<string, unknown>): unknown };
// acorn is in the main bundle already (agents, preview and shortcuts parse code too): import it statically.
const bundledAcorn = acorn as unknown as AcornLike;

/** Parse a classic script with acorn (CSP-safe — no eval). Resolves null when the code parses. */
export async function checkJsSyntax(code: string, load: () => Promise<AcornLike> = async () => bundledAcorn): Promise<SyntaxProblem | null> {
  const acorn = await load();
  try {
    acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, locations: false });
    return null;
  } catch (e) {
    const err = e as { message?: string; loc?: { line: number; column: number } };
    const message = (err.message ?? 'Syntax error').replace(/\s*\(\d+:\d+\)\s*$/, '');
    return { line: err.loc?.line ?? 1, column: (err.loc?.column ?? 0) + 1, message };
  }
}
