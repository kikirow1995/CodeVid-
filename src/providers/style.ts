import type { StyleId } from '../types';

/** Prompt suffixes that steer image models toward each app style. */
export const STYLE_PROMPTS: Record<StyleId, string> = {
  auto: '',
  photoreal: 'photorealistic photograph, natural lighting, true-to-life textures and colours, sharp focus, shot on a full-frame camera',
  cinematic: 'cinematic film still, anamorphic lens, dramatic motivated lighting, shallow depth of field, rich colour grade',
  cartoon: 'cartoon illustration, bold clean outlines, flat vibrant colours, expressive shapes',
  anime: 'anime style, cel shading, expressive characters, detailed painted background art',
  '3d-animated': 'high-end 3D animated feature film style, soft global illumination, stylised characters, subsurface scattering',
  claymation: 'claymation stop-motion style, handmade plasticine figures with visible fingerprints, miniature practical set',
  'pixel-art': 'pixel art, crisp square pixels, limited colour palette, retro 16-bit game look',
  'low-poly': 'low-poly 3D art, faceted geometry, flat shading, clean gradients',
  watercolor: 'watercolour painting, soft washes, visible paper texture, gentle bleeding edges',
  comic: 'comic book art, confident inked line work, halftone shading, dynamic composition',
  noir: 'film noir, black and white, high contrast, hard shadows, moody atmosphere',
  cyberpunk: 'cyberpunk aesthetic, neon signage, rain-slick streets, futuristic city, high contrast teal and magenta',
  'retro-vhs': 'retro 1980s VHS look, film grain, chromatic aberration, soft scanlines, warm faded colours',
  minimal: 'minimalist design, clean composition, generous negative space, simple geometric shapes',
  vaporwave: 'vaporwave aesthetic, pastel pink and teal, retro 90s computer graphics, glitch accents',
  storybook: "children's storybook illustration, soft painterly textures, warm whimsical mood",
  sketch: 'pencil sketch, hand-drawn graphite lines, cross-hatching on paper',
};

export function applyStyle(prompt: string, style: StyleId | undefined): string {
  const suffix = style ? STYLE_PROMPTS[style] : '';
  if (!suffix) return prompt.trim();
  return `${prompt.trim()}\n\nStyle: ${suffix}.`;
}

/** Folds a negative prompt into the prompt for models without a dedicated field. */
export function withAvoid(prompt: string, negative: string | undefined): string {
  const avoid = negative?.trim();
  return avoid ? `${prompt.trim()}\n\nAvoid: ${avoid}.` : prompt.trim();
}

/** "warm, excited, whispering" → "[warm] [excited] [whispering] " for models that read inline audio tags (Eleven v3/v4). */
export function audioTags(direction: string): string {
  const tags = direction
    .split(/[,;/]|\band\b/i)
    .map((part) => part.trim().replace(/[[\]]/g, ''))
    .filter((part) => part && part.split(/\s+/).length <= 4)
    .slice(0, 3);
  return tags.length ? `${tags.map((tag) => `[${tag}]`).join(' ')} ` : '';
}
