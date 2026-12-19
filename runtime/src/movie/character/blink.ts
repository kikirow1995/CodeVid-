import { hash01 } from '../util/rng';

const CLOSE = 0.06;
const HOLD = 0.035;
const OPEN = 0.08;
const DURATION = CLOSE + HOLD + OPEN;

/** Blink curve 0 (open) … 1 (closed) for a blink starting at 0. */
export function blinkCurve(u: number): number {
  if (u < 0 || u > DURATION) return 0;
  if (u < CLOSE) return u / CLOSE;
  if (u < CLOSE + HOLD) return 1;
  return 1 - (u - CLOSE - HOLD) / OPEN;
}

/**
 * Seeded blink schedule as a pure function of time: blink i happens at a seeded offset inside
 * slot i (slots are 2.2–5 s long), with occasional double blinks. Cursor-cached so evaluation
 * is O(1) while time moves forward and still exact after jumps.
 */
export class Blinker {
  private times: number[] = [];
  private cursor = 0;
  constructor(private readonly seed: number) {}

  private ensure(t: number): void {
    let last = this.times.length ? this.times[this.times.length - 1] : -1;
    let i = this.times.length;
    while (last < t + 6) {
      const gap = 2.2 + hash01(this.seed, i * 2) * 2.8;
      last = (i === 0 ? 0.6 : last) + gap;
      this.times.push(last);
      if (hash01(this.seed, i * 2 + 1) < 0.16) {
        last += 0.28;
        this.times.push(last);
        i++;
      }
      i++;
      if (this.times.length > 20000) break;
    }
  }

  /** Eyelid closure 0–1 at clock time t. */
  amount(t: number): number {
    if (!(t >= 0)) return 0;
    this.ensure(t);
    const ts = this.times;
    if (this.cursor >= ts.length || ts[this.cursor] > t) {
      // jumped backwards (or first call): binary search
      let lo = 0;
      let hi = ts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ts[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      this.cursor = lo;
    }
    while (this.cursor + 1 < ts.length && ts[this.cursor + 1] <= t) this.cursor++;
    const start = ts[this.cursor];
    return start <= t ? blinkCurve(t - start) : 0;
  }
}

export const BLINK_DURATION = DURATION;
