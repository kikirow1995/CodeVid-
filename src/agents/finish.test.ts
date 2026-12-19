import { describe, expect, it } from 'vitest';
import { titleFromPrompt } from '../ui/projects/kinds';
import { heuristicTitle, isDefaultTitle, isPromptTitle } from './finish';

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
