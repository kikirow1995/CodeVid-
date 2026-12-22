/**
 * Change notices between app windows that share the device's database (two tabs, or the
 * installed app plus a browser tab). A window that saved something tells the others, which
 * re-read it from storage instead of keeping (and later writing back) an older copy.
 *
 * Notices carry ids only, never data. Correctness does not depend on them: project saves are
 * compare-and-set (see Storage.putProject) and settings saves are read-modify-write, so a
 * window that missed a notice merges on its next save. Notices keep what each window shows fresh.
 */
import type { ID } from '../types';

export type SyncMessage =
  | { type: 'project'; id: ID; rev?: number }
  | { type: 'project-deleted'; id: ID }
  | { type: 'settings' }
  | { type: 'shortcuts' };

export interface SyncChannel {
  /** Tell the other windows (never this one). */
  post(message: SyncMessage): void;
  /** Notices from the other windows. Returns unsubscribe. */
  subscribe(fn: (message: SyncMessage) => void): () => void;
  close(): void;
}

function isSyncMessage(value: unknown): value is SyncMessage {
  if (!value || typeof value !== 'object') return false;
  const m = value as { type?: unknown; id?: unknown; rev?: unknown };
  switch (m.type) {
    case 'project':
      return typeof m.id === 'string' && (m.rev === undefined || typeof m.rev === 'number');
    case 'project-deleted':
      return typeof m.id === 'string';
    case 'settings':
    case 'shortcuts':
      return true;
    default:
      return false;
  }
}

/** A BroadcastChannel-backed channel, or null where BroadcastChannel is unavailable. */
export function createSyncChannel(name: string): SyncChannel | null {
  if (typeof BroadcastChannel !== 'function') return null;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(name);
  } catch {
    return null;
  }
  // Node (tests) would keep the process alive for an open channel.
  (channel as { unref?: () => void }).unref?.();
  const listeners = new Set<(message: SyncMessage) => void>();
  channel.onmessage = (event: MessageEvent) => {
    const message: unknown = event.data;
    if (!isSyncMessage(message)) return;
    for (const fn of [...listeners]) {
      try {
        fn(message);
      } catch (e) {
        console.warn('[sync] listener failed:', e instanceof Error ? e.message : e);
      }
    }
  };
  let closed = false;
  return {
    post(message) {
      if (closed) return;
      try {
        channel.postMessage(message);
      } catch {
        // Closed or unavailable: the other windows merge on their next save anyway.
      }
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    close() {
      closed = true;
      listeners.clear();
      try {
        channel.close();
      } catch {
        // already closed
      }
    },
  };
}

/**
 * The channel plus news from this window itself: when the user's Claude account changes the shared
 * database (./account), `announce` tells the listeners here as well as the other windows.
 */
export function withAnnouncements(channel: SyncChannel | null): SyncChannel & { announce(message: SyncMessage): void } {
  const listeners = new Set<(message: SyncMessage) => void>();
  return {
    post: (message) => channel?.post(message),
    subscribe(fn) {
      listeners.add(fn);
      const unsubscribe = channel?.subscribe(fn);
      return () => {
        listeners.delete(fn);
        unsubscribe?.();
      };
    },
    close() {
      listeners.clear();
      channel?.close();
    },
    announce(message) {
      for (const fn of [...listeners]) fn(message);
      channel?.post(message);
    },
  };
}
