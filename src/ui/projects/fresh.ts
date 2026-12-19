/** Briefly highlights a project that just appeared (duplicate / import) so the eye finds it. */
import { signal } from '@preact/signals';

export const freshProjectId = signal<string | null>(null);

let timer: ReturnType<typeof setTimeout> | undefined;

export function markFresh(id: string, ms = 2600): void {
  clearTimeout(timer);
  freshProjectId.value = id;
  timer = setTimeout(() => {
    if (freshProjectId.peek() === id) freshProjectId.value = null;
  }, ms);
}
