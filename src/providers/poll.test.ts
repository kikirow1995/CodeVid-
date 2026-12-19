import { describe, expect, it } from 'vitest';
import { ProviderError, isProviderError } from './errors';
import { startJob } from './http';
import { poll, type PollOptions } from './poll';

const base: PollOptions = { provider: 'fal', timeoutMs: 5_000, initialDelayMs: 1, maxDelayMs: 4, label: 'Rendering' };

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (isProviderError(error)) return error;
    throw error;
  }
  throw new Error('expected a ProviderError');
}

describe('poll', () => {
  it('reports progress until done', async () => {
    const updates: [number | undefined, string][] = [];
    let round = 0;
    const value = await poll(
      async () => {
        round++;
        if (round === 1) return { done: false, message: 'Waiting in the queue (position 2)…' };
        if (round === 2) return { done: false, progress: 0.5 };
        return { done: true, value: 'finished' };
      },
      { ...base, onProgress: (p, m) => updates.push([p, m]) },
    );
    expect(value).toBe('finished');
    expect(updates[0]).toEqual([undefined, 'Waiting in the queue (position 2)…']);
    expect(updates[1]?.[0]).toBe(0.5);
    expect(updates[1]?.[1]).toMatch(/^Rendering… \d+s$/);
  });

  it('rides out transient failures but not fatal ones', async () => {
    let round = 0;
    const value = await poll(async () => {
      round++;
      if (round <= 2) throw new ProviderError('network', 'blip', { provider: 'fal' });
      return { done: true, value: round };
    }, base);
    expect(value).toBe(3);

    let calls = 0;
    const fatal = await failure(
      poll(async () => {
        calls++;
        throw new ProviderError('auth', 'bad key', { provider: 'fal' });
      }, base),
    );
    expect(fatal.code).toBe('auth');
    expect(calls).toBe(1);

    const flaky = await failure(
      poll(async () => {
        throw new ProviderError('unknown', 'server error', { provider: 'fal', status: 502 });
      }, { ...base, maxErrors: 2 }),
    );
    expect(flaky.status).toBe(502);
  });

  it('stops with cancelled when the signal aborts mid-wait', async () => {
    const controller = new AbortController();
    const job = startJob(controller.signal, 60_000, 'gemini');
    const pending = poll(async () => ({ done: false }), { ...base, provider: 'gemini', signal: job.signal, initialDelayMs: 50, maxDelayMs: 50 });
    setTimeout(() => controller.abort(), 10);
    const error = await failure(pending);
    job.dispose();
    expect(error.code).toBe('cancelled');
  });

  it('gives up with timeout after the deadline', async () => {
    const error = await failure(poll(async () => ({ done: false }), { ...base, timeoutMs: 30, initialDelayMs: 5, maxDelayMs: 5 }));
    expect(error.code).toBe('timeout');
    expect(error.provider).toBe('fal');
  });
});
