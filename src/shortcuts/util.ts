/**
 * Small helpers shared by the shortcut library: ids, hashing, sizes, text normalisation.
 */
import type { Shortcut, ShortcutKind } from '../types';
import type { ShortcutDraft } from '../services';

export const SHORTCUT_KINDS: readonly ShortcutKind[] = ['code', 'template', 'recipe', 'prompt', 'style', 'preference'];

export function isShortcutKind(v: unknown): v is ShortcutKind {
  return typeof v === 'string' && (SHORTCUT_KINDS as readonly string[]).includes(v);
}

/** Built-in shortcuts get stable ids so seeding and imports can match them across installs. */
export function builtinId(name: string): string {
  return `bi_${name}`;
}

export function createId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return `sc_${c.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  let s = '';
  for (let i = 0; i < 20; i++) s += Math.floor(Math.random() * 36).toString(36);
  return `sc_${s}`;
}

/** cyrb53: fast, well-distributed 53-bit string hash (not cryptographic). */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** UTF-8 byte length without allocating an encoded copy. */
export function utf8Bytes(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

/** Normalise line endings, strip a BOM and trailing whitespace at the end of the text. */
export function normalizeText(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
}

/** Single-line field: collapse whitespace. */
export function normalizeLine(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s.replace(/\s+/g, ' ').trim();
}

/** Tags are lowercase kebab-case words, unique, at most 16, each at most 32 chars. */
export function normalizeTags(tags: unknown): string[] {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[,;]/) : [];
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const tag = raw
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase()
      .replace(/[^a-z0-9:+#.]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= 16) break;
  }
  return out;
}

/** Whitespace-insensitive comparison key for code/markdown bodies. */
export function bodyKey(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

type ContentFields = Pick<ShortcutDraft, 'kind' | 'title' | 'description' | 'whenToUse' | 'tags' | 'content' | 'files' | 'example' | 'params'>;

/** Hash of everything a user can edit (stats/status excluded): detects edits of built-ins. */
export function contentHash(s: ContentFields): string {
  const files = s.files ? Object.keys(s.files).sort().map((p) => [p, s.files![p]]) : null;
  return hashString(
    JSON.stringify([s.kind, s.title, s.description, s.whenToUse, [...(s.tags || [])], s.content, files, s.example || '', s.params || '']),
  );
}

/** True when two shortcuts do the same thing at the code/content level. */
export function sameBody(a: Pick<ShortcutDraft, 'content' | 'files' | 'example'>, b: Pick<ShortcutDraft, 'content' | 'files' | 'example'>): boolean {
  if (bodyKey(a.content) !== bodyKey(b.content)) return false;
  const fa = a.files || {};
  const fb = b.files || {};
  const ka = Object.keys(fa).sort();
  const kb = Object.keys(fb).sort();
  if (ka.length !== kb.length) return false;
  return ka.every((k, i) => k === kb[i] && bodyKey(fa[k]) === bodyKey(fb[k]));
}

/** Shallow-freeze a shortcut and its nested containers so consumers cannot corrupt the cache. */
export function freezeShortcut(s: Shortcut): Shortcut {
  Object.freeze(s.tags);
  Object.freeze(s.stats);
  if (s.files) Object.freeze(s.files);
  if (s.history) {
    for (const h of s.history) Object.freeze(h);
    Object.freeze(s.history);
  }
  return Object.freeze(s);
}

/** Copy into a fresh, mutable object (the stored ones are frozen). */
export function thaw(s: Shortcut): Shortcut {
  return {
    ...s,
    tags: [...s.tags],
    stats: { ...s.stats },
    files: s.files ? { ...s.files } : undefined,
    history: s.history ? s.history.map((h) => ({ ...h })) : undefined,
  };
}

export const MAX_HISTORY = 10;

export function pushHistory(history: Shortcut['history'], entry: NonNullable<Shortcut['history']>[number]): NonNullable<Shortcut['history']> {
  const next = [...(history || []), entry];
  return next.slice(-MAX_HISTORY);
}

/** Strip anything that is not a plain JSON-ish value (functions, symbols) from user input. */
export function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
