/**
 * Everything one run's phases share once routing and context gathering are done, plus the
 * helpers that turn a building role into an agent session: its system prompt, tools, user turn
 * (sized to the connection's limits) and the API-vs-inline session runner.
 */
import type { AgentContentBlock, AgentImage, AgentMessage, AgentTool, AgentTranscript, ClaudeConnection, ConnectionCapabilities, OrchestratorDeps } from '../services';
import type { AgentRole, EffortLevel, ModelInfo, Project, RunDecision, RunPlan, RunRequest, Settings } from '../types';
import { API_READ_LIMIT, INLINE_READ_LIMIT, contextBudget } from './budget';
import { type GatheredContext, renderContext } from './context';
import { type InlineSessionResult, runInlineSession } from './inline-runner';
import type { MediaManager } from './media';
import { hasVision } from './models';
import type { PreviewCheck } from './qa';
import type { BuildRole } from './prompts/roles';
import { buildSystemPrompt, isWorkerRole } from './prompts/system';
import { type Brief, continueTurn } from './prompts/turns';
import type { RunStore } from './run-store';
import { type SessionDeps, type SessionResult, runToolSession } from './session';
import { buildTools, type ToolEnv, type ToolHooks } from './tools';
import type { AgentTracker } from './tracker';
import { utf8Bytes } from './util';

/** The agent that owns the finished piece (fix rounds go back to it). */
export interface LeadAgent {
  role: 'builder' | 'integrator';
  tracker: AgentTracker;
  model: string;
  effort?: EffortLevel;
  system: string;
  env: ToolEnv;
  tools: AgentTool[];
  transcript?: AgentTranscript;
  /** Its latest note for the user. */
  note: string;
}

export interface RunContext {
  deps: OrchestratorDeps;
  runId: string;
  request: RunRequest;
  store: RunStore;
  connection: ClaudeConnection;
  caps: ConnectionCapabilities;
  settings: Settings;
  models: ModelInfo[];
  signal: AbortSignal;
  media: MediaManager;
  protocol: 'tools' | 'inline';
  decision: RunDecision;
  gathered: GatheredContext;
  brief: Brief;
  /** Packed CV reference shared by every building role's system prompt. */
  reference: string;
  changedFiles: Set<string>;
  usedShortcuts: Set<string>;
  secrets(): string[];
  log(level: 'info' | 'warn' | 'error', message: string): void;
  hooks: ToolHooks;
  session: SessionDeps;
  plan?: RunPlan;
  lead?: LeadAgent;
  lastCheck?: PreviewCheck;
}

export function currentProject(rc: RunContext): Project {
  return rc.deps.projects.get(rc.request.projectId) ?? rc.gathered.project;
}

/** Seconds of virtual time for headless checks. */
export function checkDuration(rc: RunContext): number {
  const p = currentProject(rc);
  return p.durationSec ?? rc.request.durationSec ?? (rc.decision.kind === 'game' || rc.decision.kind === 'environment' ? 10 : 8);
}

export function systemFor(rc: RunContext, role: BuildRole): string {
  return buildSystemPrompt({ role, kind: rc.decision.kind, protocol: rc.protocol, readTools: rc.caps.toolRounds > 0, learning: rc.settings.learning.autoLearn, reference: rc.reference });
}

export function toolEnvFor(rc: RunContext, role: AgentRole, model: string, owned: ReadonlySet<string> | null): ToolEnv {
  return {
    projectId: rc.request.projectId,
    runId: rc.runId,
    role,
    projects: rc.deps.projects,
    preview: rc.deps.preview,
    shortcuts: rc.deps.shortcuts,
    media: rc.media,
    owned,
    vision: rc.caps.toolResultImages && hasVision(rc.models, model),
    readLimit: rc.protocol === 'inline' ? INLINE_READ_LIMIT : API_READ_LIMIT,
    shortcutStatus: () => (rc.settings.learning.requireApproval ? 'pending' : 'active'),
    learning: () => rc.settings.learning.autoLearn,
    secrets: rc.secrets,
    defaultStyle: rc.request.style,
    hooks: rc.hooks,
  };
}

export function toolsFor(rc: RunContext, env: ToolEnv, role: BuildRole): AgentTool[] {
  if (rc.protocol === 'inline') return rc.caps.toolRounds > 0 ? buildTools(env, { mode: 'light' }) : [];
  const lead = !isWorkerRole(role);
  return buildTools(env, { mode: 'full', allowMeta: lead, preview: lead });
}

/**
 * Render a user turn with the project context sized to what's left of the request budget.
 * `turn(context)` builds the turn around a context string; `wrap` adds continuation framing.
 */
export function renderTurn(rc: RunContext, o: { system: string; turn(context: string): string; focus?: string[]; wrap?(turn: string): string; includeContents?: boolean }): string {
  const wrap = o.wrap ?? ((t: string) => t);
  const skeleton = wrap(o.turn(''));
  const maxBytes = contextBudget(rc.caps, utf8Bytes(o.system), utf8Bytes(skeleton));
  const context = renderContext({ ...rc.gathered, project: currentProject(rc) }, rc.request, { maxBytes, focus: o.focus, includeContents: o.includeContents });
  return wrap(o.turn(context));
}

/** Attachment images go along when the connection and the model can see them. */
export function attachmentImages(rc: RunContext, model: string): AgentImage[] {
  if (!rc.caps.inputImages || !hasVision(rc.models, model)) return [];
  return rc.gathered.attachments.flatMap((a) => (a.image ? [a.image] : []));
}

export function userMessage(text: string, images: AgentImage[] = []): AgentMessage {
  if (!images.length) return { role: 'user', content: text };
  const content: AgentContentBlock[] = [{ type: 'text', text }, ...images.map((i) => ({ type: 'image' as const, ...i }))];
  return { role: 'user', content };
}

export interface AgentJob {
  tracker: AgentTracker;
  role: BuildRole;
  model: string;
  effort?: EffortLevel;
  system: string;
  env: ToolEnv;
  tools: AgentTool[];
  maxTurns: number;
  /** Builds the user turn around a context string. */
  turn(context: string): string;
  focus?: string[];
  images?: AgentImage[];
  /** API mode: continue this transcript (fix rounds). */
  resume?: AgentTranscript;
  /** API mode: a ready-made user turn (fix rounds that resume a transcript need no context). */
  plainTurn?: string;
  expectWork?: boolean;
}

export type JobResult = SessionResult & Partial<Pick<InlineSessionResult, 'written' | 'errors' | 'notes'>>;

/** Run a building agent with file tools (API) or the inline protocol (Claude account). */
export async function runJob(rc: RunContext, job: AgentJob): Promise<JobResult> {
  if (rc.protocol === 'tools') {
    const text = job.plainTurn ?? renderTurn(rc, { system: job.system, turn: job.turn, focus: job.focus });
    return runToolSession(rc.session, {
      tracker: job.tracker,
      role: job.role,
      model: job.model,
      effort: job.effort,
      system: job.system,
      messages: [userMessage(text, job.images)],
      tools: job.tools,
      maxTurns: job.maxTurns,
      resume: job.resume,
    });
  }
  const first = renderTurn(rc, { system: job.system, turn: job.turn, focus: job.focus });
  return runInlineSession(rc.session, {
    tracker: job.tracker,
    role: job.role,
    model: job.model,
    effort: job.effort,
    system: job.system,
    messages: [userMessage(first, job.images)],
    tools: job.tools,
    maxTurns: Math.max(1, Math.min(job.maxTurns, rc.caps.toolRounds + 1)),
    env: job.env,
    expectWork: job.expectWork,
    continuation: (info) =>
      renderTurn(rc, {
        system: job.system,
        turn: job.turn,
        focus: job.focus,
        wrap: (original) => continueTurn({ original, written: info.written, cutOff: info.cutOff, errors: info.errors }),
      }),
  });
}
