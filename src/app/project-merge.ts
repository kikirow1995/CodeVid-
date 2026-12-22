/**
 * Three-way merge of one project changed in two windows (tabs, the installed app and a browser
 * tab) that share the device's database.
 *
 *   base   — the copy this window last read from or wrote to storage
 *   local  — this window's current copy (base plus its unsaved changes)
 *   remote — the copy another window has saved since
 *
 * Project data is copy-on-write, so "changed here" is a reference check against `base`: an entry
 * this window did not touch is still the base's own object.
 * - files, messages, versions (by path / id): this window's change wins (an edit, an addition or
 *   a deletion); every other entry comes from the remote copy, with its additions and deletions.
 * - assets (by id): the same, except that a deletion in the other window wins over a change here,
 *   because that window also deleted the asset's bytes.
 * - every other field: this window's value when it changed it, otherwise the remote one.
 */
import type { ID, Project } from '../types';

export interface MergeLimits {
  messages: number;
  versions: number;
}

const COLLECTIONS = new Set(['files', 'assets', 'messages', 'versions', 'updatedAt']);

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function mergeRecords<T>(base: Record<string, T>, local: Record<string, T>, remote: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const mine = own(local, key);
    const value = mine !== own(base, key) ? mine : own(remote, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function mergeLists<T extends { id: ID; createdAt?: number }>(
  base: readonly T[],
  local: readonly T[],
  remote: readonly T[],
  opts: { remoteDeleteWins?: boolean; byTime?: boolean } = {},
): T[] {
  const baseById = new Map(base.map((x) => [x.id, x]));
  const localById = new Map(local.map((x) => [x.id, x]));
  const out: T[] = [];
  const inRemote = new Set<ID>();
  for (const theirs of remote) {
    inRemote.add(theirs.id);
    const mine = localById.get(theirs.id);
    const value = mine !== baseById.get(theirs.id) ? mine : theirs;
    if (value) out.push(value);
  }
  for (const mine of local) {
    if (inRemote.has(mine.id)) continue;
    const was = baseById.get(mine.id);
    // Missing remotely: added here (keep), or deleted there (keep only a change made here).
    if (!was || (mine !== was && !opts.remoteDeleteWins)) out.push(mine);
  }
  // Stable: entries created at the same time keep their order.
  return opts.byTime ? out.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)) : out;
}

export function mergeProject(base: Project, local: Project, remote: Project, limits: MergeLimits): Project {
  if (local === base) return remote;
  const merged: Record<string, unknown> = { ...remote };
  const mine = local as unknown as Record<string, unknown>;
  const was = base as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (COLLECTIONS.has(key) || mine[key] === was[key]) continue;
    if (mine[key] === undefined) delete merged[key];
    else merged[key] = mine[key];
  }
  const out = merged as unknown as Project;
  out.files = mergeRecords(base.files, local.files, remote.files);
  out.assets = mergeLists(base.assets, local.assets, remote.assets, { remoteDeleteWins: true });
  out.messages = mergeLists(base.messages, local.messages, remote.messages, { byTime: true }).slice(-limits.messages);
  out.versions = mergeLists(base.versions, local.versions, remote.versions, { byTime: true }).slice(-limits.versions);
  out.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  return out;
}
