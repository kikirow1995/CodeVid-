/**
 * Clock ↔ AudioContext time mapping for live playback:
 *
 *   ctxTime(t) = anchorCtx + (t − anchorClock) / rate
 *
 * Anchored at every resync with a small lead (so "now" events are never late), then compared
 * with the real clock once per frame: small drift is folded into the anchor smoothly, large
 * jumps (main-thread stalls, throttled tabs) ask for a resync.
 */

/** Context seconds between "now" on the clock and when it is scheduled to sound. */
export const LEAD = 0.025;
/** Smoothed drift beyond which the anchor is nudged (s). */
const NUDGE = 0.025;
/** Instant error beyond which a resync is required (s). */
const RESYNC = 0.15;

export class ClockSync {
  anchorClock = 0;
  anchorCtx = 0;
  rate = 1;
  private err = 0;

  reset(clockT: number, ctxNow: number, rate: number): void {
    this.anchorClock = clockT;
    this.anchorCtx = ctxNow + LEAD;
    this.rate = rate > 0 ? rate : 1;
    this.err = 0;
  }

  toCtx(t: number): number {
    return this.anchorCtx + (t - this.anchorClock) / this.rate;
  }

  /** Clock time that sounds at context time `ctxT`. */
  clockAt(ctxT: number): number {
    return this.anchorClock + (ctxT - this.anchorCtx) * this.rate;
  }

  /**
   * Compare the clock with the context once per frame. Returns true when the error is too large
   * to fix smoothly (the caller resyncs).
   */
  observe(clockT: number, ctxNow: number): boolean {
    const e = clockT - this.clockAt(ctxNow + LEAD);
    if (Math.abs(e) > RESYNC * Math.max(1, this.rate)) return true;
    this.err = this.err * 0.9 + e * 0.1;
    if (Math.abs(this.err) > NUDGE) {
      this.anchorCtx -= this.err / this.rate;
      this.err = 0;
    }
    return false;
  }
}
