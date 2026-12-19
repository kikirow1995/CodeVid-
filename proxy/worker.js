/**
 * CodeVid Studio — CORS relay for media provider APIs (Cloudflare Worker).
 *
 *   app → https://<this-worker>/<provider-host>/<path>?<query>
 *   worker → https://<provider-host>/<path>?<query>
 *
 * Only allow-listed provider hosts are reachable, only from origins listed in the
 * ALLOWED_ORIGINS variable. The worker stores nothing and logs nothing: API keys pass
 * through in request headers and are never written anywhere. Responses are streamed.
 */

/** Provider API hosts the relay forwards to. */
export const ALLOWED_HOSTS = Object.freeze([
  'api.openai.com',
  'api.elevenlabs.io',
  'generativelanguage.googleapis.com',
  'queue.fal.run',
  'fal.run',
  'rest.fal.ai',
  'fal.media',
]);

/** fal's per-app API hosts and its CDN for generated files (v3.fal.media, v3b.fal.media…). */
export const ALLOWED_HOST_SUFFIXES = Object.freeze(['.fal.run', '.fal.media']);

/** Hosts reachable only under a path prefix (fal results stored on Google Cloud Storage). */
const ALLOWED_PATH_PREFIXES = Object.freeze([['storage.googleapis.com', '/falserverless/']]);

/** Request headers passed upstream. Everything else (cookies, Origin, Referer, cf-*, x-forwarded-*) is dropped. */
const FORWARDED_REQUEST_HEADERS = new Set([
  'accept',
  'accept-language',
  'authorization',
  'content-type',
  'range',
  'if-none-match',
  'x-goog-api-key',
  'xi-api-key',
  'openai-organization',
  'openai-project',
]);

/** Response headers passed back (and exposed to the page). */
const FORWARDED_RESPONSE_HEADERS = Object.freeze([
  'content-type',
  'content-length',
  'content-range',
  'content-disposition',
  'accept-ranges',
  'etag',
  'last-modified',
  'retry-after',
  'request-id',
  'x-request-id',
  'x-fal-request-id',
  'openai-processing-ms',
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-reset-requests',
  'history-item-id',
  'character-cost',
]);

const ALLOWED_METHODS = 'GET, HEAD, POST, PUT, DELETE, OPTIONS';
const MAX_REQUEST_BYTES = 100 * 1024 * 1024;
const CREDENTIAL_HEADERS = ['authorization', 'x-goog-api-key', 'xi-api-key'];

function isForwardableRequestHeader(name) {
  const lower = name.toLowerCase();
  return FORWARDED_REQUEST_HEADERS.has(lower) || lower.startsWith('x-fal-');
}

/** True when https://<host><path> is a provider endpoint this relay may reach. */
export function isAllowedTarget(host, path) {
  const h = String(host || '').toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(h) || h.startsWith('.') || h.includes('..')) return false;
  if (ALLOWED_HOSTS.includes(h)) return true;
  if (ALLOWED_HOST_SUFFIXES.some((suffix) => h.endsWith(suffix) && h.length > suffix.length)) return true;
  return ALLOWED_PATH_PREFIXES.some(([prefixHost, prefix]) => h === prefixHost && String(path || '').startsWith(prefix));
}

/** "https://a.example, https://b.example/" → ["https://a.example", "https://b.example"]. */
export function parseOrigins(value) {
  return String(value || '')
    .split(/[\s,]+/)
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function originAllowed(origin, allowed) {
  if (!origin) return false;
  return allowed.includes('*') || allowed.includes(origin);
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Expose-Headers': FORWARDED_RESPONSE_HEADERS.join(', '),
    Vary: 'Origin',
  };
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** "/api.openai.com/v1/models" → { host: "api.openai.com", path: "/v1/models" }. */
function parseTarget(url) {
  const match = /^\/([^/]+)(\/.*)?$/.exec(url.pathname);
  if (!match) return null;
  return { host: match[1].toLowerCase(), path: match[2] || '/' };
}

function isRedirect(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function handle(request, env) {
  const origin = request.headers.get('Origin');
  const allowedOrigins = parseOrigins(env && env.ALLOWED_ORIGINS);
  if (!originAllowed(origin, allowedOrigins)) {
    // No CORS headers: the page can't read this, which is the point.
    return json(403, {
      error: 'origin_not_allowed',
      message: allowedOrigins.length ? 'This origin is not in ALLOWED_ORIGINS.' : 'Set the ALLOWED_ORIGINS variable on the worker.',
    });
  }
  const cors = corsHeaders(origin);
  const url = new URL(request.url);
  const target = parseTarget(url);
  if (!target) return json(404, { error: 'bad_path', message: 'Use /<provider-host>/<path>.' }, cors);
  if (!isAllowedTarget(target.host, target.path)) {
    return json(403, { error: 'host_not_allowed', message: `${target.host} is not a supported provider host.` }, cors);
  }

  if (request.method === 'OPTIONS') {
    const requested = (request.headers.get('Access-Control-Request-Headers') || '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h && isForwardableRequestHeader(h));
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': ALLOWED_METHODS,
        'Access-Control-Allow-Headers': requested.length ? requested.join(', ') : 'content-type',
        'Access-Control-Max-Age': '86400',
      },
    });
  }
  if (!ALLOWED_METHODS.split(', ').includes(request.method)) {
    return json(405, { error: 'method_not_allowed' }, { ...cors, Allow: ALLOWED_METHODS });
  }

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (isForwardableRequestHeader(name)) headers.set(name, value);
  }
  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const declared = Number(request.headers.get('Content-Length') || 0);
    if (declared > MAX_REQUEST_BYTES) return json(413, { error: 'too_large' }, cors);
    // Request bodies are small (JSON, a few reference images); buffering gives upstreams a Content-Length.
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_REQUEST_BYTES) return json(413, { error: 'too_large' }, cors);
  }

  let targetUrl = `https://${target.host}${target.path}${url.search}`;
  let upstream;
  try {
    upstream = await fetch(targetUrl, { method: request.method, headers, body, redirect: 'manual' });
    // Follow redirects ourselves: only to allowed hosts, never replaying credentials to another host.
    for (let hop = 0; hop < 3 && isRedirect(upstream.status); hop++) {
      const location = upstream.headers.get('Location');
      if (!location) break;
      const next = new URL(location, targetUrl);
      if (next.protocol !== 'https:' || !isAllowedTarget(next.hostname, next.pathname)) {
        return json(502, { error: 'redirect_not_allowed' }, cors);
      }
      if (next.hostname !== new URL(targetUrl).hostname) for (const name of CREDENTIAL_HEADERS) headers.delete(name);
      const method = upstream.status === 303 && request.method !== 'HEAD' ? 'GET' : request.method;
      if (method !== 'GET' && method !== 'HEAD') break; // request bodies are never replayed
      targetUrl = next.toString();
      upstream = await fetch(targetUrl, { method, headers, redirect: 'manual' });
    }
  } catch {
    return json(502, { error: 'upstream_unreachable', message: `Could not reach ${target.host}.` }, cors);
  }

  const responseHeaders = new Headers(cors);
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }
  // The runtime decodes compressed bodies, so the upstream length would be wrong.
  if (upstream.headers.has('Content-Encoding')) responseHeaders.delete('content-length');
  responseHeaders.set('Cache-Control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch {
      return json(500, { error: 'relay_error' });
    }
  },
};
