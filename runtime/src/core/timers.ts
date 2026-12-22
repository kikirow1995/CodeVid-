/**
 * CV.after / CV.every — clock-based timers (pause, fast-forward and loop aware).
 *
 * Timers registered while the piece loads (up to and including its first frame) are PINNED to the piece's timeline:
 * they fire at fixed clock times and are re-armed when a looping clock wraps, so every loop replays
 * the same events. Timers registered later (from handlers, input, other timers) are RELATIVE: they
 * fire after that much playback time, unaffected by loop wraps.
 */
import type { Off } from '../api';
import { isNum } from './util';

interface Timer {
  fn: () => void;
  pinned: boolean;
  /** Next due time: clock seconds (pinned) or engine seconds (relative). */
  due: number;
  /** 0 for one-shot timers. */
  period: number;
  /** Pinned: first due time (re-armed to this on wrap). */
  firstDue: number;
  /** Pinned one-shot that already fired this pass. */
  spent: boolean;
  dead: boolean;
  seq: number;
}

const EPS = 1e-9;
const MAX_CATCH_UP = 32;

export class Timers {
  private list: Timer[] = [];
  private due: Timer[] = [];
  private seq = 0;
  private deadCount = 0;

  constructor(
    private readonly now: () => { time: number; engineTime: number },
    private readonly isPinned: () => boolean,
    private readonly onError: (err: unknown) => void,
    private readonly warn: (key: string, msg: string) => void,
  ) {}

  after(seconds: number, fn: () => void): Off {
    return this.add(seconds, fn, false, 'after');
  }

  every(seconds: number, fn: () => void): Off {
    return this.add(seconds, fn, true, 'every');
  }

  private add(seconds: number, fn: () => void, repeat: boolean, name: string): Off {
    if (typeof fn !== 'function') {
      this.warn(`timer-fn:${name}`, `CV.${name}(seconds, fn): fn must be a function`);
      return () => {};
    }
    let s = isNum(seconds) ? seconds : NaN;
    if (!(s >= 0)) {
      this.warn(`timer-s:${name}`, `CV.${name}: seconds must be a number ≥ 0 (got ${String(seconds)}) — using ${repeat ? 1 : 0}`);
      s = repeat ? 1 : 0;
    }
    if (repeat && s < 1 / 240) {
      this.warn(`timer-min:${name}`, `CV.every: interval ${s}s is too small — using 1/240 s`);
      s = 1 / 240;
    }
    const pinned = this.isPinned();
    const clk = this.now();
    const due = (pinned ? clk.time : clk.engineTime) + s;
    const timer: Timer = { fn, pinned, due, period: repeat ? s : 0, firstDue: due, spent: false, dead: false, seq: this.seq++ };
    this.list.push(timer);
    return () => {
      if (!timer.dead) {
        timer.dead = true;
        this.deadCount++;
      }
    };
  }

  /** Re-arm pinned timers after the clock jumped backward (loop wrap / best-effort seek). */
  rewind(): void {
    for (const t of this.list) {
      if (t.pinned && !t.dead) {
        t.due = t.firstDue;
        t.spent = false;
      }
    }
  }

  /** Fire everything due at the current clock (pipeline step 2), in due order. Returns how many calls were made. */
  run(): number {
    if (!this.list.length) return 0;
    let calls = 0;
    const { time, engineTime } = this.now();
    const due = this.due;
    due.length = 0;
    for (const t of this.list) {
      if (t.dead || t.spent) continue;
      if (t.due <= (t.pinned ? time : engineTime) + EPS) due.push(t);
    }
    if (due.length) {
      if (due.length > 1) due.sort((a, b) => a.due - b.due || a.seq - b.seq);
      for (const t of due) {
        const limit = t.pinned ? time : engineTime;
        let n = 0;
        while (!t.dead && !t.spent && t.due <= limit + EPS && n++ < MAX_CATCH_UP) {
          calls++;
          try {
            t.fn();
          } catch (err) {
            this.onError(err);
          }
          if (t.period > 0) t.due += t.period;
          else if (t.pinned) t.spent = true;
          else {
            t.dead = true;
            this.deadCount++;
          }
        }
        if (t.period > 0 && t.due <= limit + EPS) t.due = limit + t.period; // hopelessly behind: skip ahead
      }
      due.length = 0;
    }
    if (this.deadCount > 16 && this.deadCount > this.list.length / 2) {
      this.list = this.list.filter((t) => !t.dead);
      this.deadCount = 0;
    }
    return calls;
  }
}
