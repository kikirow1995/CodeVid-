/** Toast swipe-to-dismiss decision (pure; tested). */
export type ToastPlacement = 'top' | 'bottom';

const SWIPE_X = 72;
const SWIPE_Y = 36;

/** Swipe decision from a drag offset: sideways past SWIPE_X, or toward the screen edge past SWIPE_Y; null = snap back. */
export function swipeOutcome(dx: number, dy: number, placement: ToastPlacement): 'left' | 'right' | 'edge' | null {
  if (Math.abs(dx) >= SWIPE_X && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  const towardEdge = placement === 'bottom' ? dy : -dy;
  if (towardEdge >= SWIPE_Y) return 'edge';
  return null;
}
