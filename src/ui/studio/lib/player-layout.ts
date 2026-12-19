/** Player geometry and clock formatting. */
import type { AspectRatio } from '../../../types';

export function aspectValue(aspect: AspectRatio | string): number {
  const m = /^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/.exec(aspect);
  if (!m) return 16 / 9;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : 16 / 9;
}

export function isPortraitAspect(aspect: AspectRatio | string): boolean {
  return aspectValue(aspect) < 1;
}

/**
 * Frame size inside an available box: landscape fills the width; portrait/square pieces get a taller
 * player capped at `maxHeightFrac` of the viewport, centred.
 */
export function fitPlayer(aspect: AspectRatio | string, availWidth: number, viewportHeight: number, maxHeightFrac = 0.55): { width: number; height: number } {
  const a = aspectValue(aspect);
  const maxH = Math.max(120, viewportHeight * maxHeightFrac);
  let width = availWidth;
  let height = width / a;
  if (height > maxH) {
    height = maxH;
    width = height * a;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

/** "0:07", "1:15", "1:02:05" — for player clocks (floors, never rounds up past the duration). */
export function formatClock(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Extrapolate the playhead between the frame's ~4 Hz time reports so the scrubber moves smoothly. */
export function extrapolateTime(reported: number, reportedAt: number, now: number, playing: boolean, duration: number | undefined, rate = 1): number {
  if (!playing) return reported;
  const t = reported + Math.max(0, Math.min(1, (now - reportedAt) / 1000)) * rate;
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) return t;
  return Math.min(t, duration);
}
