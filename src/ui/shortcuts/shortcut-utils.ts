/** Shortcuts library helpers: labels, filters, grouping, validation, drafts. */
import type { Shortcut, ShortcutKind } from '../../types';
import type { ShortcutDraft } from '../../services';
import { isValidName, SHORTCUT_LIMITS } from '../../shortcuts';

export type KindFilter = 'all' | ShortcutKind;

export const KIND_FILTERS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'code', label: 'Code' },
  { id: 'template', label: 'Templates' },
  { id: 'recipe', label: 'Recipes' },
  { id: 'prompt', label: 'Prompts' },
  { id: 'style', label: 'Styles' },
  { id: 'preference', label: 'Preferences' },
];

export const SHORTCUT_KINDS: readonly ShortcutKind[] = ['code', 'template', 'recipe', 'prompt', 'style', 'preference'];

const KIND_SINGULAR: Record<ShortcutKind, string> = {
  code: 'Code',
  template: 'Template',
  recipe: 'Recipe',
  prompt: 'Prompt',
  style: 'Style',
  preference: 'Preference',
};

export function shortcutKindLabel(kind: ShortcutKind): string {
  return KIND_SINGULAR[kind] ?? kind;
}

export function originLabel(createdBy: Shortcut['createdBy']): string {
  return createdBy === 'builtin' ? 'Built-in' : createdBy === 'ai' ? 'Learned by AI' : 'Yours';
}

/** Wins / decided outcomes, or undefined before any outcome was recorded. */
export function winRate(stats: Shortcut['stats']): number | undefined {
  const decided = stats.wins + stats.losses;
  return decided > 0 ? stats.wins / decided : undefined;
}

/** "12 uses · 83% wins", "Not used yet". */
export function statsLine(stats: Shortcut['stats']): string {
  if (!stats.uses) return 'Not used yet';
  const rate = winRate(stats);
  return `${stats.uses} ${stats.uses === 1 ? 'use' : 'uses'}${rate === undefined ? '' : ` · ${Math.round(rate * 100)}% wins`}`;
}

/** How content is displayed / edited. */
export function contentMode(kind: ShortcutKind): 'code' | 'json' | 'markdown' {
  if (kind === 'code') return 'code';
  if (kind === 'style') return 'json';
  return 'markdown';
}

export type SortMode = 'recent' | 'used' | 'name';

export function sortShortcuts(list: readonly Shortcut[], mode: SortMode): Shortcut[] {
  const out = [...list];
  if (mode === 'name') out.sort((a, b) => a.title.localeCompare(b.title));
  else if (mode === 'used') out.sort((a, b) => b.stats.uses - a.stats.uses || (winRate(b.stats) ?? 0) - (winRate(a.stats) ?? 0) || b.updatedAt - a.updatedAt);
  else out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

export interface LibraryGroups {
  /** Pending AI-learned shortcuts waiting for approval (newest first). */
  inbox: Shortcut[];
  /** Active shortcuts the AI learned in the last week (newest first, capped). */
  recent: Shortcut[];
  /** Active shortcuts matching the kind filter. */
  main: Shortcut[];
  archived: Shortcut[];
  counts: Record<KindFilter, number>;
}

const WEEK = 7 * 24 * 3600 * 1000;

export function groupLibrary(all: readonly Shortcut[], kind: KindFilter, sort: SortMode, now = Date.now()): LibraryGroups {
  const counts = Object.fromEntries(KIND_FILTERS.map((k) => [k.id, 0])) as Record<KindFilter, number>;
  for (const s of all) {
    if (s.status !== 'active') continue;
    counts.all++;
    counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  }
  const matches = (s: Shortcut) => kind === 'all' || s.kind === kind;
  const inbox = all.filter((s) => s.status === 'pending').sort((a, b) => b.createdAt - a.createdAt);
  const recent = all
    .filter((s) => s.status === 'active' && s.createdBy === 'ai' && now - s.createdAt < WEEK && matches(s))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8);
  const main = sortShortcuts(
    all.filter((s) => s.status === 'active' && matches(s)),
    sort,
  );
  const archived = sortShortcuts(
    all.filter((s) => s.status === 'archived' && matches(s)),
    'recent',
  );
  return { inbox, recent, main, archived, counts };
}

/** Search hits (names, ranked) → shortcuts, keeping rank order and the kind filter. */
export function resolveHits(hits: readonly { name: string }[], all: readonly Shortcut[], kind: KindFilter): Shortcut[] {
  const byName = new Map(all.map((s) => [s.name, s]));
  const out: Shortcut[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const s = byName.get(h.name);
    if (!s || seen.has(s.id)) continue;
    if (kind !== 'all' && s.kind !== kind) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

/** Local fallback search (used if the service search fails): every term must appear somewhere. */
export function localSearch(all: readonly Shortcut[], query: string, kind: KindFilter): Shortcut[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return all.filter((s) => {
    if (kind !== 'all' && s.kind !== kind) return false;
    const hay = `${s.name} ${s.title} ${s.description} ${s.whenToUse} ${s.tags.join(' ')}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

export function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[,\n]/)) {
    const t = part.trim().replace(/^#/, '').toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 16);
}

/** Same rule as the library: camelCase, 3–48 characters, starting with a lowercase letter. */
export const NAME_RE = /^[a-z][a-zA-Z0-9]{2,47}$/;

/** "Neon glow text!" → "neonGlowText"; '' when nothing usable is left. */
export function toCamelName(raw: string): string {
  const words = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const [first, ...rest] = words;
  let name = first.toLowerCase() + rest.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
  if (!/^[a-z]/.test(name)) name = `x${name}`;
  name = name.slice(0, 48);
  if (name.length < 3) return '';
  return isValidName(name) ? name : `${name.slice(0, 45)}Lib`;
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

export type DraftErrors = Partial<Record<keyof ShortcutDraft, string>>;

/** Client-side checks before handing a draft to the service (which validates again, with the same rules). */
export function validateDraft(d: ShortcutDraft, takenNames: readonly string[] = []): DraftErrors {
  const e: DraftErrors = {};
  if (!NAME_RE.test(d.name)) e.name = 'camelCase letters and digits, 3–48 characters, starting with a lowercase letter (e.g. neonGlowText)';
  else if (!isValidName(d.name)) e.name = `“${d.name}” is reserved; choose another name`;
  else if (takenNames.includes(d.name)) e.name = 'Another shortcut already uses this name';
  if (!d.title.trim()) e.title = 'Give it a short title';
  else if (d.title.length > SHORTCUT_LIMITS.title) e.title = `Keep the title under ${SHORTCUT_LIMITS.title} characters`;
  if (!d.description.trim()) e.description = 'Describe what it does in a sentence';
  else if (d.description.length > SHORTCUT_LIMITS.description) e.description = `Keep it under ${SHORTCUT_LIMITS.description} characters`;
  if (!d.whenToUse.trim()) e.whenToUse = 'Say when Claude should reach for it';
  else if (d.whenToUse.length > SHORTCUT_LIMITS.whenToUse) e.whenToUse = `Keep it under ${SHORTCUT_LIMITS.whenToUse} characters`;
  if (d.kind !== 'template' && !d.content.trim()) e.content = d.kind === 'code' ? 'Add the function expression' : 'Add the content';
  else if (d.kind !== 'template' && utf8Bytes(d.content) > SHORTCUT_LIMITS.contentBytes) e.content = `Too long: keep it under ${Math.round(SHORTCUT_LIMITS.contentBytes / 1024)} KB`;
  if (d.kind === 'code' && d.content.trim() && !e.content && !/^\s*(async\s+)?(function\b|\(|[A-Za-z_$][\w$]*\s*=>)/.test(d.content)) {
    e.content = 'Code shortcuts are a function expression, e.g. (opts) => { … } or function (opts) { … }';
  }
  if (d.kind === 'style' && d.content.trim() && !e.content) {
    try {
      JSON.parse(d.content);
    } catch {
      e.content = 'Styles are JSON — check for a missing quote or comma';
    }
  }
  if (d.kind === 'template' && !Object.keys(d.files ?? {}).length && !d.content.trim()) e.content = 'Templates need files or content';
  if (d.example && utf8Bytes(d.example) > SHORTCUT_LIMITS.exampleBytes) e.example = `Keep the example under ${Math.round(SHORTCUT_LIMITS.exampleBytes / 1024)} KB`;
  return e;
}

export function draftFromShortcut(s: Shortcut): ShortcutDraft {
  return {
    name: s.name,
    kind: s.kind,
    title: s.title,
    description: s.description,
    whenToUse: s.whenToUse,
    tags: [...s.tags],
    content: s.content,
    files: s.files ? { ...s.files } : undefined,
    example: s.example,
    params: s.params,
  };
}

export function emptyDraft(kind: ShortcutKind = 'recipe'): ShortcutDraft {
  return { name: '', kind, title: '', description: '', whenToUse: '', tags: [], content: '' };
}

/** Fields that changed between the original and the edited draft (for ShortcutService.update). */
export function draftPatch(before: ShortcutDraft, after: ShortcutDraft): Partial<ShortcutDraft> {
  const patch: Partial<ShortcutDraft> = {};
  const keys: (keyof ShortcutDraft)[] = ['name', 'kind', 'title', 'description', 'whenToUse', 'content', 'example', 'params'];
  for (const k of keys) if ((before[k] ?? '') !== (after[k] ?? '')) (patch as Record<string, unknown>)[k] = after[k];
  if (before.tags.join('\u0000') !== after.tags.join('\u0000')) patch.tags = after.tags;
  return patch;
}

/** A copy with a free name: "neonGlowText" → "neonGlowTextCopy", "neonGlowTextCopy2", … */
export function duplicateDraft(s: Shortcut, taken: readonly string[]): ShortcutDraft {
  const base = `${s.name}Copy`.slice(0, 44);
  let name = base;
  for (let i = 2; taken.includes(name) && i < 100; i++) name = `${base}${i}`;
  return { ...draftFromShortcut(s), name, title: `${s.title} (copy)` };
}
