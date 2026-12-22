/**
 * Request bodies for the Messages API, plus "feature negotiation": when a 400 names an optional
 * feature (eager tool-input streaming behind a gateway, the fallback beta, structured outputs,
 * effort, thinking, automatic caching) the request is re-sent once without it and the connection
 * remembers. Everything else about a 400 is surfaced, never retried.
 */
import { APIError } from '@anthropic-ai/sdk';
import type { AgentTool } from '../services';
import type { EffortLevel, TokenUsage } from '../types';
import { safeEmit } from './tool-runner';
import { hasFallbackBlocks } from './transcript';
import { streamTurn, type StreamHandlers } from './stream-turn';
import type { AnthropicLike, WireIterationUsage, WireMessage, WireRequest, WireResponse, WireTextBlock } from './wire';

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Effort sent when the caller doesn't choose one (models differ in their own defaults). */
export const DEFAULT_EFFORT: EffortLevel = 'high';

/** Asks for a final JSON answer when structured outputs can't be used (tools present, or rejected). */
export function jsonAnswerInstruction(schema: Record<string, unknown>): string {
  return (
    'When you have finished, end your final message with a single JSON value that matches this JSON schema, ' +
    `inside a \`\`\`json code block:\n${JSON.stringify(schema)}`
  );
}

/** Stop reason of models after 5.5 when their answer never matched the requested JSON schema. */
export const SCHEMA_FAILED = 'schema_enforcement_failed';

export type OptionalFeature = 'eager_input_streaming' | 'fallbacks' | 'cache_control' | 'format' | 'effort' | 'thinking_display' | 'thinking';

/** Features a gateway/endpoint rejects for every model, vs. ones a particular model rejects. */
const CONNECTION_WIDE: ReadonlySet<OptionalFeature> = new Set(['eager_input_streaming', 'cache_control']);

const FEATURE_LABEL: Record<OptionalFeature, string> = {
  eager_input_streaming: 'streamed tool input',
  fallbacks: 'the refusal fallback',
  cache_control: 'prompt caching',
  format: 'structured output',
  effort: 'the effort setting',
  thinking_display: 'thinking summaries',
  thinking: 'adaptive thinking',
};

export class FeatureMemory {
  private readonly off = new Set<string>();

  isOff(feature: OptionalFeature, model: string): boolean {
    return this.off.has(this.key(feature, model));
  }

  turnOff(feature: OptionalFeature, model: string): void {
    this.off.add(this.key(feature, model));
  }

  private key(feature: OptionalFeature, model: string): string {
    return CONNECTION_WIDE.has(feature) ? feature : `${model}\u0000${feature}`;
  }
}

/** Which optional feature a 400 complains about, if it is one this request actually used. */
export function rejectedFeature(err: unknown, body: WireRequest): OptionalFeature | undefined {
  if (!(err instanceof APIError) || (err.status !== 400 && err.status !== 422)) return undefined;
  const text = `${err.apiMessage ?? ''} ${err.message}`.toLowerCase();
  const usesEager = body.tools?.some((t) => 'eager_input_streaming' in t) ?? false;
  if (usesEager && text.includes('eager_input_streaming')) return 'eager_input_streaming';
  if (body.fallbacks && (text.includes('fallbacks') || text.includes('server-side-fallback'))) return 'fallbacks';
  // Errors about the conversation itself (e.g. thinking blocks in `messages.3`) aren't fixed by
  // dropping a request option.
  if (/\bmessages\.\d/.test(text)) return undefined;
  if (body.output_config?.format && /output_config\.format|json_schema|output_format|structured output/.test(text)) return 'format';
  if (body.output_config?.effort && text.includes('effort')) return 'effort';
  const thinking = body.thinking as { display?: unknown } | undefined;
  if (thinking?.display && text.includes('display')) return 'thinking_display';
  if (thinking && text.includes('thinking')) return 'thinking';
  if (body.cache_control && text.includes('cache_control')) return 'cache_control';
  return undefined;
}

export interface RequestPlan {
  model: string;
  maxTokens: number;
  system?: WireTextBlock[] | string;
  messages: WireMessage[];
  tools?: readonly AgentTool[];
  /** Adaptive thinking; summaries streamed unless thinkingDisplay is false. */
  thinking: boolean;
  thinkingDisplay?: boolean;
  effort?: EffortLevel;
  format?: Record<string, unknown>;
  fallback: boolean;
  eagerToolInput: boolean;
  autoCache: boolean;
}

export function buildRequest(plan: RequestPlan): { body: WireRequest; beta: boolean } {
  const body: WireRequest = { model: plan.model, max_tokens: plan.maxTokens, messages: plan.messages };
  if (plan.system && plan.system.length > 0) body.system = plan.system;
  if (plan.tools && plan.tools.length > 0) {
    // Order is the caller's, unchanged between turns: tools are the start of the cached prefix.
    body.tools = plan.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: { ...tool.inputSchema },
      ...(plan.eagerToolInput ? { eager_input_streaming: true } : {}),
    }));
  }
  if (plan.thinking) body.thinking = plan.thinkingDisplay === false ? { type: 'adaptive' } : { type: 'adaptive', display: 'summarized' };
  if (plan.effort || plan.format) {
    body.output_config = {
      ...(plan.effort ? { effort: plan.effort } : {}),
      ...(plan.format ? { format: { type: 'json_schema' as const, schema: plan.format } } : {}),
    };
  }
  if (plan.autoCache) body.cache_control = { type: 'ephemeral' };
  const needsFallbackBeta = plan.fallback || hasFallbackBlocks(plan.messages);
  if (needsFallbackBeta) body.betas = [FALLBACK_BETA];
  if (plan.fallback) body.fallbacks = 'default';
  return { body, beta: needsFallbackBeta };
}

export interface SendOptions {
  client: AnthropicLike;
  /** Builds the body for the current feature set (re-run after a feature is turned off). */
  build(): { body: WireRequest; beta: boolean };
  features: FeatureMemory;
  model: string;
  signal?: AbortSignal;
  handlers?: StreamHandlers;
  onRetry?(attempt: number): void;
  onNotice?(message: string): void;
  retryDelayMs?: number;
}

const MAX_NEGOTIATIONS = 4;

export async function sendWithNegotiation(opts: SendOptions): Promise<WireResponse> {
  for (let attempt = 0; ; attempt++) {
    const { body, beta } = opts.build();
    try {
      return await streamTurn({
        client: opts.client,
        body,
        beta,
        signal: opts.signal,
        handlers: opts.handlers,
        onRetry: opts.onRetry,
        retryDelayMs: opts.retryDelayMs,
      });
    } catch (err) {
      const feature = attempt < MAX_NEGOTIATIONS ? rejectedFeature(err, body) : undefined;
      if (!feature || opts.signal?.aborted) throw err;
      opts.features.turnOff(feature, opts.model);
      safeEmit(() => opts.onNotice?.(`Retrying without ${FEATURE_LABEL[feature]}: this model or endpoint didn't accept it.`));
    }
  }
}

type TokenCounts = Pick<WireIterationUsage, 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens'>;

export function usageFromWire(u: TokenCounts | null | undefined): TokenUsage {
  return {
    input: u?.input_tokens ?? 0,
    output: u?.output_tokens ?? 0,
    cacheRead: u?.cache_read_input_tokens ?? 0,
    cacheWrite: u?.cache_creation_input_tokens ?? 0,
  };
}

export function addUsage(total: TokenUsage, part: TokenUsage): void {
  total.input += part.input;
  total.output += part.output;
  total.cacheRead += part.cacheRead;
  total.cacheWrite += part.cacheWrite;
}

/**
 * Usage of one response per model. Normally the top-level usage; when a refusal fallback ran,
 * `usage.iterations` is the per-attempt record (top-level covers only the final attempt).
 */
export function turnUsage(response: WireResponse, requestedModel: string): { model: string; usage: TokenUsage }[] {
  const iterations = response.usage?.iterations ?? [];
  if (!iterations.some((it) => it.type === 'fallback_message')) {
    return [{ model: response.model || requestedModel, usage: usageFromWire(response.usage) }];
  }
  const byModel = new Map<string, TokenUsage>();
  for (const it of iterations) {
    if (it.type !== 'message' && it.type !== 'fallback_message') continue;
    const model = it.model || (it.type === 'fallback_message' ? response.model : requestedModel) || requestedModel;
    const usage = byModel.get(model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    addUsage(usage, usageFromWire(it));
    byModel.set(model, usage);
  }
  return [...byModel].map(([model, usage]) => ({ model, usage }));
}

/** The model a refusal fallback switched to in this response, if one did. */
export function fallbackSwitch(response: WireResponse): { to: string; reason?: string } | undefined {
  const blocks = (Array.isArray(response.content) ? response.content : []).filter((b) => b.type === 'fallback') as { to?: { model?: string }; trigger?: { category?: string | null } }[];
  const last = blocks.at(-1);
  if (last?.to?.model) return { to: last.to.model, reason: last.trigger?.category ?? 'refusal' };
  const served = response.usage?.iterations?.some((it) => it.type === 'fallback_message');
  return served && response.model ? { to: response.model } : undefined;
}
