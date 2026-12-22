import { afterEach, describe, expect, it, vi } from 'vitest';

type Doc = { featurePolicy?: { allowsFeature(name: string): boolean } };
const nav = navigator as unknown as { wakeLock?: unknown };

/** The module keeps the lock it holds: a fresh copy per test. */
async function load() {
  vi.resetModules();
  return import('./wake-lock');
}

function fakeWakeLock() {
  const release = vi.fn(async () => undefined);
  const request = vi.fn(async () => ({ release, addEventListener: vi.fn() }));
  Object.defineProperty(nav, 'wakeLock', { value: { request }, configurable: true });
  return { request, release };
}

afterEach(() => {
  delete nav.wakeLock;
  delete (document as unknown as Doc).featurePolicy;
});

describe('setKeepAwake', () => {
  it('holds one lock while work runs and lets go after it', async () => {
    const { request, release } = fakeWakeLock();
    const { isHoldingWakeLock, setKeepAwake } = await load();
    setKeepAwake(true);
    setKeepAwake(true);
    await vi.waitFor(() => expect(isHoldingWakeLock()).toBe(true));
    expect(request).toHaveBeenCalledOnce();
    setKeepAwake(false);
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(isHoldingWakeLock()).toBe(false);
  });

  it('does not ask where the surrounding page forbids it (inside Claude)', async () => {
    const { request } = fakeWakeLock();
    (document as unknown as Doc).featurePolicy = { allowsFeature: (name) => name !== 'screen-wake-lock' };
    const { isHoldingWakeLock, setKeepAwake } = await load();
    setKeepAwake(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(request).not.toHaveBeenCalled();
    expect(isHoldingWakeLock()).toBe(false);
  });
});
