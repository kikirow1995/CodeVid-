/** Project list helpers: search, sort, masonry layout. Pure functions (tested). */
import type { AspectRatio, ProjectSummary } from '../../types';
import { kindLabel } from './kinds';

export type ProjectSort = 'recent' | 'oldest' | 'name' | 'kind';

export const SORT_OPTIONS: { value: ProjectSort; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'name', label: 'Name' },
  { value: 'kind', label: 'Type' },
];

const normalize = (s: string) =>
  s
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Every word of the query must appear in the title, the kind label or the style. */
export function filterProjects(list: readonly ProjectSummary[], query: string): ProjectSummary[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((p) => {
    const hay = normalize(`${p.title} ${kindLabel(p.kind, p.aspect)} ${p.style}`);
    return words.every((w) => hay.includes(w));
  });
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }) : null;
const byTitle = (a: ProjectSummary, b: ProjectSummary) => (collator ? collator.compare(a.title, b.title) : a.title.localeCompare(b.title));

export function sortProjects(list: readonly ProjectSummary[], sort: ProjectSort): ProjectSummary[] {
  const out = [...list];
  switch (sort) {
    case 'recent':
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    case 'oldest':
      return out.sort((a, b) => a.updatedAt - b.updatedAt);
    case 'name':
      return out.sort((a, b) => byTitle(a, b) || b.updatedAt - a.updatedAt);
    case 'kind':
      return out.sort((a, b) => kindLabel(a.kind, a.aspect).localeCompare(kindLabel(b.kind, b.aspect)) || b.updatedAt - a.updatedAt);
  }
}

/** Width / height of an aspect ratio string. */
export function aspectValue(a: AspectRatio | string): number {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(a);
  if (!m) return 16 / 9;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : 16 / 9;
}

/** CSS aspect-ratio value, e.g. "16 / 9". */
export function cssAspect(a: AspectRatio): string {
  return a.replace(':', ' / ');
}

/**
 * Distribute items over columns, each into the currently shortest one (keeps reading order
 * roughly left-to-right, top-to-bottom). `height` is relative (e.g. thumbnail height per unit width + body).
 */
export function masonry<T>(items: readonly T[], columns: number, height: (item: T) => number): T[][] {
  const n = Math.max(1, Math.floor(columns));
  const cols: T[][] = Array.from({ length: n }, () => []);
  const heights = new Array<number>(n).fill(0);
  for (const item of items) {
    let target = 0;
    for (let i = 1; i < n; i++) if (heights[i] < heights[target] - 1e-6) target = i;
    cols[target].push(item);
    heights[target] += Math.max(0, height(item));
  }
  return cols;
}

/** Relative card height for masonry: thumbnail (1/aspect) + text block. */
export function cardHeight(p: Pick<ProjectSummary, 'aspect'>): number {
  return 1 / aspectValue(p.aspect) + 0.42;
}

export function columnsForWidth(width: number): number {
  if (width >= 1100) return 4;
  if (width >= 680) return 3;
  return 2;
}
