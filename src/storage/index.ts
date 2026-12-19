/**
 * OWNER: app-core agent (A6). Local storage for settings, projects, asset blobs, shortcuts,
 * runs and small key-value records. IndexedDB when available; otherwise (private mode, the
 * Claude artifact host) an in-memory implementation of the same interface with
 * `persistent: false` — the UI tells the user their work lives only in this tab.
 */
import { createMemoryStorage } from './memory';
import { deleteDatabase, openIdbStorage } from './idb';
import { DB_NAME } from './schema';
import type { AppStorage } from './types';

export interface CreateStorageOptions {
  /** Database name (tests use their own). Default 'codevid'. */
  dbName?: string;
  /** Skip IndexedDB and keep everything in memory. */
  memory?: boolean;
  /** Give up opening IndexedDB after this long and fall back to memory. Default 5000 ms. */
  timeoutMs?: number;
  /** Another tab upgraded the database: this tab should reload. */
  onVersionChange?(): void;
}

export async function createStorage(opts: CreateStorageOptions = {}): Promise<AppStorage> {
  if (!opts.memory) {
    try {
      return await openIdbStorage(opts.dbName ?? DB_NAME, { timeoutMs: opts.timeoutMs, onVersionChange: opts.onVersionChange });
    } catch (e) {
      console.warn('[storage] IndexedDB is unavailable; data will live in memory only.', e instanceof Error ? e.message : e);
    }
  }
  return createMemoryStorage();
}

export { createMemoryStorage, deleteDatabase, DB_NAME };
export { LIMITS, clipUtf8, toSummary, trimRunForStorage, capProjectVersions } from './limits';
export { estimateUsage, requestPersist } from './device';
export { StorageFullError, isAppStorage, isQuotaError } from './types';
export type { AppStorage } from './types';
