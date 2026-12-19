/** Starter prompts for empty projects, per kind. */
import type { ProjectKind } from '../../../types';

const BY_KIND: Record<Exclude<ProjectKind, 'auto'>, string[]> = {
  video: [
    'A 15-second launch teaser for a coffee app — bold kinetic type, a beat drop and a logo sting',
    'Explain how black holes form in 30 seconds, with narration and captions',
    'A punchy 9:16 recipe reel for spicy noodles with on-screen steps',
  ],
  graphic: [
    'An animated lower third for a tech podcast in teal and white',
    'A looping logo reveal with a glitch transition and a whoosh',
    'An animated bar-chart race of the five most-used programming languages',
  ],
  scene: [
    'A cozy rainy-night street with neon reflections and lo-fi music',
    'Sunrise over misty mountains with birds and soft ambience',
    'A fireplace in a snowy cabin, crackling sound, slow camera drift',
  ],
  movie: [
    'A 45-second animated short: a little robot finds a flower on Mars — narrated, with music',
    'A noir detective opening scene with rain, voice-over and jazz',
    'Two cartoon friends argue about pizza toppings — with voices and captions',
  ],
  game: [
    'A one-thumb endless runner in a neon city with coins and a high score',
    'An asteroids-style arcade shooter with touch controls and juicy explosions',
    'A cozy match-3 puzzle with satisfying sounds and combos',
  ],
  environment: [
    'An explorable low-poly island with a day–night cycle',
    'A floating crystal cave you can orbit, with glowing particles',
    'A calm zen garden in 3D with falling cherry blossoms',
  ],
};

export function suggestionsFor(kind: ProjectKind): string[] {
  if (kind !== 'auto') return BY_KIND[kind];
  return [BY_KIND.video[0], BY_KIND.game[0], BY_KIND.scene[0], BY_KIND.movie[0]];
}
