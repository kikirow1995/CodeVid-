/**
 * Phase handler lists ('update' | 'draw' | 'post' | 'overlay'): stable-sorted by order, copy-on-write
 * (handlers added or removed while a phase runs take effect next frame), each handler isolated by
 * try/catch with canvas state reset between handlers.
 */
import type { Off, Phase } from '../api';
import type { PhaseFn } from '../kernel';

interface Entry {
  fn: PhaseFn;
  order: number;
  seq: number;
}

let seqCounter = 0;

export class PhaseList {
  private list: Entry[] = [];
  private running = false;

  get size(): number {
    return this.list.length;
  }

  add(fn: PhaseFn, order: number): Off {
    const entry: Entry = { fn, order, seq: seqCounter++ };
    const next = this.list.slice();
    // Insert after every entry with order ≤ this one (stable for equal orders).
    let lo = 0;
    let hi = next.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (next[mid].order <= order) lo = mid + 1;
      else hi = mid;
    }
    next.splice(lo, 0, entry);
    this.list = next;
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      const i = this.list.indexOf(entry);
      if (i >= 0) {
        const copy = this.list.slice();
        copy.splice(i, 1);
        this.list = copy;
      }
    };
  }

  /**
   * Run every handler in order. `reset` restores ctx state before each handler; `onError` gets
   * thrown errors (the phase continues with the next handler).
   */
  run(
    ctx: CanvasRenderingContext2D,
    t: number,
    dt: number,
    reset: ((ctx: CanvasRenderingContext2D) => void) | null,
    onError: (err: unknown) => void,
  ): void {
    if (this.running) return; // re-entrancy (a handler forcing a render) is ignored
    const list = this.list;
    this.running = true;
    try {
      for (let i = 0; i < list.length; i++) {
        if (reset) reset(ctx);
        try {
          list[i].fn(ctx, t, dt);
        } catch (err) {
          onError(err);
        }
      }
      if (reset && list.length) reset(ctx);
    } finally {
      this.running = false;
    }
  }
}

export type PhaseLists = Record<Phase, PhaseList>;

export function createPhaseLists(): PhaseLists {
  return { update: new PhaseList(), draw: new PhaseList(), post: new PhaseList(), overlay: new PhaseList() };
}

export const PHASES: readonly Phase[] = ['update', 'draw', 'post', 'overlay'];
