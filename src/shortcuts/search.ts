/**
 * Ranked retrieval over the shortcut library.
 *
 * Relevance is BM25F: per-field term frequencies are length-normalised, weighted
 * (name ×3, title ×3, tags ×2, whenToUse ×2, description ×1.5, content ×0.5) and summed
 * before the BM25 saturation. The final score multiplies relevance by a usefulness factor
 * from usage (log uses), a Laplace-smoothed win rate and recency, so proven shortcuts rise
 * while relevance still decides what shows up at all.
 */
import type { Shortcut, ShortcutIndexEntry, ShortcutKind } from '../types';
import { tokenize } from './tokenize';

export const FIELD_WEIGHTS = { name: 3, title: 3, tags: 2, whenToUse: 2, description: 1.5, content: 0.5 } as const;
type Field = keyof typeof FIELD_WEIGHTS;
const FIELDS = Object.keys(FIELD_WEIGHTS) as Field[];

const K1 = 1.2;
const B = 0.75;
/** Characters of content indexed per shortcut (bodies can be 24 KB; the head carries the meaning). */
const CONTENT_CAP = 16_000;
const DAY_MS = 86_400_000;

/** Kind order used for ties and for the "most useful" listing on a fresh install. */
const KIND_ORDER: Record<ShortcutKind, number> = { template: 0, code: 1, recipe: 2, style: 3, prompt: 4, preference: 5 };

interface DocStats {
  tf: Record<Field, Map<string, number>>;
  len: Record<Field, number>;
}

/** Tokenised fields per stored shortcut object (stored objects are immutable, so identity = version). */
const docCache = new WeakMap<Shortcut, DocStats>();

function fieldText(s: Shortcut, f: Field): string {
  switch (f) {
    case 'name':
      return s.name;
    case 'title':
      return s.title;
    case 'tags':
      return s.tags.join(' ');
    case 'whenToUse':
      return s.whenToUse;
    case 'description':
      return s.description;
    case 'content': {
      let text = s.content;
      if (s.params) text += '\n' + s.params;
      if (s.files) text += '\n' + Object.keys(s.files).join(' ');
      return text.length > CONTENT_CAP ? text.slice(0, CONTENT_CAP) : text;
    }
  }
}

function docStats(s: Shortcut): DocStats {
  const hit = docCache.get(s);
  if (hit) return hit;
  const tf = {} as Record<Field, Map<string, number>>;
  const len = {} as Record<Field, number>;
  for (const f of FIELDS) {
    const tokens = tokenize(fieldText(s, f));
    const m = new Map<string, number>();
    for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
    tf[f] = m;
    len[f] = tokens.length;
  }
  const stats = { tf, len };
  if (Object.isFrozen(s)) docCache.set(s, stats);
  return stats;
}

export class SearchIndex {
  private readonly docs: { s: Shortcut; st: DocStats }[] = [];
  private readonly postings = new Map<string, number[]>();
  private readonly avg = {} as Record<Field, number>;
  private vocab: string[] | null = null;

  constructor(shortcuts: readonly Shortcut[]) {
    const totals = {} as Record<Field, number>;
    for (const f of FIELDS) totals[f] = 0;
    shortcuts.forEach((s, i) => {
      const st = docStats(s);
      this.docs.push({ s, st });
      const seen = new Set<string>();
      for (const f of FIELDS) {
        totals[f] += st.len[f];
        for (const t of st.tf[f].keys()) {
          if (seen.has(t)) continue;
          seen.add(t);
          const list = this.postings.get(t);
          if (list) list.push(i);
          else this.postings.set(t, [i]);
        }
      }
    });
    const n = Math.max(1, shortcuts.length);
    for (const f of FIELDS) this.avg[f] = totals[f] / n;
  }

  get size(): number {
    return this.docs.length;
  }

  private idf(term: string): number {
    const df = this.postings.get(term)?.length || 0;
    const n = this.docs.length;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  /** Query terms with weights; unknown terms expand to vocabulary terms they prefix (search-as-you-type). */
  private queryTerms(query: string): Map<string, number> {
    const terms = new Map<string, number>();
    for (const t of new Set(tokenize(query))) {
      if (this.postings.has(t)) {
        terms.set(t, Math.max(terms.get(t) || 0, 1));
        continue;
      }
      if (t.length < 3) continue;
      let added = 0;
      for (const v of this.sortedVocab(t)) {
        terms.set(v, Math.max(terms.get(v) || 0, 0.6 * (t.length / v.length)));
        if (++added >= 5) break;
      }
    }
    return terms;
  }

  private *sortedVocab(prefix: string): Generator<string> {
    if (!this.vocab) this.vocab = [...this.postings.keys()].sort();
    const vocab = this.vocab;
    let lo = 0;
    let hi = vocab.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vocab[mid] < prefix) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < vocab.length && vocab[i].startsWith(prefix); i++) yield vocab[i];
  }

  /** BM25F relevance of every matching shortcut (score > 0 only). */
  relevance(query: string): Map<Shortcut, number> {
    const scores = new Map<Shortcut, number>();
    for (const [term, qw] of this.queryTerms(query)) {
      const list = this.postings.get(term);
      if (!list) continue;
      const idf = this.idf(term);
      for (const i of list) {
        const { s, st } = this.docs[i];
        let tfw = 0;
        for (const f of FIELDS) {
          const tf = st.tf[f].get(term);
          if (!tf) continue;
          const avg = this.avg[f];
          const norm = avg > 0 ? 1 - B + (B * st.len[f]) / avg : 1;
          tfw += (FIELD_WEIGHTS[f] * tf) / norm;
        }
        if (tfw <= 0) continue;
        const add = qw * idf * ((tfw * (K1 + 1)) / (tfw + K1));
        scores.set(s, (scores.get(s) || 0) + add);
      }
    }
    return scores;
  }
}

/**
 * Usefulness multiplier ≈ 0.75…1.85. Usage (log uses) and recency count as evidence only in
 * proportion to the Laplace-smoothed win rate, so a much-used shortcut that keeps losing sinks
 * below an unused one; unrated usage (win rate 0.5) still gives a mild boost.
 */
export function usefulness(stats: Shortcut['stats'], now: number): number {
  const uses = Math.max(0, Number(stats?.uses) || 0);
  const wins = Math.max(0, Number(stats?.wins) || 0);
  const losses = Math.max(0, Number(stats?.losses) || 0);
  const usage = Math.min(1, Math.log1p(uses) / Math.log1p(100));
  const winRate = (wins + 1) / (wins + losses + 2);
  const last = Number(stats?.lastUsedAt) || 0;
  const recency = last > 0 ? Math.exp(-Math.max(0, now - last) / (30 * DAY_MS)) : 0;
  return 1 + (0.2 * usage + 0.1 * recency) * (2 * winRate) + 0.5 * (winRate - 0.5);
}

export interface RankOptions {
  kinds?: ShortcutKind[];
  limit?: number;
  includePending?: boolean;
  now?: number;
}

function eligible(s: Shortcut, opts: RankOptions): boolean {
  if (s.status === 'archived') return false;
  if (s.status === 'pending' && !opts.includePending) return false;
  if (opts.kinds && opts.kinds.length && !opts.kinds.includes(s.kind)) return false;
  return true;
}

export function toIndexEntry(s: Shortcut, score?: number): ShortcutIndexEntry {
  const entry: ShortcutIndexEntry = { name: s.name, kind: s.kind, title: s.title, whenToUse: s.whenToUse, tags: [...s.tags] };
  if (score !== undefined) entry.score = Math.round(score * 1000) / 1000;
  return entry;
}

function byKindThenName(a: Shortcut, b: Shortcut): number {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name);
}

/** Ranked search results (relevance × usefulness). Empty query → []. */
export function searchShortcuts(index: SearchIndex, query: string, opts: RankOptions = {}): ShortcutIndexEntry[] {
  const now = opts.now ?? Date.now();
  const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 10)));
  const q = query.trim();
  if (!q) return [];
  const exact = q.toLowerCase();
  const scored: { s: Shortcut; score: number }[] = [];
  for (const [s, rel] of index.relevance(q)) {
    if (!eligible(s, opts)) continue;
    let score = rel * usefulness(s.stats, now);
    if (s.name.toLowerCase() === exact) score *= 2;
    scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score || byKindThenName(a.s, b.s));
  return scored.slice(0, limit).map(({ s, score }) => toIndexEntry(s, score));
}

/** The most useful shortcuts overall (no query): usage, wins and recency, then kind order. */
export function mostUseful(shortcuts: readonly Shortcut[], opts: RankOptions & { exclude?: Set<string> } = {}): ShortcutIndexEntry[] {
  const now = opts.now ?? Date.now();
  const limit = Math.max(0, Math.min(500, Math.floor(opts.limit ?? 30)));
  const list = shortcuts
    .filter((s) => eligible(s, opts) && !opts.exclude?.has(s.name))
    .map((s) => ({ s, score: usefulness(s.stats, now) }));
  list.sort((a, b) => b.score - a.score || byKindThenName(a.s, b.s));
  return list.slice(0, limit).map(({ s, score }) => toIndexEntry(s, score));
}
