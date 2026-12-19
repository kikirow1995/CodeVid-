/** Pending learning-inbox count for the Shortcuts tab badge (read through the shortcut service, the documented exception). */
import { signal } from '@preact/signals';
import { getServices } from '../../app/container';
import type { ShortcutService } from '../../services';

export const pendingShortcutCount = signal(0);

function shortcutService(): ShortcutService | null {
  try {
    return getServices().shortcuts ?? null;
  } catch {
    return null; // services not initialised (or shortcut service unavailable): no badge
  }
}

/** Start tracking; returns a cleanup. Refreshes are coalesced because the library can change in bursts. */
export function trackPendingShortcuts(): () => void {
  const service = shortcutService();
  if (!service) return () => {};
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = async () => {
    timer = undefined;
    try {
      const pending = await service.list({ status: 'pending' });
      if (alive) pendingShortcutCount.value = pending.length;
    } catch {
      /* keep the last known count */
    }
  };
  const schedule = () => {
    if (alive && !timer) timer = setTimeout(refresh, 150);
  };
  void refresh();
  let unsubscribe: () => void = () => {};
  try {
    unsubscribe = service.subscribe(schedule);
  } catch {
    /* no live updates */
  }
  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

export function badgeText(n: number): string {
  return n > 99 ? '99+' : String(n);
}
