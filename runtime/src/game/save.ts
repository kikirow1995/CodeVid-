/**
 * CV.save — tiny persistent key/value store. localStorage when available (it throws in the
 * opaque-origin preview sandbox), otherwise an in-memory map for the session. Values are
 * JSON-cloned on both paths so behaviour is identical.
 */
import type { SaveApi } from '../api';
import type { ModuleCtx } from './context';

const PREFIX = 'cv-save:';

export class SaveStore {
  private readonly mem = new Map<string, string>();
  private ls: Storage | null | undefined;
  readonly api: SaveApi;

  constructor(private readonly mod: ModuleCtx) {
    this.api = {
      get: <T>(key: string, fallback: T): T => this.get(key, fallback),
      set: (key: string, value: unknown) => this.set(key, value),
    };
  }

  private storage(): Storage | null {
    if (this.ls !== undefined) return this.ls;
    try {
      const s = window.localStorage;
      const probe = PREFIX + '__probe';
      s.setItem(probe, '1');
      s.removeItem(probe);
      this.ls = s;
    } catch {
      this.ls = null;
    }
    return this.ls;
  }

  get<T>(key: string, fallback: T): T {
    if (typeof key !== 'string' || !key) {
      this.mod.warn('save-key', 'CV.save.get(key, fallback): key must be a non-empty string');
      return fallback;
    }
    let raw: string | null | undefined;
    const s = this.storage();
    try {
      raw = s ? s.getItem(PREFIX + key) : this.mem.get(key);
    } catch {
      raw = this.mem.get(key);
    }
    if (raw === null || raw === undefined) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown): void {
    if (typeof key !== 'string' || !key) {
      this.mod.warn('save-key', 'CV.save.set(key, value): key must be a non-empty string');
      return;
    }
    let raw: string;
    try {
      raw = JSON.stringify(value === undefined ? null : value);
    } catch {
      this.mod.warn('save-value:' + key, `CV.save.set('${key}'): value is not JSON-serializable (cycles?) — not saved`);
      return;
    }
    this.mem.set(key, raw);
    const s = this.storage();
    if (!s) return;
    try {
      s.setItem(PREFIX + key, raw);
    } catch {
      /* quota / blocked: the in-memory copy still works this session */
    }
  }
}
