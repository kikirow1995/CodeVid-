/**
 * actions.init(): first launch vs returning user, routes from the URL, Home Screen shortcut
 * intents (also across onboarding), Claude-app defaults and start-up failure reporting.
 * init() runs once per page, so every test boots a fresh module graph.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../types';
import type { AppStorage } from '../storage/types';
import type { AccountStorage } from './account/storage';
import { FakeDatabase } from './account/fake-db';

const fakes = vi.hoisted(() => ({
  storage: null as unknown,
  storageError: null as Error | null,
  inClaude: false,
  createStorageCalls: 0,
}));

vi.mock('../claude', async (importOriginal) => {
  const real = await importOriginal<typeof import('../claude')>();
  return { ...real, createConnection: () => null, detectClaudeApp: async () => fakes.inClaude };
});
vi.mock('../agents', () => ({ createOrchestrator: () => ({ start: () => undefined, active: () => [] }) }));
vi.mock('../preview', async (importOriginal) => ({ ...(await importOriginal<typeof import('../preview')>()), createPreviewService: () => ({}) }));
vi.mock('../providers', () => ({ PROVIDERS: [], createProviderService: () => ({ configured: () => [], isAvailable: () => false }) }));
vi.mock('../shortcuts', () => ({
  createShortcutService: () => ({ ensureSeeded: async () => undefined, get: async () => undefined, recordUse: async () => undefined }),
}));
vi.mock('../storage', async (importOriginal) => {
  const real = await importOriginal<typeof import('../storage')>();
  return {
    ...real,
    createStorage: async () => {
      fakes.createStorageCalls++;
      if (fakes.storageError) throw fakes.storageError;
      return fakes.storage;
    },
  };
});

let stopRouter: (() => void) | null = null;

afterEach(() => {
  stopRouter?.();
  stopRouter = null;
  fakes.storageError = null;
  fakes.inClaude = false;
  fakes.createStorageCalls = 0;
});

interface BootOptions {
  stored?: Partial<Settings>;
  url?: string;
  inClaude?: boolean;
  seed?: (s: AppStorage) => Promise<void>;
  /** Keep work in this account database too; `connect` says when it answers. */
  account?: FakeDatabase;
  connect?: (storage: AccountStorage) => void;
}

async function boot(opts: BootOptions = {}) {
  vi.resetModules();
  const { createMemoryStorage } = await import('../storage/memory');
  const { DEFAULT_SETTINGS } = await import('./defaults');
  const storage = createMemoryStorage();
  if (opts.stored) await storage.saveSettings({ ...structuredClone(DEFAULT_SETTINGS), ...opts.stored });
  await opts.seed?.(storage);
  fakes.storage = storage;
  if (opts.account) {
    const { createAccountStorage } = await import('./account/storage');
    const synced = createAccountStorage(storage, { quietMs: 1, maxWaitMs: 5, retryMs: 2 });
    const connect = opts.connect ?? ((s) => s.account.connect({ db: opts.account!.client().db, userId: 'u_1' }));
    connect(synced);
    fakes.storage = synced;
  }
  fakes.inClaude = opts.inClaude ?? !!opts.account;
  history.replaceState(null, '', opts.url ?? '/');
  const { actions } = await import('./actions');
  const state = await import('./state');
  stopRouter = (await import('./router')).stopRouter;
  await actions.init();
  return { actions, state, storage };
}

describe('actions.init', () => {
  it('first launch: onboarding, default settings, a warning when data cannot be saved', async () => {
    const { state } = await boot({ url: '/#/settings' });
    expect(state.appError.value).toBeNull();
    expect(state.appReady.value).toBe(true);
    expect(state.route.value).toEqual({ name: 'onboarding' });
    expect(state.settings.value.onboarded).toBe(false);
    expect(state.settings.value.connection.mode).toBe('api');
    expect(state.inClaudeApp.value).toBe(false);
    expect(state.connectionState.value.status).toBe('missing');
    expect(state.toasts.value.map((t) => t.message).join(' ')).toMatch(/isn't saving data/);
  });

  it('returning user: lands on the screen in the URL and opens a studio project', async () => {
    const settingsBoot = await boot({ stored: { onboarded: true }, url: '/#/settings/connection' });
    expect(settingsBoot.state.route.value).toEqual({ name: 'settings', section: 'connection' });
    stopRouter?.();

    const seed = async (s: AppStorage) => {
      await s.putProject({
        id: 'p1',
        title: 'Saved film',
        kind: 'movie',
        style: 'auto',
        aspect: '16:9',
        files: {},
        assets: [],
        messages: [],
        versions: [],
        createdAt: 1,
        updatedAt: 1,
      });
    };
    const { state } = await boot({ stored: { onboarded: true }, url: '/#/studio/p1/code', seed });
    expect(state.route.value).toMatchObject({ name: 'studio', projectId: 'p1', tab: 'code' });
    await vi.waitFor(() => expect(state.currentProject.value?.title).toBe('Saved film'));
    expect(state.projectList.value.map((p) => p.id)).toEqual(['p1']);
  });

  it('a Home Screen shortcut (?new=game) creates that kind of project and drops the parameter', async () => {
    const { state } = await boot({ stored: { onboarded: true }, url: '/?new=game' });
    await vi.waitFor(() => expect(state.route.value.name).toBe('studio'));
    expect(state.currentProject.value?.kind).toBe('game');
    expect(location.search).toBe('');
    expect(location.hash).toBe(`#/studio/${state.currentProject.value?.id}`);
  });

  it('a shortcut used before onboarding waits until onboarding is complete', async () => {
    const { actions, state, storage } = await boot({ url: '/?new=video' });
    expect(state.route.value).toEqual({ name: 'onboarding' });
    expect(location.search).toBe('');
    expect(await storage.listProjects()).toEqual([]);
    await actions.completeOnboarding();
    await vi.waitFor(() => expect(state.route.value.name).toBe('studio'));
    expect(state.currentProject.value?.kind).toBe('video');
    expect((await storage.loadSettings())?.onboarded).toBe(true);
  });

  it('inside the Claude app without a key, the Claude account is the default connection', async () => {
    const { state } = await boot({ inClaude: true });
    expect(state.inClaudeApp.value).toBe(true);
    expect(state.settings.value.connection.mode).toBe('claude-app');
    expect(state.toasts.value.map((t) => t.message).join(' ')).toMatch(/Export projects to keep them/);
  });

  it('runs once, and reports a start-up failure instead of throwing', async () => {
    const { actions } = await boot({ stored: { onboarded: true } });
    await actions.init();
    expect(fakes.createStorageCalls).toBe(1);

    vi.resetModules();
    fakes.storageError = new Error('disk on fire');
    const fresh = await import('./actions');
    const state = await import('./state');
    await expect(fresh.actions.init()).resolves.toBeUndefined();
    expect(state.appReady.value).toBe(false);
    expect(state.appError.value).toMatch(/CodeVid couldn't start: .*disk on fire.* Reload the page/);
  });
});

describe('with the user\'s Claude account', () => {
  /** An account in which another device has saved a project and finished the welcome tour. */
  async function usedAccount(): Promise<FakeDatabase> {
    const account = new FakeDatabase();
    const { actions, state } = await boot({ account });
    await actions.completeOnboarding();
    await actions.createProject({ kind: 'video', title: 'Made on my phone' });
    await actions.updateSettings({ run: { effort: 'high' } });
    await vi.waitFor(() => expect(state.accountStatus.value?.state).toBe('saved'));
    await vi.waitFor(() => expect(account.paths('projects/')).toHaveLength(1));
    await vi.waitFor(() => expect(account.dump()).toContain('"effort":"high"'));
    stopRouter?.();
    return account;
  }

  it('a new device starts where the others are, without the welcome tour', async () => {
    const { state } = await boot({ account: await usedAccount() });
    expect(state.route.value).toEqual({ name: 'projects' });
    expect(state.settings.value).toMatchObject({ onboarded: true, run: { effort: 'high' }, connection: { mode: 'claude-app' } });
    await vi.waitFor(() => expect(state.projectList.value.map((p) => p.title)).toEqual(['Made on my phone']));
    expect(state.savesToAccount.value).toBe(true);
    // Memory storage is no reason to worry here.
    expect(state.toasts.value.map((t) => t.message)).toEqual([]);
  });

  it('opens a project that is still on its way from the account', async () => {
    const account = await usedAccount();
    const id = account.paths('projects/')[0].slice('projects/'.length);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const connect = (s: AccountStorage) => {
      const { db } = account.client();
      const doc = (path: string): ReturnType<typeof db.doc> => {
        const ref = db.doc(path);
        return {
          ...ref,
          collection: (name) => {
            const all = ref.collection(name);
            // The project's content takes its time.
            return { ...all, doc: (key) => (name === 'parts' ? { ...all.doc(key), get: () => held.then(() => all.doc(key).get()) } : all.doc(key)) };
          },
        };
      };
      s.account.connect({ db: { doc }, userId: 'u_1' });
    };
    const { state } = await boot({ account, connect, url: `/#/studio/${id}` });
    expect(state.route.value).toMatchObject({ name: 'studio', projectId: id });
    expect(state.accountStatus.value?.incoming).toBe(1);
    release();
    await vi.waitFor(() => expect(state.currentProject.value?.title).toBe('Made on my phone'));
    expect(state.toasts.value.map((t) => t.message)).toEqual([]);
  });

  it('settings that arrive late end the welcome tour', async () => {
    const account = await usedAccount();
    let storage!: AccountStorage;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const booting = boot({ account, connect: (s) => void (storage = s) });
    await vi.advanceTimersByTimeAsync(1000);
    const { startupNote } = await import('./state');
    expect(startupNote.value).toMatch(/Claude account/);
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    const { state } = await booting;
    expect(state.route.value).toEqual({ name: 'onboarding' });
    expect(state.startupNote.value).toBeNull();

    storage.account.connect({ db: account.client().db, userId: 'u_1' });
    await vi.waitFor(() => expect(state.route.value).toEqual({ name: 'projects' }));
    expect(state.settings.value.run.effort).toBe('high');
  });

  it('asks before the page closes while it has the only copy of something', async () => {
    const { state } = await boot({ account: await usedAccount() });
    await vi.waitFor(() => expect(state.accountStatus.value?.state).toBe('saved'));
    const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(state.storageInfo.value.persistent).toBe(false);
    expect(asks()).toBe(false);
    state.accountStatus.value = { state: 'saving', incoming: 0, mediaBytes: 0 };
    expect(asks()).toBe(true);
    state.storageInfo.value = { persistent: true };
    expect(asks()).toBe(false);
  });

  it('says so when work stays in this tab after all', async () => {
    const { state } = await boot({ account: new FakeDatabase(), connect: (s) => s.account.stop() });
    expect(state.savesToAccount.value).toBe(false);
    expect(state.toasts.value.map((t) => t.message).join(' ')).toMatch(/lives only in this tab/);
  });

  it('a reset empties the account, and a failed one deletes nothing', async () => {
    const account = await usedAccount();
    const { actions, state, storage } = await boot({ account });
    await vi.waitFor(() => expect(state.projectList.value).toHaveLength(1));
    const { page } = await import('./activity');
    const restart = vi.spyOn(page, 'restart').mockImplementation(() => undefined);

    const services = (await import('./container')).getCoreServices();
    const wipe = vi.spyOn(services.account!, 'wipe').mockRejectedValueOnce({ code: 'unavailable' });
    await expect(actions.resetApp()).rejects.toThrow(/nothing has been deleted/);
    expect(restart).not.toHaveBeenCalled();
    expect(await storage.listProjects()).toHaveLength(1);

    wipe.mockRestore();
    await actions.resetApp();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(account.paths()).toEqual(['']);
    expect(await storage.listProjects().catch(() => [])).toEqual([]);
  });

  it('a reset on another device clears this one', async () => {
    const account = await usedAccount();
    const { state, storage } = await boot({ account });
    await vi.waitFor(() => expect(state.projectList.value).toHaveLength(1));
    const { page } = await import('./activity');
    const restart = vi.spyOn(page, 'restart').mockImplementation(() => undefined);
    account.apply('data/users/u_1/codevid', { v: 1, epoch: 'another' });
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(await storage.listProjects().catch(() => [])).toEqual([]);
  });
});
