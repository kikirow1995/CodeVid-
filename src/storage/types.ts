import type { Storage } from '../services';

/** The Storage contract plus the maintenance operations the app shell needs. */
export interface AppStorage extends Storage {
  readonly kind: 'indexeddb' | 'memory';
  /** Name of the IndexedDB database. */
  readonly dbName?: string;
  /**
   * Change one kv value in a single transaction, so that nothing another window writes is lost.
   * Returning the value itself writes nothing; undefined deletes it.
   */
  kvUpdate<T>(key: string, change: (value: T | undefined) => T | undefined): Promise<void>;
  /** Delete every record (settings, projects, blobs, shortcuts, runs, kv). */
  clearAll(): Promise<void>;
  /**
   * Close for good (Reset app): every later operation rejects, so nothing written after a wipe
   * (a debounced save, a stopped run's final state) can re-create the deleted database.
   */
  close(): void;
}

export function isAppStorage(storage: Storage): storage is AppStorage {
  return typeof (storage as Partial<AppStorage>).clearAll === 'function';
}

/** Thrown with a human-readable message when the device is out of space. */
export class StorageFullError extends Error {
  override readonly name = 'StorageFullError';
  constructor(cause?: unknown) {
    super('Storage is full. Delete old projects or exported videos (Settings → Storage), then try again.');
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

/** Message of the error every operation rejects with after close(). */
export const STORAGE_CLOSED_MESSAGE = 'Local storage was closed (the app is being reset).';

/**
 * A compare-and-set project save (`putProject(p, { expectRev })`) found that another window
 * saved the project since it was read ('changed'), or deleted it ('deleted'). Nothing was written.
 */
export class ProjectConflictError extends Error {
  override readonly name = 'ProjectConflictError';
  readonly reason: 'changed' | 'deleted';
  constructor(reason: 'changed' | 'deleted') {
    super(reason === 'deleted' ? 'The project was deleted in another window.' : 'The project was changed in another window.');
    this.reason = reason;
  }
}

/** Matches by name, so Storage implementations outside this module can signal it too. */
export function isProjectConflict(e: unknown): e is { name: 'ProjectConflictError'; reason?: 'changed' | 'deleted' } {
  return !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'ProjectConflictError';
}

/** The stored revision of a project record (0 for records saved before revisions existed). */
export function revisionOf(record: unknown): number {
  const rev = record && typeof record === 'object' ? (record as { rev?: unknown }).rev : undefined;
  return typeof rev === 'number' && Number.isFinite(rev) ? rev : 0;
}

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const name = (e as { name?: unknown }).name;
  if (name === 'QuotaExceededError' || name === 'StorageFullError') return true;
  const inner = (e as { inner?: unknown; cause?: unknown }).inner ?? (e as { cause?: unknown }).cause;
  return inner ? isQuotaError(inner) : false;
}
