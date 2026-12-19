/** Settings writes go through actions.updateSettings; sliders commit debounced. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { actions } from '../../app/actions';
import type { DeepPartial } from '../../app/defaults';
import type { Settings } from '../../types';
import { fire } from '../shell/guard';

export function saveSettings(patch: DeepPartial<Settings>): void {
  fire(() => actions.updateSettings(patch), "Couldn't save the setting");
}

/**
 * Local value for a continuously-changing control (slider): updates instantly, persists after
 * `ms` of quiet, and follows outside changes when not mid-drag.
 */
export function useDraftValue<T>(saved: T, commit: (v: T) => void, ms = 350): [T, (v: T) => void] {
  const [draft, setDraft] = useState(saved);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The value waiting to be committed (undefined = nothing pending). */
  const pending = useRef<{ value: T } | undefined>(undefined);
  const latest = useRef(commit);
  latest.current = commit;

  useEffect(() => {
    if (!pending.current) setDraft(saved);
  }, [saved]);
  useEffect(
    () => () => {
      // Leaving the screen mid-debounce still saves.
      clearTimeout(timer.current);
      const p = pending.current;
      pending.current = undefined;
      if (p) latest.current(p.value);
    },
    [],
  );

  const set = (v: T) => {
    setDraft(v);
    pending.current = { value: v };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pending.current = undefined;
      latest.current(v);
    }, ms);
  };
  return [draft, set];
}
