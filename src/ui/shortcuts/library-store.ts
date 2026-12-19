/**
 * The shortcut library as signals, read through the shortcut service (the documented exception for this
 * screen). One subscription while any view is mounted; refreshes coalesce because changes come in bursts.
 */
import { signal } from '@preact/signals';
import type { Shortcut } from '../../types';
import type { ShortcutService } from '../../services';
import { getServices } from '../../app/container';

export type LibraryStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Every shortcut (active, pending, archived), newest update first. */
export const library = signal<Shortcut[]>([]);
export const libraryStatus = signal<LibraryStatus>('idle');
export const libraryError = signal<string | null>(null);

export function shortcutService(): ShortcutService | null {
  try {
    return getServices().shortcuts ?? null;
  } catch {
    return null;
  }
}

let users = 0;
let unsubscribe: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

export async function refreshLibrary(): Promise<void> {
  const svc = shortcutService();
  if (!svc) {
    libraryStatus.value = 'error';
    libraryError.value = 'The shortcut library isn’t available. Reload the app to try again.';
    return;
  }
  const gen = ++generation;
  if (libraryStatus.peek() !== 'ready') libraryStatus.value = 'loading';
  try {
    const items = await svc.list();
    if (gen !== generation) return;
    library.value = items;
    libraryStatus.value = 'ready';
    libraryError.value = null;
  } catch (e) {
    if (gen !== generation) return;
    // Keep showing what we had; only an empty library turns into an error screen.
    if (!library.peek().length) libraryStatus.value = 'error';
    libraryError.value = e instanceof Error && e.message ? e.message : 'Couldn’t load your shortcuts.';
  }
}

function schedule(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    void refreshLibrary();
  }, 120);
}

/** Keep the library live while a view is mounted. Returns the release function (for useEffect). */
export function retainLibrary(): () => void {
  users++;
  if (users === 1) {
    void refreshLibrary();
    const svc = shortcutService();
    try {
      unsubscribe = svc ? svc.subscribe(schedule) : null;
    } catch {
      unsubscribe = null;
    }
  }
  return () => {
    users = Math.max(0, users - 1);
    if (users === 0) {
      unsubscribe?.();
      unsubscribe = null;
      if (timer) clearTimeout(timer);
      timer = undefined;
    }
  };
}

/** Test/harness helper: forget cached state. */
export function resetLibraryStore(): void {
  generation++;
  library.value = [];
  libraryStatus.value = 'idle';
  libraryError.value = null;
}
