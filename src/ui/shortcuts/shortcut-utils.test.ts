import { describe, expect, it } from 'vitest';
import type { Shortcut } from '../../types';
import {
  draftFromShortcut,
  draftPatch,
  duplicateDraft,
  groupLibrary,
  localSearch,
  originLabel,
  parseTags,
  resolveHits,
  sortShortcuts,
  statsLine,
  toCamelName,
  validateDraft,
  winRate,
} from './shortcut-utils';

const DAY = 24 * 3600 * 1000;
const NOW = 100 * DAY;

function sc(name: string, patch: Partial<Shortcut> = {}): Shortcut {
  return {
    id: `id-${name}`,
    name,
    kind: 'code',
    title: name,
    description: `${name} description`,
    whenToUse: 'whenever',
    tags: [],
    content: '(o) => o',
    createdBy: 'builtin',
    status: 'active',
    version: 1,
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: NOW - 30 * DAY,
    updatedAt: NOW - 30 * DAY,
    ...patch,
  };
}

describe('labels & stats', () => {
  it('labels origins and win rates', () => {
    expect(originLabel('ai')).toBe('Learned by AI');
    expect(originLabel('user')).toBe('Yours');
    expect(winRate({ uses: 5, wins: 3, losses: 1 })).toBe(0.75);
    expect(winRate({ uses: 5, wins: 0, losses: 0 })).toBeUndefined();
    expect(statsLine({ uses: 12, wins: 5, losses: 1 })).toBe('12 uses · 83% wins');
    expect(statsLine({ uses: 1, wins: 0, losses: 0 })).toBe('1 use');
    expect(statsLine({ uses: 0, wins: 0, losses: 0 })).toBe('Not used yet');
  });
});

describe('grouping', () => {
  const all = [
    sc('glow', { createdBy: 'ai', createdAt: NOW - DAY, updatedAt: NOW - DAY }),
    sc('pending1', { status: 'pending', createdBy: 'ai', createdAt: NOW - 2 * DAY }),
    sc('pending2', { status: 'pending', createdBy: 'ai', createdAt: NOW - DAY }),
    sc('old', { kind: 'recipe', stats: { uses: 9, wins: 1, losses: 0 } }),
    sc('gone', { status: 'archived' }),
    sc('oldAi', { createdBy: 'ai', createdAt: NOW - 20 * DAY }),
  ];
  it('splits inbox, recent, main and archived with counts', () => {
    const g = groupLibrary(all, 'all', 'recent', NOW);
    expect(g.inbox.map((s) => s.name)).toEqual(['pending2', 'pending1']);
    expect(g.recent.map((s) => s.name)).toEqual(['glow']);
    expect(g.main.map((s) => s.name)).toEqual(['glow', 'old', 'oldAi']);
    expect(g.archived.map((s) => s.name)).toEqual(['gone']);
    expect(g.counts).toMatchObject({ all: 3, code: 2, recipe: 1, template: 0 });
  });
  it('filters by kind and sorts by use', () => {
    expect(groupLibrary(all, 'recipe', 'recent', NOW).main.map((s) => s.name)).toEqual(['old']);
    expect(sortShortcuts(all.slice(0, 4), 'used')[0].name).toBe('old');
    expect(sortShortcuts([sc('b', { title: 'Beta' }), sc('a', { title: 'Alpha' })], 'name')[0].title).toBe('Alpha');
  });
  it('resolves ranked search hits and falls back to local search', () => {
    expect(resolveHits([{ name: 'old' }, { name: 'nope' }, { name: 'glow' }, { name: 'old' }], all, 'all').map((s) => s.name)).toEqual(['old', 'glow']);
    expect(resolveHits([{ name: 'old' }, { name: 'glow' }], all, 'code').map((s) => s.name)).toEqual(['glow']);
    expect(localSearch(all, 'GLOW desc', 'all').map((s) => s.name)).toEqual(['glow']);
    expect(localSearch(all, '   ', 'all')).toEqual([]);
  });
});

describe('drafts', () => {
  it('parses tags and camelCase names', () => {
    expect(parseTags('Neon, #glow,\nneon , text')).toEqual(['neon', 'glow', 'text']);
    expect(toCamelName('Neon glow text!')).toBe('neonGlowText');
    expect(toCamelName('3D orbit')).toBe('x3dOrbit');
    expect(toCamelName('  ')).toBe('');
    expect(toCamelName('ab')).toBe('');
    expect(toCamelName('Define')).toBe('defineLib');
  });
  it('validates drafts per kind', () => {
    const base = { ...draftFromShortcut(sc('glowText')), content: '(opts) => opts' };
    expect(validateDraft(base)).toEqual({});
    expect(validateDraft({ ...base, name: 'Glow-Text' }).name).toBeTruthy();
    expect(validateDraft(base, ['glowText']).name).toMatch(/already/);
    expect(validateDraft({ ...base, content: 'return 1' }).content).toMatch(/function expression/);
    expect(validateDraft({ ...base, kind: 'style', content: '{bad json' }).content).toMatch(/JSON/);
    expect(validateDraft({ ...base, kind: 'recipe', content: 'Steps…' })).toEqual({});
    expect(validateDraft({ ...base, title: ' ', description: '' })).toMatchObject({ title: expect.any(String), description: expect.any(String) });
    expect(validateDraft({ ...base, whenToUse: '' }).whenToUse).toBeTruthy();
    expect(validateDraft({ ...base, name: 'ab' }).name).toMatch(/3–48/);
    expect(validateDraft({ ...base, name: 'constructor' }).name).toMatch(/reserved/);
    expect(validateDraft({ ...base, kind: 'recipe', content: 'x'.repeat(30 * 1024) }).content).toMatch(/Too long/);
  });
  it('patches only changed fields and duplicates with a free name', () => {
    const before = draftFromShortcut(sc('glow', { tags: ['a'] }));
    expect(draftPatch(before, { ...before, title: 'New', tags: ['a', 'b'] })).toEqual({ title: 'New', tags: ['a', 'b'] });
    expect(draftPatch(before, { ...before })).toEqual({});
    expect(duplicateDraft(sc('glow'), ['glowCopy']).name).toBe('glowCopy2');
    expect(duplicateDraft(sc('glow'), []).title).toBe('glow (copy)');
  });
});
