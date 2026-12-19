// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { isAllowedTarget, parseOrigins } from '../../proxy/worker.js';

const ORIGIN = 'https://app.example';
const ENV = { ALLOWED_ORIGINS: `${ORIGIN}, http://localhost:5173/` };
const RELAY = 'https://relay.example.workers.dev';

interface Upstream {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

let upstream: Upstream[];
let reply: (call: Upstream) => Response | Promise<Response>;

beforeEach(() => {
  upstream = [];
  reply = () => new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const body = init.body instanceof ArrayBuffer ? new TextDecoder().decode(init.body) : undefined;
    const call: Upstream = { url: String(input), method: init.method ?? 'GET', headers, body };
    upstream.push(call);
    return reply(call);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function relay(path: string, init: RequestInit & { origin?: string | null } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.origin !== null) headers.set('Origin', init.origin ?? ORIGIN);
  return worker.fetch(new Request(`${RELAY}${path}`, { ...init, headers }), ENV);
}

describe('relay origin checks', () => {
  it('refuses every request until ALLOWED_ORIGINS is set', async () => {
    const res = await worker.fetch(new Request(`${RELAY}/api.openai.com/v1/models`, { headers: { Origin: ORIGIN } }), {});
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'origin_not_allowed', message: 'Set the ALLOWED_ORIGINS variable on the worker.' });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(upstream).toHaveLength(0);
  });

  it('refuses unknown origins and requests without an Origin', async () => {
    const other = await relay('/api.openai.com/v1/models', { origin: 'https://evil.example' });
    expect(other.status).toBe(403);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const none = await relay('/api.openai.com/v1/models', { origin: null });
    expect(none.status).toBe(403);
    expect(upstream).toHaveLength(0);
  });

  it('accepts listed origins with or without a trailing slash in the setting', async () => {
    const res = await relay('/api.openai.com/v1/models', { origin: 'http://localhost:5173' });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('allows any origin only when explicitly set to *', async () => {
    const res = await worker.fetch(new Request(`${RELAY}/api.openai.com/v1/models`, { headers: { Origin: 'https://x.example' } }), {
      ALLOWED_ORIGINS: '*',
    });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://x.example');
  });
});

describe('relay preflight', () => {
  it('answers OPTIONS itself with only forwardable headers', async () => {
    const res = await relay('/generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'OPTIONS',
      headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-goog-api-key, Content-Type, x-evil' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-headers')).toBe('x-goog-api-key, content-type');
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, HEAD, POST, PUT, DELETE, OPTIONS');
    expect(res.headers.get('access-control-max-age')).toBe('86400');
    expect(res.headers.get('vary')).toBe('Origin');
    expect(upstream).toHaveLength(0);
  });

  it('refuses preflights for hosts outside the allowlist', async () => {
    const res = await relay('/evil.example/steal', { method: 'OPTIONS' });
    expect(res.status).toBe(403);
    expect(upstream).toHaveLength(0);
  });
});

describe('relay host allowlist', () => {
  it.each([
    ['/evil.example/x', 403],
    ['/api.openai.com/../evil.example/x', 403],
    ['/api.openai.com%2F..%2Fevil.example/x', 403],
    ['/api.openai.com:8443/v1/models', 403],
    ['/fal.media.evil.example/x', 403],
    ['/evilfal.media/x', 403],
    ['/storage.googleapis.com/other-bucket/x.png', 403],
    ['/', 404],
  ])('rejects %s', async (path, status) => {
    const res = await relay(path);
    expect(res.status).toBe(status);
    if (status === 403) expect(await res.json()).toMatchObject({ error: 'host_not_allowed' });
    expect(upstream).toHaveLength(0);
  });

  it.each([
    ['/api.elevenlabs.io/v1/text-to-speech/abc?output_format=mp3_44100_128', 'https://api.elevenlabs.io/v1/text-to-speech/abc?output_format=mp3_44100_128'],
    ['/queue.fal.run/kling/v4/requests/r1/status?logs=1', 'https://queue.fal.run/kling/v4/requests/r1/status?logs=1'],
    ['/v3.fal.media/files/abc/out.mp4', 'https://v3.fal.media/files/abc/out.mp4'],
    ['/storage.googleapis.com/falserverless/x.png', 'https://storage.googleapis.com/falserverless/x.png'],
    ['/API.OpenAI.com/v1/models', 'https://api.openai.com/v1/models'],
  ])('forwards %s', async (path, target) => {
    const res = await relay(path);
    expect(res.status).toBe(200);
    expect(upstream.map((u) => u.url)).toEqual([target]);
  });

  it('rejects methods it does not relay', async () => {
    const res = await relay('/api.openai.com/v1/models', { method: 'PATCH' });
    expect(res.status).toBe(405);
    expect(upstream).toHaveLength(0);
  });
});

describe('relay header and body handling', () => {
  it('forwards credentials and content headers but drops cookies, origin and client details', async () => {
    await relay('/api.openai.com/v1/images/generations', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'a cat' }),
      headers: {
        Authorization: 'Bearer sk-test',
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Cookie: 'session=1',
        Referer: 'https://app.example/studio',
        'X-Forwarded-For': '203.0.113.9',
        'CF-Connecting-IP': '203.0.113.9',
        'x-fal-runner-hint': 'h',
      },
    });
    const [call] = upstream;
    expect(call?.method).toBe('POST');
    expect(call?.body).toBe('{"prompt":"a cat"}');
    expect(call?.headers).toEqual({
      accept: 'application/json',
      authorization: 'Bearer sk-test',
      'content-type': 'application/json',
      'x-fal-runner-hint': 'h',
    });
  });

  it('returns only safe response headers, exposes them, and never caches', async () => {
    reply = () =>
      new Response('audio-bytes', {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Set-Cookie': 'tracking=1',
          Server: 'upstream',
          'x-request-id': 'req_123',
          'Retry-After': '3',
        },
      });
    const res = await relay('/api.openai.com/v1/audio/speech', { method: 'POST', body: '{}' });
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('x-request-id')).toBe('req_123');
    expect(res.headers.get('retry-after')).toBe('3');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('server')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-expose-headers')).toContain('x-request-id');
    expect(await res.text()).toBe('audio-bytes');
  });

  it('streams the upstream body and passes error statuses through', async () => {
    reply = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"error":'));
            controller.enqueue(new TextEncoder().encode('"quota"}'));
            controller.close();
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    const res = await relay('/api.openai.com/v1/models');
    expect(res.status).toBe(429);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await res.json()).toEqual({ error: 'quota' });
  });

  it('drops Content-Length when the upstream body was compressed', async () => {
    reply = () => new Response('x', { headers: { 'Content-Encoding': 'gzip', 'Content-Length': '999', 'Content-Type': 'text/plain' } });
    const res = await relay('/api.openai.com/v1/models');
    expect(res.headers.get('content-length')).toBeNull();
  });

  it('reports unreachable upstreams as 502 with CORS headers', async () => {
    reply = () => Promise.reject(new TypeError('network down'));
    const res = await relay('/api.openai.com/v1/models');
    expect(res.status).toBe(502);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({ error: 'upstream_unreachable' });
  });
});

describe('relay redirects', () => {
  it('follows redirects to allowed hosts without replaying credentials to another host', async () => {
    reply = (call) =>
      call.url.startsWith('https://queue.fal.run/')
        ? new Response(null, { status: 302, headers: { Location: 'https://v3.fal.media/files/out.mp4' } })
        : new Response('video', { headers: { 'Content-Type': 'video/mp4' } });
    const res = await relay('/queue.fal.run/kling/v4/requests/r1', { headers: { Authorization: 'Key secret' } });
    expect(await res.text()).toBe('video');
    expect(upstream.map((u) => u.url)).toEqual(['https://queue.fal.run/kling/v4/requests/r1', 'https://v3.fal.media/files/out.mp4']);
    expect(upstream[0]?.headers.authorization).toBe('Key secret');
    expect(upstream[1]?.headers.authorization).toBeUndefined();
  });

  it('keeps credentials on same-host redirects', async () => {
    reply = (call) =>
      call.url.endsWith('/old')
        ? new Response(null, { status: 307, headers: { Location: '/v1beta/new' } })
        : new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    await relay('/generativelanguage.googleapis.com/v1beta/old', { headers: { 'x-goog-api-key': 'AIza-test' } });
    expect(upstream[1]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/new');
    expect(upstream[1]?.headers['x-goog-api-key']).toBe('AIza-test');
  });

  it('refuses redirects that leave the allowlist', async () => {
    reply = () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/collect' } });
    const res = await relay('/api.openai.com/v1/models', { headers: { Authorization: 'Bearer sk-test' } });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'redirect_not_allowed' });
    expect(upstream).toHaveLength(1);
  });
});

describe('relay helpers', () => {
  it('matches hosts exactly, by fal suffix, or by storage path prefix', () => {
    expect(isAllowedTarget('api.openai.com', '/v1/models')).toBe(true);
    expect(isAllowedTarget('fal.media', '/x')).toBe(true);
    expect(isAllowedTarget('my-app.fal.run', '/')).toBe(true);
    expect(isAllowedTarget('.fal.run', '/')).toBe(false);
    expect(isAllowedTarget('api.openai.com.evil.example', '/')).toBe(false);
    expect(isAllowedTarget('storage.googleapis.com', '/falserverless/a.png')).toBe(true);
    expect(isAllowedTarget('storage.googleapis.com', '/bucket/a.png')).toBe(false);
    expect(isAllowedTarget('a..fal.media', '/')).toBe(false);
  });

  it('parses comma- or space-separated origins', () => {
    expect(parseOrigins('https://a.example/, https://b.example  http://localhost:5173')).toEqual([
      'https://a.example',
      'https://b.example',
      'http://localhost:5173',
    ]);
    expect(parseOrigins(undefined)).toEqual([]);
  });
});
