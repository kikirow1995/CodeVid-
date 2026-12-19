/**
 * Built-in shortcut installation, as a pure plan so it can be tested without storage.
 *
 * A manifest (Storage kv) remembers, per seed name, which seed version was installed and the
 * content hash it had. On every start:
 *   - missing and never installed        → install
 *   - missing but installed before       → the user deleted it: leave it gone
 *   - seed is newer and the stored copy still hashes to what was installed → upgrade (new version)
 *   - stored copy was edited (by the user or a learned update) → keep it, never overwrite
 *   - a user/AI shortcut owns the name   → skip the seed
 */
import type { Shortcut } from '../types';
import type { SeedShortcut } from './seeds/types';
import { builtinId, contentHash, isPlainRecord, pushHistory } from './util';

export const SEED_MANIFEST_KEY = 'shortcuts:seeds';

export interface SeedManifestEntry {
  seedVersion: number;
  /** contentHash of the seed as installed (what an unedited copy hashes to). */
  hash: string;
}

export interface SeedManifest {
  v: 1;
  entries: Record<string, SeedManifestEntry>;
}

export function readManifest(raw: unknown): SeedManifest {
  const manifest: SeedManifest = { v: 1, entries: {} };
  if (!isPlainRecord(raw) || !isPlainRecord(raw.entries)) return manifest;
  for (const [name, e] of Object.entries(raw.entries)) {
    if (isPlainRecord(e) && typeof e.seedVersion === 'number' && typeof e.hash === 'string') {
      manifest.entries[name] = { seedVersion: e.seedVersion, hash: e.hash };
    }
  }
  return manifest;
}

const BUILTIN_NOTE = /^Built-in\b/;

export function shortcutFromSeed(seed: SeedShortcut, now: number): Shortcut {
  const s: Shortcut = {
    id: builtinId(seed.name),
    name: seed.name,
    kind: seed.kind,
    title: seed.title,
    description: seed.description,
    whenToUse: seed.whenToUse,
    tags: [...seed.tags],
    content: seed.content,
    createdBy: 'builtin',
    status: 'active',
    version: 1,
    history: [{ version: 1, content: seed.content, updatedAt: now, note: `Built-in (seed v${seed.seedVersion})` }],
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: now,
    updatedAt: now,
  };
  if (seed.files) s.files = { ...seed.files };
  if (seed.example) s.example = seed.example;
  if (seed.params) s.params = seed.params;
  return s;
}

function upgraded(current: Shortcut, seed: SeedShortcut, now: number): Shortcut {
  const fresh = shortcutFromSeed(seed, now);
  const version = current.version + 1;
  const next: Shortcut = {
    ...current,
    title: fresh.title,
    description: fresh.description,
    whenToUse: fresh.whenToUse,
    tags: fresh.tags,
    content: fresh.content,
    files: fresh.files,
    example: fresh.example,
    params: fresh.params,
    version,
    history: pushHistory(current.history, { version, content: fresh.content, updatedAt: now, note: `Built-in update (seed v${seed.seedVersion})` }),
    updatedAt: now,
  };
  if (!next.files) delete next.files;
  if (!next.example) delete next.example;
  if (!next.params) delete next.params;
  return next;
}

export interface SeedPlan {
  /** Shortcuts to write (new installs and upgrades). */
  put: Shortcut[];
  manifest: SeedManifest;
  manifestChanged: boolean;
  installed: string[];
  upgraded: string[];
  /** Edited by the user/AI: left alone. */
  kept: string[];
  /** Deleted by the user, or the name belongs to a user/AI shortcut. */
  skipped: string[];
}

export function planSeeding(seeds: readonly SeedShortcut[], existing: readonly Shortcut[], manifestIn: SeedManifest | undefined, now: number): SeedPlan {
  const manifest: SeedManifest = { v: 1, entries: { ...(manifestIn?.entries || {}) } };
  const plan: SeedPlan = { put: [], manifest, manifestChanged: false, installed: [], upgraded: [], kept: [], skipped: [] };
  const byId = new Map(existing.map((s) => [s.id, s]));
  const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s]));
  const record = (name: string, entry: SeedManifestEntry) => {
    const prev = manifest.entries[name];
    if (!prev || prev.seedVersion !== entry.seedVersion || prev.hash !== entry.hash) {
      manifest.entries[name] = entry;
      plan.manifestChanged = true;
    }
  };

  for (const seed of seeds) {
    const seedHash = contentHash(seed);
    const entry = manifest.entries[seed.name];
    const current = byId.get(builtinId(seed.name)) || byName.get(seed.name.toLowerCase());

    if (!current) {
      if (entry) {
        plan.skipped.push(seed.name);
        continue;
      }
      plan.put.push(shortcutFromSeed(seed, now));
      plan.installed.push(seed.name);
      record(seed.name, { seedVersion: seed.seedVersion, hash: seedHash });
      continue;
    }
    if (current.createdBy !== 'builtin') {
      plan.skipped.push(seed.name);
      continue;
    }
    const currentHash = contentHash(current);
    if (entry) {
      if (entry.seedVersion >= seed.seedVersion) continue;
      if (currentHash === entry.hash || currentHash === seedHash) {
        if (currentHash !== seedHash) {
          plan.put.push(upgraded(current, seed, now));
          plan.upgraded.push(seed.name);
        }
        record(seed.name, { seedVersion: seed.seedVersion, hash: seedHash });
      } else {
        plan.kept.push(seed.name);
      }
      continue;
    }
    // No manifest entry (first run of the manifest, or kv was cleared).
    if (currentHash === seedHash) {
      record(seed.name, { seedVersion: seed.seedVersion, hash: seedHash });
      continue;
    }
    const lastNote = current.history?.[current.history.length - 1]?.note || '';
    if (BUILTIN_NOTE.test(lastNote)) {
      plan.put.push(upgraded(current, seed, now));
      plan.upgraded.push(seed.name);
    } else {
      plan.kept.push(seed.name);
    }
    // Either way this seed version has now been considered; an edited copy keeps differing from seedHash.
    record(seed.name, { seedVersion: seed.seedVersion, hash: seedHash });
  }
  return plan;
}

/** True when a stored built-in is exactly what its seed installed (not worth exporting). */
export function isPristineBuiltin(s: Shortcut, manifest: SeedManifest): boolean {
  if (s.createdBy !== 'builtin') return false;
  const entry = manifest.entries[s.name];
  if (entry) return contentHash(s) === entry.hash;
  const lastNote = s.history?.[s.history.length - 1]?.note || '';
  return BUILTIN_NOTE.test(lastNote);
}
