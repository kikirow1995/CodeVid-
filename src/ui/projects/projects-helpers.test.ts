import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../app/defaults';
import type { ProjectSummary, Settings } from '../../types';
import { choiceForDefaults, EXAMPLE_PROMPTS, KIND_CHOICES, kindLabel, resolveKindChoice, titleFromPrompt } from './kinds';
import { aspectValue, cardHeight, columnsForWidth, cssAspect, filterProjects, masonry, sortProjects } from './project-list';

const defaults = (patch: Partial<Settings['defaults']> = {}): Settings['defaults'] => ({ ...DEFAULT_SETTINGS.defaults, ...patch });

describe('kind choices', () => {
  it('maps chips to project kinds and aspects', () => {
    expect(resolveKindChoice('reel', defaults())).toEqual({ kind: 'video', aspect: '9:16' });
    expect(resolveKindChoice('video', defaults({ aspect: '9:16' }))).toEqual({ kind: 'video', aspect: '16:9' });
    expect(resolveKindChoice('movie', defaults({ aspect: '21:9' }))).toEqual({ kind: 'movie', aspect: '21:9' });
    expect(resolveKindChoice('world', defaults({ aspect: '1:1' }))).toEqual({ kind: 'environment', aspect: '1:1' });
    expect(resolveKindChoice('auto', defaults())).toEqual({ kind: 'auto', aspect: '16:9' });
  });

  it('starts on the chip matching the defaults', () => {
    expect(choiceForDefaults(defaults({ kind: 'video', aspect: '9:16' }))).toBe('reel');
    expect(choiceForDefaults(defaults({ kind: 'video', aspect: '16:9' }))).toBe('video');
    expect(choiceForDefaults(defaults({ kind: 'environment' }))).toBe('world');
    expect(choiceForDefaults(defaults({ kind: 'game' }))).toBe('game');
  });

  it('labels kinds for cards', () => {
    expect(kindLabel('video', '9:16')).toBe('Reel');
    expect(kindLabel('video', '16:9')).toBe('Video');
    expect(kindLabel('environment')).toBe('3D World');
    expect(kindLabel('auto')).toBe('Project');
  });

  it('has one chip per choice and examples that use real chips', () => {
    const ids = KIND_CHOICES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of EXAMPLE_PROMPTS) expect(ids).toContain(e.choice);
  });
});

describe('titleFromPrompt', () => {
  it('drops filler and keeps the first clause', () => {
    expect(titleFromPrompt('Please make me a cozy pixel-art platformer where a fox collects fireflies')).toBe('Cozy pixel-art platformer where a fox…');
    expect(titleFromPrompt('A rainy neon street at night. Lots of reflections.')).toBe('Rainy neon street at night');
    expect(titleFromPrompt('create an animated infographic about coffee, with clean icons')).toBe('Animated infographic about coffee');
  });

  it('caps the length at a word boundary', () => {
    const t = titleFromPrompt('An extraordinarily long description of a sweeping fantasy landscape with mountains and rivers');
    expect(t.length).toBeLessThanOrEqual(43);
    expect(t.endsWith('…')).toBe(true);
    expect(t).not.toMatch(/\s…$/);
  });

  it('falls back for empty prompts', () => {
    expect(titleFromPrompt('   ')).toBe('Untitled project');
    expect(titleFromPrompt('make me a')).toBe('Untitled project');
  });
});

const p = (id: string, patch: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id,
  title: id,
  kind: 'video',
  style: 'auto',
  aspect: '16:9',
  fileCount: 1,
  assetCount: 0,
  updatedAt: 0,
  ...patch,
});

describe('project list', () => {
  const list = [
    p('a', { title: 'Neon Teaser', updatedAt: 3, style: 'cyberpunk' }),
    p('b', { title: 'Café Infographic', kind: 'graphic', updatedAt: 1 }),
    p('c', { title: 'Level 10', kind: 'game', updatedAt: 2 }),
    p('d', { title: 'Level 9', kind: 'game', updatedAt: 4, aspect: '9:16' }),
  ];

  it('searches titles, kinds and styles, ignoring case and accents', () => {
    expect(filterProjects(list, 'cafe').map((x) => x.id)).toEqual(['b']);
    expect(filterProjects(list, 'GAME level').map((x) => x.id)).toEqual(['c', 'd']);
    expect(filterProjects(list, 'cyberpunk').map((x) => x.id)).toEqual(['a']);
    expect(filterProjects(list, '  ').length).toBe(4);
    expect(filterProjects(list, 'nothing here')).toEqual([]);
  });

  it('sorts by recency, age, natural name order and type', () => {
    expect(sortProjects(list, 'recent').map((x) => x.id)).toEqual(['d', 'a', 'c', 'b']);
    expect(sortProjects(list, 'oldest').map((x) => x.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(sortProjects(list, 'name').map((x) => x.id)).toEqual(['b', 'd', 'c', 'a']);
    expect(sortProjects(list, 'kind').map((x) => x.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('parses aspect ratios', () => {
    expect(aspectValue('16:9')).toBeCloseTo(16 / 9);
    expect(aspectValue('9:16')).toBeCloseTo(9 / 16);
    expect(aspectValue('bad')).toBeCloseTo(16 / 9);
    expect(cssAspect('4:5')).toBe('4 / 5');
    expect(cardHeight({ aspect: '1:1' })).toBeCloseTo(1.42);
  });

  it('fills the shortest column first', () => {
    const cols = masonry([p('tall', { aspect: '9:16' }), p('w1'), p('w2'), p('w3')], 2, cardHeight);
    expect(cols.map((c) => c.map((x) => x.id))).toEqual([['tall'], ['w1', 'w2', 'w3']]);
    expect(masonry([1, 2, 3], 0, () => 1)).toEqual([[1, 2, 3]]);
  });

  it('picks columns by width', () => {
    expect(columnsForWidth(360)).toBe(2);
    expect(columnsForWidth(768)).toBe(3);
    expect(columnsForWidth(1280)).toBe(4);
  });
});
