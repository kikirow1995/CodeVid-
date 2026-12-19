import type { Storage } from '../services';

/** The Storage contract plus the maintenance operations the app shell needs. */
export interface AppStorage extends Storage {
  readonly kind: 'indexeddb' | 'memory';
  /** Delete every record (settings, projects, blobs, shortcuts, runs, kv). */
  clearAll(): Promise<void>;
  /** Close the database connection (no-op in memory). */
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

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const name = (e as { name?: unknown }).name;
  if (name === 'QuotaExceededError' || name === 'StorageFullError') return true;
  const inner = (e as { inner?: unknown; cause?: unknown }).inner ?? (e as { cause?: unknown }).cause;
  return inner ? isQuotaError(inner) : false;
}
