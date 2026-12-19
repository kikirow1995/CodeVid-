/**
 * ClaudeError and the mapping from SDK / fetch failures to friendly, fixable messages.
 * Messages never contain the API key: every upstream text goes through redactSecrets().
 */
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AnthropicError,
  CredentialsError,
} from '@anthropic-ai/sdk';
import type { ClaudeErrorCode, ClaudeErrorShape } from '../services';

export class ClaudeError extends Error implements ClaudeErrorShape {
  override readonly name = 'ClaudeError' as const;
  constructor(
    readonly code: ClaudeErrorCode,
    message: string,
    readonly hint?: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export function isClaudeError(e: unknown): e is ClaudeError {
  return !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'ClaudeError';
}

/** "Message. Hint." — the one-line form used in AgentResult.error and test results. */
export function describeError(e: ClaudeErrorShape): string {
  return e.hint ? `${e.message} ${e.hint}` : e.message;
}

const KEY_LIKE = /sk-ant-[A-Za-z0-9_-]{6,}/g;

/** Removes the given secret and anything shaped like an Anthropic key from text. */
export function redactSecrets(text: string, secret?: string): string {
  let out = text;
  if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  return out.replace(KEY_LIKE, 'sk-ant-[redacted]');
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof APIUserAbortError) return true;
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  if (name === 'AbortError' || name === 'APIUserAbortError') return true;
  return isClaudeError(err) && err.code === 'cancelled';
}

export function cancelledError(): ClaudeError {
  return new ClaudeError('cancelled', 'Cancelled.');
}

interface HeaderBag {
  get(name: string): string | null;
}

/** Retry delay from `retry-after-ms` / `retry-after` (seconds or HTTP date). */
export function retryAfterMs(headers: unknown, now = Date.now()): number | undefined {
  if (!headers || typeof (headers as HeaderBag).get !== 'function') return undefined;
  const bag = headers as HeaderBag;
  const ms = Number.parseFloat(bag.get('retry-after-ms') ?? '');
  if (Number.isFinite(ms) && ms >= 0) return Math.round(ms);
  const raw = bag.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number.parseFloat(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

export interface ErrorContext {
  /** The API key in use: scrubbed from any upstream text. */
  secret?: string;
  /** Model the request named, for "model not available" messages. */
  model?: string;
  /** A custom base URL is configured (network errors then mention it). */
  customBaseUrl?: boolean;
}

/** Maps anything thrown while talking to Claude into a ClaudeError with a fix hint. */
export function toClaudeError(err: unknown, ctx: ErrorContext = {}): ClaudeError {
  if (isClaudeError(err)) return err;
  if (isAbortError(err)) return cancelledError();
  if (err instanceof CredentialsError) {
    return new ClaudeError('auth', 'No API key is set.', 'Add your Anthropic API key in Settings.');
  }
  if (err instanceof APIConnectionTimeoutError) {
    return new ClaudeError('network', 'The request to Claude timed out.', 'Check your connection and try again.');
  }
  if (err instanceof APIConnectionError) {
    const hint = ctx.customBaseUrl
      ? 'Check your internet connection and the custom API address in Settings (it must allow requests from this app).'
      : 'Check your internet connection and try again.';
    return new ClaudeError('network', "Couldn't reach the Claude API.", hint);
  }
  if (err instanceof APIError) return fromApiError(err, ctx);
  if (err instanceof AnthropicError) return fromStreamError(err, ctx);
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) {
    return new ClaudeError('network', "Couldn't reach the Claude API.", 'Check your internet connection and try again.');
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new ClaudeError('unknown', `Something went wrong talking to Claude: ${clip(redactSecrets(detail, ctx.secret))}`, 'Try again.');
}

function fromStreamError(err: AnthropicError, ctx: ErrorContext): ClaudeError {
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof SyntaxError) {
    return new ClaudeError('unknown', "Claude's reply arrived garbled and couldn't be read.", 'Try again.');
  }
  if (/streamIdleTimeout|no data from the stream/i.test(err.message)) {
    return new ClaudeError('network', 'Claude stopped sending data.', 'Check your connection and try again.');
  }
  if (/ended without|without sending any chunks|Unexpected event order/i.test(err.message)) {
    return new ClaudeError('network', 'The connection to Claude broke off.', 'Check your connection and try again.');
  }
  return new ClaudeError('unknown', `Claude's reply couldn't be read: ${clip(redactSecrets(err.message, ctx.secret))}`, 'Try again.');
}

function fromApiError(err: APIError, ctx: ErrorContext): ClaudeError {
  const status = err.status;
  // Widened: the API also sends types the SDK's union doesn't list yet (e.g. request_too_large).
  const type: string = err.type ?? '';
  const apiMessage = redactSecrets(err.apiMessage ?? '', ctx.secret);
  const make = (code: ClaudeErrorCode, message: string, hint?: string, retryAfter?: number) =>
    new ClaudeError(code, message, hint, status, retryAfter);

  if (status === 401 || type === 'authentication_error') {
    return make('auth', 'Your API key was rejected.', 'Check your API key in Settings.');
  }
  if (status === 402 || type === 'billing_error') {
    return make('billing', 'Your Anthropic account is out of credits.', 'Add credits in the Claude Console (Billing), then try again.');
  }
  if (status === 403 || type === 'permission_error') {
    return make('permission', "Your API key isn't allowed to do this.", "Check the key's workspace permissions in the Claude Console, or use another key in Settings.");
  }
  if (status === 404 || type === 'not_found_error') {
    const what = ctx.model ? `The model "${ctx.model}" isn't` : "This model isn't";
    return make('not_found', `${what} available to your API key.`, 'Pick another model in Settings, or choose Auto.');
  }
  if (status === 413 || type === 'request_too_large') {
    return make('too_large', 'The request is too large for Claude.', 'Use fewer or smaller images, or start a new chat.');
  }
  if (status === 429 || type === 'rate_limit_error') {
    if (err.errorCode === 'enforced_spend_limit_reached') {
      return make('billing', "You've reached your monthly spend limit.", 'Raise the limit in the Claude Console (Limits), or wait for it to reset.');
    }
    const wait = retryAfterMs(err.headers);
    const hint = wait !== undefined ? `Wait ${Math.max(1, Math.ceil(wait / 1000))} s and try again.` : 'Wait a minute and try again, or use fewer agents.';
    return make('rate_limited', 'Claude rate limit reached.', hint, wait);
  }
  if (status === 529 || status === 503 || type === 'overloaded_error') {
    return make('overloaded', 'Claude is overloaded right now.', 'Wait a minute and try again, or pick another model.', retryAfterMs(err.headers));
  }
  if (status === 504 || status === 408 || type === 'timeout_error') {
    return make('overloaded', 'Claude took too long to respond.', 'Try again in a moment.');
  }
  if (status === 400 || status === 422 || type === 'invalid_request_error') {
    if (/credit balance/i.test(apiMessage)) {
      return make('billing', 'Your Anthropic credit balance is too low.', 'Add credits in the Claude Console (Billing), then try again.');
    }
    const detail = apiMessage ? `: ${clip(apiMessage)}` : '.';
    return make('invalid_request', `Claude rejected the request${detail}`, 'Try again, or pick another model in Settings.');
  }
  if (status !== undefined && status >= 500) {
    return make('unknown', 'Claude had a server error.', 'Try again in a moment.');
  }
  const detail = apiMessage || redactSecrets(err.message, ctx.secret);
  return make('unknown', `Claude request failed${detail ? `: ${clip(detail)}` : '.'}`, 'Try again.');
}

function clip(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
