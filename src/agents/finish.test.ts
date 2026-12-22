import { describe, expect, it } from 'vitest';
import type { RunState } from '../types';
import { ZERO_USAGE } from '../types';
import { titleFromPrompt } from '../ui/projects/kinds';
import { costOf, heuristicTitle, isDefaultTitle, isPromptTitle } from './finish';
import { RunStore } from './run-store';
import { API_CAPS } from './testing/fakes';

describe('project naming', () => {
  const prompts = [
    'An 8-second neon title sting that says NEON PULSE, with sparkles and a synthwave beat',
    'Please make me a cozy pixel-art platformer where a fox collects fireflies',
    'A cinematic loop of rain on a neon Tokyo street at night: reflections, passing umbrellas and distant thunder.',
    'create an animated infographic about coffee, with clean icons',
    'An extraordinarily long description of a sweeping fantasy landscape with mountains and rivers',
    'Could you build a 3D island with palm trees',
  ];

  it('treats the provisional title the Create flow cuts from the prompt as replaceable', () => {
    for (const prompt of prompts) expect(isPromptTitle(titleFromPrompt(prompt), prompt), prompt).toBe(true);
  });

  it('keeps titles people chose', () => {
    expect(isPromptTitle('Neon Pulse', 'An 8-second neon title sting that says NEON PULSE')).toBe(false);
    expect(isPromptTitle('My channel intro', 'make it purple')).toBe(false);
    expect(isPromptTitle('', 'anything')).toBe(false);
    expect(isPromptTitle(undefined, 'anything')).toBe(false);
  });

  it('recognises untitled projects', () => {
    expect(isDefaultTitle(undefined)).toBe(true);
    expect(isDefaultTitle('  ')).toBe(true);
    expect(isDefaultTitle('Untitled project')).toBe(true);
    expect(isDefaultTitle('Neon Pulse')).toBe(false);
  });

  it('falls back to a short heuristic title', () => {
    expect(heuristicTitle('make a neon synthwave intro for my channel')).toBe('Neon synthwave intro');
  });
});

describe('cost estimate', () => {
  it('prices each request at its rate card (Claude Haiku 5.5 prompts over 100K tokens cost more)', () => {
    const store = new RunStore({ id: 'r', projectId: 'p', request: {} as RunState['request'], status: 'building', agents: [], usage: ZERO_USAGE, learnedShortcuts: [], pendingMedia: 0, log: [], startedAt: 0 }, undefined, 0);
    store.addCallUsage('claude-haiku-5-5', { input: 150_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 });
    // $0.50 / $2.50 per MTok: 0.075 + 2.5 (the short-prompt card would say 0.015 + 0.5).
    expect(costOf(store, { models: [], caps: API_CAPS })).toBeCloseTo(2.575, 6);
    store.addCallUsage('claude-haiku-5-5', { input: 50_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 });
    expect(costOf(store, { models: [], caps: API_CAPS })).toBeCloseTo(2.575 + 0.005 + 0.5, 6);
  });
});
