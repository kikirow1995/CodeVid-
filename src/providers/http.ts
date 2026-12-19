import type { ProviderId } from '../types';
import type { Bytes } from './bytes';
import {
  PROVIDER_NAMES,
  ProviderError,
  cancelledError,
  classifyHttpError,
  cleanDetail,
  isProviderError,
  makeError,
  parseRetryAfter,
} from './errors';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Per-provider HTTP settings. Keys only ever travel in headers set by the clients. */
export interface HttpClient {
  provider: ProviderId;
  /** Secrets scrubbed from any provider text we surface. */
  secrets: string[];
  /** CORS relay base (settings.providers.corsProxyUrl). */
  relay?: string;
  fetch: FetchLike;
}

export interface SendOptions {
  method?: string;
  headers?: Record<string, string>;
  /** JSON body (sets Content-Type). */
  json?: unknown;
  /** Raw body (FormData, string…). Must be replayable when retryRejected is set. */
  body?: BodyInit;
  /** Job signal: aborted by the user (cancelled) or the overall deadline (timeout). */
  signal?: AbortSignal;
  /** Limit for this single request including reading the body. */
  timeoutMs?: number;
  /** Retry once after a 429/503: the provider rejected the request without doing any work. */
  retryRejected?: boolean;
  /** Download progress 0–1 (needs Content-Length). */
  onProgress?(fraction: number): void;
}

// ─────────────────────────── relay ───────────────────────────

/** Validates and normalises the relay URL; throws a friendly error when it is unusable. */
export function relayBase(relay: string | undefined): string | undefined {
  const raw = relay?.trim();
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ProviderError('invalid', "The CORS relay URL in Settings isn't a valid URL. It should look like https://codevid-relay.you.workers.dev");
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new ProviderError('invalid', 'The CORS relay URL in Settings must start with https://');
  }
  if (parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new ProviderError('invalid', 'The CORS relay URL in Settings must not contain a query, fragment or credentials.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

/** `https://api.openai.com/v1/x?y` → `<relay>/api.openai.com/v1/x?y` when a relay is configured. */
export function routeUrl(url: string, relay?: string): string {
  const base = relayBase(relay);
  if (!base || url.startsWith('data:')) return url;
  const target = new URL(url);
  return `${base}/${target.host}${target.pathname}${target.search}`;
}

// ─────────────────────────── jobs, abort, sleep ───────────────────────────

export interface Job {
  signal: AbortSignal;
  dispose(): void;
}

/** One generation: follows the caller's signal and enforces the overall deadline. */
export function startJob(parent: AbortSignal | undefined, timeoutMs: number, provider: ProviderId): Job {
  const controller = new AbortController();
  const onAbort = () => controller.abort(cancelledError(provider));
  if (parent?.aborted) onAbort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(makeError('timeout', provider, { timeoutMs })), timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

export function abortError(signal: AbortSignal | undefined, provider: ProviderId): ProviderError {
  const reason: unknown = signal?.reason;
  return isProviderError(reason) ? reason : cancelledError(provider);
}

export function throwIfAborted(signal: AbortSignal | undefined, provider: ProviderId): void {
  if (signal?.aborted) throw abortError(signal, provider);
}

export function sleep(ms: number, signal: AbortSignal | undefined, provider: ProviderId): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal, provider));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal, provider));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// ─────────────────────────── requests ───────────────────────────

/** Fetch rejects with a TypeError for invalid header bytes too; catch that before it looks like CORS. */
function assertHeadersSafe(headers: Record<string, string>, provider: ProviderId): void {
  for (const value of Object.values(headers)) {
    if (/[^\t\x20-\x7e]/.test(value)) {
      throw new ProviderError(
        'auth',
        `The ${PROVIDER_NAMES[provider]} key contains line breaks or other characters that can't be sent. Paste it again in Settings.`,
        { provider },
      );
    }
  }
}

/**
 * Fetch rejects with an opaque TypeError for both CORS blocks and real network failures.
 * A no-cors probe of the same origin tells them apart: it succeeds when the host is reachable.
 */
async function classifyFetchFailure(http: HttpClient, target: string, viaRelay: boolean, cause: unknown): Promise<ProviderError> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new ProviderError('network', "You're offline. Reconnect and try again.", { provider: http.provider, cause });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    await http.fetch(`${new URL(target).origin}/`, {
      method: 'GET',
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    return makeError('cors', http.provider, { viaRelay, cause });
  } catch {
    return makeError('network', http.provider, { viaRelay, cause });
  } finally {
    clearTimeout(timer);
  }
}

async function errorFromResponse(http: HttpClient, res: Response): Promise<ProviderError> {
  let text = '';
  try {
    text = (await res.text()).slice(0, 64 * 1024);
  } catch {
    // Body unreadable: classify by status alone.
  }
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    // Not JSON: keep the text (proxies and gateways answer with HTML/plain text).
    if (/<html|<!doctype/i.test(text)) body = undefined;
  }
  const parsed = classifyHttpError(res.status, body);
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
  return makeError(parsed.code, http.provider, {
    status: res.status,
    detail: cleanDetail(parsed.detail, http.secrets),
    retryAfterMs,
  });
}

/**
 * One HTTP exchange: fetch + read the body inside the same abort/timeout scope, mapping every
 * failure to a ProviderError. `read` only sees successful responses.
 */
export async function request<T>(
  http: HttpClient,
  url: string,
  opts: SendOptions,
  read: (res: Response) => Promise<T>,
): Promise<T> {
  const target = routeUrl(url, http.relay);
  const viaRelay = target !== url;
  const headers: Record<string, string> = { ...opts.headers };
  let body = opts.body;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }
  assertHeadersSafe(headers, http.provider);

  for (let attempt = 0; ; attempt++) {
    throwIfAborted(opts.signal, http.provider);
    const controller = new AbortController();
    const onAbort = () => controller.abort(opts.signal?.reason);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let timedOut = false;
    const timer =
      opts.timeoutMs !== undefined
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, opts.timeoutMs)
        : undefined;
    let retryIn: number | undefined;
    try {
      let res: Response;
      try {
        res = await http.fetch(target, {
          method: opts.method ?? (body === undefined ? 'GET' : 'POST'),
          headers,
          body,
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        });
      } catch (error) {
        if (opts.signal?.aborted || timedOut || isProviderError(error)) throw error;
        throw await classifyFetchFailure(http, target, viaRelay, error);
      }
      if (!res.ok) {
        const error = await errorFromResponse(http, res);
        const rejected = res.status === 429 || res.status === 503;
        if (opts.retryRejected && attempt === 0 && rejected && error.code !== 'quota') {
          retryIn = Math.min(error.retryAfterMs ?? 2500, 15_000);
        } else {
          throw error;
        }
      } else {
        return await read(res);
      }
    } catch (error) {
      if (opts.signal?.aborted) throw abortError(opts.signal, http.provider);
      if (timedOut) throw makeError('timeout', http.provider, { timeoutMs: opts.timeoutMs, cause: error });
      if (isProviderError(error)) throw error;
      // Body stream failures after the headers arrived (connection dropped mid-download).
      throw makeError('network', http.provider, { viaRelay, cause: error });
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
    await sleep(retryIn ?? 0, opts.signal, http.provider);
  }
}

export function sendJson<T = unknown>(http: HttpClient, url: string, opts: SendOptions = {}): Promise<T> {
  return request(http, url, { ...opts, headers: { Accept: 'application/json', ...opts.headers } }, async (res) => {
    const text = await res.text();
    try {
      return (text ? JSON.parse(text) : {}) as T;
    } catch (cause) {
      throw makeError('unknown', http.provider, { status: res.status, detail: 'the response was not valid JSON', cause });
    }
  });
}

export interface Downloaded {
  bytes: Bytes;
  /** Content-Type header (may be generic; sniff the bytes too). */
  mime?: string;
}

export function sendBytes(http: HttpClient, url: string, opts: SendOptions = {}): Promise<Downloaded> {
  return request(http, url, opts, async (res) => ({
    bytes: await readBody(res, opts.onProgress),
    mime: res.headers.get('content-type') ?? undefined,
  }));
}

async function readBody(res: Response, onProgress?: (fraction: number) => void): Promise<Bytes> {
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onProgress || total <= 0) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const fraction = Math.min(1, received / total);
    if (fraction - lastReport >= 0.02 || fraction === 1) {
      lastReport = fraction;
      onProgress(fraction);
    }
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
