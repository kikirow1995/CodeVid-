/**
 * The API adapter's manual tool loop: stream a turn, run the requested tools, answer with
 * tool_results, repeat until Claude ends its turn, refuses, or a limit is hit.
 * Never throws: problems come back as stopReason 'error' with a human-readable `error`.
 */
import type { AgentEvents, AgentResult, AgentRunSpec, AgentStopReason, AgentTool, ClaudeErrorShape } from '../services';
import type { ModelInfo } from '../types';
import { supportsServerFallback } from './catalogue';
import { describeError, isAbortError, toClaudeError } from './errors';
import { extractJson } from './json-extract';
import { clampEffort } from './model-select';
import {
  addUsage,
  buildRequest,
  DEFAULT_EFFORT,
  fallbackSwitch,
  jsonAnswerInstruction,
  SCHEMA_FAILED,
  sendWithNegotiation,
  turnUsage,
  type FeatureMemory,
} from './request';
import { resultBlock, runToolCalls, safeEmit, truncatedCallMessage, type ToolCall } from './tool-runner';
import {
  appendAgentMessages,
  appendUser,
  echoableContent,
  isToolUse,
  lastTextOf,
  pendingToolUses,
  readTranscript,
  safeInput,
  textOf,
  toAssistantMessage,
  type ToolUseBlock,
} from './transcript';
import type { AnthropicLike, WireResponse, WireTextBlock, WireToolResult } from './wire';

/**
 * Output cap per agent response unless the spec sets one: thinking and whole files share it, so it
 * is as high as current models go.
 */
export const MAX_AGENT_OUTPUT_TOKENS = 128_000;
/** The cap for a model whose own limit isn't known. */
const SAFE_AGENT_OUTPUT_TOKENS = 64_000;

/** @deprecated AgentEvents carries onStreamRetry now; kept for existing imports. */
export type ApiAgentEvents = AgentEvents;

/** AgentResult plus the structured error behind `error` (code, hint, retryAfterMs). */
export interface AgentResultDetails extends AgentResult {
  claudeError?: ClaudeErrorShape;
}

export interface AgentLoopDeps {
  client: AnthropicLike;
  /** What is known about spec.model (live list, catalogue or family defaults). */
  model: ModelInfo;
  refusalFallback: boolean;
  features: FeatureMemory;
  secret?: string;
  customBaseUrl?: boolean;
  retryDelayMs?: number;
}

const INTERRUPTED_TEXT = 'CANCELLED: this call was interrupted before it ran.';
const CONTEXT_FULL =
  "The conversation is too long for this model's context window. Start a new chat, or ask for a smaller change.";

export async function runAgentLoop(spec: AgentRunSpec, deps: AgentLoopDeps): Promise<AgentResultDetails> {
  const events = spec.events as ApiAgentEvents | undefined;
  const { model, features } = deps;
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const maxTurns = Math.max(1, Math.floor(spec.maxTurns) || 1);
  const reportedFallbacks = new Set<string>();
  let turns = 0;
  let fullText = '';
  let lastText = '';
  let modelUsed = spec.model;

  const { messages, problem } = readTranscript(spec.resume);
  const finish = (stopReason: AgentStopReason, extra: Partial<AgentResultDetails> = {}): AgentResultDetails => ({
    text: lastText,
    fullText,
    stopReason,
    usage,
    turns,
    modelUsed,
    transcript: { adapter: 'api', model: spec.model, data: messages },
    ...extra,
  });
  const notice = (message: string, level: 'info' | 'warn' = 'info') => safeEmit(() => events?.onNotice?.(message, level));

  try {
    if (problem) notice(problem, 'warn');
    // A transcript cut off mid-tools still owes tool_results before anything new.
    const owed = pendingToolUses(messages);
    if (owed.length > 0) appendUser(messages, owed.map((b) => resultBlock(b.id, { text: INTERRUPTED_TEXT, isError: true }, false)));
    appendAgentMessages(messages, spec.messages, model.vision);
    if (messages.at(-1)?.role !== 'user') {
      return finish('error', { error: 'Nothing to send: the conversation needs a new user message.' });
    }

    const tools = uniqueTools(spec.tools, notice);
    const toolMap = new Map(tools.map((t) => [t.name, t]));
    const maxTokens = spec.maxTokens ?? Math.min(model.maxOutputTokens ?? SAFE_AGENT_OUTPUT_TOKENS, MAX_AGENT_OUTPUT_TOKENS);

    let schemaFailed = false;
    let answer = '';
    const build = () => {
      const useFormat = !!spec.outputSchema && tools.length === 0 && model.structuredOutputs && !schemaFailed && !features.isOff('format', spec.model);
      const system: WireTextBlock[] = [];
      // The stable system prompt carries the cache breakpoint; volatile context lives in messages.
      if (spec.system.trim()) system.push({ type: 'text', text: spec.system, cache_control: { type: 'ephemeral' } });
      if (spec.outputSchema && !useFormat) system.push({ type: 'text', text: jsonAnswerInstruction(spec.outputSchema) });
      return buildRequest({
        model: spec.model,
        maxTokens,
        system,
        messages,
        tools,
        thinking: spec.thinking !== false && model.adaptiveThinking && !features.isOff('thinking', spec.model),
        thinkingDisplay: !features.isOff('thinking_display', spec.model),
        effort: features.isOff('effort', spec.model) ? undefined : clampEffort(model, spec.effort ?? DEFAULT_EFFORT),
        format: useFormat ? spec.outputSchema : undefined,
        fallback: deps.refusalFallback && supportsServerFallback(spec.model) && !features.isOff('fallbacks', spec.model),
        eagerToolInput: !features.isOff('eager_input_streaming', spec.model),
        autoCache: !features.isOff('cache_control', spec.model),
      });
    };

    const structuredOutput = (): Partial<AgentResultDetails> => {
      if (!spec.outputSchema) return {};
      const output = extractJson(answer) ?? extractJson(lastText);
      if (output === undefined) notice("Claude's final answer didn't contain the requested JSON.", 'warn');
      return output === undefined ? {} : { output };
    };

    for (;;) {
      if (spec.signal.aborted) return finish('cancelled');
      if (turns >= maxTurns) return finish('max_turns', structuredOutput());
      turns++;
      const turn = turns;
      safeEmit(() => events?.onTurnStart?.(turn));

      // Tool calls announced while streaming, so each one gets an end event even if never run.
      const announced = new Map<string, string>();
      const endUnrun = (reason: string, keep: ReadonlySet<string> = new Set()) => {
        for (const [id, name] of announced) {
          if (keep.has(id)) continue;
          safeEmit(() => events?.onToolCallEnd?.({ id, name, input: undefined, output: { text: reason, isError: true }, isError: true, ms: 0 }));
        }
        announced.clear();
      };

      let response: WireResponse;
      try {
        response = await sendWithNegotiation({
          client: deps.client,
          build,
          features,
          model: spec.model,
          signal: spec.signal,
          retryDelayMs: deps.retryDelayMs,
          onNotice: (m) => notice(m),
          onRetry: (attempt) => {
            endUnrun('Connection dropped; this step was re-sent.');
            notice('Connection to Claude dropped. Retrying this step…', 'warn');
            safeEmit(() => events?.onStreamRetry?.(turn, attempt));
            safeEmit(() => events?.onTurnStart?.(turn));
          },
          handlers: {
            onText: (d) => events?.onTextDelta?.(d),
            onThinking: (d) => events?.onThinkingDelta?.(d),
            onToolStart: (id, name) => {
              announced.set(id, name);
              events?.onToolCallStart?.({ id, name });
            },
            onToolInput: (id, json) => events?.onToolInputDelta?.(id, json),
          },
        });
      } catch (err) {
        endUnrun('Not run: the request failed.');
        if (spec.signal.aborted || isAbortError(err)) return finish('cancelled');
        const error = toClaudeError(err, { secret: deps.secret, model: spec.model, customBaseUrl: deps.customBaseUrl });
        return finish('error', { error: describeError(error), claudeError: error });
      }

      for (const part of turnUsage(response, spec.model)) {
        addUsage(usage, part.usage);
        safeEmit(() => events?.onUsage?.(part.usage, part.model));
      }
      if (response.model) modelUsed = response.model;
      const switched = fallbackSwitch(response);
      if (switched && !reportedFallbacks.has(switched.to)) {
        reportedFallbacks.add(switched.to);
        safeEmit(() => events?.onModelFallback?.({ from: spec.model, ...switched }));
      }

      const content = echoableContent(Array.isArray(response.content) ? response.content : []);
      const stop = response.stop_reason ?? 'end_turn';

      if (stop === 'refusal') {
        // The refused partial is withdrawn: not shown as the answer, not kept in the conversation.
        endUnrun('Not run: Claude declined this request.');
        lastText = '';
        const details = response.stop_details ?? undefined;
        return finish('refusal', {
          refusal: { category: details?.category ?? undefined, explanation: details?.explanation ?? undefined },
        });
      }

      if (stop === SCHEMA_FAILED && !schemaFailed) {
        // The answer never fit the schema: drop it and ask again with the schema in the prompt.
        endUnrun('Not run: the answer was dropped.');
        schemaFailed = true;
        continue;
      }

      if (content.length > 0) messages.push(toAssistantMessage(content));
      lastText = textOf(content);
      answer = lastTextOf(content);
      if (lastText) fullText = fullText ? `${fullText}\n\n${lastText}` : lastText;

      if (stop === 'model_context_window_exceeded') {
        endUnrun('Not run: the conversation is too long.');
        return finish('error', { error: CONTEXT_FULL });
      }
      if (stop === 'pause_turn') {
        endUnrun('Not run: the turn was paused.');
        continue; // Re-send as is: the API resumes the paused turn.
      }

      const toolUses = content.filter(isToolUse);
      if ((stop === 'tool_use' || stop === 'max_tokens') && toolUses.length > 0) {
        // At max_tokens a trailing tool_use was cut off mid-input: never run it.
        const last = content.at(-1);
        const truncatedId = stop === 'max_tokens' && last && isToolUse(last) ? last.id : undefined;
        const results = await answerToolUses(toolUses, truncatedId, {
          announced,
          tools: toolMap,
          agentId: spec.agentId,
          signal: spec.signal,
          vision: model.vision,
          events,
        });
        // Calls announced in the stream but dropped from the echoed content (refusal fallback).
        endUnrun('Not run: the model was switched mid-answer.', new Set(toolUses.map((b) => b.id)));
        appendUser(messages, results);
        if (spec.signal.aborted) return finish('cancelled');
        continue;
      }

      endUnrun('Not run.');
      if (stop === 'max_tokens') return finish('max_tokens', structuredOutput());
      if (stop !== 'end_turn' && stop !== 'stop_sequence' && stop !== 'tool_use') notice(`Claude stopped (${stop}).`, 'warn');
      return finish('end_turn', structuredOutput());
    }
  } catch (err) {
    // Defensive: a bug here must not reject the caller's promise.
    if (spec.signal.aborted) return finish('cancelled');
    const error = toClaudeError(err, { secret: deps.secret, model: spec.model, customBaseUrl: deps.customBaseUrl });
    return finish('error', { error: describeError(error), claudeError: error });
  }
}

interface AnswerContext {
  /** Tool calls already announced to the UI while streaming. */
  announced: ReadonlyMap<string, string>;
  tools: ReadonlyMap<string, AgentTool>;
  agentId: string;
  signal: AbortSignal;
  vision: boolean;
  events?: AgentEvents;
}

/** One tool_result per tool_use, in order; a truncated call is answered with an error, unrun. */
async function answerToolUses(blocks: ToolUseBlock[], truncatedId: string | undefined, ctx: AnswerContext): Promise<WireToolResult[]> {
  const { events } = ctx;
  const calls: ToolCall[] = blocks.filter((b) => b.id !== truncatedId).map((b) => ({ id: b.id, name: b.name, input: safeInput(b) }));
  for (const call of calls) {
    if (!ctx.announced.has(call.id)) safeEmit(() => events?.onToolCallStart?.({ id: call.id, name: call.name }));
  }
  const ran = await runToolCalls(calls, { tools: ctx.tools, agentId: ctx.agentId, signal: ctx.signal, vision: ctx.vision, events });
  const byId = new Map(ran.map((r) => [r.tool_use_id, r]));
  return blocks.map((b) => {
    const result = byId.get(b.id);
    if (result) return result;
    const text = b.id === truncatedId ? truncatedCallMessage(b.name) : INTERRUPTED_TEXT;
    if (!ctx.announced.has(b.id)) safeEmit(() => events?.onToolCallStart?.({ id: b.id, name: b.name }));
    safeEmit(() => events?.onToolCallEnd?.({ id: b.id, name: b.name, input: safeInput(b), output: { text, isError: true }, isError: true, ms: 0 }));
    return resultBlock(b.id, { text, isError: true }, false);
  });
}

function uniqueTools(tools: readonly AgentTool[], notice: (m: string, level?: 'info' | 'warn') => void): AgentTool[] {
  const seen = new Map<string, AgentTool>();
  for (const tool of tools) {
    if (seen.has(tool.name)) notice(`Tool "${tool.name}" was listed twice; using the first.`, 'warn');
    else seen.set(tool.name, tool);
  }
  return [...seen.values()];
}
