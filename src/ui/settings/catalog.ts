/** Static display catalogues shared by settings, onboarding and projects: styles, aspects, efforts, durations. */
import type { AspectRatio, EffortLevel, ProjectKind, StyleId } from '../../types';

export interface StyleDef {
  id: StyleId;
  name: string;
  /** CSS background for the swatch tile (evokes the look; purely decorative). */
  swatch: string;
}

export const STYLES: readonly StyleDef[] = [
  { id: 'auto', name: 'Auto', swatch: 'conic-gradient(from 210deg at 50% 50%, #ff4f3f, #ffb020, #2ec4b6, #6d5dfc, #ff4f3f)' },
  { id: 'photoreal', name: 'Photoreal', swatch: 'linear-gradient(160deg, #9fb7c9 0%, #5d7487 45%, #2b3640 100%)' },
  { id: 'cinematic', name: 'Cinematic', swatch: 'linear-gradient(180deg, #000 0 16%, #1f5560 16%, #e0864a 62%, #3a1d14 84%, #000 84%)' },
  { id: 'cartoon', name: 'Cartoon', swatch: 'radial-gradient(circle at 30% 35%, #ffe066 0 18%, transparent 19%), linear-gradient(135deg, #4dabf7, #69db7c)' },
  { id: 'anime', name: 'Anime', swatch: 'linear-gradient(180deg, #8ec5ff 0%, #ffd6e8 60%, #ff9ec7 100%)' },
  { id: '3d-animated', name: '3D animated', swatch: 'radial-gradient(circle at 35% 30%, #fff6 0 10%, transparent 11%), radial-gradient(circle at 50% 50%, #ff9f43, #d9480f 70%)' },
  { id: 'claymation', name: 'Claymation', swatch: 'radial-gradient(ellipse at 40% 40%, #f4a261 0 30%, #e76f51 31% 55%, #8d5524 56%)' },
  { id: 'pixel-art', name: 'Pixel art', swatch: 'conic-gradient(#5c7cfa 25%, #91a7ff 0 50%, #5c7cfa 0 75%, #91a7ff 0) 0 0 / 12px 12px' },
  { id: 'low-poly', name: 'Low poly', swatch: 'linear-gradient(135deg, #2b8a3e 0 33%, #40c057 33% 50%, #94d82d 50% 66%, #1971c2 66%)' },
  { id: 'watercolor', name: 'Watercolor', swatch: 'radial-gradient(circle at 30% 40%, #a5d8ffcc, transparent 45%), radial-gradient(circle at 70% 60%, #fcc2d7cc, transparent 45%), #f8f4ec' },
  { id: 'comic', name: 'Comic', swatch: 'radial-gradient(circle, #111 1.5px, transparent 1.6px) 0 0 / 7px 7px, linear-gradient(135deg, #ffd43b, #ff6b6b)' },
  { id: 'noir', name: 'Noir', swatch: 'repeating-linear-gradient(115deg, #111 0 10px, #3a3a3a 10px 14px), #000' },
  { id: 'cyberpunk', name: 'Cyberpunk', swatch: 'linear-gradient(135deg, #12002b 0%, #6a00f4 45%, #00f5d4 100%)' },
  { id: 'retro-vhs', name: 'Retro VHS', swatch: 'repeating-linear-gradient(0deg, #0003 0 2px, transparent 2px 4px), linear-gradient(90deg, #ff006e, #8338ec, #3a86ff)' },
  { id: 'minimal', name: 'Minimal', swatch: 'linear-gradient(135deg, #f1f3f5 0 60%, #ff4f3f 60% 64%, #f1f3f5 64%)' },
  { id: 'vaporwave', name: 'Vaporwave', swatch: 'linear-gradient(180deg, #ff71ce 0%, #b967ff 50%, #01cdfe 100%)' },
  { id: 'storybook', name: 'Storybook', swatch: 'radial-gradient(circle at 70% 30%, #fff3bf 0 12%, transparent 13%), linear-gradient(180deg, #364fc7, #9775fa 55%, #2f9e44 56%)' },
  { id: 'sketch', name: 'Sketch', swatch: 'repeating-linear-gradient(45deg, #868e96 0 1px, transparent 1px 6px), #f8f9fa' },
];

export function styleName(id: StyleId): string {
  return STYLES.find((s) => s.id === id)?.name ?? id;
}

export const ASPECTS: readonly { value: AspectRatio; label: string; hint: string }[] = [
  { value: '16:9', label: '16:9', hint: 'Wide' },
  { value: '9:16', label: '9:16', hint: 'Vertical' },
  { value: '1:1', label: '1:1', hint: 'Square' },
  { value: '4:5', label: '4:5', hint: 'Portrait' },
  { value: '21:9', label: '21:9', hint: 'Cinema' },
];

export const DEFAULT_KINDS: readonly { value: ProjectKind; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'video', label: 'Video' },
  { value: 'graphic', label: 'Graphic' },
  { value: 'scene', label: 'Scene' },
  { value: 'movie', label: 'Movie' },
  { value: 'game', label: 'Game' },
  { value: 'environment', label: '3D World' },
];

export const EFFORT_HINTS: Record<'auto' | EffortLevel, { label: string; hint: string }> = {
  auto: { label: 'Auto', hint: 'Quick fixes stay fast; big builds think harder. Recommended.' },
  low: { label: 'Low', hint: 'Fastest and cheapest. Fine for small tweaks.' },
  medium: { label: 'Medium', hint: 'Balanced speed and care.' },
  high: { label: 'High', hint: 'Thinks things through. Great for most new projects.' },
  xhigh: { label: 'Extra high', hint: 'Extra careful on complex games and movies. Slower.' },
  max: { label: 'Max', hint: 'Deepest reasoning. Slowest and uses the most tokens.' },
};

/** "15s", "1 min", "1:30". */
export function shortDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function agentsExplanation(agents: 'auto' | number): string {
  if (agents === 'auto') return 'Claude decides per project: one builder for small things, a director with specialists for big productions.';
  if (agents <= 1) return 'One builder writes everything. Cheapest and simplest.';
  if (agents <= 3) return `A director plans and ${agents === 2 ? 'one specialist builds' : `${agents - 1} specialists build`} in parallel.`;
  return `A director with ${agents - 1} specialists in parallel. Fastest for big productions, but uses more tokens.`;
}

/** Default-length choices (seconds) for the Defaults slider. */
export const DURATION_PRESETS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300] as const;

/** Index of the preset closest to `sec` (ties go to the shorter one). */
export function nearestPreset(sec: number): number {
  let best = 0;
  for (let i = 1; i < DURATION_PRESETS.length; i++) {
    if (Math.abs(DURATION_PRESETS[i] - sec) < Math.abs(DURATION_PRESETS[best] - sec)) best = i;
  }
  return best;
}

/** "2%" / "under 1%" share of the quota ('' when the quota is unknown); never "0%" for a non-empty store. */
export function usageShare(used: number, quota: number): string {
  if (!(quota > 0)) return '';
  const pct = (used / quota) * 100;
  if (used > 0 && pct < 1) return 'under 1%';
  return `${Math.round(pct)}%`;
}
