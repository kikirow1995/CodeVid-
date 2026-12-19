/**
 * Small helpers shared by the orchestrator internals: ids, cancellation, byte counting,
 * text trimming and human-readable errors.
 */
import { isClaudeError } from '../claude';
import type { TokenUsage } from '../types';

export function newId(prefix = ''): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, '').slice(0, 16) : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return prefix ? `${prefix}_${raw}` : raw;
}

/** Thrown (or used as abort reason) when a run is cancelled by the user. */
export class CancelledError extends Error {
  override readonly name = 'CancelledError';
  constructor(message = 'Cancelled') {
    super(message);
  }
}

/** A run-ending problem with a message written for the user (shown as the run's error). */
export class RunFailure extends Error {
  override readonly name = 'RunFailure';
}

export function isCancelled(e: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!e || typeof e !== 'object') return false;
  const name = (e as { name?: unknown }).name;
  if (name === 'AbortError' || name === 'CancelledError') return true;
  return isClaudeError(e) && e.code === 'cancelled';
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CancelledError();
}

/** A controller that aborts when `parent` aborts (and can be aborted on its own). */
export function childController(parent?: AbortSignal): { controller: AbortController; dispose(): void } {
  const controller = new AbortController();
  if (!parent) return { controller, dispose() {} };
  if (parent.aborted) {
    controller.abort(parent.reason);
    return { controller, dispose() {} };
  }
  const onAbort = () => controller.abort(parent.reason);
  parent.addEventListener('abort', onAbort, { once: true });
  return { controller, dispose: () => parent.removeEventListener('abort', onAbort) };
}

/** Resolves after `ms` (real time); rejects with CancelledError when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Settle with `promise`, or reject with CancelledError as soon as `signal` aborts — even when the
 * callee ignores its signal. A late rejection of `promise` is swallowed (no unhandled rejection).
 */
export function raceAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  promise.catch(() => undefined);
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new CancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new CancelledError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

function timeoutError(ms: number): Error {
  const err = new Error(`Timed out after ${Math.round(ms / 1000)} s`);
  err.name = 'TimeoutError';
  return err;
}

/**
 * Run `fn` with a signal that aborts after `ms` or when `parent` aborts. A timeout rejects with
 * an Error named 'TimeoutError'; a parent abort rejects with CancelledError. Both happen on time
 * even if `fn` ignores its signal.
 */
export async function withTimeout<T>(ms: number, parent: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (parent?.aborted) throw new CancelledError();
  const { controller, dispose } = childController(parent);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  try {
    return await raceAbort(Promise.resolve().then(() => fn(controller.signal)), controller.signal);
  } catch (e) {
    if (parent?.aborted) throw new CancelledError();
    if (timedOut) throw timeoutError(ms);
    throw e;
  } finally {
    clearTimeout(timer);
    dispose();
  }
}

/** UTF-8 byte length without allocating. */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/** Cut a string to at most `maxBytes` UTF-8 bytes (on a character boundary). */
export function truncateBytes(s: string, maxBytes: number, marker = '\n…[truncated]'): string {
  if (utf8Bytes(s) <= maxBytes) return s;
  const budget = Math.max(0, maxBytes - utf8Bytes(marker));
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (utf8Bytes(s.slice(0, mid)) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + marker;
}

export function truncate(s: string, max: number, marker = '…'): string {
  return s.length <= max ? s : s.slice(0, Math.max(0, max - marker.length)) + marker;
}

/** Keep the last `max` characters (streamed text shown in the feed). */
export function keepTail(s: string, max: number): string {
  return s.length <= max ? s : '…' + s.slice(s.length - max + 1);
}

export function countLines(s: string): number {
  if (!s) return 0;
  let n = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
  return s.endsWith('\n') ? n - 1 : n;
}

export function addUsage(a: TokenUsage, b: Partial<TokenUsage> | undefined): TokenUsage {
  if (!b) return a;
  return {
    input: a.input + (b.input ?? 0),
    output: a.output + (b.output ?? 0),
    cacheRead: a.cacheRead + (b.cacheRead ?? 0),
    cacheWrite: a.cacheWrite + (b.cacheWrite ?? 0),
  };
}

export function isUsage(v: unknown): v is TokenUsage {
  if (!v || typeof v !== 'object') return false;
  const u = v as Record<string, unknown>;
  return ['input', 'output', 'cacheRead', 'cacheWrite'].every((k) => typeof u[k] === 'number' && Number.isFinite(u[k] as number));
}

/** Message for the activity feed / run error. ClaudeError hints say how to fix the problem. */
export function friendlyError(e: unknown): string {
  if (isClaudeError(e)) {
    const hint = e.hint && !e.message.includes(e.hint) ? ` ${e.hint}` : '';
    return `${e.message}${hint}`.trim();
  }
  if (e && typeof e === 'object') {
    const name = (e as { name?: unknown }).name;
    if (name === 'AbortError' || name === 'CancelledError') return 'Cancelled';
    const msg = (e as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  if (typeof e === 'string' && e.trim()) return e.trim();
  return 'Something went wrong.';
}

export function uniq<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** "a, b and c" */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Strip a ```json fence and parse; tolerant of trailing commas. Returns undefined on failure. */
export function parseLooseJson(text: string): unknown {
  let t = text.trim();
  const fence = /^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(t);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    /* try a light repair below */
  }
  const start = t.search(/[[{]/);
  if (start < 0) return undefined;
  const open = t[start];
  const close = open === '{' ? '}' : ']';
  const end = t.lastIndexOf(close);
  if (end <= start) return undefined;
  const body = t.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
