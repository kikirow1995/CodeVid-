/** Handles of work in flight (runs, exports, media generations) so it can be cancelled. */
import type { RunHandle } from '../services';
import type { ID, RunState } from '../types';

const runHandles = new Map<ID, { handle: RunHandle; projectId: ID }>();
const exportControllers = new Map<ID, { projectId: ID; controller: AbortController }>();
const mediaControllers = new Map<ID, { projectId: ID; controller: AbortController }>();

export const INTERRUPTED_RUN_ERROR = 'Interrupted: the app was closed before this run finished.';

export function registerRun(handle: RunHandle, projectId: ID): void {
  runHandles.set(handle.id, { handle, projectId });
}
export function unregisterRun(runId: ID): void {
  runHandles.delete(runId);
}
export function getRunHandle(runId: ID): RunHandle | undefined {
  return runHandles.get(runId)?.handle;
}
export function isLiveRun(runId: ID): boolean {
  return runHandles.has(runId);
}
/** Id of a run in flight on this project, if any. */
export function liveRunOn(projectId: ID): ID | undefined {
  for (const [id, entry] of runHandles) if (entry.projectId === projectId) return id;
  return undefined;
}

export function registerExport(jobId: ID, projectId: ID, controller: AbortController): void {
  exportControllers.set(jobId, { projectId, controller });
}
export function unregisterExport(jobId: ID): void {
  exportControllers.delete(jobId);
}
export function abortExport(jobId: ID): boolean {
  const entry = exportControllers.get(jobId);
  entry?.controller.abort();
  return !!entry;
}

export function registerMedia(assetId: ID, projectId: ID, controller: AbortController): void {
  mediaControllers.set(assetId, { projectId, controller });
}
export function unregisterMedia(assetId: ID): void {
  mediaControllers.delete(assetId);
}
export function cancelMediaFor(assetId: ID): void {
  mediaControllers.get(assetId)?.controller.abort();
}

/** Stop everything running for a project (before deleting it). */
export function cancelProjectWork(projectId: ID): void {
  for (const { handle, projectId: p } of runHandles.values()) if (p === projectId) safeCancel(handle);
  for (const { controller, projectId: p } of exportControllers.values()) if (p === projectId) controller.abort();
  for (const { controller, projectId: p } of mediaControllers.values()) if (p === projectId) controller.abort();
}

/** Stop everything (reset). */
export function cancelAllWork(): void {
  for (const { handle } of runHandles.values()) safeCancel(handle);
  for (const { controller } of exportControllers.values()) controller.abort();
  for (const { controller } of mediaControllers.values()) controller.abort();
}

function safeCancel(handle: RunHandle): void {
  try {
    handle.cancel();
  } catch {
    // Already finished.
  }
}

/** A stored run that was still in progress when the app closed. */
export function markInterrupted(run: RunState): RunState {
  return { ...run, status: 'error', error: run.error ?? INTERRUPTED_RUN_ERROR, pendingMedia: 0, endedAt: run.endedAt ?? Date.now() };
}
