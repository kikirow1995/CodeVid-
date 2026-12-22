/**
 * Actions against fakes of every sibling service (contracts only), real storage (memory),
 * real gateway, real container wiring.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeConnection, Orchestrator, PreviewService, ProviderService, RunHandle, ShortcutService } from '../services';
import type { ModelInfo, RunRequest, RunState, Settings } from '../types';

const fakes = vi.hoisted(() => ({
  createConnection: (_s: unknown, _e: unknown): unknown => null,
  orchestrator: null as unknown,
  preview: null as unknown,
  providers: null as unknown,
  shortcuts: null as unknown,
}));

vi.mock('../claude', async (importOriginal) => {
  const real = await importOriginal<typeof import('../claude')>();
  return { ...real, createConnection: (s: unknown, e: unknown) => fakes.createConnection(s, e), detectClaudeApp: async () => false };
});
vi.mock('../agents', () => ({ createOrchestrator: () => fakes.orchestrator }));
vi.mock('../preview', async (importOriginal) => {
  const real = await importOriginal<typeof import('../preview')>();
  return { ...real, createPreviewService: () => fakes.preview };
});
vi.mock('../providers', () => ({ PROVIDERS: [], createProviderService: () => fakes.providers }));
vi.mock('../shortcuts', () => ({ createShortcutService: () => fakes.shortcuts }));
// happy-dom has no media decoders (their events never fire); real decoding is checked in the browser.
vi.mock('./media-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./media-info')>()),
  readMediaInfo: async () => ({}),
}));

import { actions } from './actions';
import { adoptStoredSettings, withEnvironmentDefaults } from './actions-settings';
import { page } from './activity';
import { createServices, getCoreServices } from './container';
import { DEFAULT_SETTINGS } from './defaults';
import { clearToasts } from './toasts';
import { createMemoryStorage } from '../storage/memory';
import type { AppStorage } from '../storage/types';
import { KNOWN_MODELS } from '../claude';
import { MODELS_KV_KEY } from './models-cache';
import {
  accountStatus,
  connectionState,
  currentProject,
  exportJobs,
  models,
  modelsState,
  online,
  projectList,
  route,
  runs,
  settings,
  storageInfo,
  toasts,
} from './state';

const GOOD_KEY = `sk-ant-api03-${'a'.repeat(60)}`;

function model(id: string, lifecycle: ModelInfo['lifecycle'] = 'active'): ModelInfo {
  return {
    id,
    displayName: id,
    family: 'opus',
    tier: 'max',
    version: 5,
    lifecycle,
    efforts: [],
    adaptiveThinking: true,
    vision: true,
    structuredOutputs: true,
    source: 'api',
  };
}

function fakeConnection(key: string) {
  return {
    capabilities: { mode: 'api' },
    testConnection: vi.fn(async () => (key.includes('bad') ? { ok: false, message: 'Invalid API key. Check your API key in Settings.' } : { ok: true, message: 'Connected.' })),
    listModels: vi.fn(async () => [model('claude-opus-5-5'), model('claude-opus-4-1', 'retired')]),
    runAgent: vi.fn(),
    complete: vi.fn(),
  } as unknown as ClaudeConnection & { testConnection: ReturnType<typeof vi.fn>; listModels: ReturnType<typeof vi.fn> };
}

/** A controllable orchestrator: each start() returns a run you finish by hand. */
function fakeOrchestrator() {
  const started: { request: RunRequest; finish(status: RunState['status'], extra?: Partial<RunState>): void; cancel: ReturnType<typeof vi.fn>; update(p: Partial<RunState>): void }[] = [];
  const orchestrator: Orchestrator = {
    start(request, opts) {
      const id = `run-${started.length + 1}`;
      let state: RunState = {
        id,
        projectId: request.projectId,
        request,
        status: 'queued',
        agents: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        learnedShortcuts: [],
        pendingMedia: 0,
        log: [],
        startedAt: Date.now() + started.length,
      };
      let resolve!: (r: RunState) => void;
      const done = new Promise<RunState>((r) => (resolve = r));
      const cancel = vi.fn(() => {
        state = { ...state, status: 'cancelled', endedAt: Date.now() };
        resolve(state);
      });
      started.push({
        request,
        cancel,
        update(p) {
          state = { ...state, ...p };
          opts?.onUpdate?.(state);
        },
        finish(status, extra = {}) {
          state = { ...state, ...extra, status, endedAt: Date.now() };
          opts?.onUpdate?.(state);
          resolve(state);
        },
      });
      queueMicrotask(() => opts?.onUpdate?.(state));
      const handle: RunHandle = { id, cancel, done };
      return handle;
    },
    active: () => [],
  };
  return { orchestrator, started };
}

function fakeShortcuts(): ShortcutService {
  return {
    ensureSeeded: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
    get: vi.fn(async (id: string) =>
      id === 'tpl'
        ? ({ id: 'tpl', name: 'neonTitle', kind: 'template', title: 'Neon title', files: { 'index.html': '<h1>Neon</h1>', '../bad.js': 'x' } } as never)
        : undefined,
    ),
    search: vi.fn(async () => []),
    index: vi.fn(async () => []),
    save: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    recordUse: vi.fn(async () => undefined),
    referencedIn: vi.fn(() => ['glow']),
    codeFor: vi.fn(async () => []),
    exportJson: vi.fn(),
    importJson: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
  } as unknown as ShortcutService;
}

function fakeProviders(available = true): ProviderService {
  return {
    providers: [{ id: 'openai', name: 'OpenAI' }] as never,
    configured: () => (available ? ['openai'] : []),
    isAvailable: () => available,
    pick: () => (available ? { provider: 'openai', model: 'gpt-image-1' } : null),
    generateImage: vi.fn(async () => ({ blob: new Blob(['img'], { type: 'image/webp' }), mime: 'image/webp', provider: 'openai', model: 'gpt-image-1', width: 64, height: 32 })),
    generateVideo: vi.fn(),
    generateSpeech: vi.fn(),
    generateSound: vi.fn(),
    generateMusic: vi.fn(),
    listVoices: vi.fn(async () => []),
    testKey: vi.fn(async (_p: string, key: string) => ({ ok: key === 'good', message: key === 'good' ? 'Key works.' : 'Rejected.' })),
  } as unknown as ProviderService;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick();
};
const messages = () => toasts.value.map((t) => t.message);

let storage: AppStorage;
let orch: ReturnType<typeof fakeOrchestrator>;
let connections: ReturnType<typeof fakeConnection>[];

beforeEach(async () => {
  clearToasts();
  settings.value = structuredClone(DEFAULT_SETTINGS);
  runs.value = {};
  exportJobs.value = [];
  currentProject.value = null;
  projectList.value = [];
  models.value = [];
  online.value = true;
  connectionState.value = { mode: 'api', status: 'missing' };
  history.replaceState(null, '', '/#/projects');
  route.value = { name: 'projects' };
  connections = [];
  fakes.createConnection = (s) => {
    const key = (s as Settings).connection.apiKey;
    if (!key) return null;
    const c = fakeConnection(key);
    connections.push(c);
    return c;
  };
  orch = fakeOrchestrator();
  fakes.orchestrator = orch.orchestrator;
  fakes.shortcuts = fakeShortcuts();
  fakes.providers = fakeProviders();
  fakes.preview = {
    record: vi.fn(),
    exportStandaloneHtml: vi.fn(async () => new Blob(['<html></html>'], { type: 'text/html' })),
    buildDocument: vi.fn(),
    runHeadless: vi.fn(),
    mount: vi.fn(),
  } as unknown as PreviewService;
  storage = createMemoryStorage();
  await createServices({ storage });
  URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  clearToasts();
});

describe('settings & connection', () => {
  it('deep-merges and persists settings; only connection changes rebuild the connection', async () => {
    await actions.updateSettings({ ui: { haptics: false }, defaults: { durationSec: 9999 } });
    expect(settings.value.ui).toEqual({ ...DEFAULT_SETTINGS.ui, haptics: false });
    expect(settings.value.defaults.durationSec).toBe(3600);
    expect((await storage.loadSettings())?.ui.haptics).toBe(false);
    expect(connections).toHaveLength(0);

    await actions.updateSettings({ connection: { apiKey: GOOD_KEY } });
    const conn = getCoreServices().connection();
    expect(conn).toBe(connections[0]);
    await settle();
    expect(connections[0].testConnection).toHaveBeenCalled();
    expect(connectionState.value.status).toBe('ok');
    // Same connection for unrelated changes.
    await actions.updateSettings({ ui: { showThinking: false } });
    expect(getCoreServices().connection()).toBe(conn);
    // Refusal fallback is part of the connection.
    await actions.updateSettings({ run: { refusalFallback: false } });
    expect(getCoreServices().connection()).not.toBe(conn);
  });

  it('setApiKey checks the format, saves, tests and refreshes models', async () => {
    const bad = await actions.setApiKey('hello there');
    expect(bad.ok).toBe(false);
    expect(settings.value.connection.apiKey).toBeUndefined();

    const r = await actions.setApiKey(`  ${GOOD_KEY}\n`);
    expect(r).toEqual({ ok: true, message: 'Connected.' });
    expect((await storage.loadSettings())?.connection.apiKey).toBe(GOOD_KEY);
    expect(connectionState.value).toMatchObject({ status: 'ok', mode: 'api' });
    await settle();
    expect(models.value.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-opus-4-1']);
    expect(modelsState.value).toMatchObject({ status: 'ready', source: 'api' });
    expect(await storage.kvGet(MODELS_KV_KEY)).toMatchObject({ source: 'api' });

    const cleared = await actions.setApiKey(undefined);
    expect(cleared.ok).toBe(true);
    expect(connectionState.value.status).toBe('missing');
    expect((await storage.loadSettings())?.connection.apiKey).toBeUndefined();
  });

  it('saves only its own change, so a key removed in another window stays removed', async () => {
    await actions.setApiKey(GOOD_KEY);
    await actions.setProviderKey('openai', 'good');
    // Another window (same database) removes both keys.
    const elsewhere = (await storage.loadSettings())!;
    await storage.saveSettings({ ...elsewhere, connection: { mode: 'api' }, providers: { ...elsewhere.providers, keys: {} } });
    // This window still holds them in memory and changes unrelated settings.
    expect(settings.value.connection.apiKey).toBe(GOOD_KEY);
    await actions.updateSettings({ ui: { haptics: false } });
    await actions.setProviderKey('fal', 'fal-key');
    const stored = (await storage.loadSettings())!;
    expect(stored.connection.apiKey).toBeUndefined();
    expect(stored.providers.keys).toEqual({ fal: 'fal-key' });
    expect(stored.ui.haptics).toBe(false);
    // ...and now shows what is stored: the removed key and its connection are gone here too.
    expect(settings.value.connection.apiKey).toBeUndefined();
    expect(settings.value.providers.keys).toEqual({ fal: 'fal-key' });
    expect(getCoreServices().connection()).toBeNull();
    expect(connectionState.value.status).toBe('missing');
  });

  it('shows settings saved in another window', async () => {
    await actions.setApiKey(GOOD_KEY);
    const elsewhere = (await storage.loadSettings())!;
    await storage.saveSettings({ ...elsewhere, connection: { mode: 'api' }, ui: { ...elsewhere.ui, showThinking: false } });
    await adoptStoredSettings(actions);
    expect(settings.value.ui.showThinking).toBe(false);
    expect(settings.value.connection.apiKey).toBeUndefined();
    expect(connectionState.value.status).toBe('missing');
  });

  it('has one way to reach Claude in each place: the account inside Claude, a key elsewhere', () => {
    const at = (mode: 'api' | 'claude-app', apiKey?: string): Settings => ({ ...settings.value, connection: { mode, apiKey } });
    expect(withEnvironmentDefaults(at('api', GOOD_KEY), true).connection).toEqual({ mode: 'claude-app', apiKey: GOOD_KEY });
    expect(withEnvironmentDefaults(at('claude-app', GOOD_KEY), false).connection).toEqual({ mode: 'api', apiKey: GOOD_KEY });
    const fine = at('api', GOOD_KEY);
    expect(withEnvironmentDefaults(fine, false)).toBe(fine);
  });

  it('asks Claude for permission only when told to', async () => {
    await actions.setApiKey(GOOD_KEY);
    const conn = getCoreServices().connection() as ReturnType<typeof fakeConnection>;
    expect(conn.testConnection.mock.calls.every(([opts]) => !(opts as { ask?: boolean } | undefined)?.ask)).toBe(true);
    await actions.testConnection({ ask: true });
    expect(conn.testConnection).toHaveBeenLastCalledWith({ ask: true });
  });

  it('reports a failing key and offline state without throwing', async () => {
    const r = await actions.setApiKey(`sk-ant-bad-${'b'.repeat(50)}`);
    expect(r.ok).toBe(false);
    expect(connectionState.value).toMatchObject({ status: 'error', message: expect.stringContaining('Check your API key') });
    online.value = false;
    const offline = await actions.testConnection();
    expect(offline.message).toContain('offline');
  });

  it('falls back to the built-in catalogue when the model list fails, and warns about a retired pin', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY }, run: { ...settings.value.run, model: 'claude-opus-4-1' } };
    const conn = getCoreServices().connection() as ReturnType<typeof fakeConnection>;
    await actions.refreshModels(true);
    expect(messages().some((m) => m.includes('retired'))).toBe(true);
    expect(settings.value.run.model).toBe('claude-opus-4-1');
    conn.listModels.mockRejectedValueOnce(new Error('network down'));
    await actions.refreshModels(true);
    expect(modelsState.value).toMatchObject({ status: 'error', source: 'api' });
    await storage.kvSet(MODELS_KV_KEY, undefined);
    conn.listModels.mockRejectedValueOnce(new Error('network down'));
    await actions.refreshModels(true);
    expect(modelsState.value).toMatchObject({ status: 'error', source: 'known' });
    expect(models.value).toEqual(KNOWN_MODELS);
  });

  it('refreshes storage use and asks the browser to keep data through the storage service', async () => {
    const store = getCoreServices().storage;
    vi.spyOn(store, 'usage').mockResolvedValue({ used: 2048, quota: 4096, persisted: false });
    await actions.refreshStorageInfo();
    expect(storageInfo.value).toEqual({ persistent: false, used: 2048, quota: 4096, persisted: false });
    // Storage that doesn't survive a reload has nothing to protect.
    const ask = vi.spyOn(store, 'requestPersistence').mockResolvedValue(true);
    expect(await actions.requestPersistence()).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    Object.defineProperty(store, 'persistent', { value: true, configurable: true });
    expect(await actions.requestPersistence()).toBe(true);
    expect(storageInfo.value.persisted).toBe(true);
    ask.mockRejectedValueOnce(new Error('denied'));
    expect(await actions.requestPersistence()).toBe(false);
    expect(storageInfo.value.persisted).toBe(false);
  });

  it('saves provider keys and tests them', async () => {
    expect(await actions.setProviderKey('openai', ' good ')).toEqual({ ok: true, message: 'Key works.' });
    expect(settings.value.providers.keys.openai).toBe('good');
    expect((await actions.setProviderKey('openai', '')).ok).toBe(true);
    expect(settings.value.providers.keys.openai).toBeUndefined();
  });
});

describe('projects', () => {
  it('creates projects from defaults and templates with unique titles', async () => {
    settings.value = { ...settings.value, defaults: { kind: 'game', style: 'pixel-art', aspect: '9:16', durationSec: 20 } };
    const a = await actions.createProject();
    const b = await actions.createProject({ templateShortcutId: 'tpl' });
    expect(a).toMatchObject({ title: 'Untitled game', kind: 'game', style: 'pixel-art', aspect: '9:16', durationSec: 20 });
    expect(b.title).toBe('Untitled game 2');
    expect(Object.keys(b.files)).toEqual(['index.html']);
    expect(projectList.value.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    expect((await storage.getProject(b.id))?.files['index.html'].content).toBe('<h1>Neon</h1>');
  });

  it('opens a project with its recent runs and marks interrupted ones', async () => {
    const p = await actions.createProject({ kind: 'video' });
    await storage.putRun({ id: 'old', projectId: p.id, status: 'building', startedAt: 1, agents: [], log: [] } as unknown as RunState);
    await actions.openProject(p.id);
    expect(currentProject.value?.id).toBe(p.id);
    expect(runs.value.old).toMatchObject({ status: 'error', error: expect.stringContaining('Interrupted') });
    expect(actions.runsFor(p.id)).toHaveLength(1);
    actions.closeProject();
    expect(currentProject.value).toBeNull();
  });

  it('leaves out a run that another window is still running (Web Locks), instead of marking it interrupted', async () => {
    const held = new Set<string>();
    const locks = {
      request: vi.fn((name: string, callback: () => Promise<unknown>) => {
        held.add(name);
        return callback().finally(() => held.delete(name));
      }),
      query: vi.fn(async () => ({ held: [...held].map((name) => ({ name })) })),
    };
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
    try {
      settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
      const p = await actions.createProject({ kind: 'video' });
      await actions.openProject(p.id);
      // This window's own run holds a lock until it has been saved as finished.
      const mine = await actions.startRun({ prompt: 'here' });
      await settle();
      expect(held.has(`codevid-run:${mine}`)).toBe(true);
      // Another window runs 'theirs' on the same project; 'dead' was cut off by a closed app.
      held.add('codevid-run:theirs');
      const building = { projectId: p.id, status: 'building', agents: [], log: [] } as unknown as RunState;
      await storage.putRun({ ...building, id: 'theirs', startedAt: 2 });
      await storage.putRun({ ...building, id: 'dead', startedAt: 3 });
      actions.closeProject();
      await actions.openProject(p.id);
      await settle();
      expect(runs.value.theirs).toBeUndefined();
      expect(runs.value.dead).toMatchObject({ status: 'error', error: expect.stringContaining('Interrupted') });
      expect((await storage.getRuns(p.id)).find((r) => r.id === 'theirs')?.status).toBe('building');
      orch.started[0].finish('done', { summary: 'ok' });
      await settle();
      expect(held.has(`codevid-run:${mine}`)).toBe(false);
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });

  it('handles a missing project by going back to the list', async () => {
    actions.navigate({ name: 'studio', projectId: 'ghost' });
    await actions.openProject('ghost');
    expect(route.value).toEqual({ name: 'projects' });
    expect(messages()).toContain('That project no longer exists.');
  });

  it('adds, renames and deletes uploaded assets', async () => {
    const p = await actions.createProject();
    const huge = new File(['x'], 'huge.mp4');
    Object.defineProperty(huge, 'size', { value: 300 * 1024 * 1024 });
    expect(await actions.addAssetFromFile(p.id, huge)).toBeNull();
    expect(messages().some((m) => m.includes('The limit is 200 MB'))).toBe(true);

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], 'My Photo.dat', { type: '' });
    const asset = await actions.addAssetFromFile(p.id, png);
    expect(asset).toMatchObject({ name: 'My-Photo.png', kind: 'image', mime: 'image/png', source: 'upload', status: 'ready' });
    await actions.writeFile(p.id, 'main.js', "CV.draw.image('My-Photo.png')");
    await actions.renameAsset(p.id, asset!.id, 'hero');
    const renamed = getCoreServices().projects.get(p.id)!;
    expect(renamed.assets[0].name).toBe('hero.png');
    expect(renamed.files['main.js'].content).toBe("CV.draw.image('hero.png')");
    expect(await actions.getAssetUrl(p.id, asset!.id)).toMatch(/^blob:/);
    await actions.deleteAsset(p.id, asset!.id);
    expect(getCoreServices().projects.get(p.id)!.assets).toEqual([]);
    expect(await storage.getBlob(p.id, asset!.id)).toBeUndefined();
  });

  it('says which files stay on this device when work is saved to the Claude account', async () => {
    const p = await actions.createProject();
    const file = (name: string, mb: number) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), new Uint8Array(mb * 1024 * 1024)], name, { type: 'image/png' });
    const said = () => messages().filter((m) => /Claude account/.test(m));

    await actions.addAssetFromFile(p.id, file('big.png', 5));
    expect(said()).toEqual([]);

    accountStatus.value = { state: 'saved', incoming: 0, mediaBytes: 0 };
    await actions.addAssetFromFile(p.id, file('small.png', 1));
    expect(said()).toEqual([]);
    await actions.addAssetFromFile(p.id, file('large.png', 5));
    expect(said().at(-1)).toMatch(/“large.png” is over 4.0 MB, .*, so it (stays|is gone)/);
    accountStatus.value = { state: 'saved', incoming: 0, mediaBytes: 45 * 1024 * 1024 };
    await actions.addAssetFromFile(p.id, file('last.png', 1));
    expect(said().at(-1)).toMatch(/no room left for “last.png”, so it/);
    accountStatus.value = null;
  });

  it('rejects a write that cannot be saved with a readable reason, so the editor keeps the draft', async () => {
    const p = await actions.createProject();
    await expect(actions.writeFile(p.id, '../../etc/passwd', 'x')).rejects.toThrow(/may not contain/);
    // Over 2 MB: the gateway refuses it; the caller (code editor) must learn that it failed.
    await expect(actions.writeFile(p.id, 'data.js', 'x'.repeat(2 * 1024 * 1024 + 1))).rejects.toThrow(/too large/);
    expect(getCoreServices().projects.get(p.id)!.files['data.js']).toBeUndefined();
    // The caller shows the reason: no second toast from the action itself.
    expect(messages()).toEqual([]);
    await expect(actions.writeFile(p.id, 'main.js', 'ok')).resolves.toBeUndefined();
  });

  it('duplicates a project with its asset bytes, then deletes the original', async () => {
    const p = await actions.createProject();
    await actions.writeFile(p.id, 'index.html', '<p>hi</p>');
    const asset = await actions.addAssetFromFile(p.id, new File(['RIFF0000WAVEfmt '], 'beep.wav', { type: 'audio/wav' }));
    const copy = await actions.duplicateProject(p.id);
    expect(copy?.title).toBe(`${p.title} copy`);
    expect(await (await storage.getBlob(copy!.id, asset!.id))?.text()).toBe('RIFF0000WAVEfmt ');
    await actions.openProject(p.id);
    actions.navigate({ name: 'studio', projectId: p.id });
    await actions.deleteProject(p.id);
    expect(await storage.getProject(p.id)).toBeUndefined();
    expect(currentProject.value).toBeNull();
    expect(route.value).toEqual({ name: 'projects' });
    expect(await storage.getProject(copy!.id)).toBeDefined();
  });

  it('restores versions and exports/imports .codevid.json files', async () => {
    const p = await actions.createProject();
    await actions.writeFile(p.id, 'main.js', 'v1');
    const v1 = await getCoreServices().projects.snapshot(p.id, 'First');
    await actions.writeFile(p.id, 'main.js', 'v2');
    await actions.restoreVersion(p.id, v1.id);
    expect(getCoreServices().projects.get(p.id)!.files['main.js'].content).toBe('v1');

    const saved: { blob: Blob; name: string }[] = [];
    vi.spyOn(actions, 'saveFile').mockImplementation(async (blob, name) => {
      saved.push({ blob, name });
    });
    await actions.exportProjectFile(p.id);
    expect(saved[0].name).toMatch(/^untitled-project\.codevid\.json$/);
    const imported = await actions.importProjectFile(new File([await saved[0].blob.text()], saved[0].name));
    expect(imported?.files['main.js'].content).toBe('v1');
    expect(imported?.id).not.toBe(p.id);
    expect(imported?.title).toBe(`${p.title} 2`);
    expect(await actions.importProjectFile(new File(['{"nope":1}'], 'x.json'))).toBeNull();
  });
});

describe('runs', () => {
  it('refuses to start without a connection and offers Settings', async () => {
    const p = await actions.createProject();
    await actions.openProject(p.id);
    expect(await actions.startRun({ prompt: 'a neon city' })).toBeNull();
    const t = toasts.value.at(-1)!;
    expect(t.action?.label).toBe('Settings');
    t.action!.run();
    expect(route.value).toEqual({ name: 'settings', section: 'connection' });
  });

  it('starts a run with the user message, streams state and announces completion', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY }, run: { ...settings.value.run, effort: 'high' } };
    const p = await actions.createProject({ kind: 'video' });
    await actions.openProject(p.id);
    actions.navigate({ name: 'studio', projectId: p.id, tab: 'code' });
    const runId = await actions.startRun({ prompt: '  a neon city  ', aspect: '9:16', prefs: { agents: 3 } });
    expect(runId).toBe('run-1');
    const started = orch.started[0];
    expect(started.request).toMatchObject({ projectId: p.id, prompt: 'a neon city', kind: 'video', aspect: '9:16', prefs: { effort: 'high', agents: 3 } });
    const project = getCoreServices().projects.get(p.id)!;
    expect(project.aspect).toBe('9:16');
    expect(project.messages.at(-1)).toMatchObject({ role: 'user', text: 'a neon city', runId: 'run-1' });
    // A second run on the same project is refused while the first is live.
    expect(await actions.startRun({ prompt: 'again' })).toBeNull();

    started.update({ status: 'building' });
    expect(runs.value['run-1'].status).toBe('building');
    started.finish('done', { summary: 'Built a neon city.\nMore detail.' });
    await settle();
    expect(runs.value['run-1'].status).toBe('done');
    expect(messages()).toContain('Built a neon city.');
    expect((await storage.getRuns(p.id))[0].status).toBe('done');

    // The Chat tab shows the result itself.
    clearToasts();
    actions.navigate({ name: 'studio', projectId: p.id });
    await actions.startRun({ prompt: 'more neon' });
    orch.started[1].finish('done', { summary: 'Added more neon.' });
    await settle();
    expect(messages()).toEqual([]);
  });

  it('a double tap starts one run, not two', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
    const p = await actions.createProject();
    await actions.openProject(p.id);
    const first = actions.startRun({ prompt: 'try again', aspect: '9:16' });
    await new Promise((r) => setTimeout(r, 50));
    const second = actions.startRun({ prompt: 'try again', aspect: '9:16' });
    const ids = await Promise.all([first, second]);
    expect(ids.filter(Boolean)).toEqual(['run-1']);
    expect(orch.started).toHaveLength(1);
    expect(getCoreServices().projects.get(p.id)!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
    // Once the first run is over, the project takes a new one.
    orch.started[0].finish('done');
    await settle();
    expect(await actions.startRun({ prompt: 'again' })).toBe('run-2');
  });

  it('saves a run while it runs, so a killed app finds it and marks it interrupted', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
    const p = await actions.createProject();
    await actions.openProject(p.id);
    const runId = (await actions.startRun({ prompt: 'a long build' }))!;
    await settle();
    expect((await storage.getRuns(p.id)).map((r) => [r.id, r.status])).toEqual([[runId, 'queued']]);
    orch.started[0].update({ status: 'building', agents: [{ id: 'a1', role: 'builder', status: 'running' } as never] });
    await settle();
    expect((await storage.getRuns(p.id))[0].status).toBe('building');
    // Frequent progress updates are throttled (no write per update).
    const puts = vi.spyOn(storage, 'putRun');
    for (let i = 0; i < 20; i++) orch.started[0].update({ log: [{ at: i, level: 'info', message: `step ${i}` }] });
    await settle();
    expect(puts.mock.calls.length).toBeLessThanOrEqual(1);
    orch.started[0].finish('done', { summary: 'Done.' });
    await settle();
    const stored = await storage.getRuns(p.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: runId, status: 'done', summary: 'Done.' });
  });

  it('cancels runs and offers to open the project when the user is elsewhere', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
    const p = await actions.createProject();
    await actions.openProject(p.id);
    const runId = (await actions.startRun({ prompt: 'x' }))!;
    actions.cancelRun(runId);
    expect(orch.started[0].cancel).toHaveBeenCalled();
    await settle();
    expect(runs.value[runId].status).toBe('cancelled');

    const second = (await actions.startRun({ prompt: 'y' }))!;
    actions.navigate({ name: 'settings' });
    orch.started[1].finish('error', { error: 'Credit balance too low. Add credits in the Claude Console.' });
    await settle();
    const failure = toasts.value.find((t) => t.message.includes('failed'))!;
    expect(failure.message).toContain('Add credits');
    expect(failure.action?.label).toBe('Open');
    expect(runs.value[second].status).toBe('error');
  });

  it('rates the latest result once per run and feeds the feedback into the chat', async () => {
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
    const p = await actions.createProject();
    await actions.openProject(p.id);
    await actions.startRun({ prompt: 'x' });
    orch.started[0].finish('done');
    await settle();
    await actions.rateResult(p.id, -1, 'too dark');
    await actions.rateResult(p.id, 1);
    const sc = fakes.shortcuts as ShortcutService;
    expect(sc.recordUse).toHaveBeenCalledTimes(1);
    expect(sc.recordUse).toHaveBeenCalledWith(['glow'], 'loss');
    const project = getCoreServices().projects.get(p.id)!;
    expect(project.rating).toBe(1);
    expect(project.messages.some((m) => m.role === 'system' && m.text.includes('too dark'))).toBe(true);
  });
});

describe('reset', () => {
  it('wipes everything for good: pending writes and stopped runs do not bring data back', async () => {
    const restart = vi.spyOn(page, 'restart').mockImplementation(() => undefined);
    settings.value = { ...settings.value, connection: { mode: 'api', apiKey: GOOD_KEY } };
    await actions.updateSettings({ ui: { haptics: false } });
    const p = await actions.createProject({ title: 'Private project' });
    await actions.openProject(p.id);
    await actions.startRun({ prompt: 'a long build' });
    orch.started[0].update({ status: 'building' });
    await settle();

    // Every write that lands after the wipe would re-create data the user asked to delete.
    let wiped = false;
    const landed: string[] = [];
    const clearAll = storage.clearAll.bind(storage);
    vi.spyOn(storage, 'clearAll').mockImplementation(async () => {
      await clearAll();
      wiped = true;
    });
    for (const method of ['putProject', 'putRun', 'saveSettings', 'putBlob', 'putShortcut', 'kvSet'] as const) {
      const original = (storage[method] as (...a: unknown[]) => Promise<unknown>).bind(storage);
      vi.spyOn(storage, method).mockImplementation((async (...args: unknown[]) => {
        const result = await original(...args);
        if (wiped) landed.push(method);
        return result;
      }) as never);
    }

    // An edit still inside the 150 ms debounce window when the user confirms the reset.
    void actions.writeFile(p.id, 'main.js', 'CV.start()').catch(() => undefined);
    await actions.resetApp();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(wiped).toBe(true);
    // The stopped run's completion, the debounced write and a page-hide flush all come later.
    window.dispatchEvent(new Event('pagehide'));
    await new Promise((r) => setTimeout(r, 400));
    await settle();
    expect(landed).toEqual([]);
  });
});

describe('media & exports', () => {
  it('generates media in the background: pending, then ready with the right extension', async () => {
    const p = await actions.createProject();
    const pending = await actions.generateMedia(p.id, 'image', { name: 'Hero Shot', prompt: 'a hero' });
    expect(pending).toMatchObject({ name: 'Hero-Shot.png', status: 'pending', source: 'generated', provider: 'openai:gpt-image-1' });
    await settle();
    const asset = getCoreServices().projects.get(p.id)!.assets[0];
    expect(asset).toMatchObject({ status: 'ready', name: 'Hero-Shot.webp', mime: 'image/webp', width: 64, height: 32 });
    await vi.waitFor(() => expect(messages()).toContain('Hero-Shot.webp is ready.'));
  });

  it('explains missing providers and failed generations', async () => {
    const p = await actions.createProject();
    fakes.providers = fakeProviders(false);
    await createServices({ storage });
    expect(await actions.generateMedia(p.id, 'music', { name: 'theme', prompt: 'epic' })).toBeNull();
    expect(toasts.value.at(-1)?.action?.label).toBe('Settings');

    const providers = fakeProviders(true);
    (providers.generateImage as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Content policy violation'));
    fakes.providers = providers;
    await createServices({ storage });
    await actions.generateMedia(p.id, 'image', { name: 'x', prompt: 'y' });
    await settle();
    const asset = getCoreServices().projects.get(p.id)!.assets[0];
    expect(asset).toMatchObject({ status: 'failed', error: 'Content policy violation' });
  });

  it('tracks video export progress and offers the result; cancel aborts', async () => {
    const p = await actions.createProject();
    await actions.writeFile(p.id, 'main.js', 'CV.start()');
    const preview = fakes.preview as PreviewService & { record: ReturnType<typeof vi.fn> };
    preview.record.mockImplementationOnce(async (_project, opts) => {
      opts.onProgress?.(0.5, 'video');
      return { blob: new Blob(['mp4'], { type: 'video/mp4' }), mime: 'video/mp4', duration: 3, width: 1080, height: 1920 };
    });
    await actions.exportVideo(p.id, { height: 1080 });
    const job = exportJobs.value[0];
    expect(job).toMatchObject({ status: 'done', progress: 1, kind: 'video' });
    expect(job.result?.filename).toBe('untitled-project.mp4');
    expect(toasts.value.at(-1)?.action).toBeDefined();
    // Saving the file (here from the export sheet) also takes the "ready" notice away.
    expect(messages().some((m) => m.includes('Your video is ready'))).toBe(true);
    await actions.saveFile(job.result!.blob, job.result!.filename);
    expect(messages().some((m) => m.includes('Your video is ready'))).toBe(false);

    // No notice while the export sheet shows the finished video (and nothing extra reaches the recorder).
    preview.record.mockResolvedValueOnce({ blob: new Blob(['mp4'], { type: 'video/mp4' }), mime: 'video/mp4', duration: 3, width: 2, height: 2 });
    await actions.exportVideo(p.id, { watching: () => true });
    expect(exportJobs.value.filter((j) => j.status === 'done')).toHaveLength(2);
    expect(messages().some((m) => m.includes('Your video is ready'))).toBe(false);
    expect(preview.record.mock.calls.at(-1)![1]).not.toHaveProperty('watching');

    preview.record.mockResolvedValueOnce({ blob: new Blob(['v'], { type: 'video/quicktime' }), mime: 'video/quicktime', duration: 1, width: 2, height: 2, audio: 'included', speechMissing: true });
    await actions.exportVideo(p.id, {});
    expect(exportJobs.value.at(-1)?.result?.filename).toBe('untitled-project.mov');
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'warn', message: expect.stringContaining('without the narration') });

    preview.record.mockImplementationOnce(
      (_project, opts: { signal: AbortSignal }) =>
        new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    );
    const running = actions.exportVideo(p.id, {});
    await settle();
    const live = exportJobs.value.find((j) => j.status === 'running')!;
    actions.cancelExport(live.id);
    await running;
    expect(exportJobs.value.find((j) => j.id === live.id)?.status).toBe('cancelled');
  });

  it('refuses to export an empty project and saves standalone HTML', async () => {
    const p = await actions.createProject();
    await actions.exportVideo(p.id, {});
    expect(messages().some((m) => m.includes('nothing to export'))).toBe(true);
    await actions.writeFile(p.id, 'index.html', '<p>x</p>');
    const save = vi.spyOn(actions, 'saveFile').mockResolvedValue();
    await actions.exportHtml(p.id);
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'untitled-project.html');
  });
});
