/**
 * Time virtualization: replaces requestAnimationFrame / cancelAnimationFrame / performance.now /
 * Date.now / argless new Date() so hand-written loops follow the ENGINE clock — they pause,
 * fast-forward and export frame-exactly. Installed before any project script runs.
 * The real functions stay available to runtime plumbing through RealTime. Window timers are
 * replaced separately (user-timers.ts).
 */
import type { RealTime } from '../kernel';

export interface VirtualTime {
  readonly real: RealTime;
  /** Queued user rAF callbacks. */
  pending(): number;
  /** Run the callbacks queued before this call (pipeline step 6). Callbacks they queue run next frame. */
  runFrameCallbacks(timestampMs: number, onError: (err: unknown) => void): void;
}

/**
 * Busy-wait guard: code like `while (performance.now() - t0 < 8) work()` would spin forever on a
 * frozen virtual clock. After this many reads within one engine frame, each read advances a tiny
 * deterministic step so such loops terminate.
 */
const BUSY_READS = 50000;
const BUSY_STEP_MS = 0.05;

export function installVirtualTime(engineMs: () => number, epoch: number): VirtualTime {
  const w = window;
  const perf = w.performance;
  const realNow = perf.now.bind(perf);
  const RealDate = w.Date;
  const realDateNow = RealDate.now.bind(RealDate);
  const realRaf = w.requestAnimationFrame.bind(w);
  const realCaf = w.cancelAnimationFrame.bind(w);
  const realSetTimeout = w.setTimeout.bind(w);
  const realClearTimeout = w.clearTimeout.bind(w);
  const realSetInterval = w.setInterval.bind(w);
  const realClearInterval = w.clearInterval.bind(w);

  const real: RealTime = {
    now: realNow,
    dateNow: realDateNow,
    setTimeout: (fn, ms) => realSetTimeout(fn, ms) as unknown as number,
    clearTimeout: (id) => realClearTimeout(id),
    setInterval: (fn, ms) => realSetInterval(fn, ms) as unknown as number,
    clearInterval: (id) => realClearInterval(id),
    raf: realRaf,
    caf: realCaf,
  };

  // ── requestAnimationFrame ──
  let nextId = 1;
  let queue = new Map<number, FrameRequestCallback>();
  let running = new Map<number, FrameRequestCallback>();

  const requestAnimationFrame = function requestAnimationFrame(cb: FrameRequestCallback): number {
    if (typeof cb !== 'function') {
      throw new TypeError("Failed to execute 'requestAnimationFrame': The callback provided as parameter 1 is not a function.");
    }
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  const cancelAnimationFrame = function cancelAnimationFrame(id: number): void {
    queue.delete(id);
    running.delete(id);
  };
  w.requestAnimationFrame = requestAnimationFrame;
  w.cancelAnimationFrame = cancelAnimationFrame;
  const legacy = w as unknown as Record<string, unknown>;
  for (const prefix of ['webkit', 'moz']) {
    if (typeof legacy[prefix + 'RequestAnimationFrame'] === 'function') {
      legacy[prefix + 'RequestAnimationFrame'] = requestAnimationFrame;
      legacy[prefix + 'CancelAnimationFrame'] = cancelAnimationFrame;
    }
  }

  // ── performance.now (shared with Date: a busy-wait on either clock terminates) ──
  let frameBase = -1;
  let reads = 0;
  let lastReturned = 0;
  const readMs = (): number => {
    const base = engineMs();
    if (base !== frameBase) {
      frameBase = base;
      reads = 0;
    }
    let v = base;
    if (++reads > BUSY_READS) v = base + (reads - BUSY_READS) * BUSY_STEP_MS;
    if (v < lastReturned) v = lastReturned;
    lastReturned = v;
    return v;
  };
  const now = function now(): number {
    return readMs();
  };
  try {
    Object.defineProperty(perf, 'now', { value: now, configurable: true, writable: true });
  } catch {
    /* non-configurable in some engine: leave real time */
  }

  // ── Date ──
  const virtualEpochMs = () => Math.floor(epoch + readMs());
  const VDate = function Date(this: unknown, ...args: unknown[]): unknown {
    if (!new.target) return new RealDate(virtualEpochMs()).toString();
    const d: Date =
      args.length === 0
        ? new RealDate(virtualEpochMs())
        : new (RealDate as unknown as new (...a: unknown[]) => Date)(...args);
    if (new.target !== VDate) Object.setPrototypeOf(d, (new.target as { prototype: object }).prototype);
    return d;
  } as unknown as DateConstructor & { prototype: Date };
  (VDate as { prototype: Date }).prototype = RealDate.prototype;
  Object.defineProperty(VDate, 'length', { value: 7 });
  (VDate as { now: () => number }).now = virtualEpochMs;
  (VDate as { parse: typeof Date.parse }).parse = RealDate.parse;
  (VDate as { UTC: typeof Date.UTC }).UTC = RealDate.UTC;
  try {
    Object.defineProperty(RealDate.prototype, 'constructor', { value: VDate, configurable: true, writable: true });
  } catch {
    /* ignore */
  }
  w.Date = VDate;

  return {
    real,
    pending: () => queue.size,
    runFrameCallbacks(timestampMs, onError) {
      if (!queue.size) return;
      const batch = queue;
      queue = running;
      running = batch;
      for (const [id, cb] of batch) {
        if (!batch.has(id)) continue;
        try {
          cb(timestampMs);
        } catch (err) {
          onError(err);
        }
      }
      batch.clear();
    },
  };
}
