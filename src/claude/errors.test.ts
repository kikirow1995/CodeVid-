import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AnthropicError,
} from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeError, describeError, isClaudeError, redactSecrets, retryAfterMs, toClaudeError } from './errors';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET-abcdef';

function apiError(status: number | undefined, type: string, message: string, headers: Record<string, string> = {}, errorCode?: string): APIError {
  const body = { type: 'error', error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) } };
  return APIError.generate(status, body, undefined, new Headers(headers));
}

describe('toClaudeError', () => {
  it.each([
    [401, 'authentication_error', 'auth', 'Check your API key in Settings.'],
    [402, 'billing_error', 'billing', 'Add credits in the Claude Console (Billing), then try again.'],
    [403, 'permission_error', 'permission', undefined],
    [404, 'not_found_error', 'not_found', 'Pick another model in Settings, or choose Auto.'],
    [413, 'request_too_large', 'too_large', undefined],
    [429, 'rate_limit_error', 'rate_limited', undefined],
    [529, 'overloaded_error', 'overloaded', undefined],
    [500, 'api_error', 'unknown', 'Try again in a moment.'],
    [400, 'invalid_request_error', 'invalid_request', undefined],
  ])('maps HTTP %s (%s) to %s', (status, type, code, hint) => {
    const e = toClaudeError(apiError(status, type, 'upstream says no'));
    expect(e).toBeInstanceOf(ClaudeError);
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
    if (hint) expect(e.hint).toBe(hint);
    expect(e.message.length).toBeGreaterThan(5);
  });

  it('names the model when it is not available', () => {
    const e = toClaudeError(apiError(404, 'not_found_error', 'model: claude-opus-9'), { model: 'claude-opus-9' });
    expect(e.message).toBe('The model "claude-opus-9" isn\'t available to your API key.');
  });

  it('treats a 400 about the credit balance as billing', () => {
    const e = toClaudeError(apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'));
    expect(e.code).toBe('billing');
    expect(e.hint).toMatch(/Claude Console/);
  });

  it('treats the monthly spend cap as billing, not a rate limit', () => {
    const e = toClaudeError(apiError(429, 'rate_limit_error', 'limit', {}, 'enforced_spend_limit_reached'));
    expect(e.code).toBe('billing');
  });

  it('reads retry-after for rate limits', () => {
    const e = toClaudeError(apiError(429, 'rate_limit_error', 'slow down', { 'retry-after': '12' }));
    expect(e.retryAfterMs).toBe(12_000);
    expect(e.hint).toBe('Wait 12 s and try again.');
  });

  it('maps an in-stream error event (no HTTP status) by its type', () => {
    const e = toClaudeError(new APIError(undefined, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', undefined, 'overloaded_error'));
    expect(e.code).toBe('overloaded');
  });

  it('maps connection problems, timeouts and aborts', () => {
    expect(toClaudeError(new APIConnectionError({ message: 'Connection error.' })).code).toBe('network');
    expect(toClaudeError(new APIConnectionError({ message: 'x' }), { customBaseUrl: true }).hint).toMatch(/custom API address/);
    expect(toClaudeError(new APIConnectionTimeoutError()).code).toBe('network');
    expect(toClaudeError(new APIUserAbortError()).code).toBe('cancelled');
    expect(toClaudeError(new DOMException('aborted', 'AbortError')).code).toBe('cancelled');
    expect(toClaudeError(new TypeError('Failed to fetch')).code).toBe('network');
  });

  it('maps broken streams', () => {
    const garbled = new AnthropicError('Unexpected token');
    (garbled as { cause?: unknown }).cause = new SyntaxError('Unexpected token');
    expect(toClaudeError(garbled).message).toMatch(/garbled/);
    expect(toClaudeError(new AnthropicError('Received no data from the stream for 300s (streamIdleTimeout)')).code).toBe('network');
    expect(toClaudeError(new AnthropicError('request ended without sending any chunks')).code).toBe('network');
  });

  it('passes ClaudeErrors through and wraps anything else', () => {
    const original = new ClaudeError('refused', 'no');
    expect(toClaudeError(original)).toBe(original);
    expect(toClaudeError('weird').code).toBe('unknown');
  });

  it('never includes the API key in messages or hints', () => {
    const leaky = [
      apiError(400, 'invalid_request_error', `bad header x-api-key: ${KEY}`),
      apiError(500, 'api_error', `oops ${KEY}`),
      apiError(undefined as unknown as number, 'weird_error', `weird ${KEY}`),
      new AnthropicError(`stream broke ${KEY}`),
      new Error(`boom ${KEY}`),
    ];
    for (const err of leaky) {
      const e = toClaudeError(err, { secret: KEY });
      expect(describeError(e)).not.toContain(KEY);
      expect(describeError(e)).not.toContain('SECRETSECRET');
    }
    // Key-shaped strings are scrubbed even when the exact key isn't known.
    expect(describeError(toClaudeError(new Error(`boom ${KEY}`)))).not.toContain('SECRETSECRET');
  });
});

describe('helpers', () => {
  it('redacts secrets', () => {
    expect(redactSecrets(`a ${KEY} b`, KEY)).toBe('a [redacted] b');
    expect(redactSecrets('token sk-ant-abcdefghij')).toBe('token sk-ant-[redacted]');
  });

  it('parses retry-after variants', () => {
    expect(retryAfterMs(new Headers({ 'retry-after-ms': '1500' }))).toBe(1500);
    expect(retryAfterMs(new Headers({ 'retry-after': '3' }))).toBe(3000);
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(retryAfterMs(new Headers({ 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' }), now)).toBe(5000);
    expect(retryAfterMs(new Headers())).toBeUndefined();
    expect(retryAfterMs(undefined)).toBeUndefined();
  });

  it('recognises ClaudeError shapes', () => {
    expect(isClaudeError(new ClaudeError('auth', 'x'))).toBe(true);
    expect(isClaudeError({ name: 'ClaudeError' })).toBe(true);
    expect(isClaudeError(new Error('x'))).toBe(false);
    expect(describeError(new ClaudeError('auth', 'Bad key.', 'Fix it.'))).toBe('Bad key. Fix it.');
  });
});
