/** Small helpers shared by the core files. */

export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

/** Warn-once logger shape used by pure modules (color, ease, timeline) that cannot see the kernel. */
export type WarnFn = (key: string, message: string) => void;

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export const noop = (): void => {};

/** Remove the first occurrence of `item` (in place). */
export function removeItem<T>(arr: T[], item: T): boolean {
  const i = arr.indexOf(item);
  if (i < 0) return false;
  arr.splice(i, 1);
  return true;
}

/** Last path segment of a URL or path, without query/hash. */
export function basename(p: string): string {
  const clean = p.split(/[?#]/)[0];
  const i = clean.lastIndexOf('/');
  return i >= 0 ? clean.slice(i + 1) : clean;
}

/** Name without its final extension ("a/b.c.png" → "b.c"). */
export function stem(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(0, i) : b;
}

/** Round to an even integer ≥ 2 (video encoders and some GPUs dislike odd sizes). */
export function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

/** A promise that also exposes resolve (used for 'started'). */
export function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Yield to the event loop without the ≥4 ms clamping (and background throttling) of
 * setTimeout: one MessageChannel shared by every caller.
 */
export function createYield(): () => Promise<void> {
  if (typeof MessageChannel !== 'function') return () => new Promise((r) => setTimeout(r, 0));
  const ch = new MessageChannel();
  const waiting: (() => void)[] = [];
  ch.port1.onmessage = () => {
    const r = waiting.shift();
    if (r) r();
  };
  return () =>
    new Promise<void>((r) => {
      waiting.push(r);
      ch.port2.postMessage(0);
    });
}

/** Runtime version (build-time define; a fallback keeps unit tests and odd builds working). */
export const VERSION: string = typeof __CV_VERSION__ === 'string' ? __CV_VERSION__ : '0.0.0-dev';
