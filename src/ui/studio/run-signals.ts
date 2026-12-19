/** Derived run signals for the open project, stable across the ~10/s stream of run snapshots. */
import { currentRuns } from '../../app/state';
import { stableComputed } from './lib/reactive';
import { isActiveRun, isWritingStatus, statusLabel } from './lib/run-steps';

/** Whether the open project has a run in flight, and whether it is writing files right now. */
export const runActivity = stableComputed(
  () => {
    const r = currentRuns.value.filter(isActiveRun).pop();
    return { active: !!r, writing: !!r && isWritingStatus(r.status), runId: r?.id ?? null };
  },
  (a, b) => a.active === b.active && a.writing === b.writing && a.runId === b.runId,
);

export interface RunBrief {
  id: string;
  status: string;
  startedAt: number;
  label: string;
  active: boolean;
  failed: boolean;
  done: boolean;
}

/** The latest run of the open project, reduced to what the chrome shows. */
export const latestRunBrief = stableComputed<RunBrief | null>(
  () => {
    const list = currentRuns.value;
    const r = list[list.length - 1];
    if (!r) return null;
    return { id: r.id, status: r.status, startedAt: r.startedAt, label: statusLabel(r.status), active: isActiveRun(r), failed: r.status === 'error', done: r.status === 'done' };
  },
  (a, b) => (!a && !b) || (!!a && !!b && a.id === b.id && a.status === b.status && a.startedAt === b.startedAt),
);
