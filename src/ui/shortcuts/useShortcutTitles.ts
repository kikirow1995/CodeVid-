/** Titles for shortcut ids (run cards show the shortcuts a run learned). Reads the shortcut library service. */
import { useEffect, useState } from 'preact/hooks';
import type { ID } from '../../types';
import { getServices } from '../../app/container';

export function useShortcutTitles(ids: readonly ID[]): Record<ID, string> {
  const [titles, setTitles] = useState<Record<ID, string>>({});
  const key = ids.join(',');
  useEffect(() => {
    if (!ids.length) return;
    let alive = true;
    let svc: ReturnType<typeof getServices>['shortcuts'];
    try {
      svc = getServices().shortcuts;
    } catch {
      return;
    }
    const load = () => {
      Promise.all(ids.map((id) => svc.get(id).catch(() => undefined))).then((list) => {
        if (!alive) return;
        const next: Record<ID, string> = {};
        list.forEach((s, i) => {
          if (s) next[ids[i]] = s.title;
        });
        setTitles(next);
      });
    };
    load();
    const off = svc.subscribe(load);
    return () => {
      alive = false;
      off();
    };
  }, [key]);
  return titles;
}
