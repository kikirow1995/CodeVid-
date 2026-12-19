/**
 * One streamed Messages API request: forwards deltas as they arrive and re-sends a stream that
 * died after it opened (dropped connection, garbled SSE, in-stream overload) at most twice.
 * HTTP-level retries (408/409/429/5xx, connection failures) are the SDK's job; 4xx never retry.
 */
import { APIConnectionError, APIError, AnthropicError } from '@anthropic-ai/sdk';
import { isAbortError } from './errors';
import { safeEmit } from './tool-runner';
import type { AnthropicLike, GaRequest, WireRequest, WireResponse, WireStreamEvent } from './wire';

export interface StreamHandlers {
  onText?(delta: string): void;
  onThinking?(delta: string): void;
  onToolStart?(id: string, name: string): void;
  /** `partialJson` is the raw fragment of this delta (not the accumulated input). */
  onToolInput?(id: string, partialJson: string): void;
}

export interface StreamTurnOptions {
  client: AnthropicLike;
  body: WireRequest;
  /** Send through client.beta.messages (beta parameters or beta-only blocks in the conversation). */
  beta: boolean;
  signal?: AbortSignal;
  handlers?: StreamHandlers;
  /** Called before a stream that died mid-way is re-sent (attempt 1, 2). */
  onRetry?(attempt: number): void;
  maxStreamRetries?: number;
  retryDelayMs?: number;
}

const RETRYABLE_STREAM_ERRORS = new Set(['overloaded_error', 'api_error', 'timeout_error']);

/** A stream that failed after the response started (the SDK's own retries only cover before that). */
export function isMidStreamFailure(err: unknown, connected: boolean): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof APIConnectionError) return connected;
  // An `error` event inside a 200 stream arrives as an APIError without an HTTP status.
  if (err instanceof APIError) return err.status === undefined && RETRYABLE_STREAM_ERRORS.has(err.type ?? '');
  // Garbled SSE JSON, idle timeout, truncated body: plain AnthropicErrors.
  return err instanceof AnthropicError && connected;
}

export async function streamTurn(opts: StreamTurnOptions): Promise<WireResponse> {
  const maxRetries = opts.maxStreamRetries ?? 2;
  const baseDelay = opts.retryDelayMs ?? 1000;
  for (let attempt = 0; ; attempt++) {
    let connected = false;
    const toolIds = new Map<number, string>();
    const requestOptions = opts.signal ? { signal: opts.signal } : {};
    const stream = opts.beta
      ? opts.client.beta.messages.stream(opts.body, requestOptions)
      : // Beta param types are a superset of the GA wire format; GA bodies carry no beta-only fields.
        opts.client.messages.stream(opts.body as unknown as GaRequest, requestOptions);
    stream.on('connect', () => {
      connected = true;
    });
    stream.on('streamEvent', (event) => dispatch(event, toolIds, opts.handlers));
    try {
      return await stream.finalMessage();
    } catch (err) {
      if (opts.signal?.aborted || attempt >= maxRetries || !isMidStreamFailure(err, connected)) throw err;
      safeEmit(() => opts.onRetry?.(attempt + 1));
      await sleep(baseDelay * (attempt + 1), opts.signal);
    }
  }
}

function dispatch(event: WireStreamEvent, toolIds: Map<number, string>, handlers: StreamHandlers | undefined): void {
  if (!handlers) return;
  if (event.type === 'content_block_start') {
    const block = event.content_block;
    if (block?.type === 'tool_use' && block.id && event.index !== undefined) {
      toolIds.set(event.index, block.id);
      const { id, name = '' } = block;
      safeEmit(() => handlers.onToolStart?.(id, name));
    }
    return;
  }
  if (event.type !== 'content_block_delta' || !event.delta) return;
  const delta = event.delta;
  if (delta.type === 'text_delta' && delta.text) {
    const text = delta.text;
    safeEmit(() => handlers.onText?.(text));
  } else if (delta.type === 'thinking_delta' && delta.thinking) {
    const thinking = delta.thinking;
    safeEmit(() => handlers.onThinking?.(thinking));
  } else if (delta.type === 'input_json_delta' && delta.partial_json && event.index !== undefined) {
    const id = toolIds.get(event.index);
    const fragment = delta.partial_json;
    if (id) safeEmit(() => handlers.onToolInput?.(id, fragment));
  }
}

/** Waits `ms`, rejecting early with an AbortError when the signal fires. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
