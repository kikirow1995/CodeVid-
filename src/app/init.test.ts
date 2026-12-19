/**
 * actions.init(): first launch vs returning user, routes from the URL, Home Screen shortcut
 * intents (also across onboarding), Claude-app defaults and start-up failure reporting.
 * init() runs once per page, so every test boots a fresh module graph.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../types';
import type { AppStorage } from '../storage/types';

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

async function boot(opts: { stored?: Partial<Settings>; url?: string; inClaude?: boolean; seed?: (s: AppStorage) => Promise<void> } = {}) {
  vi.resetModules();
  const { createMemoryStorage } = await import('../storage/memory');
  const { DEFAULT_SETTINGS } = await import('./defaults');
  const storage = createMemoryStorage();
  if (opts.stored) await storage.saveSettings({ ...structuredClone(DEFAULT_SETTINGS), ...opts.stored });
  await opts.seed?.(storage);
  fakes.storage = storage;
  fakes.inClaude = opts.inClaude ?? false;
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
