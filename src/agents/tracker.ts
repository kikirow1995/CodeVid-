/**
 * AgentTracker turns one agent's streaming events into AgentState updates in the RunStore:
 * text/thinking (capped tails), tool calls with live input previews (write_file shows the path
 * and the first ~300 characters as they stream), usage and turns.
 */
import type { AgentEvents, AgentResult, AgentTool, ToolOutput } from '../services';
import { displayNameFor } from '../claude/model-id';
import type { AgentRole, AgentState, EffortLevel, ToolCallState, TokenUsage } from '../types';
import { ZERO_USAGE } from '../types';
import { extractStringField, parsePartialJson } from './partial-json';
import type { RunStore } from './run-store';
import { addUsage, keepTail, newId, truncate } from './util';

const TEXT_MAX = 12_000;
const THINKING_MAX = 6_000;
const PREVIEW_CHARS = 300;
const MAX_TOOL_CALLS = 200;
/** Partial JSON is parsed from this prefix only (long file contents stream in). */
const PREVIEW_PARSE_PREFIX = 4096;

/** AgentEvents plus the stream-retry notice both adapters send (discard the turn's partial output). */
/** @deprecated AgentEvents carries onStreamRetry now. */
export type TrackerEvents = AgentEvents;

export interface TrackerInit {
  role: AgentRole;
  title: string;
  model: string;
  effort?: EffortLevel;
}

export class AgentTracker {
  readonly id = newId('ag');
  private partials = new Map<string, string>();
  private saturated = new Set<string>();
  private liveUsage: TokenUsage = ZERO_USAGE;
  private baseTurns = 0;
  private sessionTurns = 0;

  constructor(
    private readonly store: RunStore,
    readonly init: TrackerInit,
    private readonly opts: { showThinking: boolean },
  ) {
    store.addAgent({
      id: this.id,
      role: init.role,
      title: init.title,
      model: init.model,
      effort: init.effort,
      status: 'queued',
      text: '',
      thinking: '',
      toolCalls: [],
      usage: ZERO_USAGE,
      turns: 0,
    });
  }

  get state(): AgentState | undefined {
    return this.store.agent(this.id);
  }

  get title(): string {
    return this.init.title;
  }

  /** Mark running for a new session (first build or a fix round). */
  start(model?: string, effort?: EffortLevel): void {
    this.liveUsage = ZERO_USAGE;
    this.sessionTurns = 0;
    this.baseTurns = this.state?.turns ?? 0;
    this.patch((a) => ({
      ...a,
      status: 'running',
      model: model ?? a.model,
      effort: effort ?? a.effort,
      startedAt: a.startedAt ?? Date.now(),
      endedAt: undefined,
      error: undefined,
    }));
  }

  setStatus(status: AgentState['status'], error?: string): void {
    const terminal = status === 'done' || status === 'error' || status === 'cancelled';
    this.patch((a) => ({ ...a, status, error: error ?? (status === 'error' ? a.error : undefined), endedAt: terminal ? Date.now() : a.endedAt }));
  }

  setText(text: string): void {
    const next = keepTail(text, TEXT_MAX);
    this.patch((a) => (a.text === next ? a : { ...a, text: next }));
  }

  appendText(text: string): void {
    if (!text) return;
    this.patch((a) => ({ ...a, text: keepTail(a.text + text, TEXT_MAX) }));
  }

  /** Reconcile with the adapter's final numbers for this session. */
  finishSession(result: AgentResult): void {
    this.store.settleAgentUsage(this.id, result.modelUsed || this.init.model, result.usage, this.liveUsage);
    this.liveUsage = ZERO_USAGE;
    const turns = this.baseTurns + Math.max(result.turns || 0, this.sessionTurns);
    this.patch((a) => ({ ...a, turns, model: result.modelUsed || a.model }));
  }

  /**
   * AgentEvents for ClaudeConnection.runAgent. Adapters may re-send a dropped stream: they call
   * onStreamRetry and then onTurnStart again with the same turn number, and the partial text,
   * thinking and tool input of that turn are discarded.
   */
  events(tools: AgentTool[]): TrackerEvents {
    const byName = new Map(tools.map((t) => [t.name, t]));
    let lastTurn = 0;
    // Text and thinking before the current turn, and the current turn's own part.
    let committedText = this.state?.text ?? '';
    let turnText = '';
    let committedThinking = this.state?.thinking ?? '';
    let turnThinking = '';
    const turnCalls = new Set<string>();
    const showText = () => this.setText(committedText + turnText);
    const showThinking = () => this.patch((a) => ({ ...a, thinking: keepTail(committedThinking + turnThinking, THINKING_MAX) }));
    const discardTurn = () => {
      turnText = '';
      turnThinking = '';
      showText();
      if (this.opts.showThinking) showThinking();
      const dropped = new Set([...turnCalls].filter((id) => this.state?.toolCalls.some((c) => c.id === id && c.status === 'streaming')));
      for (const id of dropped) {
        this.partials.delete(id);
        this.saturated.delete(id);
        turnCalls.delete(id);
      }
      if (dropped.size) this.patch((a) => ({ ...a, toolCalls: a.toolCalls.filter((c) => !dropped.has(c.id)) }));
    };
    return {
      onTurnStart: (turn) => {
        const n = typeof turn === 'number' && Number.isFinite(turn) ? turn : lastTurn + 1;
        if (n <= lastTurn) return; // the same turn again: a re-sent stream (onStreamRetry already reset it)
        lastTurn = n;
        this.sessionTurns++;
        committedText = this.state?.text ?? committedText;
        if (committedText && !/\n\s*$/.test(committedText)) committedText += '\n\n';
        turnText = '';
        committedThinking = this.state?.thinking ?? committedThinking;
        if (committedThinking && !committedThinking.endsWith('\n\n')) committedThinking += '\n\n';
        turnThinking = '';
        turnCalls.clear();
        const turns = this.baseTurns + this.sessionTurns;
        this.patch((a) => ({ ...a, turns }));
      },
      onStreamRetry: () => discardTurn(),
      onThinkingDelta: (text) => {
        if (!this.opts.showThinking || !text) return;
        turnThinking = keepTail(turnThinking + text, THINKING_MAX);
        showThinking();
      },
      onTextDelta: (text) => {
        if (!text) return;
        turnText = keepTail(turnText + text, TEXT_MAX);
        showText();
      },
      onToolCallStart: (call) => {
        this.partials.set(call.id, '');
        turnCalls.add(call.id);
        this.pushToolCall({ id: call.id, name: call.name, status: 'streaming', inputPreview: '', startedAt: Date.now() });
      },
      onToolInputDelta: (id, partialJson) => {
        const prev = this.partials.get(id) ?? '';
        const next = prev + partialJson;
        this.partials.set(id, next);
        if (this.saturated.has(id)) return;
        const call = this.state?.toolCalls.find((c) => c.id === id);
        if (!call) return;
        const { preview, complete } = previewFromPartial(call.name, next);
        if (complete) this.saturated.add(id);
        if (preview !== call.inputPreview) this.patchToolCall(id, (c) => ({ ...c, inputPreview: preview }));
      },
      onToolCallEnd: (call) => {
        this.partials.delete(call.id);
        this.saturated.delete(call.id);
        turnCalls.delete(call.id);
        const tool = byName.get(call.name);
        const input = (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>;
        const summary = summarizeCall(tool, call.name, input, call.output, call.isError);
        const inputPreview = previewInput(call.name, input);
        const exists = this.state?.toolCalls.some((c) => c.id === call.id);
        if (!exists) this.pushToolCall({ id: call.id, name: call.name, status: 'running', inputPreview, startedAt: Date.now() - (call.ms || 0) });
        this.patchToolCall(call.id, (c) => ({ ...c, status: call.isError ? 'error' : 'done', summary, inputPreview, endedAt: Date.now() }));
      },
      onUsage: (usage, model) => {
        this.liveUsage = addUsage(this.liveUsage, usage);
        this.store.addAgentUsage(this.id, model || this.init.model, usage);
      },
      onModelFallback: (info) => {
        this.patch((a) => ({ ...a, model: info.to }));
        this.store.log('warn', `${this.init.title}: switched from ${displayNameFor(info.from)} to ${displayNameFor(info.to)}${info.reason ? ` (${info.reason})` : ''}.`);
      },
      onNotice: (message, level) => this.store.log(level === 'warn' ? 'warn' : 'info', `${this.init.title}: ${message}`),
    };
  }

  /** Called by tool wrappers when execution starts (input complete). */
  markToolRunning(toolUseId: string, name: string, input: Record<string, unknown>): void {
    const exists = this.state?.toolCalls.some((c) => c.id === toolUseId);
    const inputPreview = previewInput(name, input);
    if (!exists) this.pushToolCall({ id: toolUseId, name, status: 'running', inputPreview, startedAt: Date.now() });
    else this.patchToolCall(toolUseId, (c) => ({ ...c, status: 'running', inputPreview }));
  }

  progress(toolUseId: string, message: string): void {
    this.patchToolCall(toolUseId, (c) => ({ ...c, summary: truncate(message, 140) }));
  }

  // ── synthetic tool calls (inline protocol operations shown like tool calls)

  syntheticStart(name: string, inputPreview: string): string {
    const id = newId('op');
    this.pushToolCall({ id, name, status: 'streaming', inputPreview, startedAt: Date.now() });
    return id;
  }

  syntheticUpdate(id: string, inputPreview: string): void {
    this.patchToolCall(id, (c) => (c.inputPreview === inputPreview ? c : { ...c, inputPreview }));
  }

  syntheticEnd(id: string, summary: string, isError: boolean, inputPreview?: string): void {
    this.patchToolCall(id, (c) => ({ ...c, status: isError ? 'error' : 'done', summary: truncate(summary, 200), inputPreview: inputPreview ?? c.inputPreview, endedAt: Date.now() }));
  }

  /** Close tool calls left streaming/running (cancel or error mid-call). */
  settleOpenCalls(status: 'error' | 'done' = 'error'): void {
    this.patch((a) => {
      if (!a.toolCalls.some((c) => c.status === 'streaming' || c.status === 'running')) return a;
      return { ...a, toolCalls: a.toolCalls.map((c) => (c.status === 'streaming' || c.status === 'running' ? { ...c, status, endedAt: Date.now(), summary: c.summary ?? (status === 'error' ? 'Stopped' : undefined) } : c)) };
    });
  }

  private pushToolCall(call: ToolCallState): void {
    this.patch((a) => {
      const list = a.toolCalls.length >= MAX_TOOL_CALLS ? a.toolCalls.slice(a.toolCalls.length - MAX_TOOL_CALLS + 1) : a.toolCalls.slice();
      list.push(call);
      return { ...a, toolCalls: list };
    });
  }

  private patchToolCall(id: string, fn: (c: ToolCallState) => ToolCallState): void {
    this.patch((a) => {
      const i = a.toolCalls.findIndex((c) => c.id === id);
      if (i < 0) return a;
      const next = fn(a.toolCalls[i]);
      if (next === a.toolCalls[i]) return a;
      const list = a.toolCalls.slice();
      list[i] = next;
      return { ...a, toolCalls: list };
    });
  }

  private patch(fn: (a: AgentState) => AgentState): void {
    this.store.updateAgent(this.id, fn);
  }
}

// ───────────────────────────── previews & summaries ─────────────────────────────

function previewFromPartial(name: string, partial: string): { preview: string; complete: boolean } {
  const parsed = parsePartialJson(partial.slice(0, PREVIEW_PARSE_PREFIX));
  const input = (parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
  if ((name === 'write_file' || name === 'edit_file' || name === 'read_file' || name === 'delete_file') && typeof input.path !== 'string') {
    const path = extractStringField(partial, 'path');
    if (path) input.path = path;
  }
  const preview = previewInput(name, input);
  const content = typeof input.content === 'string' ? input.content : '';
  const complete = name === 'write_file' && typeof input.path === 'string' && content.length >= PREVIEW_CHARS;
  return { preview, complete };
}

/** Human preview of a tool input for the activity feed. */
export function previewInput(name: string, input: Record<string, unknown>): string {
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  switch (name) {
    case 'write_file': {
      const content = str('content');
      return `${str('path')}\n${content.slice(0, PREVIEW_CHARS)}`.trimEnd();
    }
    case 'edit_file':
      return `${str('path')}\n− ${truncate(str('find'), 140)}\n+ ${truncate(str('replace'), 140)}`.trimEnd();
    case 'read_file':
    case 'delete_file':
      return str('path');
    case 'generate_image':
    case 'generate_video':
    case 'generate_sound':
    case 'generate_music':
      return `${str('name')}: ${truncate(str('prompt'), 200)}`;
    case 'generate_speech':
      return `${str('name')}: “${truncate(str('text'), 160)}”`;
    case 'search_shortcuts':
      return str('query');
    case 'get_shortcut':
      return str('name');
    case 'save_shortcut':
      return `${str('kind')} ${str('name')}: ${str('title')}`.trim();
    case 'run_preview':
      return typeof input.duration === 'number' ? `${input.duration} s` : '';
    default: {
      try {
        return truncate(JSON.stringify(input), 200);
      } catch {
        return '';
      }
    }
  }
}

function summarizeCall(tool: AgentTool | undefined, name: string, input: Record<string, unknown>, output: ToolOutput, isError: boolean): string {
  const text = typeof output === 'string' ? output : output?.text ?? '';
  if (isError) return truncate(firstLine(text) || 'Failed', 160);
  if (tool?.summarize) {
    try {
      const s = tool.summarize(input, output);
      if (s) return truncate(s, 160);
    } catch {
      /* fall through to the generic summary */
    }
  }
  return truncate(firstLine(text) || name.replace(/_/g, ' '), 160);
}

function firstLine(s: string): string {
  return (s.split('\n').find((l) => l.trim()) ?? '').trim();
}
