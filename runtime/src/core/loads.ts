/**
 * Loads that change what is drawn (image decodes, fonts, 3D models). Stepped rendering waits for
 * them before a frame counts, so a picture first drawn by name is never missing from a check or an
 * export. Every load is waited for at most once and for a bounded time.
 */
import type { RealTime } from '../kernel';

interface Load {
  label: string;
  /** Real ms when somebody first waited for it. */
  since: number;
}

const noop = (): void => {};

export class LoadTracker {
  private pending = new Map<Promise<unknown>, Load>();

  constructor(
    private readonly real: RealTime,
    private readonly warn: (key: string, msg: string) => void,
  ) {}

  get size(): number {
    return this.pending.size;
  }

  add(p: Promise<unknown>, label: string): void {
    if (!p || typeof p.then !== 'function' || this.pending.has(p)) return;
    this.pending.set(p, { label, since: -1 });
    const done = () => {
      this.pending.delete(p);
    };
    p.then(done, done);
  }

  /** Resolves once nothing is loading any more, or `capMs` after the wait for a load began. */
  async settle(capMs: number): Promise<void> {
    while (this.pending.size) {
      const now = this.real.now();
      let left = Infinity;
      for (const [p, load] of this.pending) {
        if (load.since < 0) load.since = now;
        const rest = load.since + capMs - now;
        if (rest > 0) left = Math.min(left, rest);
        else {
          this.pending.delete(p);
          this.warn(`load-slow:${load.label}`, `[CodeVid] still loading after ${capMs / 1000} s: ${load.label} — continuing without it`);
        }
      }
      if (!this.pending.size) return;
      let timer = 0;
      await Promise.race([
        Promise.all(Array.from(this.pending.keys(), (p) => p.then(noop, noop))),
        new Promise<void>((resolve) => {
          timer = this.real.setTimeout(resolve, left);
        }),
      ]);
      this.real.clearTimeout(timer);
    }
  }
}
