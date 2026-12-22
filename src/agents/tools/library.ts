/** Shortcut library tools: search_shortcuts, get_shortcut, save_shortcut. */
import type { AgentTool, ToolOutput } from '../../services';
import type { Shortcut, ShortcutKind } from '../../types';
import { SHORTCUT_KINDS, sanitizeDraft } from '../drafts';
import { truncate, truncateBytes } from '../util';
import type { ToolEnv } from './env';

const MAX_SHORTCUT_BYTES = 28 * 1024;

function textOf(out: ToolOutput | undefined): string {
  return typeof out === 'string' ? out : out?.text ?? '';
}

export function searchShortcutsTool(env: ToolEnv): AgentTool {
  return {
    name: 'search_shortcuts',
    description: 'Search the shortcut library: reusable CV.lib functions, starter templates, recipes, prompt patterns, styles and learned user preferences. Search before building something non-trivial from scratch.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you need, e.g. "kinetic title", "rain on glass", "platformer controls".' },
        kinds: { type: 'array', items: { type: 'string', enum: SHORTCUT_KINDS }, description: 'Only these kinds.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    parallelSafe: true,
    async execute(input) {
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      if (!query) throw new Error('query is empty: describe what you need.');
      const kinds = Array.isArray(input.kinds) ? input.kinds.filter((k): k is ShortcutKind => (SHORTCUT_KINDS as unknown[]).includes(k)) : undefined;
      const hits = await env.shortcuts.search(query, { ...(kinds?.length ? { kinds } : {}), limit: 8 });
      if (!hits.length) return `No shortcuts match "${truncate(query, 80)}". Build it yourself${env.learning() ? ' — and if it turns out reusable, save it with save_shortcut' : ''}.`;
      const lines = hits.map((h) => `- [${h.kind}] ${h.name} — ${h.title}: ${truncate(h.whenToUse, 160)}${h.tags.length ? ` (${h.tags.slice(0, 6).join(', ')})` : ''}`);
      return `${lines.join('\n')}\nget_shortcut shows the full entry. Code shortcuts are called as CV.lib.<name>(…).`;
    },
    summarize: (input, out) => {
      const n = textOf(out).split('\n').filter((l) => l.startsWith('- [')).length;
      return `Searched shortcuts for “${truncate(typeof input.query === 'string' ? input.query : '', 40)}” (${n} found)`;
    },
  };
}

export function getShortcutTool(env: ToolEnv): AgentTool {
  return {
    name: 'get_shortcut',
    description: 'Show a shortcut in full: code with its parameters and example, a template\'s files, or a recipe, prompt, style or preference.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Shortcut name, e.g. "neonTitle".' } },
      required: ['name'],
      additionalProperties: false,
    },
    parallelSafe: true,
    async execute(input) {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name) throw new Error('name is empty.');
      const s = await env.shortcuts.get(name);
      if (!s || s.status === 'archived') throw new Error(`There is no shortcut named "${truncate(name, 60)}". Use search_shortcuts to find one.`);
      env.hooks.shortcutUsed(s.name);
      return truncateBytes(formatShortcut(s), MAX_SHORTCUT_BYTES, '\n…[shortcut truncated]');
    },
    summarize: (input) => `Opened shortcut ${typeof input.name === 'string' ? input.name : ''}`.trim(),
  };
}

/** Full text of a shortcut for an agent. */
export function formatShortcut(s: Shortcut): string {
  const head = `${s.name} (${s.kind}) — ${s.title}\n${s.description}\nWhen to use: ${s.whenToUse}${s.tags.length ? `\nTags: ${s.tags.join(', ')}` : ''}`;
  switch (s.kind) {
    case 'code':
      return `${head}\n\nCall it as CV.lib.${s.name}(…). It is inlined into the preview automatically when your code references it.${s.params ? `\n\nParameters:\n${s.params}` : ''}${s.example ? `\n\nExample:\n${s.example}` : ''}\n\nSource:\n${s.content}`;
    case 'template': {
      const files = Object.entries(s.files ?? {})
        .map(([path, content]) => `<file path="${path}">\n${content}${content.endsWith('\n') ? '' : '\n'}</file>`)
        .join('\n');
      return `${head}\n\n${s.content}${files ? `\n\nFiles (adapt them; write them into the project with your own changes):\n${files}` : ''}`;
    }
    default:
      return `${head}\n\n${s.content}`;
  }
}

export function saveShortcutTool(env: ToolEnv): AgentTool {
  return {
    name: 'save_shortcut',
    description:
      'Save something genuinely reusable you built in this run to the shortcut library so future runs can use it: a self-contained CV.lib function (code), a starter project (template), a technique (recipe), a media prompt pattern (prompt) or a look (style). Only save what is proven and general.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'camelCase; for code, the CV.lib name.' },
        kind: { type: 'string', enum: SHORTCUT_KINDS },
        title: { type: 'string' },
        description: { type: 'string', description: 'One or two sentences: what it does.' },
        whenToUse: { type: 'string', description: 'When an agent should reach for it.' },
        tags: { type: 'array', items: { type: 'string' } },
        content: { type: 'string', description: 'code: one function expression using only CV and its arguments; recipe/prompt: markdown; style: JSON; template: how to adapt it.' },
        files: { type: 'object', additionalProperties: { type: 'string' }, description: 'template only: path → content of the complete starter project.' },
        example: { type: 'string', description: 'code only: a short main.js that calls it.' },
        params: { type: 'string', description: 'code only: one line per parameter.' },
      },
      required: ['name', 'kind', 'title', 'description', 'whenToUse', 'tags', 'content'],
      additionalProperties: false,
    },
    async execute(input) {
      const checked = sanitizeDraft(input, env.secrets());
      if (!checked.ok) throw new Error(checked.error);
      const status = env.shortcutStatus();
      const res = await env.shortcuts.save(checked.draft, { createdBy: 'ai', projectId: env.projectId, runId: env.runId, status });
      if (res.action === 'rejected' || !res.shortcut) {
        throw new Error(`The library rejected it${res.reason ? `: ${res.reason}` : '.'}`);
      }
      env.hooks.shortcutSaved({ id: res.shortcut.id, name: res.shortcut.name, action: res.action });
      const verb = res.action === 'created' ? 'Saved' : res.action === 'updated' ? 'Saved a new version of' : 'Merged into';
      return `${verb} ${res.shortcut.kind} shortcut "${res.shortcut.name}"${status === 'pending' ? ' (it waits for the user\'s approval before other runs see it)' : ''}.`;
    },
    summarize: (input, out) => {
      const t = textOf(out);
      return t ? truncate(t.split('\n')[0], 120) : `Saved shortcut ${typeof input.name === 'string' ? input.name : ''}`;
    },
  };
}
