/** Choices shown in the run settings sheet. */
import type { LucideIcon } from 'lucide-preact';
import { Box, Clapperboard, Film, Gamepad2, MountainSnow, Shapes, Sparkles } from 'lucide-preact';
import type { AspectRatio, ProjectKind, StyleId } from '../../../types';

export const KIND_OPTIONS: { id: ProjectKind; label: string; icon: LucideIcon }[] = [
  { id: 'auto', label: 'Auto', icon: Sparkles },
  { id: 'video', label: 'Video', icon: Film },
  { id: 'graphic', label: 'Motion graphic', icon: Shapes },
  { id: 'scene', label: 'Scene', icon: MountainSnow },
  { id: 'movie', label: 'Movie', icon: Clapperboard },
  { id: 'game', label: 'Game', icon: Gamepad2 },
  { id: 'environment', label: '3D world', icon: Box },
];

export const STYLE_OPTIONS: { id: StyleId; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'photoreal', label: 'Photoreal' },
  { id: 'cartoon', label: 'Cartoon' },
  { id: 'anime', label: 'Anime' },
  { id: '3d-animated', label: '3D animated' },
  { id: 'claymation', label: 'Claymation' },
  { id: 'pixel-art', label: 'Pixel art' },
  { id: 'low-poly', label: 'Low poly' },
  { id: 'watercolor', label: 'Watercolor' },
  { id: 'comic', label: 'Comic' },
  { id: 'noir', label: 'Noir' },
  { id: 'cyberpunk', label: 'Cyberpunk' },
  { id: 'retro-vhs', label: 'Retro VHS' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'vaporwave', label: 'Vaporwave' },
  { id: 'storybook', label: 'Storybook' },
  { id: 'sketch', label: 'Sketch' },
];

export const ASPECT_OPTIONS: { value: AspectRatio; label: string; hint: string }[] = [
  { value: '16:9', label: '16:9', hint: 'Landscape' },
  { value: '9:16', label: '9:16', hint: 'Stories, Reels, TikTok' },
  { value: '1:1', label: '1:1', hint: 'Square' },
  { value: '4:5', label: '4:5', hint: 'Feed portrait' },
  { value: '21:9', label: '21:9', hint: 'Cinema' },
];

/** Kinds that have a fixed length (games and explorable worlds run open-ended). */
export function hasDuration(kind: ProjectKind): boolean {
  return kind !== 'game' && kind !== 'environment';
}
