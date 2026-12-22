/**
 * Onboarding steps as history entries ({ ...state, cvStep: n } on the onboarding URL), so the system
 * back button (Android back, swipe-back) walks back through the steps instead of leaving the app, and
 * the in-app Back walks the same entries. Step 0 is the onboarding entry itself.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

const STEP = 'cvStep';
/** A traversal that never reports back (no popstate) stops being waited for after this long. */
const UNWIND_TIMEOUT_MS = 1000;

/** The step a history state records (0 when none). */
export function stepOf(state: unknown): number {
  const v = state !== null && typeof state === 'object' ? (state as Record<string, unknown>)[STEP] : undefined;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

export interface StepHistory {
  index: number;
  direction: 'forward' | 'back';
  /** Move to a step: forward pushes an entry, back pops (the popstate moves the step). */
  go(to: number): void;
  /**
   * Pop this flow's step entries, back to the onboarding entry, without moving the step shown;
   * resolves once there, so finishing can replace that entry with the next screen.
   */
  unwind(): Promise<void>;
  /** Undo unwind() (finishing failed): the shown step gets its entry back. */
  restore(): void;
}

export function useStepHistory(count: number): StepHistory {
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, Math.floor(i)));
  const [index, setIndex] = useState(() => clamp(stepOf(history.state)));
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');
  const shown = useRef(index);
  shown.current = index;
  const unwinding = useRef(false);

  const show = (next: number) => {
    if (next === shown.current) return;
    setDirection(next > shown.current ? 'forward' : 'back');
    setIndex(next);
  };

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (!unwinding.current) show(clamp(stepOf(e.state)));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = (to: number) => {
    const next = clamp(to);
    const current = shown.current;
    if (next === current || unwinding.current) return;
    if (next > current) {
      history.pushState({ ...(history.state as object | null), [STEP]: next }, '', location.href);
    } else if (stepOf(history.state) === current) {
      history.go(next - current); // the popstate shows the step
      return;
    } else {
      history.replaceState({ ...(history.state as object | null), [STEP]: next }, '', location.href);
    }
    show(next);
  };

  const unwind = () =>
    new Promise<void>((resolve) => {
      const steps = stepOf(history.state);
      if (steps === 0) return resolve();
      unwinding.current = true;
      const done = () => {
        window.removeEventListener('popstate', done);
        clearTimeout(timer);
        unwinding.current = false;
        resolve();
      };
      const timer = setTimeout(done, UNWIND_TIMEOUT_MS);
      window.addEventListener('popstate', done);
      history.go(-steps);
    });

  const restore = () => {
    if (shown.current > 0 && stepOf(history.state) !== shown.current) {
      history.pushState({ ...(history.state as object | null), [STEP]: shown.current }, '', location.href);
    }
  };

  return { index, direction, go, unwind, restore };
}
