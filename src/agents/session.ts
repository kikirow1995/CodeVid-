/**
 * One agent session with file tools (API mode): runs the connection's tool loop with
 * instrumented tools and the tracker's streaming events, then settles usage, turns and status.
 * Never throws except for cancellation — problems come back as a SessionResult.
 */
import type { AgentMessage, AgentResult, AgentStopReason, AgentTool, AgentTranscript, ClaudeConnection } from '../services';
import type { AgentRole, EffortLevel } from '../types';
import { scrubSecrets } from './secrets';
import { instrumentTools } from './tools';
import type { AgentTracker } from './tracker';
import { CancelledError, friendlyError, isCancelled, raceAbort, truncate } from './util';

export interface SessionDeps {
  connection: ClaudeConnection;
  signal: AbortSignal;
  secrets(): string[];
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

export interface SessionSpec {
  tracker: AgentTracker;
  role: AgentRole;
  model: string;
  effort?: EffortLevel;
  system: string;
  messages: AgentMessage[];
  tools: AgentTool[];
  maxTurns: number;
  resume?: AgentTranscript;
  thinking?: boolean;
}

export interface SessionResult {
  /** Ended normally (end of turn, or turn/token limits with work done). */
  ok: boolean;
  /** Final visible text (the note for the user, or a worker's report). */
  text: string;
  stopReason: AgentStopReason;
  transcript?: AgentTranscript;
  error?: string;
  modelUsed: string;
}

export async function runToolSession(deps: SessionDeps, spec: SessionSpec): Promise<SessionResult> {
  const { tracker } = spec;
  if (deps.signal.aborted) throw new CancelledError();
  tracker.start(spec.model, spec.effort);
  const tools = instrumentTools(spec.tools, tracker, deps.secrets);
  let result: AgentResult;
  try {
    result = await raceAbort(deps.connection.runAgent({
      agentId: tracker.id,
      role: spec.role,
      model: spec.model,
      effort: spec.effort,
      system: spec.system,
      messages: spec.messages,
      tools,
      maxTurns: spec.maxTurns,
      thinking: spec.thinking ?? true,
      signal: deps.signal,
      events: tracker.events(tools),
      ...(spec.resume ? { resume: spec.resume } : {}),
    }), deps.signal);
  } catch (e) {
    tracker.settleOpenCalls('error');
    if (isCancelled(e, deps.signal)) {
      tracker.setStatus('cancelled');
      throw new CancelledError();
    }
    const error = scrubSecrets(friendlyError(e), deps.secrets());
    tracker.setStatus('error', error);
    return { ok: false, text: '', stopReason: 'error', error, modelUsed: spec.model };
  }
  return settleSession(deps, spec, result);
}

/** Usage, text, status and log lines for a finished AgentResult. */
export function settleSession(deps: SessionDeps, spec: SessionSpec, result: AgentResult): SessionResult {
  const { tracker } = spec;
  tracker.finishSession(result);
  if (!tracker.state?.text.trim() && result.fullText) tracker.setText(result.fullText);
  const cancelled = result.stopReason === 'cancelled' || deps.signal.aborted;
  tracker.settleOpenCalls(cancelled ? 'error' : 'done');
  if (cancelled) {
    tracker.setStatus('cancelled');
    throw new CancelledError();
  }
  const base = { text: (result.text || '').trim(), stopReason: result.stopReason, transcript: result.transcript, modelUsed: result.modelUsed || spec.model };
  switch (result.stopReason) {
    case 'error': {
      const error = scrubSecrets(result.error?.trim() || 'The agent stopped with an error.', deps.secrets());
      tracker.setStatus('error', error);
      deps.log('warn', `${tracker.title}: ${truncate(error, 300)}`);
      return { ...base, ok: false, error };
    }
    case 'refusal': {
      const why = result.refusal?.explanation?.trim();
      const error = `Claude declined to continue this request${why ? `: ${truncate(why, 300)}` : '.'}`;
      tracker.setStatus('error', error);
      deps.log('warn', `${tracker.title}: ${error}`);
      return { ...base, ok: false, error };
    }
    case 'max_turns':
      deps.log('warn', `${tracker.title} reached its step limit (${spec.maxTurns} turns); the work may be unfinished.`);
      tracker.setStatus('done');
      return { ...base, ok: true };
    case 'max_tokens':
      deps.log('warn', `${tracker.title} ran out of output space in its last answer.`);
      tracker.setStatus('done');
      return { ...base, ok: true };
    default:
      tracker.setStatus('done');
      return { ...base, ok: true };
  }
}
