/** Human labels for runs (activity pill, project cards). */
import type { Route } from '../../app/state';
import type { ID, RunState, RunStatus } from '../../types';

const PHASE: Record<RunStatus, string> = {
  queued: 'Starting…',
  routing: 'Planning…',
  planning: 'Planning…',
  building: 'Building…',
  integrating: 'Assembling…',
  testing: 'Testing…',
  fixing: 'Fixing…',
  learning: 'Learning…',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
};

export function runPhaseLabel(status: RunStatus): string {
  return PHASE[status] ?? 'Working…';
}

/** Agents currently working (falls back to the planned agent count before any has started). */
export function workingAgentCount(run: RunState): number {
  const running = run.agents.filter((a) => a.status === 'running').length;
  if (running > 0) return running;
  return run.decision?.agents ?? 0;
}

/** "Building… 2 agents" */
export function runPillLabel(run: RunState): string {
  const n = workingAgentCount(run);
  const phase = runPhaseLabel(run.status);
  return n > 1 ? `${phase} ${n} agents` : n === 1 ? `${phase} 1 agent` : phase;
}

/** Active runs worth surfacing: not the project whose studio is open, newest first. */
export function runsOutsideStudio(active: RunState[], r: Route): RunState[] {
  const here: ID | undefined = r.name === 'studio' ? r.projectId : undefined;
  return active.filter((run) => run.projectId !== here).sort((a, b) => b.startedAt - a.startedAt);
}

/** Project ids that have a run in flight. */
export function busyProjectIds(active: RunState[]): Set<ID> {
  return new Set(active.map((r) => r.projectId));
}
