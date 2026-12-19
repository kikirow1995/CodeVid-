/** History tab helpers: what changed between versions, run rows. */
import type { ProjectFile, ProjectVersion, RunState } from '../../../types';
import { formatCost, formatDuration } from '../../kit/format';
import { runElapsedMs } from './run-steps';

export interface FileChanges {
  added: string[];
  removed: string[];
  modified: string[];
}

export function diffFiles(prev: Record<string, ProjectFile> | undefined, next: Record<string, ProjectFile>): FileChanges {
  const out: FileChanges = { added: [], removed: [], modified: [] };
  const before = prev ?? {};
  for (const path of Object.keys(next)) {
    if (!(path in before)) out.added.push(path);
    else if (before[path].content !== next[path].content) out.modified.push(path);
  }
  for (const path of Object.keys(before)) if (!(path in next)) out.removed.push(path);
  out.added.sort();
  out.removed.sort();
  out.modified.sort();
  return out;
}

export function changeCount(c: FileChanges): number {
  return c.added.length + c.removed.length + c.modified.length;
}

export interface VersionRow {
  version: ProjectVersion;
  changes: FileChanges;
  /** Oldest version (no predecessor to compare with). */
  initial: boolean;
}

/** Versions newest first, each compared with its predecessor. */
export function versionRows(versions: readonly ProjectVersion[]): VersionRow[] {
  const sorted = [...versions].sort((a, b) => a.createdAt - b.createdAt);
  const rows = sorted.map((v, i) => ({ version: v, changes: diffFiles(sorted[i - 1]?.files, v.files), initial: i === 0 }));
  return rows.reverse();
}

/** "3 files changed", "Initial · 5 files", "No file changes". */
export function changeLabel(row: VersionRow): string {
  const fileCount = Object.keys(row.version.files).length;
  if (row.initial) return `First version · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`;
  const n = changeCount(row.changes);
  if (!n) return 'No file changes';
  return `${n} ${n === 1 ? 'file' : 'files'} changed`;
}

/** One line for a past run: its summary, else the prompt. */
export function runHeadline(run: Pick<RunState, 'summary' | 'request' | 'error'>): string {
  const src = run.summary?.trim() || run.request.prompt.trim() || run.error?.trim() || 'Run';
  const firstLine = src.split('\n').find((l) => l.trim()) ?? src;
  const clean = firstLine.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
  return clean.length > 120 ? `${clean.slice(0, 117)}…` : clean;
}

/** "2:14 · $0.42" */
export function runMetaLine(run: Pick<RunState, 'startedAt' | 'endedAt' | 'costUsd'>, now: number): string {
  const parts = [formatDuration(runElapsedMs(run, now) / 1000)];
  if (run.costUsd !== undefined) parts.push(formatCost(run.costUsd));
  return parts.join(' · ');
}
