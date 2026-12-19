/** Signal helpers that keep re-renders cheap while runs stream ~10 updates per second. */
import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { useMemo, useRef } from 'preact/hooks';

/**
 * A computed that keeps its previous value (same reference) when `equals` says nothing changed,
 * so subscribers don't re-render on structurally identical snapshots.
 */
export function stableComputed<T>(fn: () => T, equals: (a: T, b: T) => boolean): ReadonlySignal<T> {
  let prev: { v: T } | null = null;
  return computed(() => {
    const next = fn();
    if (prev && equals(prev.v, next)) return prev.v;
    prev = { v: next };
    return next;
  });
}

/** Component-scoped stableComputed (the latest `fn` is always used). */
export function useStableComputed<T>(fn: () => T, equals: (a: T, b: T) => boolean): ReadonlySignal<T> {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  return useMemo(() => stableComputed(() => fnRef.current(), equals), []);
}

export const shallowArrayEqual = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

// ───────────── shared 1 Hz clock for elapsed timers ─────────────

const nowSignal = signal(Date.now());
let tickers = 0;
let tickHandle: ReturnType<typeof setInterval> | null = null;

/** Subscribe to a 1 Hz "now" (only ticks while someone needs it). Returns a release function. */
export function retainTicker(): () => void {
  tickers++;
  if (!tickHandle) {
    nowSignal.value = Date.now();
    tickHandle = setInterval(() => {
      nowSignal.value = Date.now();
    }, 1000);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    tickers--;
    if (tickers <= 0 && tickHandle) {
      clearInterval(tickHandle);
      tickHandle = null;
      tickers = 0;
    }
  };
}

export const now: ReadonlySignal<number> = nowSignal;
