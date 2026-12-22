/**
 * IndexedDB Storage backend (database 'codevid', see ./schema.ts).
 *
 * Robustness:
 * - opening is bounded by a timeout (some private modes never answer);
 * - a lost connection (WebKit drops it after long backgrounding) is reopened and the
 *   operation retried once;
 * - quota errors surface as StorageFullError with a human-readable message;
 * - blobs WebKit refuses to clone are stored as bytes.
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { ID, RunState } from '../types';
import { estimateUsage, requestPersist } from './device';
import { LIMITS, byUpdatedDesc, capProjectVersions, toSummary, trimRunForStorage } from './limits';
import {
  DB_VERSION,
  SETTINGS_KEY,
  blobKey,
  projectBlobRange,
  projectRunRange,
  upgradeSchema,
  type CodevidDB,
  type StoredBytes,
} from './schema';
import { ProjectConflictError, STORAGE_CLOSED_MESSAGE, StorageFullError, isQuotaError, revisionOf, type AppStorage } from './types';

type DB = IDBPDatabase<CodevidDB>;

export interface IdbStorageOptions {
  timeoutMs?: number;
  /** Another tab opened a newer schema: this tab must reload. */
  onVersionChange?(): void;
}

const errorName = (e: unknown) => (e && typeof e === 'object' ? String((e as { name?: unknown }).name ?? '') : '');
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

function isConnectionLost(e: unknown): boolean {
  const name = errorName(e);
  if (name === 'InvalidStateError' || name === 'UnknownError' || name === 'TransactionInactiveError') return true;
  return /connection.*(lost|clos)/i.test(errorMessage(e));
}

function openWithTimeout(name: string, timeoutMs: number, hooks: { blocking(): void; terminated(): void }): Promise<DB> {
  return new Promise<DB>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('Opening the local database timed out'));
    }, timeoutMs);
    openDB<CodevidDB>(name, DB_VERSION, {
      upgrade: upgradeSchema,
      blocking: hooks.blocking,
      terminated: hooks.terminated,
    }).then(
      (db) => {
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function readBlob(value: Blob | StoredBytes | undefined): Promise<Blob | undefined> {
  if (!value) return undefined;
  if (value instanceof Blob) return value;
  if (value.bytes instanceof ArrayBuffer) return new Blob([value.bytes], { type: value.type });
  return undefined;
}

/** Open the database and return the Storage over it. Rejects when IndexedDB is unusable. */
export async function openIdbStorage(dbName: string, opts: IdbStorageOptions = {}): Promise<AppStorage> {
  if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('IndexedDB is not available');
  const timeoutMs = opts.timeoutMs ?? 5000;
  let db: DB | null = null;
  let opening: Promise<DB> | null = null;
  let replaced = false;
  let closed = false;

  const hooks = {
    blocking() {
      // A newer version of the app wants to upgrade the schema: step aside.
      replaced = true;
      db?.close();
      db = null;
      opts.onVersionChange?.();
    },
    terminated() {
      db = null;
    },
  };

  const getDb = (): Promise<DB> => {
    if (closed) return Promise.reject(new Error(STORAGE_CLOSED_MESSAGE));
    if (replaced) return Promise.reject(new Error('CodeVid was updated in another tab. Reload this tab to keep working.'));
    if (db) return Promise.resolve(db);
    opening ??= openWithTimeout(dbName, timeoutMs, hooks).then(
      (opened) => {
        opening = null;
        if (closed) {
          opened.close();
          throw new Error(STORAGE_CLOSED_MESSAGE);
        }
        db = opened;
        return opened;
      },
      (err: unknown) => {
        opening = null;
        throw err;
      },
    );
    return opening;
  };

  const withDb = async <T>(fn: (db: DB) => Promise<T>): Promise<T> => {
    const attempt = async () => fn(await getDb());
    try {
      return await attempt();
    } catch (e) {
      if (isQuotaError(e)) throw new StorageFullError(e);
      if (!isConnectionLost(e)) throw e;
      try {
        db?.close();
      } catch {
        // already closed
      }
      db = null;
      try {
        return await attempt();
      } catch (e2) {
        if (isQuotaError(e2)) throw new StorageFullError(e2);
        throw e2;
      }
    }
  };

  // Fail fast (→ memory fallback) when the database cannot be opened or read at all.
  await withDb((d) => d.get('kv', '__probe__'));

  const storeBlob = async (projectId: ID, assetId: ID, blob: Blob) => {
    const key = blobKey(projectId, assetId);
    try {
      await withDb((d) => d.put('blobs', blob, key));
    } catch (e) {
      if (errorName(e) !== 'DataCloneError') throw e;
      const bytes = await blob.arrayBuffer();
      await withDb((d) => d.put('blobs', { bytes, type: blob.type }, key));
    }
  };

  return {
    kind: 'indexeddb',
    dbName,
    persistent: true,

    loadSettings: () => withDb((d) => d.get('settings', SETTINGS_KEY)),
    saveSettings: async (settings) => {
      await withDb((d) => d.put('settings', settings, SETTINGS_KEY));
    },
    // Read and write in one transaction: a save from another window cannot land in between.
    updateSettings: (change) =>
      withDb(async (d) => {
        const tx = d.transaction('settings', 'readwrite');
        const done = tx.done;
        try {
          const next = change(await tx.store.get(SETTINGS_KEY));
          await Promise.all([tx.store.put(next, SETTINGS_KEY), done]);
          return next;
        } catch (e) {
          done.catch(() => undefined);
          throw e;
        }
      }),

    listProjects: async () => (await withDb((d) => d.getAll('summaries'))).map(({ rev: _rev, ...summary }) => summary).sort(byUpdatedDesc),
    getProject: (id) => withDb((d) => d.get('projects', id)),
    // Every save bumps the revision; with expectRev it is a compare-and-set (see Storage.putProject).
    putProject: (project, putOpts) =>
      withDb(async (d) => {
        const stored = capProjectVersions(project);
        const tx = d.transaction(['projects', 'summaries'], 'readwrite');
        const done = tx.done;
        try {
          const projects = tx.objectStore('projects');
          const summaries = tx.objectStore('summaries');
          // The small summary row carries the revision; older data without one reads the project.
          const row = (await summaries.get(stored.id)) ?? (await projects.get(stored.id));
          const current = row ? revisionOf(row) : 0;
          const expected = putOpts?.expectRev;
          if (expected !== undefined && (!row || current !== expected)) throw new ProjectConflictError(row ? 'changed' : 'deleted');
          const rev = current + 1;
          await Promise.all([projects.put({ ...stored, rev }), summaries.put({ ...toSummary(stored), rev }), done]);
          return rev;
        } catch (e) {
          done.catch(() => undefined);
          throw e;
        }
      }),
    deleteProject: (id) =>
      withDb(async (d) => {
        const tx = d.transaction(['projects', 'summaries', 'blobs', 'runs'], 'readwrite');
        const done = tx.done;
        try {
          const runs = tx.objectStore('runs');
          const runKeys = await runs.index('byProject').getAllKeys(projectRunRange(id));
          await Promise.all([
            tx.objectStore('projects').delete(id),
            tx.objectStore('summaries').delete(id),
            tx.objectStore('blobs').delete(projectBlobRange(id)),
            ...runKeys.map((k) => runs.delete(k)),
            done,
          ]);
        } catch (e) {
          done.catch(() => undefined);
          throw e;
        }
      }),

    getBlob: async (projectId, assetId) => readBlob(await withDb((d) => d.get('blobs', blobKey(projectId, assetId)))),
    putBlob: storeBlob,
    deleteBlob: async (projectId, assetId) => {
      await withDb((d) => d.delete('blobs', blobKey(projectId, assetId)));
    },

    getAllShortcuts: () => withDb((d) => d.getAll('shortcuts')),
    putShortcut: async (s) => {
      await withDb((d) => d.put('shortcuts', s));
    },
    deleteShortcut: async (id) => {
      await withDb((d) => d.delete('shortcuts', id));
    },

    getRuns: (projectId) => withDb((d) => d.getAllFromIndex('runs', 'byProject', projectRunRange(projectId))),
    putRun: (run) =>
      withDb(async (d) => {
        const stored: RunState = trimRunForStorage(run);
        if (!Number.isFinite(stored.startedAt)) stored.startedAt = Date.now();
        const tx = d.transaction('runs', 'readwrite');
        const done = tx.done;
        try {
          await tx.store.put(stored);
          // Index order is [projectId, startedAt] ascending: the first keys are the oldest runs.
          const keys = await tx.store.index('byProject').getAllKeys(projectRunRange(stored.projectId));
          const excess = keys.length - LIMITS.runsPerProject;
          await Promise.all([...keys.slice(0, Math.max(0, excess)).map((k) => tx.store.delete(k)), done]);
        } catch (e) {
          done.catch(() => undefined);
          throw e;
        }
      }),

    kvGet: async <T>(key: string) => (await withDb((d) => d.get('kv', key))) as T | undefined,
    kvSet: async <T>(key: string, value: T) => {
      await withDb(async (d) => {
        if (value === undefined) await d.delete('kv', key);
        else await d.put('kv', value, key);
      });
    },
    kvUpdate: async <T>(key: string, change: (value: T | undefined) => T | undefined) => {
      await withDb(async (d) => {
        const tx = d.transaction('kv', 'readwrite');
        const done = tx.done;
        try {
          const value = (await tx.store.get(key)) as T | undefined;
          const next = change(value);
          if (next !== value) await (next === undefined ? tx.store.delete(key) : tx.store.put(next, key));
          await done;
        } catch (e) {
          done.catch(() => undefined);
          throw e;
        }
      });
    },

    usage: () => estimateUsage(),
    requestPersistence: () => requestPersist(),

    clearAll: () =>
      withDb(async (d) => {
        const names = ['settings', 'projects', 'summaries', 'blobs', 'shortcuts', 'runs', 'kv'] as const;
        const tx = d.transaction([...names], 'readwrite');
        await Promise.all([...names.map((n) => tx.objectStore(n).clear()), tx.done]);
      }),
    close() {
      closed = true;
      db?.close();
      db = null;
    },
  };
}

/** Delete a whole database (used by "Reset app" when the storage object is not ours). */
export function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
