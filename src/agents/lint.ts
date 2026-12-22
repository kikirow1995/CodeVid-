/**
 * Static checks for generated project scripts (acorn, no eval — the app CSP forbids it):
 * syntax errors, import/export in classic scripts, top-level names that collide across files
 * (they share one global scope, so a collision stops the second script from running), names and
 * options that aren't in the CV API (api-check.ts), and habits that break pausing/seeking/export
 * (Math.random, setTimeout/setInterval).
 */
import { parse } from 'acorn';
import { checkApi, type AstNode as Node } from './api-check';
import { extensionOf } from './paths';

export interface ScriptIssue {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
}

interface ScriptUnit {
  file: string;
  code: string;
  /** Line offset of `code` inside `file` (inline <script> in HTML). */
  lineOffset: number;
  module: boolean;
}

interface TopLevelName {
  name: string;
  kind: 'lexical' | 'var' | 'function';
  file: string;
  line: number;
}

/** Names that must not be declared at the top level of a classic script. */
const RESERVED: Record<string, string> = {
  CV: 'it would hide the CodeVid runtime (window.CV)',
  THREE: 'it would hide three.js (window.THREE) that the 3D kit provides',
  window: 'it is a built-in global',
  document: 'it is a built-in global',
  location: 'it is a built-in global',
  top: 'it is a built-in global (window.top)',
  undefined: 'it is a built-in global',
  NaN: 'it is a built-in global',
  Infinity: 'it is a built-in global',
};

/** Check one file (JS, or HTML with inline scripts). */
export function checkFile(path: string, content: string): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  for (const unit of scriptUnits(path, content)) issues.push(...checkUnit(unit, null, []));
  return issues;
}

/** Check every script in the project, including cross-file name collisions. */
export function checkProject(files: Record<string, { content: string }>): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  const names: TopLevelName[] = [];
  const units = Object.keys(files).sort().flatMap((path) => scriptUnits(path, files[path].content));
  const added = units.flatMap((u) => addedToCV(u.code));
  for (const unit of units) issues.push(...checkUnit(unit, names, added));
  issues.push(...collisions(names));
  return issues;
}

/** Names the project puts on CV itself (`CV.score = …`), so its other files may use them. */
function addedToCV(code: string): string[] {
  return [...code.matchAll(/\bCV(?:\.[\w$]+)*\.([\w$]+)\s*=(?![=>])/g)].map((m) => m[1]);
}

export function formatIssue(i: ScriptIssue): string {
  return `${i.file}:${i.line}:${i.column} ${i.severity === 'error' ? 'error' : 'warning'}: ${i.message}`;
}

function scriptUnits(path: string, content: string): ScriptUnit[] {
  const ext = extensionOf(path);
  if (ext === '.js') return [{ file: path, code: content, lineOffset: 0, module: false }];
  if (ext !== '.html') return [];
  const out: ScriptUnit[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    const attrs = m[1];
    if (/\bsrc\s*=/.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? '';
    const isModule = type === 'module';
    if (type && !isModule && type !== 'text/javascript' && type !== 'application/javascript') continue;
    const bodyStart = m.index + m[0].indexOf('>') + 1;
    const lineOffset = countNewlines(content, bodyStart);
    if (m[2].trim()) out.push({ file: path, code: m[2], lineOffset, module: isModule });
  }
  return out;
}

function countNewlines(s: string, end: number): number {
  let n = 0;
  for (let i = 0; i < end; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}

function checkUnit(unit: ScriptUnit, names: TopLevelName[] | null, added: string[]): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  let ast: Node;
  try {
    ast = parse(unit.code, { ecmaVersion: 'latest', sourceType: unit.module ? 'module' : 'script', locations: true, allowHashBang: true }) as unknown as Node;
  } catch (e) {
    const err = e as { message?: string; loc?: { line: number; column: number } };
    const raw = (err.message ?? 'Syntax error').replace(/\s*\(\d+:\d+\)\s*$/, '');
    issues.push({
      file: unit.file,
      line: (err.loc?.line ?? 1) + unit.lineOffset,
      column: (err.loc?.column ?? 0) + 1,
      message: !unit.module && onlyTopLevelAwait(unit.code) ? TOP_LEVEL_AWAIT : explainSyntaxError(raw),
      severity: 'error',
    });
    return issues;
  }
  if (!unit.module) {
    const body = (ast.body as Node[]) ?? [];
    for (const stmt of body) collectTopLevel(stmt, unit, names, issues);
  }
  for (const { node, message, severity } of checkApi(ast, { added })) {
    issues.push({ file: unit.file, line: (node.loc?.start.line ?? 1) + unit.lineOffset, column: (node.loc?.start.column ?? 0) + 1, message, severity });
  }
  scanHabits(ast, unit, issues);
  return issues;
}

const TOP_LEVEL_AWAIT = 'Top-level await is not allowed in classic scripts — put async setup inside CV.start(async () => { … }).';

/** In a classic script `await x` at the top level is a plain syntax error; it parses once top-level await is allowed. */
function onlyTopLevelAwait(code: string): boolean {
  if (!/\bawait\b/.test(code)) return false;
  try {
    parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowAwaitOutsideFunction: true, allowHashBang: true });
    return true;
  } catch {
    return false;
  }
}

function explainSyntaxError(message: string): string {
  if (/'import' and 'export' may appear only with 'sourceType: module'/.test(message)) {
    return 'import/export is not available: project .js files are classic scripts sharing one global scope. Share code through a namespace object on window instead.';
  }
  if (/Cannot use keyword 'await' outside an async function/.test(message) || /await is only valid/i.test(message)) {
    return `${message}. Top-level await is not allowed in classic scripts — put async setup inside CV.start(async () => { … }).`;
  }
  return message;
}

function collectTopLevel(stmt: Node, unit: ScriptUnit, names: TopLevelName[] | null, issues: ScriptIssue[]): void {
  const add = (name: string, kind: TopLevelName['kind'], node: Node) => {
    const line = (node.loc?.start.line ?? 1) + unit.lineOffset;
    if (RESERVED[name] !== undefined && (kind === 'lexical' || name === 'CV' || name === 'THREE')) {
      issues.push({ file: unit.file, line, column: (node.loc?.start.column ?? 0) + 1, message: `Don't declare a top-level "${name}": ${RESERVED[name]}.`, severity: 'error' });
    }
    names?.push({ name, kind, file: unit.file, line });
  };
  if (stmt.type === 'VariableDeclaration') {
    const kind = stmt.kind === 'var' ? 'var' : 'lexical';
    for (const d of (stmt.declarations as Node[]) ?? []) for (const id of patternNames(d.id as Node)) add(id.name, kind, id.node);
  } else if (stmt.type === 'FunctionDeclaration' && stmt.id) {
    add((stmt.id as Node).name as string, 'function', stmt);
  } else if (stmt.type === 'ClassDeclaration' && stmt.id) {
    add((stmt.id as Node).name as string, 'lexical', stmt);
  }
}

function patternNames(p: Node | null | undefined): { name: string; node: Node }[] {
  if (!p) return [];
  switch (p.type) {
    case 'Identifier':
      return [{ name: p.name as string, node: p }];
    case 'ObjectPattern':
      return ((p.properties as Node[]) ?? []).flatMap((prop) => patternNames((prop.type === 'RestElement' ? prop.argument : prop.value) as Node));
    case 'ArrayPattern':
      return ((p.elements as (Node | null)[]) ?? []).flatMap((el) => patternNames(el));
    case 'RestElement':
      return patternNames(p.argument as Node);
    case 'AssignmentPattern':
      return patternNames(p.left as Node);
    default:
      return [];
  }
}

function collisions(names: TopLevelName[]): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  const byName = new Map<string, TopLevelName[]>();
  for (const n of names) {
    const list = byName.get(n.name) ?? [];
    list.push(n);
    byName.set(n.name, list);
  }
  for (const [name, list] of byName) {
    const files = new Set(list.map((n) => n.file));
    if (files.size < 2) continue;
    const where = list.map((n) => `${n.file}:${n.line}`).join(', ');
    if (list.some((n) => n.kind === 'lexical')) {
      const second = list[1];
      issues.push({
        file: second.file,
        line: second.line,
        column: 1,
        message: `"${name}" is declared at the top level of several files (${where}). All scripts share one global scope, so the later script fails with "Identifier '${name}' has already been declared" and does not run. Wrap each file in an IIFE and share through one namespace object.`,
        severity: 'error',
      });
    } else if (list.filter((n) => n.kind === 'function').length > 1) {
      const second = list[1];
      issues.push({ file: second.file, line: second.line, column: 1, message: `function "${name}" is defined in several files (${where}); the last one loaded silently replaces the others.`, severity: 'warning' });
    }
  }
  return issues;
}

/** Determinism / time habits that break pausing, seeking and frame-exact export. */
function scanHabits(ast: Node, unit: ScriptUnit, issues: ScriptIssue[]): void {
  const seen = new Set<string>();
  const report = (key: string, node: Node, message: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({ file: unit.file, line: (node.loc?.start.line ?? 1) + unit.lineOffset, column: (node.loc?.start.column ?? 0) + 1, message, severity: 'warning' });
  };
  walk(ast, (node) => {
    if (node.type !== 'CallExpression') return;
    const callee = node.callee as Node;
    const name = calleeName(callee);
    if (name === 'Math.random') report('random', node, 'Math.random() shares one stream of numbers with all other code, so a small edit reshuffles everything: use CV.random, or CV.rng(seed) for a part that should stay as it is.');
    else if (name === 'setTimeout' || name === 'window.setTimeout') report('timeout', node, "setTimeout keeps running while the piece is paused and doesn't fire again when it loops: use CV.after(seconds, fn).");
    else if (name === 'setInterval' || name === 'window.setInterval') report('interval', node, 'setInterval keeps running while the piece is paused and drifts from it when it loops: use CV.every(seconds, fn) or an update handler.');
  });
}

function calleeName(n: Node): string | undefined {
  if (n.type === 'Identifier') return n.name as string;
  if (n.type === 'MemberExpression' && !n.computed) {
    const obj = n.object as Node;
    const prop = n.property as Node;
    const left = obj.type === 'Identifier' ? (obj.name as string) : undefined;
    if (left && prop.type === 'Identifier') return `${left}.${prop.name as string}`;
  }
  return undefined;
}

function walk(node: unknown, visit: (n: Node) => void, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 400) return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, depth + 1);
    return;
  }
  const n = node as Node;
  if (typeof n.type !== 'string') return;
  visit(n);
  for (const key in n) {
    if (key === 'loc' || key === 'type' || key === 'start' || key === 'end') continue;
    const v = n[key];
    if (v && typeof v === 'object') walk(v, visit, depth + 1);
  }
}
