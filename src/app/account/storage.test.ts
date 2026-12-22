import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeProject } from '../../agents/testing/fakes';
import { createMemoryStorage } from '../../storage/memory';
import type { AppStorage } from '../../storage';
import { FakeDatabase } from './fake-db';
import { openAccountStorage, type AccountStorage } from './storage';

/** Local databases by name, as a browser keeps them between visits. */
function browser() {
  const databases = new Map<string, AppStorage>();
  return {
    databases,
    open: async (name: string) => {
      const inner = databases.get(name) ?? createMemoryStorage();
      databases.set(name, inner);
      return { ...inner, dbName: name, close: () => undefined };
    },
  };
}

/** The page's `window.claude`, for one person. */
function runtime(store: FakeDatabase | null, userId: string | null, delayMs = 0): void {
  const wait = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), delayMs));
  vi.stubGlobal('claude', {
    use: (name: string) => wait(name === 'db' ? (store?.client().db ?? null) : name === 'user' ? { id: async () => userId } : null),
  });
}

const open: AccountStorage[] = [];
async function start(b: ReturnType<typeof browser>): Promise<AccountStorage> {
  const storage = await openAccountStorage(b.open);
  open.push(storage);
  return storage;
}
const titles = async (s: AppStorage) => (await s.listProjects()).map((p) => p.title);

afterEach(() => {
  for (const s of open.splice(0)) s.account.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('openAccountStorage', () => {
  it('keeps two people who share a browser apart', async () => {
    const store = new FakeDatabase();
    const b = browser();
    runtime(store, 'u_ann');
    const ann = await start(b);
    expect(ann.dbName).toBe('codevid');
    await ann.putProject(makeProject({ title: 'By Ann' }));
    expect(await ann.account.waitFor('start', 1000)).toBe(true);
    await vi.waitFor(() => expect(store.paths('projects/')).toHaveLength(1), { timeout: 3000 });
    ann.close();

    runtime(store, 'u_ben');
    const ben = await start(b);
    expect(ben.dbName).toBe('codevid-u_ben');
    expect(await ben.account.waitFor('start', 1000)).toBe(true);
    expect(await titles(ben)).toEqual([]);
    ben.close();

    runtime(store, 'u_ann');
    const again = await start(b);
    expect(again.dbName).toBe('codevid');
    expect(await titles(again)).toEqual(['By Ann']);
  });

  it.each([
    ['no database', null, 'u_1'],
    ['nobody signed in', new FakeDatabase(), null],
  ])('works on this device only when the viewer has %s', async (_what, store, userId) => {
    runtime(store, userId);
    const storage = await start(browser());
    const states: string[] = [];
    storage.account.listen({ onStatus: (s) => states.push(s.state) });
    expect(states).toEqual(['off']);
    await storage.putProject(makeProject({ title: 'Here' }));
    expect(await titles(storage)).toEqual(['Here']);
  });

  it('does not hold up the start: a late answer connects, unless someone else is using the app', async () => {
    const store = new FakeDatabase();
    const b = browser();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const slowStart = async (user: string) => {
      runtime(store, user, 9000);
      const opening = start(b);
      await vi.advanceTimersByTimeAsync(4100);
      const storage = await opening;
      let state = '';
      storage.account.listen({ onStatus: (s) => (state = s.state) });
      expect(state).toBe('connecting');
      await vi.advanceTimersByTimeAsync(12_000);
      const later = state;
      storage.account.stop();
      return later;
    };
    expect(await slowStart('u_ann')).toBe('saved');
    expect(await slowStart('u_ben')).toBe('off');
  });
});
