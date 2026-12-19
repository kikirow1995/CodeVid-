/**
 * The slice of the Anthropic SDK this module talks to, as a port: the real client satisfies it
 * and tests inject scripted fakes. Requests use the SDK's beta param types (a superset of the GA
 * wire format); responses are read through small structural types that GA and beta both fit.
 */
import type {
  BetaAssistantMessageParam,
  BetaContentBlockParam,
  BetaMessageStreamParams,
  BetaTextBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaUserMessageParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { MessageStreamParams } from '@anthropic-ai/sdk/resources/messages/messages';
import type { ApiModelRecord } from './model-map';

export type WireRequest = BetaMessageStreamParams;
/** Conversation turns (this module never sends mid-conversation system messages). */
export type WireMessage = BetaUserMessageParam | BetaAssistantMessageParam;
export type WireBlock = BetaContentBlockParam;
export type WireTextBlock = BetaTextBlockParam;
export type WireTool = BetaTool;
export type WireToolResult = BetaToolResultBlockParam;
export type GaRequest = MessageStreamParams;

export interface WireRequestOptions {
  signal?: AbortSignal;
  maxRetries?: number;
  timeout?: number;
}

/** One streamed SSE event (only the fields this module reads). */
export interface WireStreamEvent {
  type: string;
  index?: number;
  content_block?: { type: string; id?: string; name?: string };
  delta?: { type?: string; text?: string; thinking?: string; partial_json?: string };
}

export interface WireIterationUsage {
  type: string;
  model?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export interface WireUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  iterations?: readonly WireIterationUsage[] | null;
}

/** A response content block; narrowed with the guards in transcript.ts. */
export interface WireResponseBlock {
  type: string;
}

export interface WireResponse {
  model: string;
  content: WireResponseBlock[];
  stop_reason: string | null;
  stop_details?: { category?: string | null; explanation?: string | null } | null;
  usage: WireUsage;
}

export interface MessageStreamLike {
  on(event: 'connect', listener: () => void): unknown;
  on(event: 'streamEvent', listener: (event: WireStreamEvent) => void): unknown;
  finalMessage(): Promise<WireResponse>;
  abort(): void;
}

export interface AnthropicLike {
  messages: { stream(body: GaRequest, options?: WireRequestOptions): MessageStreamLike };
  beta: { messages: { stream(body: WireRequest, options?: WireRequestOptions): MessageStreamLike } };
  models: { list(params?: { limit?: number }, options?: WireRequestOptions): AsyncIterable<ApiModelRecord> };
}
