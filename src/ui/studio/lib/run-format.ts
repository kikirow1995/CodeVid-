/** Display helpers for runs: model names, decisions, tool calls, streamed text, fix prompts. */
import type {
  AgentRole,
  EffortLevel,
  ModelInfo,
  ProjectKind,
  RunDecision,
  ToolCallState,
  TokenUsage,
} from '../../../types';
import type { PreviewError } from '../../../types';
import { displayNameFor } from '../../../claude/model-id';
import { pluralize } from '../../kit/format';

const FAMILY_NAMES: Record<string, string> = {
  fable: 'Fable',
  mythos: 'Mythos',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
};

/**
 * Short, friendly model name: "Opus 5.6".
 * Uses the live catalogue when it knows the id, otherwise parses ids like
 * "claude-opus-5-5", "claude-sonnet-4-5-20250929" or "claude-3-5-haiku-20241022".
 */
export function shortModelName(id: string, models: readonly ModelInfo[] = []): string {
  const known = models.find((m) => m.id === id);
  if (known?.displayName) return known.displayName.replace(/^Claude\s+/i, '').trim() || known.displayName;
  const bare = id.replace(/^claude-/i, '').replace(/-\d{8}$/, '').replace(/@.*$/, '');
  const parts = bare.split('-');
  const familyIdx = parts.findIndex((p) => FAMILY_NAMES[p.toLowerCase()]);
  if (familyIdx === -1) return displayNameFor(id);
  const family = FAMILY_NAMES[parts[familyIdx].toLowerCase()];
  const numeric = (list: string[]) => list.filter((p) => /^\d{1,2}$/.test(p));
  const after = numeric(parts.slice(familyIdx + 1));
  const before = numeric(parts.slice(0, familyIdx));
  const version = (after.length ? after : before).slice(0, 2).join('.');
  return version ? `${family} ${version}` : family;
}

const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

export function effortLabel(effort: EffortLevel): string {
  return EFFORT_LABELS[effort] ?? effort;
}

export const KIND_LABELS: Record<ProjectKind, string> = {
  auto: 'Auto',
  video: 'Video',
  graphic: 'Motion graphic',
  scene: 'Scene',
  movie: 'Movie',
  game: 'Game',
  environment: '3D world',
};

export function kindLabel(kind: ProjectKind): string {
  return KIND_LABELS[kind] ?? kind;
}

export const ROLE_LABELS: Record<AgentRole, string> = {
  router: 'Router',
  director: 'Director',
  builder: 'Builder',
  visual: 'Visuals',
  audio: 'Sound',
  game: 'Gameplay',
  world: 'World',
  writer: 'Writer',
  media: 'Media',
  integrator: 'Integrator',
  qa: 'QA',
  librarian: 'Librarian',
};

/** "Auto: Opus 5.5 · high · 3 agents" (+ worker model when it differs). */
export function decisionSummary(decision: RunDecision, models: readonly ModelInfo[] = []): { auto: boolean; text: string } {
  const auto = decision.auto.model || decision.auto.effort || decision.auto.agents;
  const parts = [shortModelName(decision.leadModel, models)];
  if (decision.leadEffort) parts.push(decision.leadEffort);
  parts.push(pluralize(decision.agents, 'agent'));
  if (decision.agents > 1 && decision.workerModel && decision.workerModel !== decision.leadModel) {
    parts.push(`workers ${shortModelName(decision.workerModel, models)}`);
  }
  return { auto, text: `${auto ? 'Auto: ' : ''}${parts.join(' · ')}` };
}

/** Labels for the decision's "needs" flags that are set. */
export function decisionNeeds(decision: RunDecision): string[] {
  const n = decision.needs;
  const out: string[] = [];
  if (n.threeD) out.push('3D');
  if (n.game) out.push('Game logic');
  if (n.voice) out.push('Voice');
  if (n.music) out.push('Music');
  if (n.sfx) out.push('Sound FX');
  if (n.realisticMedia) out.push('Generated media');
  return out;
}

/** Last `max` characters of streamed text, cut at a word boundary, with a leading ellipsis. */
/**
 * One line of prose from streamed markdown: emphasis and list/heading markers dropped, and line
 * breaks that don't end a sentence shown as " · " (so "3 frames\nVisual review" stays readable).
 */
export function flattenProse(text: string): string {
  let out = '';
  for (const raw of text.split(/\n+/)) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|[-*•+]\s+|\d+[.)]\s+|>\s*)/, '')
      .replace(/\*\*(?=\S)(.+?)\*\*|__(?=\S)(.+?)__/g, (_m, a: string | undefined, b: string | undefined) => a ?? b ?? '')
      .replace(/`([^`\n]+)`/g, '$1')
      .trim();
    if (!line) continue;
    out = !out ? line : /[.!?:;,…·—–-]$/.test(out) ? `${out} ${line}` : `${out} · ${line}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function textTail(text: string, max = 280): string {
  // Only the end is shown: flatten a window of it, not the whole (growing) stream.
  const clean = flattenProse(text.length > max * 3 ? text.slice(-max * 3) : text);
  if (clean.length <= max) return clean;
  let tail = clean.slice(clean.length - max);
  const space = tail.indexOf(' ');
  if (space >= 0 && space < 24) tail = tail.slice(space + 1);
  return `…${tail}`;
}

/** Keep only the last `maxLines` lines (and at most `maxChars`) of a code preview. */
export function codeTail(code: string, maxLines = 8, maxChars = 900): string {
  let text = code.length > maxChars ? code.slice(code.length - maxChars) : code;
  const lines = text.split('\n');
  if (code.length > maxChars) lines.shift(); // first line is probably cut mid-way
  text = lines.slice(-maxLines).join('\n');
  return text;
}

export type ToolKind = 'write' | 'edit' | 'read' | 'list' | 'delete' | 'media' | 'test' | 'search' | 'shortcut' | 'other';

export interface ToolCallView {
  kind: ToolKind;
  /** e.g. "Writing", "Wrote" */
  verb: string;
  /** e.g. "scene.js" */
  target?: string;
  /** Streamed file content (write/edit) for the live code preview. */
  code?: string;
}

/** Decode a possibly-truncated JSON string literal body (no surrounding quotes). */
export function decodePartialJsonString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break; // dangling escape at the cut
    i++;
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 't':
        out += '\t';
        break;
      case 'r':
        break;
      case 'b':
      case 'f':
        break;
      case 'u': {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          i = raw.length; // truncated escape
        }
        break;
      }
      default:
        out += next; // \" \\ \/
    }
  }
  return out;
}

/** Value of a string property in (possibly partial) JSON text; `partial` allows an unterminated value. */
export function partialJsonField(json: string, key: string): { value: string; complete: boolean } | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"`);
  const m = re.exec(json);
  if (!m) return undefined;
  const start = m.index + m[0].length;
  let i = start;
  while (i < json.length) {
    if (json[i] === '\\') {
      i += 2;
      continue;
    }
    if (json[i] === '"') return { value: decodePartialJsonString(json.slice(start, i)), complete: true };
    i++;
  }
  return { value: decodePartialJsonString(json.slice(start)), complete: false };
}

const PRESENT: Record<ToolKind, [string, string]> = {
  write: ['Writing', 'Wrote'],
  edit: ['Editing', 'Edited'],
  read: ['Reading', 'Read'],
  list: ['Listing files', 'Listed files'],
  delete: ['Deleting', 'Deleted'],
  media: ['Generating', 'Generated'],
  test: ['Testing the project', 'Tested the project'],
  search: ['Searching', 'Searched'],
  shortcut: ['Saving shortcut', 'Saved shortcut'],
  other: ['Running', 'Ran'],
};

const MEDIA_WORDS = new Set(['image', 'images', 'video', 'videos', 'speech', 'voice', 'tts', 'sound', 'sfx', 'music', 'audio', 'media']);
const MEDIA_VERBS = new Set(['generate', 'gen', 'create', 'make', 'request', 'synthesize', 'render']);

/** Classify a tool by its (snake/camel-case) name, e.g. write_file → write, generate_image → media. */
export function toolKind(name: string): ToolKind {
  const t = name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  if (has('shortcut', 'shortcuts', 'library') && has('save', 'add', 'create', 'propose', 'update', 'learn')) return 'shortcut';
  if (has('media') || (t.some((w) => MEDIA_WORDS.has(w)) && t.some((w) => MEDIA_VERBS.has(w)))) return 'media';
  if (has('write') || (has('create', 'new', 'save') && has('file'))) return 'write';
  if (has('edit', 'patch', 'replace', 'update', 'append', 'insert')) return 'edit';
  if (has('delete', 'remove', 'rm', 'unlink')) return 'delete';
  if (has('list', 'ls', 'tree', 'glob')) return 'list';
  if (has('read', 'view', 'open', 'cat') || (has('get') && has('file'))) return 'read';
  if (has('test', 'run', 'headless', 'preview', 'check', 'qa', 'screenshot', 'capture', 'play')) return 'test';
  if (has('search', 'find', 'grep', 'lookup', 'query', 'shortcut', 'shortcuts')) return 'search';
  return 'other';
}

function humanizeToolName(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Tool';
}

/** How a tool call reads in the feed: verb + target (+ live code for file writes). */
export function describeToolCall(call: Pick<ToolCallState, 'name' | 'status' | 'inputPreview'>): ToolCallView {
  const kind = toolKind(call.name);
  const finished = call.status === 'done' || call.status === 'error';
  const [doing, did] = PRESENT[kind];
  const input = call.inputPreview ?? '';
  const pathField = partialJsonField(input, 'path') ?? partialJsonField(input, 'file') ?? partialJsonField(input, 'filename');
  const nameField = partialJsonField(input, 'name');
  const queryField = partialJsonField(input, 'query');
  let target: string | undefined;
  if (kind === 'media' || kind === 'shortcut') target = nameField?.value || pathField?.value;
  else if (kind === 'search') target = queryField?.value ? `“${queryField.value}”` : undefined;
  else target = pathField?.value;
  if (target !== undefined && !target.trim()) target = undefined;

  const view: ToolCallView = { kind, verb: kind === 'other' ? humanizeToolName(call.name) : finished ? did : doing, target };
  if (kind === 'write' || kind === 'edit') {
    const body = partialJsonField(input, 'content') ?? partialJsonField(input, 'new_str') ?? partialJsonField(input, 'replace') ?? partialJsonField(input, 'text');
    if (body) view.code = body.value;
    else if (input && !input.trimStart().startsWith('{')) view.code = input; // adapter already gave plain content
  }
  return view;
}

export function totalTokens(u: TokenUsage): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite;
}

/** "main.js:12:5" for an error, when the location is known. */
export function errorLocation(e: Pick<PreviewError, 'source' | 'line' | 'column'>): string | undefined {
  if (!e.source) return e.line ? `line ${e.line}` : undefined;
  const file = normalizeSourcePath(e.source);
  return e.line ? `${file}:${e.line}${e.column ? `:${e.column}` : ''}` : file;
}

/** Strip URL/query noise from a stack source so it matches project paths ("./scene.js" → "scene.js"). */
export function normalizeSourcePath(source: string): string {
  let s = source.trim();
  s = s.replace(/^[a-z]+:\/\/[^/]*\//i, '').replace(/[?#].*$/, '').replace(/^\.?\//, '');
  return s;
}

/** Prompt for "Ask Claude to fix" when a project froze the app or ran it out of memory. */
export const CRASH_FIX_PROMPT =
  'This project froze the app or ran it out of memory while it was playing. Find what can hang or use too much memory (a loop or recursion that may never end, work or objects that pile up every frame, huge arrays, canvases or images) and fix it without changing how the piece looks and plays.';

/** Prompt for "Ask Claude to fix" built from preview errors (deduped, capped). */
export function buildFixPrompt(errors: readonly PreviewError[], maxErrors = 8, maxChars = 2400): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const e of errors) {
    const where = errorLocation(e);
    const line = `- ${where ? `${where} — ` : ''}${e.message.replace(/\s+/g, ' ').trim()}${e.count && e.count > 1 ? ` (×${e.count})` : ''}`;
    if (seen.has(line)) continue;
    seen.add(line);
    unique.push(line);
  }
  const shown = unique.slice(0, maxErrors);
  let body = shown.join('\n');
  if (body.length > maxChars) body = `${body.slice(0, maxChars)}…`;
  const more = unique.length - shown.length;
  const n = unique.length;
  return [
    `The preview shows ${pluralize(n, 'error')}. Please fix ${n === 1 ? 'it' : 'them'} without changing what already works:`,
    body,
    more > 0 ? `(+${more} more)` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
