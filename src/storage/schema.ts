/**
 * IndexedDB layout of the 'codevid' database.
 *
 * Version history (add a step to `upgradeSchema` for every bump; never edit an old step):
 *   1 — settings, projects, summaries, blobs, shortcuts, runs (by project + start time), kv.
 */
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import type { StoredProject } from '../services';
import type { ProjectSummary, RunState, Settings, Shortcut } from '../types';

export const DB_NAME = 'codevid';
export const DB_VERSION = 1;

/** Fixed key of the single settings record. */
export const SETTINGS_KEY = 'settings';

/** Blobs that the browser refused to store as Blob (old WebKit) are stored as bytes. */
export interface StoredBytes {
  bytes: ArrayBuffer;
  type: string;
}

export interface CodevidDB extends DBSchema {
  settings: { key: string; value: Settings };
  /** Whole Project objects (versions capped) with their revision `rev` (counts saves). */
  projects: { key: string; value: StoredProject };
  /**
   * Lightweight rows for the project list, written with every project put (same transaction).
   * They repeat the project's `rev`, so a compare-and-set save reads this small row, not the project.
   */
  summaries: { key: string; value: ProjectSummary & { rev?: number } };
  /** Asset bytes keyed `${projectId}/${assetId}`. */
  blobs: { key: string; value: Blob | StoredBytes };
  shortcuts: { key: string; value: Shortcut };
  runs: { key: string; value: RunState; indexes: { byProject: [string, number] } };
  kv: { key: string; value: unknown };
}

export type CodevidStore = StoreNames<CodevidDB>;

export function upgradeSchema(
  db: IDBPDatabase<CodevidDB>,
  oldVersion: number,
  _newVersion: number | null,
  _tx: IDBPTransaction<CodevidDB, CodevidStore[], 'versionchange'>,
): void {
  if (oldVersion < 1) {
    db.createObjectStore('settings');
    db.createObjectStore('projects', { keyPath: 'id' });
    db.createObjectStore('summaries', { keyPath: 'id' });
    db.createObjectStore('blobs');
    db.createObjectStore('shortcuts', { keyPath: 'id' });
    const runs = db.createObjectStore('runs', { keyPath: 'id' });
    runs.createIndex('byProject', ['projectId', 'startedAt']);
    db.createObjectStore('kv');
  }
}

export const blobKey = (projectId: string, assetId: string): string => `${projectId}/${assetId}`;

/** Key range covering every blob of a project (ids never contain '/'). */
export const projectBlobRange = (projectId: string): IDBKeyRange => IDBKeyRange.bound(`${projectId}/`, `${projectId}/\uffff`);

/** Index range covering every run of a project, ordered by start time. */
export const projectRunRange = (projectId: string): IDBKeyRange =>
  IDBKeyRange.bound([projectId, -Infinity], [projectId, Infinity]);
