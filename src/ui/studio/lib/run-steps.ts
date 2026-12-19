/** Run progress: maps RunState snapshots onto the user-facing step track (Routing → … → Done). */
import type { AgentRole, RunState, RunStatus } from '../../../types';

export type StepId = 'routing' | 'planning' | 'building' | 'testing' | 'fixing' | 'learning' | 'done';
export type StepState = 'done' | 'active' | 'pending' | 'skipped' | 'error';

export interface RunStep {
  id: StepId;
  label: string;
  state: StepState;
}

export const STEP_ORDER: readonly StepId[] = ['routing', 'planning', 'building', 'testing', 'fixing', 'learning', 'done'];

export const STEP_LABELS: Record<StepId, string> = {
  routing: 'Routing',
  planning: 'Planning',
  building: 'Building',
  testing: 'Testing',
  fixing: 'Fixing',
  learning: 'Learning',
  done: 'Done',
};

const STATUS_LABELS: Record<RunStatus, string> = {
  queued: 'Queued',
  routing: 'Routing',
  planning: 'Planning',
  building: 'Building',
  integrating: 'Integrating',
  testing: 'Testing',
  fixing: 'Fixing',
  learning: 'Learning',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
};

const BUILD_ROLES: ReadonlySet<AgentRole> = new Set(['builder', 'visual', 'audio', 'game', 'world', 'writer', 'media', 'integrator']);

export function isTerminalStatus(status: RunStatus): boolean {
  return status === 'done' || status === 'error' || status === 'cancelled';
}

export function isActiveRun(run: Pick<RunState, 'status'>): boolean {
  return !isTerminalStatus(run.status);
}

export function statusLabel(status: RunStatus): string {
  return STATUS_LABELS[status] ?? status;
}

export type StatusTone = 'accent' | 'success' | 'danger' | 'neutral';

export function statusTone(status: RunStatus): StatusTone {
  if (status === 'done') return 'success';
  if (status === 'error') return 'danger';
  if (status === 'cancelled') return 'neutral';
  return 'accent';
}

/** The step a live (non-terminal) status belongs to; null for queued/terminal failures. */
export function stepOfStatus(status: RunStatus): StepId | null {
  switch (status) {
    case 'routing':
      return 'routing';
    case 'planning':
      return 'planning';
    case 'building':
    case 'integrating':
      return 'building';
    case 'testing':
      return 'testing';
    case 'fixing':
      return 'fixing';
    case 'learning':
      return 'learning';
    case 'done':
      return 'done';
    default:
      return null;
  }
}

function hasPlanning(run: RunState): boolean {
  return !!run.plan || run.agents.some((a) => a.role === 'director');
}

function hasBuilding(run: RunState): boolean {
  return run.agents.some((a) => BUILD_ROLES.has(a.role));
}

function hasTesting(run: RunState): boolean {
  return !!run.qa || run.agents.some((a) => a.role === 'qa');
}

/** QA found problems (or an agent is explicitly fixing) — the fix loop ran. */
function hasFixing(run: RunState): boolean {
  const qa = run.qa;
  if (qa && (!qa.ok || qa.errors.length > 0 || (qa.review && !qa.review.pass))) return true;
  return run.agents.some((a) => /\bfix/i.test(a.title));
}

function hasLearning(run: RunState): boolean {
  return run.learnedShortcuts.length > 0 || run.agents.some((a) => a.role === 'librarian');
}

/** For failed/cancelled runs: the furthest step the snapshot shows evidence of. */
export function furthestStep(run: RunState): StepId {
  if (hasLearning(run)) return 'learning';
  if (hasTesting(run)) return run.agents.some((a) => /\bfix/i.test(a.title)) ? 'fixing' : 'testing';
  if (hasBuilding(run)) return 'building';
  if (hasPlanning(run)) return 'planning';
  return 'routing';
}

function wasSkipped(id: StepId, run: RunState): boolean {
  switch (id) {
    case 'planning':
      return !hasPlanning(run);
    case 'building':
      return !hasBuilding(run);
    case 'testing':
      return !hasTesting(run);
    case 'fixing':
      return !hasFixing(run);
    case 'learning':
      return !hasLearning(run);
    default:
      return false;
  }
}

/** The step track for a run snapshot. */
export function deriveSteps(run: RunState): RunStep[] {
  const make = (id: StepId, state: StepState): RunStep => ({ id, label: STEP_LABELS[id], state });
  if (run.status === 'queued') return STEP_ORDER.map((id) => make(id, 'pending'));

  if (run.status === 'error' || run.status === 'cancelled') {
    const failedAt = STEP_ORDER.indexOf(furthestStep(run));
    return STEP_ORDER.map((id, i) => {
      if (i < failedAt) return make(id, wasSkipped(id, run) ? 'skipped' : 'done');
      if (i === failedAt) return make(id, 'error');
      return make(id, 'pending');
    });
  }

  const current = stepOfStatus(run.status) ?? 'routing';
  const at = STEP_ORDER.indexOf(current);
  return STEP_ORDER.map((id, i) => {
    if (i < at) return make(id, wasSkipped(id, run) ? 'skipped' : 'done');
    if (i === at) return make(id, id === 'done' ? 'done' : 'active');
    return make(id, 'pending');
  });
}

/** Elapsed run time in ms (live while running). */
export function runElapsedMs(run: Pick<RunState, 'startedAt' | 'endedAt'>, now: number): number {
  return Math.max(0, (run.endedAt ?? now) - run.startedAt);
}

/** The latest non-terminal run, if any. */
export function latestActiveRun<T extends Pick<RunState, 'status' | 'startedAt'>>(runs: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const r of runs) if (isActiveRun(r) && (!best || r.startedAt >= best.startedAt)) best = r;
  return best;
}

/** Statuses during which agents are writing project files (editing is paused). */
export function isWritingStatus(status: RunStatus): boolean {
  return status === 'planning' || status === 'building' || status === 'integrating' || status === 'fixing' || status === 'testing';
}
