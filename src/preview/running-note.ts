/**
 * Remembers which project's piece was running when the app died.
 *
 * Preview code shares the app's thread and memory on phones, so a piece that hangs or runs the tab
 * out of memory takes the app down with it, and opening the project again would do the same. The
 * loop guard (loop-guard.ts) stops endless loops; this covers everything else.
 *
 * While a piece runs, a note with its project id sits in localStorage (written synchronously: a
 * page that hangs can't finish an async write). It goes away when the piece stops and when the page
 * is hidden or closed the normal way, so a note found at the next start means the app froze or was
 * killed with that piece running. Notes are per window and refreshed while the window is alive, so
 * a second window does not mistake the first one's note for a crash.
 */
import type { ID } from '../types';

const PREFIX = 'codevid:running:';
const WINDOW_KEY = 'codevid:window';
const REFRESH_MS = 2000;
/** A note this old belongs to a window that no longer refreshes it. */
const STALE_MS = 3 * REFRESH_MS;

export interface RunningNote {
  /** A piece of this project is about to run. Call the returned function when it has stopped. */
  running(projectId: ID): () => void;
  /** The app died while this project's piece ran, and forget() was not called since. */
  diedRunning(projectId: ID): boolean;
  forget(projectId: ID): void;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export interface RunningNoteEnv {
  /** Survives the app being killed. */
  local: Store;
  /** Survives a reload of this window only. */
  session: Pick<Storage, 'getItem' | 'setItem'>;
  events: { page: Pick<Document, 'addEventListener' | 'visibilityState'>; win: Pick<Window, 'addEventListener'> };
  now(): number;
  every(fn: () => void, ms: number): () => void;
}

function browserEnv(): RunningNoteEnv | null {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !window.localStorage || !window.sessionStorage) return null;
    return {
      local: window.localStorage,
      session: window.sessionStorage,
      events: { page: document, win: window },
      now: () => Date.now(),
      every: (fn, ms) => {
        const id = setInterval(fn, ms);
        return () => clearInterval(id);
      },
    };
  } catch {
    // Storage is blocked (private modes, some embeds).
    return null;
  }
}

function readNote(raw: string | null): { ids: ID[]; at: number } | null {
  try {
    const v = JSON.parse(raw ?? '') as { ids?: unknown; at?: unknown } | null;
    if (!v || !Array.isArray(v.ids) || typeof v.at !== 'number') return null;
    return { ids: v.ids.filter((id): id is ID => typeof id === 'string'), at: v.at };
  } catch {
    return null;
  }
}

export function createRunningNote(env: RunningNoteEnv | null = browserEnv()): RunningNote {
  const died = new Set<ID>();
  const counts = new Map<ID, number>();
  if (!env) return { running: () => () => undefined, diedRunning: () => false, forget: () => undefined };

  const { local, session, events } = env;
  const attempt = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch {
      return undefined; // Full or blocked storage: the note is best effort.
    }
  };
  let token = attempt(() => session.getItem(WINDOW_KEY));
  const sameWindow = token ?? null;
  if (!token) {
    token = Math.random().toString(36).slice(2, 12);
    attempt(() => session.setItem(WINDOW_KEY, token!));
  }
  const key = PREFIX + token;

  attempt(() => {
    const names: string[] = [];
    for (let i = 0; i < local.length; i++) {
      const name = local.key(i);
      if (name?.startsWith(PREFIX)) names.push(name);
    }
    for (const name of names) {
      const note = readNote(local.getItem(name));
      // This window's own note can only be from before the reload; another window's must be stale.
      if (note && name !== PREFIX + sameWindow && Math.abs(env.now() - note.at) < STALE_MS) continue;
      for (const id of note?.ids ?? []) died.add(id);
      local.removeItem(name);
    }
  });

  let stopRefresh: (() => void) | null = null;
  const write = () => attempt(() => local.setItem(key, JSON.stringify({ ids: [...counts.keys()], at: env.now() })));
  const clear = () => {
    stopRefresh?.();
    stopRefresh = null;
    attempt(() => local.removeItem(key));
  };
  const sync = () => {
    if (!counts.size || events.page.visibilityState === 'hidden') return clear();
    write();
    stopRefresh ??= env.every(write, REFRESH_MS);
  };
  events.page.addEventListener('visibilitychange', sync);
  events.win.addEventListener('pagehide', clear);
  events.win.addEventListener('pageshow', sync);

  return {
    running(projectId) {
      counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
      sync();
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        const left = (counts.get(projectId) ?? 1) - 1;
        if (left > 0) counts.set(projectId, left);
        else counts.delete(projectId);
        sync();
      };
    },
    diedRunning: (projectId) => died.has(projectId),
    forget: (projectId) => void died.delete(projectId),
  };
}
