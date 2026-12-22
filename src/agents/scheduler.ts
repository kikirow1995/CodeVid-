/**
 * Runs plan tasks in parallel: a task starts when every task it depends on has finished (failed
 * dependencies still release their dependents, whose reports say so), at most `maxParallel` at a
 * time. Cancellation stops new starts and waits for running tasks to wind down.
 */
import type { PlanTask } from '../types';
import { CancelledError } from './util';

export interface ScheduleOptions<T> {
  maxParallel: number;
  signal: AbortSignal;
  /** Runs one task; `finished` holds the results of every task completed so far. */
  run(task: PlanTask, finished: ReadonlyMap<string, T>): Promise<T>;
  /**
   * Result for a task whose run threw while the run goes on. Not called once the run is stopped:
   * a stopped task has no result, and runTasks throws CancelledError when the rest wound down.
   */
  onError(task: PlanTask, error: unknown): T;
}

export async function runTasks<T>(tasks: PlanTask[], opts: ScheduleOptions<T>): Promise<Map<string, T>> {
  const finished = new Map<string, T>();
  const ids = new Set(tasks.map((t) => t.id));
  const pending = tasks.slice();
  const running = new Map<string, Promise<void>>();
  const limit = Math.max(1, Math.floor(opts.maxParallel) || 1);

  const forced = new Set<string>();
  const ready = (t: PlanTask) => forced.has(t.id) || t.dependsOn.every((d) => !ids.has(d) || finished.has(d));

  while (pending.length || running.size) {
    if (!opts.signal.aborted) {
      for (let i = 0; i < pending.length && running.size < limit; ) {
        const task = pending[i];
        if (!ready(task)) {
          i++;
          continue;
        }
        pending.splice(i, 1);
        const p = (async () => {
          let result: T;
          try {
            result = await opts.run(task, finished);
          } catch (e) {
            // Stopping the run is not a task failure (its agent already shows it was stopped).
            if (opts.signal.aborted) return;
            result = opts.onError(task, e);
          }
          finished.set(task.id, result);
        })().finally(() => running.delete(task.id));
        running.set(task.id, p);
      }
    }
    if (!running.size) {
      if (opts.signal.aborted) break;
      // Nothing runnable and nothing running: a dependency can never finish (shouldn't happen
      // after normalizePlan); run the rest without waiting.
      if (pending.length) {
        for (const t of pending) forced.add(t.id);
        continue;
      }
      break;
    }
    await Promise.race(running.values());
  }
  if (opts.signal.aborted) throw new CancelledError();
  return finished;
}
