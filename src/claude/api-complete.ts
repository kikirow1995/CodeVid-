/** One streamed request without tools (router, reviews, titles). Throws ClaudeError. */
import type { CompleteRequest, CompleteResult } from '../services';
import type { ModelInfo } from '../types';
import { supportsServerFallback } from './catalogue';
import { ClaudeError, toClaudeError } from './errors';
import { extractJson } from './json-extract';
import { clampEffort } from './model-select';
import { addUsage, buildRequest, DEFAULT_EFFORT, jsonAnswerInstruction, sendWithNegotiation, turnUsage, type FeatureMemory } from './request';
import { appendAgentMessages, echoableContent, textOf } from './transcript';
import type { AnthropicLike, WireMessage } from './wire';

/** Output cap for one-shot completions unless the request sets one. */
export const MAX_COMPLETE_OUTPUT_TOKENS = 16_000;

/**
 * Smallest cap for a model with adaptive thinking. Thinking counts toward max_tokens, and current
 * models think by default even when the request doesn't ask for it (`thinking: false` only leaves
 * the parameter out; some models, e.g. Claude Opus 5.5, can't turn it off): a cap sized for the
 * answer alone can be used up before any text.
 */
export const MIN_OUTPUT_TOKENS_WITH_THINKING = 1_024;

export interface CompleteDeps {
  client: AnthropicLike;
  model: ModelInfo;
  refusalFallback: boolean;
  features: FeatureMemory;
  secret?: string;
  customBaseUrl?: boolean;
  retryDelayMs?: number;
}

export async function completeOnce(req: CompleteRequest, deps: CompleteDeps): Promise<CompleteResult> {
  const { model, features } = deps;
  const messages: WireMessage[] = [];
  appendAgentMessages(messages, typeof req.prompt === 'string' ? [{ role: 'user', content: req.prompt }] : req.prompt, model.vision);
  if (messages.at(-1)?.role !== 'user') {
    throw new ClaudeError('invalid_request', 'Nothing to send: the prompt is empty.', 'This is a bug in CodeVid; try again.');
  }

  const build = () => {
    const useFormat = !!req.jsonSchema && model.structuredOutputs && !features.isOff('format', req.model);
    const system = [req.system?.trim() ?? '', req.jsonSchema && !useFormat ? jsonAnswerInstruction(req.jsonSchema) : '']
      .filter(Boolean)
      .join('\n\n');
    const maxTokens = req.maxTokens ?? Math.min(model.maxOutputTokens ?? MAX_COMPLETE_OUTPUT_TOKENS, MAX_COMPLETE_OUTPUT_TOKENS);
    return buildRequest({
      model: req.model,
      maxTokens: model.adaptiveThinking ? Math.max(maxTokens, MIN_OUTPUT_TOKENS_WITH_THINKING) : maxTokens,
      system: system || undefined,
      messages,
      thinking: req.thinking !== false && model.adaptiveThinking && !features.isOff('thinking', req.model),
      thinkingDisplay: !features.isOff('thinking_display', req.model),
      effort: features.isOff('effort', req.model) ? undefined : clampEffort(model, req.effort ?? DEFAULT_EFFORT),
      format: useFormat ? req.jsonSchema : undefined,
      fallback: deps.refusalFallback && supportsServerFallback(req.model) && !features.isOff('fallbacks', req.model),
      eagerToolInput: false,
      // One-off prompts rarely repeat: a cache write would cost more than it saves.
      autoCache: false,
    });
  };

  try {
    const response = await sendWithNegotiation({
      client: deps.client,
      build,
      features,
      model: req.model,
      signal: req.signal,
      retryDelayMs: deps.retryDelayMs,
      handlers: req.onTextDelta ? { onText: (d) => req.onTextDelta?.(d) } : undefined,
    });
    if (response.stop_reason === 'refusal') {
      const category = response.stop_details?.category;
      throw new ClaudeError('refused', `Claude declined this request${category ? ` (${category})` : ''}.`, 'Try rephrasing it.');
    }
    if (response.stop_reason === 'model_context_window_exceeded') {
      throw new ClaudeError('too_large', "The prompt is too long for this model's context window.", 'Shorten the request or start a new chat.');
    }
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const part of turnUsage(response, req.model)) addUsage(usage, part.usage);
    const text = textOf(echoableContent(Array.isArray(response.content) ? response.content : []));
    const result: CompleteResult = { text, usage, modelUsed: response.model || req.model, stopReason: response.stop_reason ?? 'end_turn' };
    if (req.jsonSchema) {
      const json = extractJson(text);
      if (json !== undefined) result.json = json;
    }
    return result;
  } catch (err) {
    throw toClaudeError(err, { secret: deps.secret, model: req.model, customBaseUrl: deps.customBaseUrl });
  }
}
