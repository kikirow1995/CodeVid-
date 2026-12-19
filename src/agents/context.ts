/**
 * Project context for the agents' user turns: files (contents when small), assets, the relevant
 * part of the shortcut library, recent chat, the user's rating and which media generators are
 * available. Every source is optional — a failing service degrades to "not available".
 */
import type { AgentImage, ProjectGateway, ProviderService, ShortcutService } from '../services';
import type { AssetMeta, ChatMessage, MediaCapability, Project, RunRequest, Shortcut, ShortcutIndexEntry } from '../types';
import { blobToAgentImage } from './images';
import { countLines, truncate, truncateBytes, utf8Bytes } from './util';

export const MEDIA_CAPS: MediaCapability[] = ['image', 'video', 'speech', 'sound', 'music'];

export interface GatheredContext {
  project: Project;
  media: Record<MediaCapability, { available: boolean; via?: string }>;
  shortcutIndex: ShortcutIndexEntry[];
  /** Full content of the most relevant templates/recipes/prompts. */
  topShortcuts: Shortcut[];
  styleShortcuts: Shortcut[];
  preferences: Shortcut[];
  attachments: { asset: AssetMeta; image?: AgentImage }[];
}

export interface ContextDeps {
  projects: ProjectGateway;
  shortcuts: ShortcutService;
  providers: ProviderService;
}

export async function gatherContext(
  deps: ContextDeps,
  request: RunRequest,
  opts: { signal?: AbortSignal; wantImages: boolean; log?(level: 'info' | 'warn', message: string): void },
): Promise<GatheredContext> {
  const project = deps.projects.get(request.projectId);
  if (!project) throw new Error('This project no longer exists. Open it again from the Projects tab.');

  const media = {} as GatheredContext['media'];
  for (const cap of MEDIA_CAPS) {
    let available = false;
    let via: string | undefined;
    try {
      available = !!deps.providers.isAvailable(cap);
      if (available) {
        const pick = deps.providers.pick(cap);
        if (pick) via = `${pick.provider}:${pick.model}`;
      }
    } catch {
      available = false;
    }
    media[cap] = { available, via };
  }

  const query = request.prompt.slice(0, 2000);
  const [shortcutIndex, related, styleHits, preferences] = await Promise.all([
    safe(() => deps.shortcuts.index({ query, limit: 30 }), [] as ShortcutIndexEntry[], 'shortcut index', opts.log),
    safe(() => deps.shortcuts.search(query, { kinds: ['template', 'recipe', 'prompt'], limit: 4 }), [] as ShortcutIndexEntry[], 'shortcut search', opts.log),
    safe(() => deps.shortcuts.search(`${request.style} ${query}`, { kinds: ['style'], limit: 2 }), [] as ShortcutIndexEntry[], 'style search', opts.log),
    safe(() => deps.shortcuts.list({ kind: 'preference', status: 'active' }), [] as Shortcut[], 'preferences', opts.log),
  ]);

  // Only entries that clearly match deserve their full content in the prompt.
  const strong = related.filter((e, i) => i < 2 || (e.score ?? 0) >= (related[0]?.score ?? 0) * 0.6).slice(0, 3);
  const topShortcuts = (await Promise.all(strong.map((e) => safe(() => deps.shortcuts.get(e.name), undefined, 'shortcut', opts.log)))).filter(
    (s): s is Shortcut => !!s && s.status !== 'archived',
  );
  const styleShortcuts = request.style === 'auto' ? [] : (await Promise.all(styleHits.slice(0, 1).map((e) => safe(() => deps.shortcuts.get(e.name), undefined, 'style', opts.log)))).filter((s): s is Shortcut => !!s);

  const attachments: GatheredContext['attachments'] = [];
  for (const id of request.attachments ?? []) {
    const asset = project.assets.find((a) => a.id === id);
    if (!asset) continue;
    let image: AgentImage | undefined;
    if (opts.wantImages && asset.kind === 'image' && asset.status === 'ready' && attachments.filter((a) => a.image).length < 4) {
      const blob = await safe(() => deps.projects.getAssetBlob(project.id, asset.id), undefined, 'attachment', opts.log);
      if (blob) image = (await blobToAgentImage(blob, { maxSize: 1024 })) ?? undefined;
    }
    attachments.push({ asset, image });
  }

  return {
    project,
    media,
    shortcutIndex,
    topShortcuts,
    styleShortcuts,
    preferences: preferences.slice(0, 12),
    attachments,
  };
}

async function safe<T>(fn: () => Promise<T> | T, fallback: T, what: string, log?: (level: 'info' | 'warn', message: string) => void): Promise<T> {
  try {
    return (await fn()) ?? fallback;
  } catch {
    log?.('warn', `Couldn't load ${what}; continuing without it.`);
    return fallback;
  }
}

// ───────────────────────────── rendering ─────────────────────────────

export interface RenderOptions {
  /** Byte budget for the whole context (file contents shrink first). */
  maxBytes: number;
  /** Inline file contents (false: list only). */
  includeContents?: boolean;
  /** Paths whose contents matter most (e.g. a worker's own files). */
  focus?: string[];
}

/** All context sections for a building agent's user turn. */
export function renderContext(ctx: GatheredContext, request: RunRequest, opts: RenderOptions): string {
  const fixed = [renderAssets(ctx.project), renderMedia(ctx), renderLibrary(ctx, Math.min(24_000, opts.maxBytes * 0.25)), renderConversation(ctx.project, request), renderFeedback(ctx.project)].filter(Boolean);
  const fixedText = fixed.join('\n\n');
  const filesBudget = Math.max(2_000, opts.maxBytes - utf8Bytes(fixedText) - 200);
  const files = renderFiles(ctx.project, { maxBytes: filesBudget, includeContents: opts.includeContents ?? true, focus: opts.focus });
  return truncateBytes([files, fixedText].filter(Boolean).join('\n\n'), opts.maxBytes);
}

const NEVER_INLINE_BYTES = 48 * 1024;

export function renderFiles(project: Project, opts: { maxBytes: number; includeContents: boolean; focus?: string[] }): string {
  const files = Object.values(project.files ?? {}).sort((a, b) => a.path.localeCompare(b.path));
  const head = `Project "${project.title}" · ${project.kind} · style ${project.style} · ${project.aspect}${project.durationSec ? ` · ${project.durationSec} s` : ''}${project.description ? `\nDescription: ${truncate(project.description, 400)}` : ''}`;
  if (!files.length) return `<project>\n${head}\nThis project is new: it has no files yet.\n</project>`;

  const listing = files.map((f) => `- ${f.path} — ${countLines(f.content)} lines, ${kb(utf8Bytes(f.content))}`).join('\n');
  let out = `<project>\n${head}\nFiles (${files.length}):\n${listing}\n`;
  if (!opts.includeContents) return `${out}Read files with read_file when you need their contents.\n</project>`;

  const focus = new Set(opts.focus ?? []);
  const rank = (p: string) => (focus.has(p) ? 0 : p === 'index.html' ? 1 : p === 'main.js' ? 2 : 3);
  const ordered = files.slice().sort((a, b) => rank(a.path) - rank(b.path) || utf8Bytes(a.content) - utf8Bytes(b.content));
  let budget = opts.maxBytes - utf8Bytes(out) - 120;
  const omitted: string[] = [];
  const blocks: string[] = [];
  for (const f of ordered) {
    const block = `<file path="${f.path}">\n${f.content}${f.content.endsWith('\n') ? '' : '\n'}</file>`;
    const size = utf8Bytes(block);
    if (size > NEVER_INLINE_BYTES || size > budget) {
      omitted.push(f.path);
      continue;
    }
    blocks.push(block);
    budget -= size + 1;
  }
  // Keep the file order stable for readability.
  blocks.sort((a, b) => a.localeCompare(b));
  if (blocks.length) out += `\nCurrent contents:\n${blocks.join('\n')}\n`;
  if (omitted.length) out += `\nNot shown to save space (read them when needed): ${omitted.join(', ')}\n`;
  return `${out}</project>`;
}

export function renderAssets(project: Project): string {
  const assets = project.assets ?? [];
  if (!assets.length) return '<assets>\nNo assets yet (images, video and audio the user uploads or that are generated appear here).\n</assets>';
  const lines = assets.slice(0, 60).map((a) => {
    const dims = a.width && a.height ? ` ${a.width}×${a.height}` : '';
    const dur = a.duration ? ` ${a.duration.toFixed(1)} s` : '';
    const status = a.status === 'ready' ? 'ready' : a.status === 'pending' ? 'still generating' : `failed${a.error ? `: ${truncate(a.error, 80)}` : ''}`;
    const origin = a.source === 'generated' && a.prompt ? ` — generated from: "${truncate(a.prompt, 120)}"` : a.source === 'upload' ? ' — uploaded by the user' : '';
    return `- ${a.name} — ${a.kind}${dims}${dur}, ${status}${origin}`;
  });
  if (assets.length > 60) lines.push(`… and ${assets.length - 60} more`);
  return `<assets>\nReference these by exact name:\n${lines.join('\n')}\n</assets>`;
}

export function renderMedia(ctx: GatheredContext): string {
  const on = MEDIA_CAPS.filter((c) => ctx.media[c]?.available);
  const off = MEDIA_CAPS.filter((c) => !ctx.media[c]?.available);
  if (!on.length) return '<media_generators>\nNo media providers are connected, so nothing can be generated: draw with CV and use CV.audio and CV.voice for sound.\n</media_generators>';
  const list = on.map((c) => `${c}${ctx.media[c].via ? ` (${ctx.media[c].via})` : ''}`).join(', ');
  return `<media_generators>\nAvailable in this run: ${list}.${off.length ? `\nNot available: ${off.join(', ')} — use CV for those.` : ''}\n</media_generators>`;
}

export function renderLibrary(ctx: GatheredContext, maxBytes: number): string {
  const parts: string[] = [];
  if (ctx.shortcutIndex.length) {
    const lines = ctx.shortcutIndex.map((e) => `- [${e.kind}] ${e.name} — ${e.title}: ${truncate(e.whenToUse, 140)}${e.tags.length ? ` (${e.tags.slice(0, 5).join(', ')})` : ''}`);
    parts.push(`Relevant shortcuts (call code ones as CV.lib.<name>(…); get_shortcut shows details):\n${lines.join('\n')}`);
  }
  let budget = maxBytes - utf8Bytes(parts.join('\n'));
  for (const s of ctx.topShortcuts) {
    const body = shortcutBody(s);
    const block = `<shortcut name="${s.name}" kind="${s.kind}" title="${escapeAttr(s.title)}">\n${body}\n</shortcut>`;
    const size = utf8Bytes(block);
    if (size > budget) continue;
    parts.push(block);
    budget -= size;
  }
  if (ctx.preferences.length) {
    parts.push(`What this user likes (follow these):\n${ctx.preferences.map((p) => `- ${truncate(p.content.replace(/\s+/g, ' ').trim() || p.description, 240)}`).join('\n')}`);
  }
  if (!parts.length) return '';
  return truncateBytes(`<library>\n${parts.join('\n\n')}\n</library>`, Math.max(1_000, maxBytes));
}

function shortcutBody(s: Shortcut): string {
  const out: string[] = [s.description];
  if (s.whenToUse) out.push(`When to use: ${s.whenToUse}`);
  if (s.kind === 'template' && s.files) {
    out.push(s.content);
    for (const [path, content] of Object.entries(s.files)) out.push(`--- ${path}\n${content}`);
  } else if (s.kind === 'code') {
    if (s.params) out.push(`Params:\n${s.params}`);
    if (s.example) out.push(`Example:\n${s.example}`);
  } else out.push(s.content);
  return out.filter(Boolean).join('\n');
}

export function renderConversation(project: Project, request: RunRequest): string {
  const messages = (project.messages ?? []).slice();
  // The current prompt was already added by startRun; it is in <request>.
  const last = messages[messages.length - 1];
  if (last && last.role === 'user' && last.text.trim() === request.prompt.trim()) messages.pop();
  const recent = messages.slice(-8);
  if (!recent.length) return '';
  const lines = recent.map((m: ChatMessage) => `${m.role === 'user' ? 'User' : m.role === 'assistant' ? 'You' : 'Note'}: ${truncate(m.text.replace(/\s+/g, ' ').trim(), 500)}`);
  return `<conversation>\nEarlier messages in this project, oldest first:\n${lines.join('\n')}\n</conversation>`;
}

export function renderFeedback(project: Project): string {
  if (project.rating === 1) return '<feedback>\nThe user gave the latest result a thumbs up — keep what works.\n</feedback>';
  if (project.rating === -1) return '<feedback>\nThe user gave the latest result a thumbs down — rethink what didn\'t land (see the conversation for why) rather than polishing the same idea.\n</feedback>';
  return '';
}

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
}
