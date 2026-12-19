/** Keeps the live preview in step with project edits without reloading it on every keystroke or token. */
import type { Project } from '../../../types';
import type { PreviewState } from '../../../services';

/**
 * Everything that changes the built preview document: files (path + revision), ready assets and
 * stage settings. Pending generations and chat messages don't, so they never reload the player.
 */
export function previewSignature(p: Pick<Project, 'id' | 'aspect' | 'style' | 'durationSec' | 'files' | 'assets'>): string {
  const files = Object.values(p.files)
    .map((f) => `${f.path}:${f.updatedAt}:${f.content.length}`)
    .sort()
    .join(',');
  const assets = p.assets
    .filter((a) => a.status === 'ready')
    .map((a) => `${a.id}:${a.name}:${a.size}`)
    .sort()
    .join(',');
  return `${p.id}|${p.aspect}|${p.style}|${p.durationSec ?? ''}|${files}|${assets}`;
}

export interface SchedulerTimers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realTimers: SchedulerTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface UpdateScheduler {
  /** A change happened. `running` = a run is writing files right now. */
  request(running: boolean): void;
  /** Apply a pending update now (e.g. when a run ends). */
  flush(): void;
  cancel(): void;
  readonly pending: boolean;
}

/**
 * Idle edits are debounced (`debounceMs` after the last change). During a run, updates are throttled
 * to at most one per `runIntervalMs` — trailing, and never starved by a steady stream of writes.
 */
export function createUpdateScheduler(apply: () => void, opts: { debounceMs?: number; runIntervalMs?: number; timers?: SchedulerTimers } = {}): UpdateScheduler {
  const debounceMs = opts.debounceMs ?? 400;
  const runIntervalMs = opts.runIntervalMs ?? 2000;
  const t = opts.timers ?? realTimers;
  let handle: unknown = null;
  let lastApplied = -Infinity;
  let throttled = false;

  const fire = () => {
    handle = null;
    throttled = false;
    lastApplied = t.now();
    apply();
  };
  const clear = () => {
    if (handle !== null) t.clearTimeout(handle);
    handle = null;
    throttled = false;
  };

  return {
    request(running) {
      if (running) {
        if (handle !== null && throttled) return; // already scheduled within this window
        clear();
        throttled = true;
        const wait = Math.max(debounceMs, lastApplied + runIntervalMs - t.now());
        handle = t.setTimeout(fire, wait);
        return;
      }
      clear();
      handle = t.setTimeout(fire, debounceMs);
    },
    flush() {
      if (handle === null) return;
      clear();
      fire();
    },
    cancel: clear,
    get pending() {
      return handle !== null;
    },
  };
}

/**
 * Browser noise that isn't a bug in the project: Chrome fires "ResizeObserver loop completed with undelivered
 * notifications" as a window error whenever the frame is resized mid-layout (switching studio tabs resizes
 * the player). Counting it would show an error badge and invite a pointless "Ask Claude to fix".
 */
const BENIGN_ERRORS = [/^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/i];

export function isBenignPreviewError(message: string | undefined): boolean {
  return !!message && BENIGN_ERRORS.some((re) => re.test(message.trim()));
}

/** The state without benign browser errors; the same object when there are none. */
export function withoutBenignErrors(state: PreviewState): PreviewState {
  if (!state.errors.some((e) => isBenignPreviewError(e.message))) return state;
  return { ...state, errors: state.errors.filter((e) => !isBenignPreviewError(e.message)) };
}
