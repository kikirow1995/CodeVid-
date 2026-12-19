/**
 * Library export/import file format:
 *   { "format": "codevid-shortcuts", "version": 1, "exportedAt": <ms>, "shortcuts": [Shortcut…] }
 * Imports also accept a bare array of shortcuts/drafts. Everything is re-validated on import.
 */
import type { Shortcut } from '../types';
import type { ShortcutDraft } from '../services';
import { normalizeDraft } from './validate';
import { isPlainRecord, MAX_HISTORY } from './util';

export const EXPORT_FORMAT = 'codevid-shortcuts';
export const EXPORT_VERSION = 1;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_ITEMS = 2000;

export function serializeLibrary(shortcuts: readonly Shortcut[], now: number): string {
  const sorted = [...shortcuts].sort((a, b) => a.name.localeCompare(b.name));
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now, shortcuts: sorted }, null, 2);
}

export interface ImportedMeta {
  id?: string;
  createdBy: Shortcut['createdBy'];
  status: Shortcut['status'];
  version: number;
  history?: Shortcut['history'];
  stats: Shortcut['stats'];
  createdAt?: number;
  updatedAt?: number;
  sourceProjectId?: string;
  sourceRunId?: string;
}

export interface ImportedItem {
  draft: ShortcutDraft;
  meta: ImportedMeta;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const shortId = (v: unknown) => (typeof v === 'string' && /^[\w:.-]{1,80}$/.test(v) ? v : undefined);

function readMeta(raw: Record<string, unknown>): ImportedMeta {
  const createdBy = raw.createdBy === 'builtin' || raw.createdBy === 'ai' || raw.createdBy === 'user' ? raw.createdBy : 'user';
  const status = raw.status === 'pending' || raw.status === 'archived' ? raw.status : 'active';
  const stats = isPlainRecord(raw.stats) ? raw.stats : {};
  const meta: ImportedMeta = {
    id: shortId(raw.id),
    createdBy,
    status,
    version: Math.max(1, count(raw.version) || 1),
    stats: { uses: count(stats.uses), wins: count(stats.wins), losses: count(stats.losses) },
    createdAt: time(raw.createdAt),
    updatedAt: time(raw.updatedAt),
    sourceProjectId: shortId(raw.sourceProjectId),
    sourceRunId: shortId(raw.sourceRunId),
  };
  const last = time(stats.lastUsedAt);
  if (last) meta.stats.lastUsedAt = last;
  if (Array.isArray(raw.history)) {
    const history = raw.history
      .filter(isPlainRecord)
      .filter((h) => typeof h.content === 'string' && (h.content as string).length <= 64 * 1024)
      .map((h) => {
        const entry: NonNullable<Shortcut['history']>[number] = {
          version: Math.max(1, count(h.version) || 1),
          content: h.content as string,
          updatedAt: time(h.updatedAt) || Date.now(),
        };
        if (typeof h.note === 'string' && h.note.trim()) entry.note = h.note.trim().slice(0, 300);
        return entry;
      })
      .slice(-MAX_HISTORY);
    if (history.length) meta.history = history;
  }
  return meta;
}

/** Parse an export file. Throws an Error with a readable message when it is not one. */
export function parseLibrary(json: string): ImportedItem[] {
  if (typeof json !== 'string' || !json.trim()) throw new Error('The file is empty.');
  if (json.length > MAX_IMPORT_BYTES) throw new Error('The file is too large to be a shortcut library (max 25 MB).');
  let data: unknown;
  try {
    data = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('This file is not valid JSON. Choose a .json file exported from the Shortcuts library.');
  }
  let list: unknown[] | null = null;
  if (Array.isArray(data)) list = data;
  else if (isPlainRecord(data) && Array.isArray(data.shortcuts)) {
    if (typeof data.format === 'string' && data.format !== EXPORT_FORMAT) throw new Error(`This is a "${data.format.slice(0, 40)}" file, not a shortcut library.`);
    list = data.shortcuts;
  } else if (isPlainRecord(data) && typeof data.name === 'string' && typeof data.kind === 'string') list = [data];
  if (!list) throw new Error('No shortcuts found in this file. Choose a file exported from the Shortcuts library.');
  if (list.length > MAX_IMPORT_ITEMS) throw new Error(`Too many shortcuts in one file (max ${MAX_IMPORT_ITEMS}).`);
  return list.filter(isPlainRecord).map((raw) => ({ draft: normalizeDraft(raw), meta: readMeta(raw) }));
}
