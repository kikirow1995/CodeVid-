/**
 * The build phase. One agent: the builder does everything. A team: the director plans, workers
 * build their own files in parallel (respecting dependencies), and the integrator wires the parts
 * into one piece. The builder or integrator becomes the run's lead agent for QA fix rounds.
 */
import type { PlanTask, RunPlan } from '../types';
import { planRun } from './director';
import { directorSystem } from './prompts/director';
import { ROLE_TITLES, type WorkerRole } from './prompts/roles';
import { builderTurn, directorTurn, integratorTurn, workerTurn } from './prompts/turns';
import { attachmentImages, type JobResult, type RunContext, renderTurn, runJob, systemFor, toolEnvFor, toolsFor } from './run-context';
import { runTasks } from './scheduler';
import { scrubSecrets } from './secrets';
import { AgentTracker } from './tracker';
import { CancelledError, RunFailure, friendlyError, isCancelled, truncate } from './util';

const BUILDER_TURNS = 40;
const TEAM_TURNS = 25;

export async function buildProject(rc: RunContext): Promise<void> {
  if (rc.decision.agents > 1) await buildTeam(rc);
  else await buildSingle(rc);
}

function tracker(rc: RunContext, init: ConstructorParameters<typeof AgentTracker>[1]): AgentTracker {
  return new AgentTracker(rc.store, init, { showThinking: rc.settings.ui.showThinking });
}

/** The lead's session ended badly: fatal when nothing was built, otherwise QA takes a look. */
function checkLead(rc: RunContext, who: string, res: JobResult): void {
  if (res.ok) return;
  const why = res.error ?? 'it stopped unexpectedly';
  if (rc.changedFiles.size === 0) throw new RunFailure(why);
  rc.log('warn', `The ${who} stopped early (${truncate(why, 200)}). Checking what was built so far.`);
}

export async function buildSingle(rc: RunContext): Promise<void> {
  const { decision } = rc;
  rc.store.setStatus('building');
  const t = tracker(rc, { role: 'builder', title: ROLE_TITLES.builder, model: decision.leadModel, effort: decision.leadEffort });
  const system = systemFor(rc, 'builder');
  const env = toolEnvFor(rc, 'builder', decision.leadModel, null);
  const tools = toolsFor(rc, env, 'builder');
  const res = await runJob(rc, {
    tracker: t,
    role: 'builder',
    model: decision.leadModel,
    effort: decision.leadEffort,
    system,
    env,
    tools,
    maxTurns: BUILDER_TURNS,
    turn: (context) => builderTurn(rc.brief, context, rc.protocol),
    images: attachmentImages(rc, decision.leadModel),
    expectWork: true,
  });
  rc.lead = { role: 'builder', tracker: t, model: decision.leadModel, effort: decision.leadEffort, system, env, tools, transcript: res.transcript, note: res.text };
  checkLead(rc, 'builder', res);
}

/** Readable plan for the director's card in the feed. */
export function describePlan(plan: RunPlan): string {
  const tasks = plan.tasks.map((t) => `• ${ROLE_TITLES[t.role]}: ${t.title}${t.files.length ? ` (${t.files.join(', ')})` : ''}${t.dependsOn.length ? ` — after ${t.dependsOn.join(', ')}` : ''}`);
  return [plan.title, plan.summary, tasks.join('\n'), '• Integrator: index.html, main.js and the final wiring'].filter(Boolean).join('\n\n');
}

async function makePlan(rc: RunContext): Promise<RunPlan | null> {
  const { decision } = rc;
  rc.store.setStatus('planning');
  const director = tracker(rc, { role: 'director', title: ROLE_TITLES.director, model: decision.leadModel, effort: decision.leadEffort });
  director.start();
  const system = directorSystem(decision.kind, rc.reference);
  try {
    const text = renderTurn(rc, { system, turn: (context) => directorTurn(rc.brief, context, decision.agents) });
    const plan = await planRun({
      connection: rc.connection,
      model: decision.leadModel,
      effort: decision.leadEffort,
      system,
      prompt: text,
      images: attachmentImages(rc, decision.leadModel),
      maxTasks: decision.agents,
      signal: rc.signal,
      onUsage: (model, usage) => rc.store.addCallUsage(model, usage, director.id),
    });
    if (!plan) {
      director.setStatus('error', 'The plan was not usable.');
      rc.log('warn', 'The director’s plan was not usable, so one agent builds the piece instead.');
      return null;
    }
    director.setText(describePlan(plan));
    director.setStatus('done');
    return plan;
  } catch (e) {
    if (isCancelled(e, rc.signal)) {
      director.setStatus('cancelled');
      throw new CancelledError();
    }
    const why = scrubSecrets(friendlyError(e), rc.secrets());
    director.setStatus('error', why);
    rc.log('warn', `Planning failed (${truncate(why, 200)}), so one agent builds the piece instead.`);
    return null;
  }
}

interface TaskOutcome {
  task: PlanTask;
  report: string;
  status: 'done' | 'error';
}

export async function buildTeam(rc: RunContext): Promise<void> {
  const plan = await makePlan(rc);
  if (!plan) {
    await buildSingle(rc);
    return;
  }
  const { decision } = rc;
  rc.plan = plan;
  rc.store.patch({ plan });
  rc.log('info', `Plan “${plan.title}”: ${plan.tasks.length} task${plan.tasks.length === 1 ? '' : 's'} for the team, then integration.`);

  // ── workers, in parallel where dependencies allow
  rc.store.setStatus('building');
  const trackers = new Map(
    plan.tasks.map((task) => [task.id, tracker(rc, { role: task.role, title: `${ROLE_TITLES[task.role]} · ${truncate(task.title, 40)}`, model: decision.workerModel, effort: decision.workerEffort })]),
  );
  const outcomes = await runTasks<TaskOutcome>(plan.tasks, {
    maxParallel: Math.max(1, rc.caps.maxParallel),
    signal: rc.signal,
    run: async (task, finished) => {
      const t = trackers.get(task.id) as AgentTracker;
      const role = task.role as WorkerRole;
      const system = systemFor(rc, role);
      const env = toolEnvFor(rc, role, decision.workerModel, new Set(task.files));
      const before = task.dependsOn.map((id) => finished.get(id)).filter((o): o is TaskOutcome => !!o);
      const res = await runJob(rc, {
        tracker: t,
        role,
        model: decision.workerModel,
        effort: decision.workerEffort,
        system,
        env,
        tools: toolsFor(rc, env, role),
        maxTurns: TEAM_TURNS,
        turn: (context) => workerTurn(rc.brief, context, plan, task, rc.protocol, before),
        focus: task.files,
        images: attachmentImages(rc, decision.workerModel),
        expectWork: task.files.length > 0,
      });
      if (!res.ok) rc.log('warn', `${t.title} stopped early: ${truncate(res.error ?? 'unknown error', 200)}`);
      return { task, report: res.ok ? res.text : `${res.text}\n\n(This task stopped early: ${res.error ?? 'unknown error'})`.trim(), status: res.ok ? 'done' : 'error' };
    },
    onError: (task, e) => {
      if (isCancelled(e)) {
        // Stopped on its own while the run goes on: not a failure of the agent.
        trackers.get(task.id)?.setStatus('cancelled');
        return { task, report: 'This task was stopped before it finished.', status: 'error' };
      }
      const why = scrubSecrets(friendlyError(e), rc.secrets());
      trackers.get(task.id)?.setStatus('error', why);
      return { task, report: `This task failed: ${why}`, status: 'error' };
    },
  });
  if (rc.signal.aborted) throw new CancelledError();

  // ── integration
  rc.store.setStatus('integrating');
  const reports = plan.tasks.map((task) => outcomes.get(task.id) ?? { task, report: '(This task did not run.)', status: 'error' as const });
  const t = tracker(rc, { role: 'integrator', title: ROLE_TITLES.integrator, model: decision.leadModel, effort: decision.leadEffort });
  const system = systemFor(rc, 'integrator');
  const env = toolEnvFor(rc, 'integrator', decision.leadModel, null);
  const tools = toolsFor(rc, env, 'integrator');
  const res = await runJob(rc, {
    tracker: t,
    role: 'integrator',
    model: decision.leadModel,
    effort: decision.leadEffort,
    system,
    env,
    tools,
    maxTurns: TEAM_TURNS,
    turn: (context) => integratorTurn(rc.brief, context, plan, reports, rc.protocol),
    images: attachmentImages(rc, decision.leadModel),
    expectWork: true,
  });
  rc.lead = { role: 'integrator', tracker: t, model: decision.leadModel, effort: decision.leadEffort, system, env, tools, transcript: res.transcript, note: res.text };
  checkLead(rc, 'integrator', res);
}

