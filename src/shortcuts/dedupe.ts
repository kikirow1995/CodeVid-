/**
 * Near-duplicate detection and the two ways a duplicate is absorbed:
 *   - a new VERSION of the existing shortcut (content replaced, history keeps the old one), or
 *   - a MERGE (tags and "when to use" unioned, missing example/params filled in).
 * The library never stores two shortcuts that do the same thing.
 */
import type { Shortcut } from '../types';
import type { ShortcutDraft } from '../services';
import { LIMITS } from './validate';
import { jaccard, tokenSet } from './tokenize';
import { pushHistory, sameBody } from './util';

/** Combined similarity at or above which two same-kind shortcuts are considered the same thing. */
export const SIMILARITY_THRESHOLD = 0.58;

type Describable = Pick<ShortcutDraft, 'name' | 'title' | 'description' | 'whenToUse'>;

const setCache = new WeakMap<object, { head: Set<string>; all: Set<string> }>();
/** Words that describe the container, not the idea ("Photoreal look recipe"). */
const GENERIC = new Set(['recip', 'templat', 'prompt', 'styl', 'shortcut', 'helper', 'snippet', 'lib', 'library', 'util', 'utility', 'kit', 'preset', 'reusabl']);

function words(text: string): Set<string> {
  const set = tokenSet(text, { compounds: false });
  for (const g of GENERIC) set.delete(g);
  return set;
}

function sets(s: Describable): { head: Set<string>; all: Set<string> } {
  const hit = setCache.get(s);
  if (hit) return hit;
  const head = words(`${s.title} ${s.name}`);
  const all = words(`${s.title} ${s.name} ${s.description} ${s.whenToUse}`);
  const v = { head, all };
  if (Object.isFrozen(s)) setCache.set(s, v);
  return v;
}

/** Token-set similarity of title/name (40%) and title+description+whenToUse (60%), 0–1. */
export function similarity(a: Describable, b: Describable): number {
  const A = sets(a);
  const Bs = sets(b);
  return 0.4 * jaccard(A.head, Bs.head) + 0.6 * jaccard(A.all, Bs.all);
}

export type DuplicateMatch =
  | { type: 'same-name'; target: Shortcut }
  | { type: 'similar'; target: Shortcut; similarity: number }
  /** Same name, different kind: cannot be absorbed. */
  | { type: 'conflict'; target: Shortcut };

export function findDuplicate(draft: ShortcutDraft, existing: readonly Shortcut[]): DuplicateMatch | null {
  const lower = draft.name.toLowerCase();
  const named = existing.find((s) => s.name.toLowerCase() === lower);
  if (named) return named.kind === draft.kind ? { type: 'same-name', target: named } : { type: 'conflict', target: named };
  let best: Shortcut | null = null;
  let bestSim = 0;
  for (const s of existing) {
    if (s.kind !== draft.kind) continue;
    const sim = similarity(draft, s);
    if (sim > bestSim || (sim === bestSim && best && s.status === 'active' && best.status !== 'active')) {
      best = s;
      bestSim = sim;
    }
  }
  return best && bestSim >= SIMILARITY_THRESHOLD ? { type: 'similar', target: best, similarity: bestSim } : null;
}

// ───────────────────────────── merging ─────────────────────────────

export function unionTags(a: readonly string[], b: readonly string[]): string[] {
  const out = [...a];
  for (const t of b) if (!out.includes(t)) out.push(t);
  return out.slice(0, 16);
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Add the sentences of `extra` that `base` does not already say (by token overlap). */
export function unionWhenToUse(base: string, extra: string): string {
  if (!extra.trim()) return base;
  if (!base.trim()) return extra.trim();
  const have = sentences(base);
  const haveSets = have.map((s) => tokenSet(s));
  const add: string[] = [];
  for (const s of sentences(extra)) {
    const ts = tokenSet(s);
    if (!ts.size) continue;
    if (haveSets.some((h) => jaccard(h, ts) >= 0.6)) continue;
    add.push(/[.!?]$/.test(s) ? s : s + '.');
    haveSets.push(ts);
  }
  if (!add.length) return base;
  const joined = [base.trim().replace(/([^.!?])$/, '$1.'), ...add].join(' ');
  return joined.length <= LIMITS.whenToUse ? joined : base;
}

export interface MergeOutcome {
  next: Shortcut;
  changed: boolean;
  summary: string;
}

/** Fold a draft's metadata into an existing shortcut (no content change). */
export function mergeInto(existing: Shortcut, draft: ShortcutDraft, now: number, note?: string): MergeOutcome {
  const tags = unionTags(existing.tags, draft.tags);
  const whenToUse = unionWhenToUse(existing.whenToUse, draft.whenToUse);
  const example = existing.example || draft.example;
  const params = existing.params || draft.params;
  const description = existing.description || draft.description;
  const added = tags.filter((t) => !existing.tags.includes(t));
  const parts: string[] = [];
  if (added.length) parts.push(`tags +${added.join(', ')}`);
  if (whenToUse !== existing.whenToUse) parts.push('more “when to use”');
  if (example !== existing.example) parts.push('example');
  if (params !== existing.params) parts.push('parameter docs');
  if (description !== existing.description) parts.push('description');
  if (!parts.length) return { next: existing, changed: false, summary: '' };
  const version = existing.version + 1;
  const summary = `Merged: ${parts.join('; ')}`;
  const next: Shortcut = {
    ...existing,
    tags,
    whenToUse,
    example,
    params,
    description,
    version,
    history: pushHistory(existing.history, { version, content: existing.content, updatedAt: now, note: note ? `${summary} — ${note}` : summary }),
    updatedAt: now,
  };
  return { next, changed: true, summary };
}

/**
 * A new version of `existing` carrying the draft's content. Same-name updates take the draft's
 * title too; updates found by similarity keep the existing identity (name and title).
 */
export function newVersionOf(existing: Shortcut, draft: ShortcutDraft, now: number, opts: { keepTitle: boolean; note: string }): Shortcut {
  const version = existing.version + 1;
  const next: Shortcut = {
    ...existing,
    title: opts.keepTitle ? existing.title : draft.title || existing.title,
    description: draft.description || existing.description,
    whenToUse: unionWhenToUse(draft.whenToUse || existing.whenToUse, existing.whenToUse),
    tags: unionTags(draft.tags, existing.tags),
    content: draft.content,
    files: draft.kind === 'template' ? draft.files : existing.files,
    example: draft.example ?? existing.example,
    params: draft.params ?? existing.params,
    version,
    history: pushHistory(existing.history, { version, content: draft.content, updatedAt: now, note: opts.note }),
    updatedAt: now,
  };
  if (next.kind !== 'template') delete next.files;
  return next;
}

export { sameBody };
