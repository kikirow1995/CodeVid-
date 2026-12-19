/** What-to-make choices (the chips under the prompt) and how they map onto project kind + aspect. */
import type { LucideIcon } from 'lucide-preact';
import { Clapperboard, Film, Gamepad2, Orbit, Mountain, Shapes, Smartphone, Sparkles } from 'lucide-preact';
import type { AspectRatio, ProjectKind, Settings } from '../../types';

export type KindChoiceId = 'auto' | 'video' | 'reel' | 'graphic' | 'scene' | 'movie' | 'game' | 'world';

export interface KindChoice {
  id: KindChoiceId;
  label: string;
  icon: LucideIcon;
  kind: ProjectKind;
  /** One-line explanation (accessible description / sheet hint). */
  hint: string;
}

export const KIND_CHOICES: readonly KindChoice[] = [
  { id: 'auto', label: 'Auto', icon: Sparkles, kind: 'auto', hint: 'Claude picks the best format' },
  { id: 'video', label: 'Video', icon: Clapperboard, kind: 'video', hint: 'Motion graphics, ads, explainers' },
  { id: 'reel', label: 'Reel 9:16', icon: Smartphone, kind: 'video', hint: 'Vertical video for Reels, Shorts, TikTok' },
  { id: 'graphic', label: 'Graphic', icon: Shapes, kind: 'graphic', hint: 'Animated posters, infographics, logos' },
  { id: 'scene', label: 'Scene', icon: Mountain, kind: 'scene', hint: 'A living, looping moment' },
  { id: 'movie', label: 'Movie', icon: Film, kind: 'movie', hint: 'Characters, shots, story and score' },
  { id: 'game', label: 'Game', icon: Gamepad2, kind: 'game', hint: 'Playable with touch controls' },
  { id: 'world', label: '3D World', icon: Orbit, kind: 'environment', hint: 'An explorable 3D environment' },
];

export function kindChoice(id: KindChoiceId): KindChoice {
  return KIND_CHOICES.find((c) => c.id === id) ?? KIND_CHOICES[0];
}

const LANDSCAPE_DEFAULT: AspectRatio = '16:9';

/** Kind + aspect for a choice, honouring the user's default aspect where it makes sense. */
export function resolveKindChoice(id: KindChoiceId, defaults: Settings['defaults']): { kind: ProjectKind; aspect: AspectRatio } {
  const choice = kindChoice(id);
  if (id === 'reel') return { kind: 'video', aspect: '9:16' };
  // Vertical is what the Reel chip is for: a plain video or movie stays landscape.
  if (id === 'video' || id === 'movie') return { kind: choice.kind, aspect: defaults.aspect === '9:16' ? LANDSCAPE_DEFAULT : defaults.aspect };
  return { kind: choice.kind, aspect: defaults.aspect };
}

/** The chip that represents the user's default kind (initial selection). */
export function choiceForDefaults(defaults: Settings['defaults']): KindChoiceId {
  switch (defaults.kind) {
    case 'video':
      return defaults.aspect === '9:16' ? 'reel' : 'video';
    case 'environment':
      return 'world';
    case 'auto':
    case 'graphic':
    case 'scene':
    case 'movie':
    case 'game':
      return defaults.kind;
  }
}

/** Display label for a project kind (cards, badges). Vertical videos read as reels. */
export function kindLabel(kind: ProjectKind, aspect?: AspectRatio): string {
  switch (kind) {
    case 'auto':
      return 'Project';
    case 'video':
      return aspect === '9:16' ? 'Reel' : 'Video';
    case 'graphic':
      return 'Graphic';
    case 'scene':
      return 'Scene';
    case 'movie':
      return 'Movie';
    case 'game':
      return 'Game';
    case 'environment':
      return '3D World';
  }
}

export function kindIcon(kind: ProjectKind, aspect?: AspectRatio): LucideIcon {
  if (kind === 'video' && aspect === '9:16') return Smartphone;
  if (kind === 'environment') return Orbit;
  return KIND_CHOICES.find((c) => c.kind === kind && c.id !== 'reel')?.icon ?? Sparkles;
}

/** CSS class suffix for kind-tinted surfaces (placeholders, example cards). */
export function kindTone(kind: ProjectKind): string {
  return kind === 'auto' ? 'auto' : kind;
}

export interface ExamplePrompt {
  choice: KindChoiceId;
  title: string;
  prompt: string;
}

/** Tap-to-fill ideas: varied kinds, concrete, and achievable without media providers. */
export const EXAMPLE_PROMPTS: readonly ExamplePrompt[] = [
  {
    choice: 'video',
    title: 'Neon product teaser',
    prompt: 'A 15-second neon product teaser for wireless earbuds: kinetic typography, light streaks, a bass drop on the reveal and an end card.',
  },
  {
    choice: 'reel',
    title: '5 tips for better sleep',
    prompt: 'A vertical reel with 5 tips for better sleep: bold animated captions, calm night-sky visuals and soft lo-fi music.',
  },
  {
    choice: 'game',
    title: 'Firefly fox platformer',
    prompt: 'A cozy pixel-art platformer where a fox collects fireflies at dusk, with touch controls, a score and three short levels.',
  },
  {
    choice: 'movie',
    title: 'The lighthouse keeper',
    prompt: 'A one-minute animated short: a lonely lighthouse keeper befriends a whale during a storm. Narration, music and a warm ending.',
  },
  {
    choice: 'world',
    title: 'Floating islands',
    prompt: 'Low-poly floating islands at sunset with waterfalls and drifting clouds that I can fly around.',
  },
  {
    choice: 'graphic',
    title: 'Coffee infographic',
    prompt: 'An animated infographic showing how coffee travels from farm to cup, with clean icons, counters and a friendly palette.',
  },
  {
    choice: 'scene',
    title: 'Rainy neon street',
    prompt: 'A cinematic loop of rain on a neon Tokyo street at night: reflections, passing umbrellas and distant thunder.',
  },
];

const FILLER = /^(please\s+)?((can|could)\s+you\s+)?((make|create|build|generate|design|produce|animate|write)\s+(me\s+|us\s+)?)?((a|an|the|some)\s+)?/i;

/** A short provisional title from a prompt (agents may rename the project later). */
export function titleFromPrompt(prompt: string, max = 42): string {
  // The trailing space lets a prompt that is only filler ("make me a") strip to nothing.
  let text = `${prompt.replace(/\s+/g, ' ').trim()} `.replace(FILLER, '').trim();
  const clause = /^(.+?)(?:[.!?;:\n]|\s[-–—]\s|,\s(?:with|where|and|that|in)\b)/i.exec(text);
  if (clause && clause[1].length >= 12) text = clause[1];
  if (text.length > max) {
    const cut = text.slice(0, max + 1);
    const space = cut.lastIndexOf(' ');
    text = `${(space > max * 0.5 ? cut.slice(0, space) : cut.slice(0, max)).replace(/[\s,;:–—-]+$/, '')}…`;
  }
  text = text.replace(/[.,;:\s]+$/, '');
  if (!text) return 'Untitled project';
  return text.charAt(0).toUpperCase() + text.slice(1);
}
