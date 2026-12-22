import type { ProviderId } from '../types';
import { isProviderError, isTransient, makeError, type ProviderError } from './errors';
import { sleep, throwIfAborted } from './http';

export type PollResult<T> = { done: true; value: T } | { done: false; progress?: number; message?: string };

export interface PollOptions {
  provider: ProviderId;
  signal?: AbortSignal;
  /** Give up after this long (the job deadline usually fires first). */
  timeoutMs: number;
  initialDelayMs: number;
  maxDelayMs: number;
  /** Delay multiplier per round. */
  factor?: number;
  /** Consecutive transient failures (network blips, slow requests, 5xx, 429) tolerated before giving up. */
  maxErrors?: number;
  /** Which failures are worth retrying (default isTransient). The job signal ending always stops the loop. */
  retryable?(error: ProviderError): boolean;
  onProgress?(progress: number | undefined, message: string): void;
  /** Message while waiting when the check gives none, e.g. "Rendering video". */
  label: string;
}

function elapsedLabel(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

/** Polls a long-running job with exponential backoff, progress reports and abort/timeout handling. */
export async function poll<T>(check: () => Promise<PollResult<T>>, opts: PollOptions): Promise<T> {
  const started = Date.now();
  const factor = opts.factor ?? 1.5;
  const maxErrors = opts.maxErrors ?? 5;
  const retryable = opts.retryable ?? isTransient;
  let delay = opts.initialDelayMs;
  let errors = 0;
  for (;;) {
    throwIfAborted(opts.signal, opts.provider);
    let result: PollResult<T>;
    try {
      result = await check();
      errors = 0;
    } catch (error) {
      // A user cancel or the overall deadline aborts the job signal and ends the loop. A single failed
      // check (a blip, one request past its own time limit, a gateway 504) does not end the job.
      if (opts.signal?.aborted || !isProviderError(error) || !retryable(error) || ++errors > maxErrors) throw error;
      result = { done: false, message: `${opts.label} — connection hiccup, retrying…` };
      if (error.retryAfterMs) delay = Math.max(delay, Math.min(error.retryAfterMs, opts.maxDelayMs * 2));
    }
    if (result.done) return result.value;
    const elapsed = Date.now() - started;
    if (elapsed >= opts.timeoutMs) throw makeError('timeout', opts.provider, { timeoutMs: opts.timeoutMs });
    opts.onProgress?.(result.progress, result.message ?? `${opts.label}… ${elapsedLabel(elapsed)}`);
    await sleep(Math.min(delay, opts.timeoutMs - elapsed), opts.signal, opts.provider);
    delay = Math.min(opts.maxDelayMs, Math.round(delay * factor));
  }
}
