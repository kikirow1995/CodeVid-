/**
 * Syntax checks with acorn (the app's CSP forbids eval/new Function). Results are cached per
 * source text, so rebuilding a document after one file changed only re-parses that file.
 */
import { parse } from 'acorn';
import type { BuiltDocument } from '../services';
import type { InlinedScript } from './assemble';

export type SyntaxIssue = BuiltDocument['syntaxErrors'][number];

interface RawIssue {
  /** 1-based. */
  line: number;
  /** 0-based. */
  column: number;
  message: string;
}

const CACHE_LIMIT = 200;
const caches = { script: new Map<string, RawIssue | null>(), module: new Map<string, RawIssue | null>() };

function parseIssue(code: string, module: boolean): RawIssue | null {
  try {
    parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true, locations: false });
    return null;
  } catch (err) {
    const e = err as { message?: unknown; loc?: { line: number; column: number } };
    const message = String(e.message ?? err).replace(/\s*\(\d+:\d+\)$/, '');
    return { line: e.loc?.line ?? 1, column: e.loc?.column ?? 0, message };
  }
}

function cachedIssue(code: string, module: boolean): RawIssue | null {
  const cache = module ? caches.module : caches.script;
  if (cache.has(code)) {
    const hit = cache.get(code) ?? null;
    // refresh recency
    cache.delete(code);
    cache.set(code, hit);
    return hit;
  }
  const issue = parseIssue(code, module);
  cache.set(code, issue);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return issue;
}

/** First syntax error of one script, with a 1-based line and column. */
export function checkSyntax(
  file: string,
  code: string,
  opts: { module?: boolean; lineOffset?: number; columnOffset?: number; end?: { line: number; column: number } } = {},
): SyntaxIssue | null {
  const raw = cachedIssue(code, !!opts.module);
  if (!raw) return null;
  let line = raw.line + (opts.lineOffset ?? 0);
  let column = Math.max(1, raw.column + 1 + (raw.line === 1 ? opts.columnOffset ?? 0 : 0));
  // An error inside wrapper text (e.g. the ")" closing a CV.lib function) means the code ended early.
  if (opts.end && (line > opts.end.line || (line === opts.end.line && column > opts.end.column))) ({ line, column } = opts.end);
  return { file, line, column, message: `SyntaxError: ${raw.message}` };
}

export function checkScripts(scripts: readonly InlinedScript[]): SyntaxIssue[] {
  const out: SyntaxIssue[] = [];
  for (const s of scripts) {
    const issue = checkSyntax(s.file, s.code, s);
    if (issue) out.push(issue);
  }
  return out;
}
