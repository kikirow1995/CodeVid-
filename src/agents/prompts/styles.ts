/**
 * Style guides per StyleId: palette, typography, motion, texture and the matching CV.style
 * preset. Merged with 'style' shortcuts from the library in the user turn.
 */
import type { StyleId } from '../../types';

export const STYLE_GUIDES: Record<StyleId, string> = {
  auto: 'No fixed style: choose the look that best fits the subject and commit to it — one palette, one type pairing, one motion language. Apply the closest CV.style preset when one fits.',
  photoreal: 'Photographic realism: natural light, real textures, a filmic grade (soft contrast, gentle grain, subtle vignette) and restrained typography (a clean sans, generous tracking). Prefer generated photoreal images or footage when available. CV.style.apply("photoreal").',
  cinematic: 'Widescreen cinema: letterbox bars, teal-and-orange grade, anamorphic bloom, slow camera pushes and parallax, big condensed or serif titles with wide tracking, a swelling orchestral or trailer score with risers and impacts. CV.style.apply("cinematic").',
  cartoon: 'Saturday-morning cartoon: bold flat colours, thick dark outlines, squash and stretch, bouncy eases (outBack, outElastic), rounded chunky fonts, playful sound effects. CV.style.apply("cartoon").',
  anime: 'Anime: cel shading with crisp line art, vivid skies with towering clouds, speed lines and impact frames, sakura or light particles, dramatic camera pans, clean Japanese-inspired title cards. CV.style.apply("anime").',
  '3d-animated': 'Feature-animation 3D: soft global light, rounded appealing shapes, saturated but gentle palette, toon/clay materials, playful camera and expressive timing. CV.style.apply("3d-animated"); in 3D use toon or clay material presets.',
  claymation: 'Stop-motion clay: handmade textures with thumbprint imperfections, warm practical lighting, slightly stepped motion (CV.ease.steps or 12 fps holds), chunky rounded type. CV.style.apply("claymation").',
  'pixel-art': 'Pixel art: low-resolution crisp pixels (stage smoothing off, pixelate pass), a limited palette such as pico8 or gameboy, stepped motion, pixel fonts and chiptune music. CV.style.apply("pixel-art").',
  'low-poly': 'Low poly: faceted geometry with flat shading, pastel gradient skies, geometric sans type, clean camera moves. CV.style.apply("low-poly").',
  watercolor: 'Watercolour: paper texture, soft bleeding edges, muted transparent pigments, gentle drifting motion, elegant serif or handwritten type, acoustic music. CV.style.apply("watercolor").',
  comic: 'Comic book: halftone dots, heavy ink outlines, panel layouts, speech bubbles, bold onomatopoeia, punchy cuts and impact frames. CV.style.apply("comic").',
  noir: 'Film noir: high-contrast black and white, hard shadows through blinds, rain and smoke, slow ominous moves, typewriter or deco type, smoky jazz. CV.style.apply("noir").',
  cyberpunk: 'Cyberpunk: neon magenta and cyan on deep blue-black, rain-slick reflections, glitch, chromatic aberration and scanlines, techy condensed type, pulsing synthwave. CV.style.apply("cyberpunk").',
  'retro-vhs': 'Retro VHS: tracking noise, colour bleed, warm faded tones, 4:3-safe framing, chunky 80s type with drop shadows, retro synth music. CV.style.apply("retro-vhs").',
  minimal: 'Minimal: generous negative space, one accent colour on neutral ground, a precise grid, refined sans type, crisp micro-motion with short confident eases. CV.style.apply("minimal").',
  vaporwave: 'Vaporwave: pastel pink-to-teal gradients, grid horizons, sunsets, chrome and marble motifs, wide-tracked serif or Japanese type, slowed-down synth. CV.style.apply("vaporwave").',
  storybook: 'Storybook: illustrated warm paper tones, gentle parallax, rounded serif titles, a soft narrator voice, music-box or folk music. CV.style.apply("storybook").',
  sketch: 'Sketch: pencil lines on paper, hand-drawn wobble (noise-jittered strokes), draw-on reveals (shape trim), graphite grain and handwritten type. CV.style.apply("sketch").',
};

export function styleGuide(style: StyleId, libraryStyles: { name: string; title: string; content: string }[] = []): string {
  const parts = [STYLE_GUIDES[style] ?? STYLE_GUIDES.auto];
  for (const s of libraryStyles.slice(0, 2)) {
    parts.push(`From the library — "${s.title}" (${s.name}):\n${s.content.trim().slice(0, 1500)}`);
  }
  return parts.join('\n\n');
}
