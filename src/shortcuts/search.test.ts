import { describe, expect, it } from 'vitest';
import type { Shortcut, ShortcutKind } from '../types';
import { SearchIndex, mostUseful, searchShortcuts, usefulness } from './search';
import { freezeShortcut } from './util';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

function sc(name: string, over: Partial<Shortcut> = {}): Shortcut {
  return freezeShortcut({
    id: `id_${name}`,
    name,
    kind: 'code' as ShortcutKind,
    title: name,
    description: '',
    whenToUse: '',
    tags: [],
    content: '',
    createdBy: 'builtin',
    status: 'active',
    version: 1,
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  });
}

const LIBRARY = [
  sc('lowerThird', { title: 'Lower third', description: 'Animated name and role banner.', whenToUse: 'Introducing a speaker or interviewee.', tags: ['broadcast', 'titles'] }),
  sc('titleCard', { title: 'Kinetic title card', description: 'Big animated title with style presets.', whenToUse: 'Openers, chapter titles.', tags: ['titles', 'typography'] }),
  sc('barChartRace', { title: 'Bar chart race', description: 'Ranked bars racing over time.', whenToUse: 'Data stories over years.', tags: ['data', 'chart'] }),
  sc('animatedBarChart', { title: 'Animated bar chart', description: 'Bars grow in with labels.', whenToUse: 'Comparing values.', tags: ['data', 'chart'] }),
  sc('oceanWaves', { title: 'Ocean waves', description: 'Layered procedural sea.', whenToUse: 'Beach or sea scenes.', tags: ['nature', 'water'] }),
  sc('photorealLook', { kind: 'recipe', title: 'Photoreal look', description: 'Generated images with Ken Burns and grading.', whenToUse: 'Realistic videos.', tags: ['photoreal'], content: 'Use generated images, ken burns, grain and a sound bed.' }),
  sc('pendingThing', { status: 'pending', title: 'Ocean foam', description: 'Foam on waves.', whenToUse: 'Sea scenes.' }),
  sc('archivedThing', { status: 'archived', title: 'Ocean storm', description: 'Storm over the sea.', whenToUse: 'Sea scenes.' }),
];

describe('BM25 search', () => {
  const index = new SearchIndex(LIBRARY);

  it('ranks the obvious match first and weights name/title over content', () => {
    const r = searchShortcuts(index, 'lower third for the speaker', { now: NOW });
    expect(r[0].name).toBe('lowerThird');
    expect(r[0].score).toBeGreaterThan(0);
  });

  it('matches identifiers, prose and inflections alike', () => {
    expect(searchShortcuts(index, 'lowerThird', { now: NOW })[0].name).toBe('lowerThird');
    expect(searchShortcuts(index, 'charts racing', { now: NOW })[0].name).toBe('barChartRace');
    expect(searchShortcuts(index, 'bar charts', { now: NOW }).map((e) => e.name).slice(0, 2).sort()).toEqual(['animatedBarChart', 'barChartRace']);
  });

  it('filters kinds and excludes pending (unless asked) and archived', () => {
    expect(searchShortcuts(index, 'photoreal', { now: NOW, kinds: ['code'] })).toEqual([]);
    expect(searchShortcuts(index, 'photoreal', { now: NOW, kinds: ['recipe'] })[0].name).toBe('photorealLook');
    const sea = searchShortcuts(index, 'ocean sea', { now: NOW }).map((e) => e.name);
    expect(sea).toContain('oceanWaves');
    expect(sea).not.toContain('pendingThing');
    expect(sea).not.toContain('archivedThing');
    const withPending = searchShortcuts(index, 'ocean sea', { now: NOW, includePending: true }).map((e) => e.name);
    expect(withPending).toContain('pendingThing');
    expect(withPending).not.toContain('archivedThing');
  });

  it('expands unknown prefixes for search-as-you-type', () => {
    expect(searchShortcuts(index, 'oce', { now: NOW })[0].name).toBe('oceanWaves');
    expect(searchShortcuts(index, 'typogr', { now: NOW })[0].name).toBe('titleCard');
  });

  it('returns nothing for empty or unmatched queries and respects limit', () => {
    expect(searchShortcuts(index, '   ', { now: NOW })).toEqual([]);
    expect(searchShortcuts(index, 'zzzz qqqq', { now: NOW })).toEqual([]);
    expect(searchShortcuts(index, 'chart data bar', { now: NOW, limit: 1 })).toHaveLength(1);
  });
});

describe('usage blend', () => {
  it('scores usage, win rate and recency', () => {
    const fresh = usefulness({ uses: 0, wins: 0, losses: 0 }, NOW);
    expect(fresh).toBeCloseTo(1);
    const proven = usefulness({ uses: 40, wins: 30, losses: 2, lastUsedAt: NOW - DAY }, NOW);
    const flop = usefulness({ uses: 40, wins: 1, losses: 25, lastUsedAt: NOW - DAY }, NOW);
    const stale = usefulness({ uses: 40, wins: 30, losses: 2, lastUsedAt: NOW - 365 * DAY }, NOW);
    expect(proven).toBeGreaterThan(fresh);
    expect(flop).toBeLessThan(fresh);
    expect(proven).toBeGreaterThan(stale);
    expect(proven).toBeLessThan(1.9);
    expect(usefulness({ uses: 40, wins: 0, losses: 0, lastUsedAt: NOW }, NOW)).toBeGreaterThan(fresh);
    expect(flop).toBeGreaterThan(0.7);
  });

  it('lets a proven shortcut overtake an equally relevant unused one', () => {
    const a = sc('chartOne', { title: 'Bar chart', tags: ['chart'] });
    const b = sc('chartTwo', { title: 'Bar chart', tags: ['chart'], stats: { uses: 30, wins: 20, losses: 1, lastUsedAt: NOW } });
    const r = searchShortcuts(new SearchIndex([a, b]), 'bar chart', { now: NOW });
    expect(r.map((e) => e.name)).toEqual(['chartTwo', 'chartOne']);
  });

  it('never lets usage lift an irrelevant shortcut over a strongly relevant one', () => {
    const relevant = sc('neonSign', { title: 'Neon sign', description: 'Flickering neon tube lettering.', tags: ['neon'] });
    const popular = sc('creditsRoll', { title: 'Credits roll', description: 'End credits with a neon accent.', stats: { uses: 500, wins: 400, losses: 0, lastUsedAt: NOW } });
    const r = searchShortcuts(new SearchIndex([relevant, popular]), 'neon sign', { now: NOW });
    expect(r[0].name).toBe('neonSign');
  });
});

describe('mostUseful', () => {
  it('orders by usefulness, then kind and name; skips pending/archived', () => {
    const list = mostUseful(LIBRARY, { now: NOW, limit: 50 }).map((e) => e.name);
    expect(list).not.toContain('pendingThing');
    expect(list).not.toContain('archivedThing');
    expect(list[list.length - 1]).toBe('photorealLook');
    const boosted = [...LIBRARY, sc('heroUsed', { stats: { uses: 9, wins: 5, losses: 0, lastUsedAt: NOW } })];
    expect(mostUseful(boosted, { now: NOW, limit: 3 })[0].name).toBe('heroUsed');
  });
});
