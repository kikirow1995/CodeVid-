/**
 * window.setTimeout / setInterval for project code. While frames are stepped (checks, exports, the
 * fast-forward of a seek) they run on the engine clock, so a hand-written timer fires at the same
 * piece time everywhere. While the piece loads and in real-time playback they stay the browser's
 * own timers: a CV.start callback may await one, and a menu shown while paused still works.
 *
 * Each timer remembers the engine time it is due at, so one still waiting when stepping begins
 * moves onto the engine clock with its due time intact (`toEngine`).
 */
import type { RealTime } from '../kernel';

export interface UserTimersHost {
  readonly real: RealTime;
  engineMs(): number;
  /** Frames are stepped and the piece has begun: new timers go on the engine clock. */
  stepping(): boolean;
  onError(err: unknown): void;
  /** A delayed timer was set (for the one-time hint about CV.after / CV.every). */
  onDelayed(name: 'setTimeout' | 'setInterval', ms: number): void;
}

interface Entry {
  fn: (...args: unknown[]) => void;
  args: unknown[];
  /** Repeat every this many ms (0 = once). */
  period: number;
  /** Engine ms of the next call. */
  due: number;
  seq: number;
  /** Browser timer handle while it runs on real time; null on the engine clock. */
  handle: number | null;
}

/** Ids of timers created on the engine clock (far above anything a browser hands out). */
const FIRST_ID = 0x40000000;
/** Browsers clamp repeating timers to 4 ms. */
const MIN_PERIOD_MS = 4;
/** Calls of one interval within one frame before the rest are skipped. */
const MAX_CATCH_UP = 64;
const EPS_MS = 1e-6;

type TimerFn = (handler: unknown, ms?: unknown, ...args: unknown[]) => number;

export class UserTimers {
  private entries = new Map<number, Entry>();
  private nextId = FIRST_ID;
  private seq = 0;
  /** Timers on the engine clock (cheap check for the per-frame path). */
  private onEngine = 0;

  constructor(private readonly host: UserTimersHost) {}

  /** Replace the window functions. */
  install(w: Window & typeof globalThis): void {
    const setT = w.setTimeout as unknown as TimerFn;
    const setI = w.setInterval as unknown as TimerFn;
    const clear = w.clearTimeout as unknown as (id?: number) => void;
    const wrap = (name: 'setTimeout' | 'setInterval', native: TimerFn): TimerFn =>
      function (handler, ms, ...args) {
        const delay = Number(ms);
        // Deferring to the next task is not timing: leave it (and string handlers) to the browser.
        if (typeof handler !== 'function' || (name === 'setTimeout' && !(delay > 0))) return native.call(w, handler, ms, ...args);
        return self.add(name, handler as Entry['fn'], delay > 0 ? delay : 0, args);
      };
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const clearAny = (id?: number): void => {
      if (!this.remove(id)) clear.call(w, id);
    };
    const define = (name: string, value: unknown) => {
      try {
        Object.defineProperty(w, name, { value, configurable: true, writable: true, enumerable: true });
      } catch {
        /* locked down: leave the browser's */
      }
    };
    define('setTimeout', wrap('setTimeout', setT));
    define('setInterval', wrap('setInterval', setI));
    define('clearTimeout', clearAny);
    define('clearInterval', clearAny);
  }

  private add(name: 'setTimeout' | 'setInterval', fn: Entry['fn'], ms: number, args: unknown[]): number {
    const repeat = name === 'setInterval';
    const delay = repeat ? Math.max(MIN_PERIOD_MS, ms) : ms;
    this.host.onDelayed(name, delay);
    const e: Entry = { fn, args, period: repeat ? delay : 0, due: this.host.engineMs() + delay, seq: this.seq++, handle: null };
    if (this.host.stepping()) {
      const id = this.nextId++;
      this.entries.set(id, e);
      this.onEngine++;
      return id;
    }
    const { real } = this.host;
    let id = 0;
    const fire = () => {
      if (repeat) e.due = this.host.engineMs() + delay;
      else this.entries.delete(id);
      fn.apply(window, args);
    };
    e.handle = repeat ? real.setInterval(fire, delay) : real.setTimeout(fire, delay);
    id = Number(e.handle);
    this.entries.set(id, e);
    return id;
  }

  private remove(id: unknown): boolean {
    const e = this.entries.get(Number(id));
    if (!e) return false;
    this.entries.delete(Number(id));
    if (e.handle !== null) this.stopReal(e);
    else this.onEngine--;
    return true;
  }

  private stopReal(e: Entry): void {
    if (e.handle === null) return;
    if (e.period > 0) this.host.real.clearInterval(e.handle);
    else this.host.real.clearTimeout(e.handle);
    e.handle = null;
  }

  /** Stepping begins: timers still waiting on real time continue on the engine clock. */
  toEngine(): void {
    for (const e of this.entries.values()) {
      if (e.handle === null) continue;
      this.stopReal(e);
      this.onEngine++;
    }
  }

  /** Call everything due at the current engine time, in due order. Returns how many calls were made. */
  run(): number {
    if (!this.onEngine) return 0;
    const now = this.host.engineMs() + EPS_MS;
    const due: [number, Entry][] = [];
    for (const it of this.entries) if (it[1].handle === null && it[1].due <= now) due.push(it);
    if (!due.length) return 0;
    due.sort((a, b) => a[1].due - b[1].due || a[1].seq - b[1].seq);
    let calls = 0;
    for (const [id, e] of due) {
      for (let n = 0; this.entries.get(id) === e && e.handle === null && e.due <= now; n++) {
        if (e.period > 0) e.due = n < MAX_CATCH_UP ? e.due + e.period : now + e.period;
        else {
          this.entries.delete(id);
          this.onEngine--;
        }
        calls++;
        try {
          e.fn.apply(window, e.args);
        } catch (err) {
          this.host.onError(err);
        }
        if (e.period <= 0) break;
      }
    }
    return calls;
  }
}
