/** Vibration feedback (Android; iOS Safari has no Vibration API, so this is a silent no-op there). */

export type HapticKind = 'light' | 'medium' | 'success' | 'error';

const PATTERNS: Record<HapticKind, number | number[]> = {
  light: 8,
  medium: 18,
  success: [10, 60, 18],
  error: [30, 60, 30, 60, 30],
};

export function vibrate(kind: HapticKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  // Chrome ignores (and logs) vibration before the first user gesture.
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (activation && !activation.hasBeenActive) return;
  try {
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Unsupported pattern / blocked by the browser: feedback is optional.
  }
}
