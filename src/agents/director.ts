/**
 * Director: plans a multi-agent production with one structured call, then the plan is
 * normalized so the team can't trip over it — unique task ids, known roles, valid paths, every
 * file owned by exactly one task, index.html/main.js left to the integrator, dependencies that
 * exist and form no cycle, and no more tasks than the run's team size.
 */
import type { AgentImage, ClaudeConnection } from '../services';
import type { EffortLevel, PlanTask, RunPlan, TokenUsage } from '../types';
import { normalizePath } from './paths';
import { PLAN_SCHEMA } from './prompts/director';
import { WORKER_ROLES, type WorkerRole } from './prompts/roles';
import { parseLooseJson, truncate, uniq, withTimeout } from './util';

export const INTEGRATOR_FILES = ['index.html', 'main.js'];

export interface PlanRequest {
  connection: ClaudeConnection;
  model: string;
  effort?: EffortLevel;
  system: string;
  prompt: string;
  /** Reference images the user attached (when the model can see them). */
  images?: AgentImage[];
  maxTasks: number;
  signal: AbortSignal;
  onUsage?(model: string, usage: TokenUsage): void;
  onTextDelta?(text: string): void;
  timeoutMs?: number;
}

/**
 * Output room for the plan: adaptive thinking (at the lead's effort, up to xhigh) counts toward the
 * cap, and the plan itself carries every task's instructions.
 */
export const PLAN_MAX_TOKENS = 32_000;
/** Thinking at high effort plus a long plan can take minutes; the director's card streams it. */
export const PLAN_TIMEOUT_MS = 360_000;

/**
 * The plan, or null when the answer was unusable (the caller falls back to a single builder).
 * Throws when the answer was cut off before the plan was complete.
 */
export async function planRun(req: PlanRequest): Promise<RunPlan | null> {
  const res = await withTimeout(req.timeoutMs ?? PLAN_TIMEOUT_MS, req.signal, (signal) =>
    req.connection.complete({
      model: req.model,
      effort: req.effort,
      system: req.system,
      prompt: req.images?.length ? [{ role: 'user', content: [{ type: 'text', text: req.prompt }, ...req.images.map((i) => ({ type: 'image' as const, ...i }))] }] : req.prompt,
      jsonSchema: PLAN_SCHEMA,
      thinking: true,
      maxTokens: PLAN_MAX_TOKENS,
      signal,
      onTextDelta: req.onTextDelta,
    }),
  );
  req.onUsage?.(res.modelUsed || req.model, res.usage);
  const raw = res.json ?? parseLooseJson(res.text);
  // A cut-off answer never becomes a (partial) plan.
  if (res.stopReason === 'max_tokens' && raw === undefined) throw new Error('the plan was cut off before it was complete');
  return normalizePlan(raw, { maxTasks: req.maxTasks });
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? truncate(v.trim(), max) : '';
}

/** Make a raw plan safe to execute. null when no usable task remains. */
export function normalizePlan(raw: unknown, opts: { maxTasks: number }): RunPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawTasks = Array.isArray(r.tasks) ? r.tasks : [];

  // 1. Tasks with unique ids, known roles and usable text.
  const idMap = new Map<string, string>();
  let tasks: PlanTask[] = [];
  for (const [i, t] of rawTasks.entries()) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    const instructions = str(o.instructions, 12_000);
    const title = str(o.title, 80) || truncate(instructions.split('\n')[0] ?? '', 60);
    if (!instructions && !title) continue;
    let id = str(o.id, 24).replace(/[^A-Za-z0-9_-]/g, '') || `t${i + 1}`;
    while (tasks.some((x) => x.id === id)) id = `${id}x`;
    if (typeof o.id === 'string' && !idMap.has(o.id.trim())) idMap.set(o.id.trim(), id);
    const role = (WORKER_ROLES as readonly string[]).includes(String(o.role)) ? (o.role as WorkerRole) : 'visual';
    const files = (Array.isArray(o.files) ? o.files : []).map((f) => normalizePath(f)).flatMap((p) => (p.ok ? [p.path] : []));
    const dependsOn = (Array.isArray(o.dependsOn) ? o.dependsOn : []).filter((d): d is string => typeof d === 'string').map((d) => d.trim());
    tasks.push({ id, role, title: title || `Task ${i + 1}`, instructions: instructions || title, files: uniq(files), dependsOn });
  }
  if (!tasks.length) return null;

  // 2. Dependencies: remap ids, drop unknown and self references.
  const ids = new Set(tasks.map((t) => t.id));
  tasks = tasks.map((t) => ({ ...t, dependsOn: uniq(t.dependsOn.map((d) => idMap.get(d) ?? d).filter((d) => ids.has(d) && d !== t.id)) }));

  // 3. Team size: fold overflow tasks into kept ones (same role first, else the last kept task).
  const max = Math.max(1, Math.floor(opts.maxTasks));
  if (tasks.length > max) {
    const kept = tasks.slice(0, max).map((t) => ({ ...t, files: [...t.files], dependsOn: [...t.dependsOn] }));
    const mergedInto = new Map<string, string>();
    for (const extra of tasks.slice(max)) {
      const target = kept.find((k) => k.role === extra.role) ?? kept[kept.length - 1];
      target.instructions += `\n\nAlso (${extra.title}):\n${extra.instructions}`;
      target.files = uniq([...target.files, ...extra.files]);
      target.dependsOn = uniq([...target.dependsOn, ...extra.dependsOn]);
      mergedInto.set(extra.id, target.id);
    }
    const keptIds = new Set(kept.map((k) => k.id));
    tasks = kept.map((t) => ({ ...t, dependsOn: uniq(t.dependsOn.map((d) => mergedInto.get(d) ?? d).filter((d) => keptIds.has(d) && d !== t.id)) }));
  }

  // 4. Exclusive ownership; the integrator keeps index.html and main.js.
  const owner = new Map<string, string>();
  for (const t of tasks) {
    t.files = t.files.filter((f) => {
      if (INTEGRATOR_FILES.includes(f) || owner.has(f)) return false;
      owner.set(f, t.id);
      return true;
    });
  }

  // 5. Break dependency cycles (keep edges that point to tasks already ordered).
  tasks = breakCycles(tasks);

  return {
    title: str(r.title, 80) || 'Untitled production',
    summary: str(r.summary, 2_000),
    contract: str(r.contract, 24_000),
    tasks,
  };
}

/** Kahn's algorithm; edges that would close a cycle are dropped. */
function breakCycles(tasks: PlanTask[]): PlanTask[] {
  const done = new Set<string>();
  const result = new Map<string, PlanTask>();
  let remaining = tasks.slice();
  while (remaining.length) {
    const ready = remaining.filter((t) => t.dependsOn.every((d) => done.has(d)));
    if (ready.length) {
      for (const t of ready) {
        done.add(t.id);
        result.set(t.id, t);
      }
      remaining = remaining.filter((t) => !done.has(t.id));
      continue;
    }
    // Every remaining task waits on another remaining one: free the first in plan order.
    const [first, ...rest] = remaining;
    const freed = { ...first, dependsOn: first.dependsOn.filter((d) => done.has(d)) };
    done.add(freed.id);
    result.set(freed.id, freed);
    remaining = rest;
  }
  return tasks.map((t) => result.get(t.id) ?? t);
}
