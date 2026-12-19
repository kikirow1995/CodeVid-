/**
 * In-memory Storage with the same semantics as the IndexedDB backend (values are cloned on
 * the way in and out, limits are applied). Used when IndexedDB is unavailable — private mode,
 * the Claude artifact host — and in unit tests. Data lives only as long as the tab.
 */
import type { ID, Project, ProjectSummary, RunState, Settings, Shortcut } from '../types';
import { estimateUsage } from './device';
import { LIMITS, byUpdatedDesc, capProjectVersions, toSummary, trimRunForStorage } from './limits';
import { blobKey } from './schema';
import type { AppStorage } from './types';

function clone<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

export function createMemoryStorage(): AppStorage {
  let settings: Settings | undefined;
  const projects = new Map<ID, Project>();
  const summaries = new Map<ID, ProjectSummary>();
  const blobs = new Map<string, Blob>();
  const shortcuts = new Map<ID, Shortcut>();
  const runs = new Map<ID, RunState>();
  const kv = new Map<string, unknown>();

  const runsOf = (projectId: ID) =>
    [...runs.values()].filter((r) => r.projectId === projectId).sort((a, b) => a.startedAt - b.startedAt);

  return {
    kind: 'memory',
    persistent: false,

    async loadSettings() {
      return clone(settings);
    },
    async saveSettings(next) {
      settings = clone(next);
    },

    async listProjects() {
      return [...summaries.values()].map(clone).sort(byUpdatedDesc);
    },
    async getProject(id) {
      return clone(projects.get(id));
    },
    async putProject(project) {
      const stored = clone(capProjectVersions(project));
      projects.set(stored.id, stored);
      summaries.set(stored.id, toSummary(stored));
    },
    async deleteProject(id) {
      projects.delete(id);
      summaries.delete(id);
      const prefix = `${id}/`;
      for (const key of [...blobs.keys()]) if (key.startsWith(prefix)) blobs.delete(key);
      for (const run of runsOf(id)) runs.delete(run.id);
    },

    async getBlob(projectId, assetId) {
      return blobs.get(blobKey(projectId, assetId));
    },
    async putBlob(projectId, assetId, blob) {
      blobs.set(blobKey(projectId, assetId), blob);
    },
    async deleteBlob(projectId, assetId) {
      blobs.delete(blobKey(projectId, assetId));
    },

    async getAllShortcuts() {
      return [...shortcuts.values()].map(clone);
    },
    async putShortcut(s) {
      shortcuts.set(s.id, clone(s));
    },
    async deleteShortcut(id) {
      shortcuts.delete(id);
    },

    async getRuns(projectId) {
      return runsOf(projectId).map(clone);
    },
    async putRun(run) {
      runs.set(run.id, clone(trimRunForStorage(run)));
      const all = runsOf(run.projectId);
      for (const old of all.slice(0, Math.max(0, all.length - LIMITS.runsPerProject))) runs.delete(old.id);
    },

    async kvGet<T>(key: string) {
      return clone(kv.get(key)) as T | undefined;
    },
    async kvSet<T>(key: string, value: T) {
      if (value === undefined) kv.delete(key);
      else kv.set(key, clone(value));
    },

    async usage() {
      const device = await estimateUsage();
      return { used: device.used, quota: device.quota, persisted: false };
    },
    async requestPersistence() {
      return false;
    },

    async clearAll() {
      settings = undefined;
      projects.clear();
      summaries.clear();
      blobs.clear();
      shortcuts.clear();
      runs.clear();
      kv.clear();
    },
    close() {},
  };
}
