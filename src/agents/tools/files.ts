/** File tools: list_files, read_file, write_file, edit_file, delete_file. */
import type { AgentTool, ToolOutput } from '../../services';
import { applyEdit } from '../edit';
import { checkFile, formatIssue } from '../lint';
import { checkContentSize, extensionOf, normalizePath, ownershipError } from '../paths';
import { containsSecret } from '../secrets';
import { countLines, utf8Bytes } from '../util';
import type { ToolEnv } from './env';

class ToolError extends Error {}

function fail(message: string): never {
  throw new ToolError(message);
}

function pathArg(input: Record<string, unknown>): string {
  const r = normalizePath(input.path);
  if (!r.ok) fail(r.error);
  return r.path;
}

function textOf(out: ToolOutput | undefined): string {
  return typeof out === 'string' ? out : out?.text ?? '';
}

function lintNote(path: string, content: string): string {
  const ext = extensionOf(path);
  if (ext !== '.js' && ext !== '.html') return '';
  const issues = checkFile(path, content);
  if (!issues.length) return '';
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const parts: string[] = [];
  if (errors.length) parts.push(`Fix now:\n${errors.map((i) => `- ${formatIssue(i)}`).join('\n')}`);
  if (warnings.length) parts.push(`Warnings:\n${warnings.map((i) => `- ${formatIssue(i)}`).join('\n')}`);
  return `\n${parts.join('\n')}`;
}

export function fileTools(env: ToolEnv, opts: { write: boolean }): AgentTool[] {
  const project = () => env.projects.get(env.projectId) ?? fail('The project is no longer available.');

  const list: AgentTool = {
    name: 'list_files',
    description: 'List the project files with their sizes and line counts, and how many assets there are. Use it to orient yourself in an existing project.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parallelSafe: true,
    async execute() {
      const p = project();
      const files = Object.values(p.files).sort((a, b) => a.path.localeCompare(b.path));
      const lines = files.map((f) => `${f.path} — ${countLines(f.content)} lines, ${(utf8Bytes(f.content) / 1024).toFixed(1)} KB`);
      const assets = p.assets.length ? `\n${p.assets.length} asset(s) — list_assets shows them.` : '\nNo assets.';
      return (lines.length ? lines.join('\n') : 'No files yet.') + assets;
    },
    summarize: (_i, out) => {
      const n = textOf(out).split('\n').filter((l) => l.includes(' lines, ')).length;
      return `Listed ${n} file${n === 1 ? '' : 's'}`;
    },
  };

  const read: AgentTool = {
    name: 'read_file',
    description: 'Read a project file — the whole file, or lines startLine to endLine (1-based, inclusive). Read before editing so the `find` text of edit_file matches exactly.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path, e.g. "main.js".' },
        startLine: { type: 'integer', description: 'First line to return (1-based).' },
        endLine: { type: 'integer', description: 'Last line to return (inclusive).' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    parallelSafe: true,
    async execute(input) {
      const path = pathArg(input);
      const file = project().files[path];
      if (!file) {
        const names = Object.keys(project().files).sort();
        fail(`${path} doesn't exist. Files: ${names.join(', ') || '(none yet)'}.`);
      }
      const all = file.content.split('\n');
      const total = file.content.endsWith('\n') ? all.length - 1 : all.length;
      const start = Math.max(1, Math.floor(Number(input.startLine) || 1));
      const end = Math.min(total, Math.floor(Number(input.endLine) || total));
      if (start > total) return `${path} has ${total} lines; startLine ${start} is past the end.`;
      let out = '';
      let last = start - 1;
      for (let i = start; i <= end; i++) {
        let line = all[i - 1] + '\n';
        if (out.length + line.length > env.readLimit) {
          if (out.length > 0) break;
          // A single enormous line (minified code): show its start only.
          line = `${line.slice(0, env.readLimit)}…[line truncated]\n`;
        }
        out += line;
        last = i;
      }
      const ranged = start > 1 || last < total;
      const header = ranged ? `${path} — lines ${start}-${last} of ${total}` : `${path} — ${total} lines`;
      const more = last < end ? `\n[Stopped at line ${last} to keep the output small; read on with startLine ${last + 1}.]` : '';
      return `${header}\n${out}${more}`;
    },
    summarize: (input) => `Read ${typeof input.path === 'string' ? input.path : 'a file'}`,
  };

  if (!opts.write) return [list, read];

  const write: AgentTool = {
    name: 'write_file',
    description:
      'Create a file or replace its whole content. Use it for new files and rewrites; for small changes to an existing file use edit_file. Paths are relative ("main.js", "scenes/intro.js"); allowed extensions: .html .js .css .json .md .txt .glsl .svg; max 400 KB. JS is syntax-checked on write.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path, e.g. "main.js".' },
        content: { type: 'string', description: 'The complete file content.' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    async execute(input) {
      const path = pathArg(input);
      if (typeof input.content !== 'string') fail('`content` must be the complete file text.');
      const content = input.content;
      const own = ownershipError(path, env.owned);
      if (own) fail(own);
      const size = checkContentSize(path, content);
      if (size) fail(size);
      if (containsSecret(content, env.secrets())) fail('The content contains an API key. Remove it — keys must never be written into project files.');
      const existed = !!project().files[path];
      await env.projects.writeFile(env.projectId, path, content);
      env.hooks.fileChanged(path, 'write');
      return `${existed ? 'Updated' : 'Created'} ${path} (${countLines(content)} lines).${lintNote(path, content)}`;
    },
    summarize: (input, out) => {
      const path = typeof input.path === 'string' ? input.path : 'file';
      const lines = typeof input.content === 'string' ? countLines(input.content) : 0;
      const issues = /Fix now:/.test(textOf(out)) ? ' — has errors' : '';
      return `Wrote ${path} (${lines} lines)${issues}`;
    },
  };

  const edit: AgentTool = {
    name: 'edit_file',
    description:
      'Replace text in a file. `find` must match the current content exactly — whitespace included — and only once, unless replaceAll is true; include enough surrounding lines to make it unique. Use it for targeted changes; use write_file to rewrite a file.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path of an existing file.' },
        find: { type: 'string', description: 'Exact text to replace (copy it from read_file).' },
        replace: { type: 'string', description: 'Replacement text.' },
        replaceAll: { type: 'boolean', description: 'Replace every occurrence instead of exactly one.' },
      },
      required: ['path', 'find', 'replace'],
      additionalProperties: false,
    },
    async execute(input) {
      const path = pathArg(input);
      const file = project().files[path];
      if (!file) fail(`${path} doesn't exist yet. Create it with write_file.`);
      const own = ownershipError(path, env.owned);
      if (own) fail(own);
      if (typeof input.find !== 'string' || typeof input.replace !== 'string') fail('`find` and `replace` must be strings.');
      if (containsSecret(input.replace, env.secrets())) fail('The replacement contains an API key. Keys must never be written into project files.');
      const r = applyEdit(file.content, { find: input.find, replace: input.replace, replaceAll: input.replaceAll === true });
      if (!r.ok) fail(`Couldn't edit ${path}: ${r.error}`);
      const size = checkContentSize(path, r.content);
      if (size) fail(size);
      await env.projects.writeFile(env.projectId, path, r.content);
      env.hooks.fileChanged(path, 'edit');
      return `Edited ${path}: ${r.count} replacement${r.count === 1 ? '' : 's'}, now ${countLines(r.content)} lines.${lintNote(path, r.content)}`;
    },
    summarize: (input, out) => {
      const path = typeof input.path === 'string' ? input.path : 'file';
      const m = /: (\d+) replacement/.exec(textOf(out));
      const n = m ? Number(m[1]) : 1;
      return `Edited ${path}${n > 1 ? ` (${n} places)` : ''}${/Fix now:/.test(textOf(out)) ? ' — has errors' : ''}`;
    },
  };

  const del: AgentTool = {
    name: 'delete_file',
    description: 'Delete a project file that is no longer needed.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Relative path of the file to delete.' } },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(input) {
      const path = pathArg(input);
      if (!project().files[path]) fail(`${path} doesn't exist.`);
      const own = ownershipError(path, env.owned);
      if (own) fail(own);
      await env.projects.deleteFile(env.projectId, path);
      env.hooks.fileChanged(path, 'delete');
      return `Deleted ${path}.`;
    },
    summarize: (input) => `Deleted ${typeof input.path === 'string' ? input.path : 'a file'}`,
  };

  return [list, read, write, edit, del];
}
