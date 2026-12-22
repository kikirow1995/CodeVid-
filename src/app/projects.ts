/**
 * ProjectGateway: the single owner of project data in memory, kept in sync with the
 * `currentProject` / `projectList` signals and persisted to Storage.
 *
 * Consistency model
 * - Every mutation is applied synchronously to an immutable in-memory copy (copy-on-write),
 *   so concurrent writers (parallel agents, the user's editor) never overwrite each other.
 * - Persistence is debounced (bursts of writes become one put) and serialised per project
 *   (puts never overlap or land out of order). A mutation's promise resolves once a put that
 *   includes it has finished.
 * - A failed put (e.g. storage full) keeps the in-memory state, reports through
 *   `onPersistError` and is retried with the next change or flush — mutations do not reject
 *   for persistence problems, only for invalid input.
 * - Several windows (tabs, the installed app plus a browser tab) share one database. Each put is
 *   a compare-and-set on the project's stored revision: when another window saved the project
 *   since this one read it, its copy is merged with this window's changes (./project-merge.ts)
 *   and the merge is saved; when it deleted the project, the project is dropped here. With a
 *   sync channel, windows also tell each other about saves so open copies stay fresh.
 */
import type { ProjectGateway, Storage, StoredProject } from '../services';
import type { AssetMeta, ChatMessage, ID, Project, ProjectFile, ProjectVersion, RunState } from '../types';
import { LIMITS, byUpdatedDesc, toSummary } from '../storage/limits';
import { StorageFullError, isProjectConflict, isQuotaError, revisionOf } from '../storage/types';
import { newId } from './ids';
import { PathError, kindFromMime, mimeFromName, normalizeProjectPath, sanitizeAssetName, splitExt, uniqueName } from './paths';
import { mergeProject } from './project-merge';
import { repairProject, replaceAssetReferences, sameFiles, sanitizeMetaPatch } from './project-model';
import { redactSecrets } from './redact';
import { currentProject, projectList } from './state';
import type { SyncChannel } from './sync';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 400;
export const MAX_MESSAGES = 500;
const MAX_CACHED_PROJECTS = 8;
const MAX_THUMBNAIL_CHARS = 400_000;
/** Merge-and-retry rounds when other windows keep saving the same project. */
const MAX_MERGE_ROUNDS = 5;
/** Coalescing window for re-reading what other windows saved. */
const REMOTE_REFRESH_MS = 300;
/** Merge base for a project that has no stored copy yet: every local entry counts as a change. */
const EMPTY_BASE = { files: {}, assets: [], messages: [], versions: [] } as unknown as Project;

export interface GatewayOptions {
  storage: Storage;
  /** Persisting failed; the in-memory state is kept and retried with the next change. */
  onPersistError?(error: unknown): void;
  /** An asset's bytes changed or it was removed (object-URL caches drop it). */
  onAssetChanged?(projectId: ID, assetId: ID): void;
  /** Coalescing window for bursts of writes. Default 150 ms. */
  debounceMs?: number;
  /** Longest a change may wait during a continuous burst. Default 1000 ms. */
  maxWaitMs?: number;
  now?(): number;
  /** Change notices to and from other windows on the same database (keeps open copies fresh). */
  sync?: SyncChannel | null;
  /** Another window deleted a project this window knew; it has been dropped here. */
  onRemoteDelete?(projectId: ID): void;
}

export interface AppProjectGateway extends ProjectGateway {
  /** Load a project into memory (from cache or storage). */
  load(projectId: ID): Promise<Project | undefined>;
  /** Refresh `projectList` from storage. */
  loadList(): Promise<void>;
  /** Insert a brand-new project (create / duplicate / import) and persist it now. */
  add(project: Project): Promise<Project>;
  /** Delete a project with its blobs and runs. */
  remove(projectId: ID): Promise<void>;
  setRating(projectId: ID, rating: 1 | -1 | undefined): Promise<void>;
  updateMessage(projectId: ID, messageId: ID, patch: Partial<Pick<ChatMessage, 'text' | 'runId' | 'attachments'>>): Promise<void>;
  removeMessage(projectId: ID, messageId: ID): Promise<void>;
  removeAsset(projectId: ID, assetId: ID): Promise<void>;
  /** Rename (unique, keeps the extension); optionally rewrites quoted references in code files. */
  renameAsset(projectId: ID, assetId: ID, name: string, opts?: { updateReferences?: boolean }): Promise<{ asset: AssetMeta; updatedFiles: string[] }>;
  /** Persist pending changes now (one project, or all). */
  flush(projectId?: ID): Promise<void>;
  /** Keep a project in memory while work on it is in flight. Returns release(). */
  retain(projectId: ID): () => void;
  hasPendingWrites(): boolean;
  /**
   * Stop persisting for good (Reset app): pending and later writes, run saves and new projects
   * are dropped, so nothing re-creates data that is being deleted. Reads keep working.
   */
  dispose(): void;
}

export class ProjectNotFoundError extends Error {
  override readonly name = 'ProjectNotFoundError';
  constructor() {
    super('That project no longer exists.');
  }
}

function assetNameFrom(input: string): string {
  try {
    return normalizeProjectPath(input);
  } catch {
    return sanitizeAssetName(input);
  }
}

export function createProjectGateway(opts: GatewayOptions): AppProjectGateway {
  const { storage } = opts;
  const debounceMs = opts.debounceMs ?? 150;
  const maxWaitMs = opts.maxWaitMs ?? 1000;
  const now = opts.now ?? Date.now;

  const cache = new Map<ID, Project>();
  const loading = new Map<ID, Promise<Project | undefined>>();
  const retained = new Map<ID, number>();
  const deleted = new Set<ID>();

  const dirty = new Set<ID>();
  const timers = new Map<ID, { timer: ReturnType<typeof setTimeout>; since: number }>();
  const chains = new Map<ID, Promise<void>>();
  const waiters = new Map<ID, (() => void)[]>();

  const runPasses = new Map<ID, { latest: RunState }>();
  const runChains = new Map<ID, Promise<void>>();
  let disposed = false;

  /** Per cached project: the copy last read from or written to storage, and its revision. */
  const bases = new Map<ID, Project>();
  const revs = new Map<ID, number>();
  /** Projects another window saved while this one was hidden (re-read when it shows again). */
  const stale = new Set<ID>();
  const refreshTimers = new Map<ID, ReturnType<typeof setTimeout>>();
  let listTimer: ReturnType<typeof setTimeout> | null = null;

  // ───────────── memory ─────────────

  function upsertSummary(project: Project): void {
    const summary = toSummary(project);
    const list = projectList.peek();
    const index = list.findIndex((s) => s.id === project.id);
    const next = index >= 0 ? list.map((s, i) => (i === index ? summary : s)) : [...list, summary];
    projectList.value = next.sort(byUpdatedDesc);
  }

  function evict(): void {
    if (cache.size <= MAX_CACHED_PROJECTS) return;
    const currentId = currentProject.peek()?.id;
    for (const id of [...cache.keys()]) {
      if (cache.size <= MAX_CACHED_PROJECTS) break;
      if (id === currentId || dirty.has(id) || timers.has(id) || chains.has(id) || (retained.get(id) ?? 0) > 0) continue;
      cache.delete(id);
      bases.delete(id);
      revs.delete(id);
      stale.delete(id);
    }
  }

  /** A stored record without its revision, and the revision. */
  function fromStorage(stored: StoredProject): { project: Project; rev: number } {
    const { rev: _rev, ...project } = stored;
    return { project, rev: revisionOf(stored) };
  }

  async function load(projectId: ID): Promise<Project | undefined> {
    const hit = cache.get(projectId);
    if (hit) return hit;
    if (deleted.has(projectId)) return undefined;
    let pending = loading.get(projectId);
    if (!pending) {
      pending = storage.getProject(projectId).then(
        (stored) => {
          loading.delete(projectId);
          if (cache.has(projectId)) return cache.get(projectId);
          if (!stored || deleted.has(projectId)) return undefined;
          const { project: base, rev } = fromStorage(stored);
          const { project, changed } = repairProject(base);
          cache.set(projectId, project);
          bases.set(projectId, base);
          revs.set(projectId, rev);
          if (changed) void persist(projectId);
          evict();
          return project;
        },
        (e: unknown) => {
          loading.delete(projectId);
          throw e;
        },
      );
      loading.set(projectId, pending);
    }
    return pending;
  }

  /** Make sure the project is in memory. Callers must read `latest()` AFTER awaiting this. */
  async function ensure(projectId: ID): Promise<void> {
    if (cache.has(projectId)) return;
    if (!(await load(projectId))) throw new ProjectNotFoundError();
  }

  function latest(projectId: ID): Project {
    const p = cache.get(projectId);
    if (!p) throw new ProjectNotFoundError();
    return p;
  }

  function commit(projectId: ID, next: Project, touch = true): Project {
    const value = touch ? { ...next, updatedAt: Math.max(now(), next.updatedAt) } : next;
    cache.set(projectId, value);
    if (currentProject.peek()?.id === projectId) currentProject.value = value;
    return value;
  }

  // ───────────── persistence ─────────────

  function reportPersistError(e: unknown): void {
    try {
      opts.onPersistError?.(isQuotaError(e) ? new StorageFullError(e) : e);
    } catch {
      // Reporting must never break a write chain.
    }
  }

  /** Run `task` after every earlier save or refresh of the project. `task` must not reject. */
  function enqueue(projectId: ID, task: () => Promise<void>): Promise<void> {
    const prev = chains.get(projectId) ?? Promise.resolve();
    const link = prev.then(task, task);
    chains.set(projectId, link);
    void link.finally(() => {
      if (chains.get(projectId) === link) chains.delete(projectId);
    });
    return link;
  }

  function writeNow(projectId: ID): Promise<void> {
    const pendingTimer = timers.get(projectId);
    if (pendingTimer) {
      clearTimeout(pendingTimer.timer);
      timers.delete(projectId);
    }
    // Never rejects, so the chain keeps going and `void link.finally()` cannot go unhandled.
    return enqueue(projectId, async () => {
      if (!dirty.has(projectId)) return;
      dirty.delete(projectId);
      const resolved = waiters.get(projectId) ?? [];
      waiters.delete(projectId);
      try {
        await putLatest(projectId);
      } catch (e) {
        if (!deleted.has(projectId) && !disposed) dirty.add(projectId);
        reportPersistError(e);
      } finally {
        for (const resolve of resolved) resolve();
      }
    });
  }

  /**
   * Save the cached project as a compare-and-set on the revision it was read at. When another
   * window saved it meanwhile, merge that copy with this window's changes and save the merge.
   */
  async function putLatest(projectId: ID): Promise<void> {
    for (let round = 0; ; round++) {
      const snapshot = cache.get(projectId);
      if (!snapshot || deleted.has(projectId) || disposed) return;
      const expectRev = revs.get(projectId);
      let rev: number | void;
      try {
        rev = await storage.putProject(snapshot, expectRev === undefined ? undefined : { expectRev });
      } catch (e) {
        if (!isProjectConflict(e) || round >= MAX_MERGE_ROUNDS) throw e;
        await adoptStored(projectId);
        continue;
      }
      bases.set(projectId, snapshot);
      // A backend without revisions resolves nothing: plain saves from now on.
      if (typeof rev === 'number') revs.set(projectId, rev);
      else revs.delete(projectId);
      if (!deleted.has(projectId)) {
        upsertSummary(snapshot);
        opts.sync?.post(typeof rev === 'number' ? { type: 'project', id: projectId, rev } : { type: 'project', id: projectId });
      }
      return;
    }
  }

  /**
   * Re-read a cached project that another window saved: its copy becomes the new base and this
   * window's unsaved changes are merged on top. A project deleted there is dropped here.
   * Runs on the project's chain (never concurrently with a save of it).
   */
  async function adoptStored(projectId: ID): Promise<void> {
    stale.delete(projectId);
    const stored = await storage.getProject(projectId);
    if (deleted.has(projectId) || disposed || !cache.has(projectId)) return;
    if (!stored) {
      forget(projectId);
      notifyRemoteDelete(projectId);
      return;
    }
    const { project: remote, rev } = fromStorage(stored);
    if (revs.get(projectId) === rev) return;
    const local = cache.get(projectId)!;
    const merged = mergeProject(bases.get(projectId) ?? EMPTY_BASE, local, remote, { messages: MAX_MESSAGES, versions: LIMITS.versions });
    bases.set(projectId, remote);
    revs.set(projectId, rev);
    commit(projectId, merged, false);
    upsertSummary(merged);
    // Bytes of assets the other window regenerated or removed: object-URL caches drop them.
    const after = new Map(merged.assets.map((a) => [a.id, a]));
    for (const asset of local.assets) {
      const next = after.get(asset.id);
      if (!next || (next !== asset && JSON.stringify(next) !== JSON.stringify(asset))) opts.onAssetChanged?.(projectId, asset.id);
    }
  }

  /** Drop a project from memory and the signals (deleted here or in another window). */
  function forget(projectId: ID): void {
    deleted.add(projectId);
    const timer = timers.get(projectId);
    if (timer) clearTimeout(timer.timer);
    timers.delete(projectId);
    dirty.delete(projectId);
    for (const resolve of waiters.get(projectId) ?? []) resolve();
    waiters.delete(projectId);
    const refresh = refreshTimers.get(projectId);
    if (refresh) clearTimeout(refresh);
    refreshTimers.delete(projectId);
    stale.delete(projectId);
    const project = cache.get(projectId);
    cache.delete(projectId);
    bases.delete(projectId);
    revs.delete(projectId);
    for (const asset of project?.assets ?? []) opts.onAssetChanged?.(projectId, asset.id);
    if (currentProject.peek()?.id === projectId) currentProject.value = null;
    projectList.value = projectList.peek().filter((s) => s.id !== projectId);
  }

  function notifyRemoteDelete(projectId: ID): void {
    try {
      opts.onRemoteDelete?.(projectId);
    } catch {
      // A failing listener must not break a save chain.
    }
  }

  // ───────────── other windows ─────────────

  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  /** Re-read a project another window saved (coalesced; deferred while this window is hidden). */
  function scheduleRefresh(projectId: ID, rev: number | undefined): void {
    if (rev !== undefined && revs.has(projectId) && rev <= revs.get(projectId)!) return;
    if (hidden()) {
      stale.add(projectId);
      return;
    }
    if (refreshTimers.has(projectId)) return;
    refreshTimers.set(
      projectId,
      setTimeout(() => {
        refreshTimers.delete(projectId);
        if (!cache.has(projectId) || deleted.has(projectId) || disposed) return;
        void enqueue(projectId, async () => {
          try {
            await adoptStored(projectId);
          } catch {
            // Keep the cached copy: the next save merges with the stored one anyway.
          }
        });
      }, REMOTE_REFRESH_MS),
    );
  }

  function scheduleListRefresh(): void {
    if (listTimer || disposed) return;
    listTimer = setTimeout(() => {
      listTimer = null;
      if (!disposed) void gateway.loadList().catch(() => undefined);
    }, REMOTE_REFRESH_MS);
  }

  const unsubscribeSync = opts.sync?.subscribe((message) => {
    if (disposed) return;
    if (message.type === 'project-deleted') {
      if (deleted.has(message.id)) return;
      const known = cache.has(message.id) || projectList.peek().some((s) => s.id === message.id);
      forget(message.id);
      if (known) notifyRemoteDelete(message.id);
    } else if (message.type === 'project') {
      scheduleListRefresh();
      if (cache.has(message.id) && !deleted.has(message.id)) scheduleRefresh(message.id, message.rev);
    }
  });

  const onVisibility = () => {
    if (hidden()) return;
    for (const id of [...stale]) scheduleRefresh(id, undefined);
  };
  if (opts.sync && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  function persist(projectId: ID): Promise<void> {
    if (disposed) return Promise.resolve();
    dirty.add(projectId);
    const done = new Promise<void>((resolve) => {
      const list = waiters.get(projectId);
      if (list) list.push(resolve);
      else waiters.set(projectId, [resolve]);
    });
    const existing = timers.get(projectId);
    const since = existing?.since ?? now();
    if (existing) clearTimeout(existing.timer);
    const wait = Math.max(0, Math.min(debounceMs, since + maxWaitMs - now()));
    timers.set(projectId, { timer: setTimeout(() => void writeNow(projectId), wait), since });
    return done;
  }

  async function flush(projectId?: ID): Promise<void> {
    const ids = projectId ? [projectId] : [...new Set([...dirty, ...timers.keys(), ...chains.keys()])];
    await Promise.all(
      ids.map(async (id) => {
        if (dirty.has(id) || timers.has(id)) await writeNow(id);
        else await chains.get(id);
      }),
    );
    if (!projectId) await Promise.all([...runChains.values()]);
  }

  // ───────────── gateway ─────────────

  const gateway: AppProjectGateway = {
    get: (projectId) => cache.get(projectId),
    load,

    async loadList() {
      const list = await storage.listProjects();
      // Keep in-memory edits that may not have reached storage yet.
      const merged = list.map((s) => (cache.has(s.id) ? toSummary(cache.get(s.id)!) : s));
      projectList.value = merged.filter((s) => !deleted.has(s.id)).sort(byUpdatedDesc);
    },

    async add(project) {
      if (disposed) throw new Error('The app is being reset.');
      deleted.delete(project.id);
      cache.set(project.id, project);
      // A new record: its first save is unconditional.
      bases.delete(project.id);
      revs.delete(project.id);
      upsertSummary(project);
      dirty.add(project.id);
      await writeNow(project.id);
      evict();
      return project;
    },

    async remove(projectId) {
      deleted.add(projectId);
      const timer = timers.get(projectId);
      if (timer) clearTimeout(timer.timer);
      timers.delete(projectId);
      dirty.delete(projectId);
      for (const resolve of waiters.get(projectId) ?? []) resolve();
      waiters.delete(projectId);
      await chains.get(projectId);
      forget(projectId);
      await storage.deleteProject(projectId);
      opts.sync?.post({ type: 'project-deleted', id: projectId });
    },

    async writeFile(projectId, path, content) {
      const clean = normalizeProjectPath(path);
      if (typeof content !== 'string') throw new PathError(`The content of ${clean} must be text.`);
      if (content.length > MAX_FILE_BYTES / 3 && new Blob([content]).size > MAX_FILE_BYTES) {
        throw new PathError(`${clean} is too large (over 2 MB). Split it into smaller files or move data into assets.`);
      }
      await ensure(projectId);
      const p = latest(projectId);
      const existing = p.files[clean];
      if (existing && existing.content === content) return;
      if (!existing && Object.keys(p.files).length >= MAX_FILES) {
        throw new PathError(`This project already has ${MAX_FILES} files. Merge some files before adding more.`);
      }
      const file: ProjectFile = { path: clean, content, updatedAt: now() };
      commit(projectId, { ...p, files: { ...p.files, [clean]: file } });
      return persist(projectId);
    },

    async deleteFile(projectId, path) {
      const clean = normalizeProjectPath(path);
      await ensure(projectId);
      const p = latest(projectId);
      if (!(clean in p.files)) return;
      const files = { ...p.files };
      delete files[clean];
      commit(projectId, { ...p, files });
      return persist(projectId);
    },

    async setMeta(projectId, patch) {
      const clean = sanitizeMetaPatch(patch ?? {});
      await ensure(projectId);
      const p = latest(projectId);
      const changed = (Object.keys(clean) as (keyof typeof clean)[]).some((k) => p[k] !== clean[k]);
      if (!changed) return;
      commit(projectId, { ...p, ...clean });
      return persist(projectId);
    },

    async addMessage(projectId, msg) {
      await ensure(projectId);
      const p = latest(projectId);
      const message: ChatMessage = {
        ...msg,
        role: msg.role,
        text: String(msg.text ?? ''),
        id: newId(),
        createdAt: now(),
      };
      commit(projectId, { ...p, messages: [...p.messages, message].slice(-MAX_MESSAGES) });
      await persist(projectId);
      return message;
    },

    async updateMessage(projectId, messageId, patch) {
      await ensure(projectId);
      const p = latest(projectId);
      if (!p.messages.some((m) => m.id === messageId)) return;
      commit(projectId, { ...p, messages: p.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)) }, false);
      return persist(projectId);
    },

    async removeMessage(projectId, messageId) {
      await ensure(projectId);
      const p = latest(projectId);
      if (!p.messages.some((m) => m.id === messageId)) return;
      commit(projectId, { ...p, messages: p.messages.filter((m) => m.id !== messageId) }, false);
      return persist(projectId);
    },

    async createAsset(projectId, meta, blob) {
      await ensure(projectId);
      const p = latest(projectId);
      const name = uniqueName(assetNameFrom(meta.name), p.assets.map((a) => a.name));
      const mime = meta.mime || blob?.type || mimeFromName(name) || 'application/octet-stream';
      const finalStatus: AssetMeta['status'] = blob ? (meta.status === 'failed' ? 'failed' : 'ready') : (meta.status ?? 'pending');
      const asset: AssetMeta = {
        ...meta,
        id: newId(),
        name,
        mime,
        kind: meta.kind ?? kindFromMime(mime),
        size: blob?.size ?? meta.size ?? 0,
        // The row (and its unique name) is reserved before the bytes are stored.
        status: blob ? 'pending' : finalStatus,
        createdAt: now(),
      };
      commit(projectId, { ...p, assets: [...p.assets, asset] });
      if (!blob) {
        await persist(projectId);
        return asset;
      }
      try {
        await storage.putBlob(projectId, asset.id, blob);
      } catch (e) {
        const cur = cache.get(projectId);
        if (cur) {
          commit(projectId, { ...cur, assets: cur.assets.filter((a) => a.id !== asset.id) }, false);
          void persist(projectId);
        }
        throw isQuotaError(e) ? new StorageFullError(e) : e;
      }
      const cur = cache.get(projectId);
      if (!cur || !cur.assets.some((a) => a.id === asset.id)) {
        await storage.deleteBlob(projectId, asset.id).catch(() => undefined);
        throw new Error(`${name} was removed before it finished saving.`);
      }
      const ready: AssetMeta = { ...cur.assets.find((a) => a.id === asset.id)!, status: finalStatus };
      commit(projectId, { ...cur, assets: cur.assets.map((a) => (a.id === asset.id ? ready : a)) });
      await persist(projectId);
      return ready;
    },

    async finishAsset(projectId, assetId, blob, patch = {}) {
      await ensure(projectId);
      if (!latest(projectId).assets.some((a) => a.id === assetId)) throw new Error('That asset no longer exists.');
      try {
        await storage.putBlob(projectId, assetId, blob);
      } catch (e) {
        throw isQuotaError(e) ? new StorageFullError(e) : e;
      }
      const p = cache.get(projectId);
      const cur = p?.assets.find((a) => a.id === assetId);
      if (!p || !cur) {
        await storage.deleteBlob(projectId, assetId).catch(() => undefined);
        throw new Error('That asset was deleted while it was being created.');
      }
      const others = p.assets.filter((a) => a.id !== assetId).map((a) => a.name);
      const name = patch.name && patch.name !== cur.name ? uniqueName(assetNameFrom(patch.name), others) : cur.name;
      const mime = patch.mime || blob.type || cur.mime;
      const next: AssetMeta = {
        ...cur,
        ...patch,
        id: cur.id,
        createdAt: cur.createdAt,
        name,
        mime,
        kind: patch.kind ?? cur.kind ?? kindFromMime(mime),
        size: blob.size,
        status: 'ready',
        error: undefined,
      };
      commit(projectId, { ...p, assets: p.assets.map((a) => (a.id === assetId ? next : a)) });
      opts.onAssetChanged?.(projectId, assetId);
      await persist(projectId);
      return next;
    },

    async failAsset(projectId, assetId, error) {
      await ensure(projectId);
      const p = latest(projectId);
      if (!p.assets.some((a) => a.id === assetId)) return;
      const message = redactSecrets(String(error || 'Generation failed.')).slice(0, 400);
      commit(projectId, { ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, status: 'failed', error: message } : a)) });
      return persist(projectId);
    },

    getAssetBlob: (projectId, assetId) => storage.getBlob(projectId, assetId),

    async getAssetBlobByName(projectId, name) {
      await ensure(projectId);
      const assets = latest(projectId).assets;
      const wanted = String(name ?? '').replace(/^\.\//, '');
      const asset =
        assets.find((a) => a.name === wanted) ?? assets.find((a) => a.name.toLowerCase() === wanted.toLowerCase());
      if (!asset || asset.status !== 'ready') return undefined;
      return storage.getBlob(projectId, asset.id);
    },

    async removeAsset(projectId, assetId) {
      await ensure(projectId);
      const p = latest(projectId);
      if (!p.assets.some((a) => a.id === assetId)) return;
      commit(projectId, { ...p, assets: p.assets.filter((a) => a.id !== assetId) });
      opts.onAssetChanged?.(projectId, assetId);
      await persist(projectId);
      await storage.deleteBlob(projectId, assetId).catch(() => undefined);
    },

    async renameAsset(projectId, assetId, name, renameOpts = {}) {
      await ensure(projectId);
      const p = latest(projectId);
      const cur = p.assets.find((a) => a.id === assetId);
      if (!cur) throw new Error('That asset no longer exists.');
      const [, keepExt] = splitExt(cur.name);
      const [wantedStem] = splitExt(sanitizeAssetName(name, ''));
      if (!wantedStem) throw new PathError('Enter a name for the asset.');
      const others = p.assets.filter((a) => a.id !== assetId).map((a) => a.name);
      const finalName = uniqueName(`${wantedStem}${keepExt}`, others);
      if (finalName === cur.name) return { asset: cur, updatedFiles: [] };
      const asset: AssetMeta = { ...cur, name: finalName };
      const changedFiles = renameOpts.updateReferences ? replaceAssetReferences(p.files, cur.name, finalName, now()) : {};
      commit(projectId, {
        ...p,
        assets: p.assets.map((a) => (a.id === assetId ? asset : a)),
        files: Object.keys(changedFiles).length ? { ...p.files, ...changedFiles } : p.files,
      });
      await persist(projectId);
      return { asset, updatedFiles: Object.keys(changedFiles) };
    },

    async snapshot(projectId, label, runId) {
      await ensure(projectId);
      const p = latest(projectId);
      const version: ProjectVersion = {
        id: newId(),
        createdAt: now(),
        label: String(label ?? '').trim().slice(0, 80) || 'Snapshot',
        ...(runId ? { runId } : {}),
        // File records are immutable (copy-on-write), so the version can share them.
        files: { ...p.files },
      };
      commit(projectId, { ...p, versions: [...p.versions, version].slice(-LIMITS.versions) }, false);
      await persist(projectId);
      return version;
    },

    async restore(projectId, versionId) {
      await ensure(projectId);
      const p = latest(projectId);
      const target = p.versions.find((v) => v.id === versionId);
      if (!target) throw new Error('That version is no longer available.');
      if (sameFiles(target.files, p.files)) return;
      let versions = p.versions;
      const newest = versions.at(-1);
      if (!newest || !sameFiles(newest.files, p.files)) {
        versions = [...versions, { id: newId(), createdAt: now(), label: 'Before restore', files: { ...p.files } }];
      }
      const t = now();
      const files: Record<string, ProjectFile> = {};
      for (const [path, file] of Object.entries(target.files)) {
        files[path] = p.files[path]?.content === file.content ? p.files[path] : { ...file, path, updatedAt: t };
      }
      commit(projectId, { ...p, files, versions: versions.slice(-LIMITS.versions) });
      return persist(projectId);
    },

    async setThumbnail(projectId, dataUrl) {
      if (typeof dataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > MAX_THUMBNAIL_CHARS) {
        throw new Error('Thumbnails must be small JPEG/PNG/WebP data URLs.');
      }
      await ensure(projectId);
      const p = latest(projectId);
      if (p.thumbnail === dataUrl) return;
      commit(projectId, { ...p, thumbnail: dataUrl }, false);
      return persist(projectId);
    },

    async setRating(projectId, rating) {
      await ensure(projectId);
      const p = latest(projectId);
      if (p.rating === rating) return;
      const next = { ...p };
      if (rating === undefined) delete next.rating;
      else next.rating = rating;
      commit(projectId, next, false);
      return persist(projectId);
    },

    saveRun(run) {
      if (disposed || deleted.has(run.projectId)) return Promise.resolve();
      const queued = runPasses.get(run.id);
      if (queued) {
        // A pass is already waiting: it will write this newer snapshot.
        queued.latest = run;
        return runChains.get(run.id) ?? Promise.resolve();
      }
      const pass = { latest: run };
      runPasses.set(run.id, pass);
      const prev = runChains.get(run.id) ?? Promise.resolve();
      const task = async () => {
        runPasses.delete(run.id);
        if (disposed || deleted.has(pass.latest.projectId)) return;
        try {
          await storage.putRun(pass.latest);
        } catch (e) {
          reportPersistError(e);
        }
      };
      const link = prev.then(task, task);
      runChains.set(run.id, link);
      void link.finally(() => {
        if (runChains.get(run.id) === link) runChains.delete(run.id);
      });
      return link;
    },

    flush,

    retain(projectId) {
      retained.set(projectId, (retained.get(projectId) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const n = (retained.get(projectId) ?? 1) - 1;
        if (n <= 0) retained.delete(projectId);
        else retained.set(projectId, n);
      };
    },

    hasPendingWrites: () => dirty.size > 0 || timers.size > 0 || chains.size > 0 || runChains.size > 0,

    dispose() {
      disposed = true;
      for (const { timer } of timers.values()) clearTimeout(timer);
      timers.clear();
      dirty.clear();
      runPasses.clear();
      for (const list of waiters.values()) for (const resolve of list) resolve();
      waiters.clear();
      unsubscribeSync?.();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      for (const timer of refreshTimers.values()) clearTimeout(timer);
      refreshTimers.clear();
      if (listTimer) clearTimeout(listTimer);
      listTimer = null;
    },
  };

  return gateway;
}
