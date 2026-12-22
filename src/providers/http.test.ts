import { describe, expect, it } from 'vitest';
import { classifyHttpError, isProviderError, redact, type ProviderError } from './errors';
import { relayBase, routeUrl, sendJson, startJob, type HttpClient } from './http';
import { hang, jsonResponse, mockFetch } from './testing/mock-fetch';

const KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';

function client(fetch: HttpClient['fetch'], relay?: string, provider: HttpClient['provider'] = 'openai'): HttpClient {
  return { provider, secrets: [KEY], relay, fetch };
}

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (isProviderError(error)) return error;
    throw error;
  }
  throw new Error('expected a ProviderError');
}

describe('relay URL rewriting', () => {
  it('leaves URLs alone without a relay', () => {
    expect(routeUrl('https://api.openai.com/v1/models')).toBe('https://api.openai.com/v1/models');
    expect(routeUrl('https://api.openai.com/v1/models', '  ')).toBe('https://api.openai.com/v1/models');
  });

  it('routes <relay>/<host>/<path>?<query>', () => {
    expect(routeUrl('https://api.openai.com/v1/images/generations?x=1&y=2', 'https://relay.example.workers.dev/')).toBe(
      'https://relay.example.workers.dev/api.openai.com/v1/images/generations?x=1&y=2',
    );
    expect(routeUrl('https://queue.fal.run/kling/v4/requests/r1/status?logs=1', 'https://example.com/relay//')).toBe(
      'https://example.com/relay/queue.fal.run/kling/v4/requests/r1/status?logs=1',
    );
    expect(routeUrl('https://v3.fal.media/files/a.mp4', 'http://localhost:8787')).toBe('http://localhost:8787/v3.fal.media/files/a.mp4');
  });

  it('never routes data: URLs', () => {
    expect(routeUrl('data:image/png;base64,AAAA', 'https://relay.example.dev')).toBe('data:image/png;base64,AAAA');
  });

  it('rejects unusable relay URLs with a friendly message', () => {
    expect(() => relayBase('not a url')).toThrow(/isn't a valid URL/);
    expect(() => relayBase('http://relay.example.com')).toThrow(/https/);
    expect(() => relayBase('https://relay.example.com/?key=1')).toThrow(/query/);
    expect(relayBase('https://relay.example.com/base/')).toBe('https://relay.example.com/base');
  });

  it('sends requests through the relay with headers intact', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ ok: true }));
    await sendJson(client(fetch, 'https://relay.example.dev'), 'https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${KEY}` } });
    expect(calls[0]?.url).toBe('https://relay.example.dev/api.openai.com/v1/models');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
  });
});

describe('HTTP error mapping', () => {
  it('maps 401 to auth without leaking the key', async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ error: { message: `Incorrect API key provided: ${KEY}. You can find your API key at https://platform.openai.com.`, type: 'invalid_request_error', code: 'invalid_api_key' } }, 401),
    );
    const error = await failure(sendJson(client(fetch), 'https://api.openai.com/v1/models'));
    expect(error.code).toBe('auth');
    expect(error.status).toBe(401);
    expect(error.message).toBe('OpenAI rejected the API key. Check your OpenAI key in Settings.');
    expect(error.message).not.toContain('sk-');
  });

  it('separates quota from rate limits', async () => {
    const quota = mockFetch(() => jsonResponse({ error: { message: 'You exceeded your current quota.', code: 'insufficient_quota' } }, 429));
    const q = await failure(sendJson(client(quota.fetch), 'https://api.openai.com/v1/x'));
    expect(q.code).toBe('quota');
    expect(q.message).toMatch(/Billing/);

    const rate = mockFetch(() => jsonResponse({ error: { message: 'Rate limit reached for requests' } }, 429, { 'Retry-After': '7' }));
    const r = await failure(sendJson(client(rate.fetch), 'https://api.openai.com/v1/x'));
    expect(r.code).toBe('rate_limited');
    expect(r.retryAfterMs).toBe(7000);
    expect(r.message).toMatch(/about 7 s/);
  });

  it('reports safety blocks with the provider reason', async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ error: { message: 'Your request was rejected by the safety system: violence.', code: 'moderation_blocked' } }, 400),
    );
    const error = await failure(sendJson(client(fetch), 'https://api.openai.com/v1/images/generations', { json: {} }));
    expect(error.code).toBe('policy');
    expect(error.message).toContain('safety system: violence');
    expect(error.message).toMatch(/Rephrase the prompt/);
  });

  it('classifies Google, ElevenLabs and fal error bodies', () => {
    expect(classifyHttpError(400, { error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }).code).toBe('auth');
    expect(classifyHttpError(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details. limit: 0', status: 'RESOURCE_EXHAUSTED' } }).code).toBe('quota');
    // Google's real free-tier answer for a paid-only model: a zero limit plus "Please retry in …". Waiting never helps.
    const zeroQuota = {
      error: {
        code: 429,
        message:
          'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-3\nPlease retry in 46.146518417s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure' }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '46s' }],
      },
    };
    expect(classifyHttpError(429, zeroQuota).code).toBe('quota');
    // The same wording with a non-zero per-minute limit is a real (temporary) rate limit.
    const perMinute = structuredClone(zeroQuota);
    perMinute.error.message = perMinute.error.message.replace('limit: 0,', 'limit: 10,');
    expect(classifyHttpError(429, perMinute).code).toBe('rate_limited');
    expect(classifyHttpError(429, { error: { message: 'Quota exceeded for metric: x, limit: 0. Please retry in 5s.', status: 'RESOURCE_EXHAUSTED' } }).code).toBe('quota');
    expect(classifyHttpError(429, { error: { message: 'Quota exceeded for metric: x, limit: 0.5. Please retry in 5s.', status: 'RESOURCE_EXHAUSTED' } }).code).toBe('rate_limited');
    expect(classifyHttpError(429, { error: { message: 'Quota exceeded for requests per minute. Please retry in 21.4s.', status: 'RESOURCE_EXHAUSTED' } }).code).toBe('rate_limited');
    expect(classifyHttpError(400, { error: { message: 'Image generation blocked', status: 'INVALID_ARGUMENT', details: [{ reason: 'IMAGE_SAFETY' }] } }).code).toBe('policy');
    expect(classifyHttpError(401, { detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }).code).toBe('quota');
    expect(classifyHttpError(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } }).code).toBe('auth');
    const scoped = classifyHttpError(401, { detail: { status: 'missing_permissions', message: 'The API key is missing the permission voices_read.' } });
    expect(scoped).toEqual({ code: 'auth', detail: 'The API key is missing the permission voices_read.' });
    expect(classifyHttpError(429, { detail: { status: 'too_many_concurrent_requests', message: 'Too many concurrent requests.' } }).code).toBe('rate_limited');
    expect(classifyHttpError(422, { detail: [{ loc: ['body', 'prompt'], msg: 'Content flagged by the content checker', type: 'content_policy_violation' }] }).code).toBe('policy');
    expect(classifyHttpError(422, { detail: [{ loc: ['body', 'duration'], msg: 'Input should be less than 31', type: 'less_than' }] })).toEqual({
      code: 'invalid',
      detail: 'duration: Input should be less than 31',
    });
    expect(classifyHttpError(403, { detail: 'User is locked. Reason: Exhausted balance.' }).code).toBe('quota');
    expect(classifyHttpError(400, { detail: 'safety_tolerance must be between 1 and 6' }).code).toBe('invalid');
    expect(classifyHttpError(503, 'Service Unavailable').code).toBe('unknown');
  });

  it('redacts key-shaped strings from provider text', () => {
    expect(redact(`bad key ${KEY}`, [KEY])).toBe('bad key [key]');
    expect(redact('masked sk-abc***wxyz here')).toBe('masked [key] here');
    expect(redact('google AIzaSyA1234567890abcdefghijklmn')).toBe('google [key]');
    expect(redact('fal 0b5c3b9e-1234-4a6b-9c8d-0123456789ab:0123456789abcdef0123')).toBe('fal [key]');
  });
});

describe('transport failures', () => {
  it('tells CORS blocks from network failures with a no-cors probe', async () => {
    const cors = mockFetch((req) => (req.mode === 'no-cors' ? new Response(null) : Promise.reject(new TypeError('Failed to fetch'))));
    const corsError = await failure(sendJson(client(cors.fetch, undefined, 'elevenlabs'), 'https://api.elevenlabs.io/v1/user'));
    expect(corsError.code).toBe('cors');
    expect(corsError.message).toMatch(/CORS relay/);
    expect(cors.calls[1]).toMatchObject({ url: 'https://api.elevenlabs.io/', mode: 'no-cors' });
    expect(cors.calls[1]?.headers['xi-api-key']).toBeUndefined();

    const offline = mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const networkError = await failure(sendJson(client(offline.fetch), 'https://api.openai.com/v1/models'));
    expect(networkError.code).toBe('network');
  });

  it('blames the relay when routed through it', async () => {
    const { fetch } = mockFetch((req) => (req.mode === 'no-cors' ? new Response(null) : Promise.reject(new TypeError('Failed to fetch'))));
    const error = await failure(sendJson(client(fetch, 'https://relay.example.dev'), 'https://api.openai.com/v1/models'));
    expect(error.code).toBe('cors');
    expect(error.message).toMatch(/ALLOWED_ORIGINS/);
  });

  it('rejects keys with invalid header characters before fetching', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({}));
    const error = await failure(sendJson(client(fetch), 'https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer sk-abc\ndef' } }));
    expect(error.code).toBe('auth');
    expect(calls).toHaveLength(0);
  });

  it('maps user aborts to cancelled and slow requests to timeout', async () => {
    const controller = new AbortController();
    const { fetch } = mockFetch(() => hang());
    const pending = sendJson(client(fetch), 'https://api.openai.com/v1/models', { signal: controller.signal });
    controller.abort();
    expect((await failure(pending)).code).toBe('cancelled');

    const slow = await failure(sendJson(client(fetch), 'https://api.openai.com/v1/models', { timeoutMs: 20 }));
    expect(slow.code).toBe('timeout');

    const job = startJob(undefined, 20, 'openai');
    const deadline = await failure(sendJson(client(fetch), 'https://api.openai.com/v1/models', { signal: job.signal }));
    job.dispose();
    expect(deadline.code).toBe('timeout');
    expect(deadline.message).toMatch(/took too long/);
  });

  it('retries once after a rejected (429/503) request when asked', async () => {
    const { fetch, calls } = mockFetch((_req, i) =>
      i === 0 ? jsonResponse({ error: { message: 'Rate limit reached' } }, 429, { 'Retry-After': '0' }) : jsonResponse({ ok: 1 }),
    );
    const result = await sendJson<{ ok: number }>(client(fetch), 'https://api.openai.com/v1/x', { json: { a: 1 }, retryRejected: true });
    expect(result.ok).toBe(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual({ a: 1 });
  });

  it('reports unreadable JSON as an unexpected error', async () => {
    const { fetch } = mockFetch(() => new Response('<html>oops</html>', { status: 200 }));
    expect((await failure(sendJson(client(fetch), 'https://api.openai.com/v1/x'))).code).toBe('unknown');
  });
});
