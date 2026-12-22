import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeProject } from '../../agents/testing/fakes';
import { SEED_MANIFEST_KEY, type SeedManifest } from '../../shortcuts/seeding';
import { shortcutFromSeed } from '../../shortcuts/seeding';
import { createMemoryStorage } from '../../storage/memory';
import type { AppStorage } from '../../storage';
import type { AssetMeta, ChatMessage, Project, ProjectFile, Settings, Shortcut } from '../../types';
import { DEFAULT_SETTINGS } from '../defaults';
import type { SyncMessage } from '../sync';
import { FakeDatabase, type FakeClient } from './fake-db';
import { createAccountStorage, type AccountStorage } from './storage';
import { MEDIA_FILE_MAX } from './limits';
import type { AccountStatus, AccountTimings } from './sync';

const USER = 'u_1';
const FAST = { quietMs: 1, maxWaitMs: 5, retryMs: 2, lookMs: 5, tidyMs: 40, wipeMs: 50 };
const DAY = 86_400_000;
const file = (path: string, content: string, updatedAt = Date.now()): ProjectFile => ({ path, content, updatedAt });
const message = (id: string, text = id): ChatMessage => ({ id, role: 'user', text, createdAt: Date.now() });
const asset = (id: string): AssetMeta => ({ id, name: `${id}.png`, kind: 'image', mime: 'image/png', size: 3, status: 'ready', createdAt: 1 }) as unknown as AssetMeta;
const bytes = (blob: Blob | undefined) => blob?.arrayBuffer().then((b) => [...new Uint8Array(b)]);

interface Device {
  storage: AccountStorage;
  local: AppStorage;
  client: FakeClient;
  notices: SyncMessage[];
  status(): AccountStatus;
  resets: number;
  /** Reload the page: a new session over the same local storage. */
  reload(from?: FakeDatabase): Device;
}

const open: AccountStorage[] = [];

function device(store: FakeDatabase, local: AppStorage = createMemoryStorage(), user = USER, setup?: (client: FakeClient) => void, timings: AccountTimings = FAST): Device {
  const client = store.client();
  const notices: SyncMessage[] = [];
  let status!: AccountStatus;
  const d = { local, client, notices, status: () => status, resets: 0 } as unknown as Device;
  d.storage = createAccountStorage(local, timings);
  d.storage.account.listen({ notify: (m) => notices.push(m), onStatus: (s) => (status = s), onReset: () => void d.resets++ });
  d.reload = (from = store) => {
    d.storage.account.stop();
    return device(from, local, user);
  };
  open.push(d.storage);
  setup?.(client);
  d.storage.account.connect({ db: client.db, userId: user });
  return d;
}

/** Everything saved, taken in and quiet. */
async function settled(...devices: Device[]): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 2000; i++) {
    const calm = devices.every((d) => d.status().state === 'saved' && d.status().incoming === 0);
    quiet = calm ? quiet + 1 : 0;
    if (quiet > 6) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`never settled: ${JSON.stringify(devices.map((d) => d.status()))}`);
}

async function edit(d: Device, id: string, change: (p: Project) => Project): Promise<void> {
  const { rev: _rev, ...project } = (await d.storage.getProject(id))!;
  await d.storage.putProject({ ...change(project), updatedAt: Date.now() });
}
const contents = async (d: Device, id: string) => Object.fromEntries(Object.entries((await d.storage.getProject(id))?.files ?? {}).map(([path, f]) => [path, f.content]));
const codes = (store: FakeDatabase) => store.paths('projects/');

function shortcut(id: string, patch: Partial<Shortcut> = {}): Shortcut {
  return {
    id,
    name: id,
    kind: 'snippet',
    title: id,
    description: '',
    whenToUse: '',
    tags: [],
    content: `content of ${id}`,
    createdBy: 'ai',
    status: 'active',
    version: 1,
    history: [],
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  } as Shortcut;
}

afterEach(() => {
  for (const storage of open.splice(0)) storage.account.stop();
  vi.restoreAllMocks();
});

describe('projects', () => {
  it('appear on another device, and changes travel both ways', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const project = makeProject({ id: 'p1', title: 'Neon', files: { 'main.js': file('main.js', 'one') } });
    await phone.storage.putProject(project);
    await settled(phone);

    const laptop = device(store);
    await settled(laptop);
    expect(await laptop.storage.getProject('p1')).toMatchObject({ title: 'Neon', files: { 'main.js': { content: 'one' } } });
    expect(laptop.notices).toContainEqual(expect.objectContaining({ type: 'project', id: 'p1' }));

    await edit(laptop, 'p1', (p) => ({ ...p, title: 'Neon 2', files: { ...p.files, 'main.js': file('main.js', 'two') } }));
    await settled(laptop, phone);
    expect((await phone.storage.getProject('p1'))?.title).toBe('Neon 2');
    expect(await contents(phone, 'p1')).toEqual({ 'main.js': 'two' });
  });

  it('merge when both sides changed, exactly while the app is open', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a'), 'b.js': file('b.js', 'b'), 'c.js': file('c.js', 'c') }, messages: [message('m0')] }));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);

    phone.client.online = false;
    laptop.client.online = false;
    await edit(phone, 'p1', ({ files: { 'c.js': _gone, ...files }, ...p }) => ({ ...p, files: { ...files, 'a.js': file('a.js', 'phone') }, messages: [...p.messages, message('m-phone')] }));
    await edit(laptop, 'p1', (p) => ({ ...p, title: 'Laptop', files: { ...p.files, 'b.js': file('b.js', 'laptop') }, messages: [...p.messages, message('m-laptop')] }));
    phone.client.reconnect();
    await settled(phone);
    laptop.client.reconnect();
    await settled(phone, laptop);

    for (const d of [phone, laptop]) {
      const p = (await d.storage.getProject('p1'))!;
      expect(await contents(d, 'p1')).toEqual({ 'a.js': 'phone', 'b.js': 'laptop' });
      expect(p.title).toBe('Laptop');
      expect(p.messages.map((m) => m.id).sort()).toEqual(['m-laptop', 'm-phone', 'm0']);
    }
  });

  it('lose nothing when both sides changed and the app was closed in between', async () => {
    const store = new FakeDatabase();
    let phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a', 1), 'b.js': file('b.js', 'b', 1) } }));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    phone.storage.account.stop();
    await edit(phone, 'p1', (p) => ({ ...p, files: { ...p.files, 'a.js': file('a.js', 'phone', 5), 'new.js': file('new.js', 'n', 5) } }));
    await edit(laptop, 'p1', (p) => ({ ...p, files: { ...p.files, 'b.js': file('b.js', 'laptop', 6) } }));
    await settled(laptop);

    phone = phone.reload();
    await settled(phone, laptop);
    for (const d of [phone, laptop]) expect(await contents(d, 'p1')).toEqual({ 'a.js': 'phone', 'b.js': 'laptop', 'new.js': 'n' });
  });

  it('are saved again only when they changed', async () => {
    const store = new FakeDatabase();
    let phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    phone = phone.reload();
    await settled(phone);
    expect(phone.client.calls.filter((c) => c.startsWith('set'))).toEqual([]);
  });

  it('are deleted on every device, with their files', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([1, 2, 3])]));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    expect(store.paths('parts/').length).toBe(2);

    await phone.storage.deleteProject('p1');
    await settled(phone, laptop);
    expect(await laptop.storage.getProject('p1')).toBeUndefined();
    expect(laptop.notices).toContainEqual({ type: 'project-deleted', id: 'p1' });
    expect(store.paths('parts/')).toEqual([]);
    expect(store.paths('media/')).toEqual([]);
    // A new device doesn't get it either.
    const tablet = device(store);
    await settled(tablet);
    expect(await tablet.storage.listProjects()).toEqual([]);
  });

  it('stay deleted when a late save, or an old write that lands late, brings them up again', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const project = makeProject({ id: 'p1' });
    await phone.storage.putProject(project);
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    const path = [...store.docs.keys()].find((p) => p.endsWith('/projects/p1'))!;
    const old = structuredClone(store.docs.get(path)!);

    await phone.storage.deleteProject('p1');
    await phone.storage.putProject(project, { expectRev: 1 }).catch(() => undefined);
    await settled(phone, laptop);
    store.apply(path, old);
    await settled(phone, laptop);
    expect(store.docs.get(path)).toMatchObject({ gone: true });
    for (const d of [phone, laptop]) expect(await d.storage.getProject('p1')).toBeUndefined();
  });

  it('are kept when one device deleted what another had changed unseen', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a') }, assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([7])]));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    await laptop.storage.getBlob('p1', 'a1');

    laptop.client.online = false;
    await edit(laptop, 'p1', (p) => ({ ...p, files: { ...p.files, 'a.js': file('a.js', 'worked on offline') } }));
    await phone.storage.deleteProject('p1');
    await settled(phone);
    laptop.client.reconnect();
    await settled(phone, laptop);
    for (const d of [phone, laptop]) expect(await contents(d, 'p1')).toEqual({ 'a.js': 'worked on offline' });
    // Its files are back in the account as well.
    const tablet = device(store);
    await settled(tablet);
    expect(await bytes(await tablet.storage.getBlob('p1', 'a1'))).toEqual([7]);
  });

  it('that are too large for one document are split, and the parts of old copies are reused', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const noise = () => Array.from({ length: 60_000 }, () => Math.random().toString(36).slice(2, 10)).join('');
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'main.js': file('main.js', noise()) } }));
    await settled(phone);
    const parts = store.paths('parts/').length;
    expect(parts).toBeGreaterThan(1);
    for (let i = 0; i < 3; i++) {
      await edit(phone, 'p1', (p) => ({ ...p, files: { 'main.js': file('main.js', noise()) } }));
      await settled(phone);
    }
    expect(store.paths('parts/').length).toBeLessThanOrEqual(parts * 2 + 1);
    const laptop = device(store);
    await settled(laptop);
    expect(await contents(laptop, 'p1')).toEqual(await contents(phone, 'p1'));
    // A second device's copy replaces the first one's sets.
    for (const content of ['x', 'y', 'z']) {
      await edit(laptop, 'p1', (p) => ({ ...p, files: { 'main.js': file('main.js', content) } }));
      await settled(phone, laptop);
    }
    expect(store.paths('parts/').length).toBe(2);
    expect(await contents(phone, 'p1')).toEqual({ 'main.js': 'z' });
  });

  it('are taken in once a copy that was cut off is whole again', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a') } }));
    await settled(phone);
    // The page dies after the data and before the head.
    phone.client.intercept = (method, path) => {
      if (method === 'set' && path.endsWith('/projects/p1')) throw { code: 'unavailable' };
    };
    await edit(phone, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'b') } }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    phone.storage.account.stop();

    const laptop = device(store);
    await settled(laptop);
    expect(await contents(laptop, 'p1')).toEqual({ 'a.js': 'a' });
    const again = phone.reload();
    await settled(again, laptop);
    expect(await contents(laptop, 'p1')).toEqual({ 'a.js': 'b' });
  });

  it('do not go back to an old copy that lands late over a newer one', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a') } }));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);

    // The phone's save arrives, but its answer doesn't: the viewer sends it again an hour later.
    const late: [string, Record<string, unknown>][] = [];
    phone.client.intercept = (method, path, data) => {
      if (method === 'set') late.push([path, structuredClone(data!)]);
    };
    await edit(phone, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'phone') } }));
    await settled(phone, laptop);
    phone.storage.account.stop();
    await edit(laptop, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'laptop 1') } }));
    await settled(laptop);
    await edit(laptop, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'laptop 2'), 'b.js': file('b.js', 'b') } }));
    await settled(laptop);
    for (const [path, data] of late) store.apply(path, data);
    await settled(laptop);
    expect(await contents(laptop, 'p1')).toEqual({ 'a.js': 'laptop 2', 'b.js': 'b' });
    const tablet = device(store);
    await settled(tablet, laptop);
    expect(await contents(tablet, 'p1')).toEqual({ 'a.js': 'laptop 2', 'b.js': 'b' });
  });

  it('converge when two devices keep saving at the same time', async () => {
    const store = new FakeDatabase();
    const a = device(store);
    await a.storage.putProject(makeProject({ id: 'p1', files: {} }));
    await settled(a);
    const b = device(store);
    await settled(b);
    a.client.latencyMs = b.client.latencyMs = 4;
    for (let i = 0; i < 12; i++) {
      const d = i % 2 ? a : b;
      await edit(d, 'p1', (p) => ({ ...p, files: { ...p.files, [`f${i}.js`]: file(`f${i}.js`, `${i}`) } }));
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 10));
    }
    await settled(a, b);
    const expected = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}.js`, `${i}`]));
    expect(await contents(a, 'p1')).toEqual(expected);
    expect(await contents(b, 'p1')).toEqual(expected);
  });

  it('take in what another device saved while they were being saved', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a') } }));
    await settled(phone);
    let laptop = device(store);
    await settled(laptop);
    const meanwhile = store.fork();
    laptop = laptop.reload(meanwhile);
    await edit(laptop, 'p1', (p) => ({ ...p, files: { ...p.files, 'b.js': file('b.js', 'laptop') } }));
    await settled(laptop);
    laptop.storage.account.stop();

    let landed = false;
    phone.client.intercept = (method, path) => {
      if (landed || method !== 'set' || !path.includes('/parts/')) return;
      landed = true;
      store.land(meanwhile);
    };
    await edit(phone, 'p1', (p) => ({ ...p, files: { ...p.files, 'c.js': file('c.js', 'phone') } }));
    await settled(phone);
    // Although the laptop is closed by now.
    expect(landed).toBe(true);
    expect(await contents(phone, 'p1')).toEqual({ 'a.js': 'a', 'b.js': 'laptop', 'c.js': 'phone' });
  });

  it('are saved again when another window of this browser changed them in the meantime', async () => {
    const store = new FakeDatabase();
    const local = createMemoryStorage();
    const one = device(store, local);
    await one.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a') } }));
    await settled(one);
    const two = device(store, local);
    await settled(one, two);

    two.client.online = false;
    let saving: Promise<void> | undefined;
    one.client.intercept = (method, path) => {
      if (method === 'set' && path.includes('/parts/')) saving ??= edit(two, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'two') } }));
    };
    await edit(one, 'p1', (p) => ({ ...p, files: { 'a.js': file('a.js', 'one') } }));
    await vi.waitFor(() => expect(saving).toBeDefined());
    await saving;
    await settled(one);
    one.storage.account.stop();
    two.client.reconnect();
    await settled(two);

    const other = device(store);
    await settled(other);
    expect(await contents(other, 'p1')).toEqual({ 'a.js': 'two' });
  });

  it('know that two copies were joined, even when the joined one looks like one of them', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', files: { 'a.js': file('a.js', 'a', 1), 'f.js': file('f.js', 'f', 1) } }));
    await settled(phone);
    let laptop = device(store);
    await settled(laptop);
    const meanwhile = store.fork();
    laptop = laptop.reload(meanwhile);
    await edit(phone, 'p1', (p) => ({ ...p, files: { ...p.files, 'a.js': file('a.js', 'phone', 2) } }));
    await settled(phone);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await edit(laptop, 'p1', (p) => ({ ...p, files: { ...p.files, 'a.js': file('a.js', 'laptop', 3) } }));
    await settled(laptop);
    store.land(meanwhile);
    await settled(phone);
    expect(await contents(phone, 'p1')).toEqual({ 'a.js': 'laptop', 'f.js': 'f' });

    laptop = laptop.reload(store);
    await settled(phone, laptop);
    await edit(laptop, 'p1', ({ files: { 'f.js': _gone, ...files }, ...p }) => ({ ...p, files }));
    await settled(phone, laptop);
    for (const d of [phone, laptop]) expect(await contents(d, 'p1')).toEqual({ 'a.js': 'laptop' });
  });

  it('are kept and saved again when the account was emptied some other way', async () => {
    const store = new FakeDatabase();
    let phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([5])]));
    await phone.storage.putShortcut(shortcut('s1'));
    await settled(phone);
    phone.storage.account.stop();
    store.docs.clear();
    phone = phone.reload();
    await settled(phone);
    expect(await phone.storage.getProject('p1')).toBeDefined();
    const laptop = device(store);
    await settled(laptop);
    expect(await laptop.storage.getProject('p1')).toBeDefined();
    expect(await bytes(await laptop.storage.getBlob('p1', 'a1'))).toEqual([5]);
    expect((await laptop.storage.getAllShortcuts()).map((s) => s.id)).toEqual(['s1']);
  });

  it('go out as soon as the account answers again, not when their wait is over', async () => {
    const store = new FakeDatabase();
    const phone = device(store, createMemoryStorage(), USER, undefined, { ...FAST, retryMs: 60_000 });
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    let away = true;
    phone.client.intercept = () => {
      if (away) throw { code: 'unavailable' };
    };
    await edit(phone, 'p1', (p) => ({ ...p, title: 'Changed in a tunnel' }));
    await vi.waitFor(() => expect(phone.status().state).toBe('waiting'));
    await phone.storage.saveSettings({ ...DEFAULT_SETTINGS, onboarded: true });
    // The page hears that its failed saves were taken back. That is no sign of the account.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(phone.status().state).toBe('waiting');
    away = false;
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    expect((await laptop.storage.getProject('p1'))?.title).toBe('Changed in a tunnel');
    expect((await laptop.storage.loadSettings())?.onboarded).toBe(true);
  });

  it('are not tried over and over while the account answers but takes nothing', async () => {
    const phone = device(new FakeDatabase(), createMemoryStorage(), USER, undefined, { ...FAST, retryMs: 60_000 });
    await settled(phone);
    // The failed write is taken back, which the page hears as an answer.
    phone.client.intercept = (method) => {
      if (method === 'set') throw { code: 'unavailable' };
    };
    phone.client.calls.length = 0;
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(phone.client.calls.filter((call) => call.startsWith('set')).length).toBeLessThan(8);
    expect(phone.status().state).toBe('waiting');
  });

  it('can be waited for while they are on their way', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    let away = true;
    const laptop = device(store, createMemoryStorage(), USER, (client) => {
      client.intercept = (method, path) => {
        if (away && method === 'get' && path.includes('/parts/')) throw { code: 'unavailable', message: 'offline' };
      };
    });
    expect(await laptop.storage.account.arrival('p1', 40)).toBe(false);
    expect(await laptop.storage.account.arrival('unknown', 40)).toBe(true);
    away = false;
    expect(await laptop.storage.account.arrival('p1')).toBe(true);
    expect(await laptop.storage.getProject('p1')).toBeDefined();
  });

  it('belong to their user', async () => {
    const store = new FakeDatabase();
    const mine = device(store);
    await mine.storage.putProject(makeProject({ id: 'p1' }));
    await settled(mine);
    const other = device(store, createMemoryStorage(), 'u_2');
    await settled(other);
    expect(await other.storage.listProjects()).toEqual([]);
    expect(codes(store)).toEqual(['projects/p1']);
  });
});

describe('media', () => {
  it('are fetched when needed, once, and kept', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    await settled(phone);
    expect(phone.status().mediaBytes).toBe(3);

    const laptop = device(store);
    const [one, two] = await Promise.all([laptop.storage.getBlob('p1', 'a1'), laptop.storage.getBlob('p1', 'a1')]);
    expect(await bytes(one)).toEqual([1, 2, 3]);
    expect(one?.type).toBe('image/png');
    expect(two).toBe(one);
    expect(await bytes(await laptop.local.getBlob('p1', 'a1'))).toEqual([1, 2, 3]);
    expect(await laptop.storage.getBlob('p1', 'nope')).toBeUndefined();
  });

  it('that are too large stay on the device, and deleted ones leave the account', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putBlob('p1', 'big', new Blob([new Uint8Array(MEDIA_FILE_MAX + 1)]));
    await phone.storage.putBlob('p1', 'small', new Blob([new Uint8Array(300_000)]));
    await settled(phone);
    expect(store.paths('media/')).toEqual(['media/p1.small']);
    expect(store.paths('parts/').length).toBe(2);
    await phone.storage.deleteBlob('p1', 'small');
    await settled(phone);
    expect(store.paths('media/')).toEqual([]);
    expect(store.paths('parts/')).toEqual([]);
    expect((await phone.storage.getBlob('p1', 'big'))?.size).toBe(MEDIA_FILE_MAX + 1);
  });
});

describe('shortcuts and settings', () => {
  it('travel, and API keys never do', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const secret = 'sk-ant-secret-key';
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      onboarded: true,
      connection: { ...DEFAULT_SETTINGS.connection, apiKey: secret } as Settings['connection'],
      providers: { ...DEFAULT_SETTINGS.providers, keys: { elevenlabs: secret } } as Settings['providers'],
      run: { ...DEFAULT_SETTINGS.run, effort: 'high' },
    };
    await phone.storage.saveSettings(settings);
    await phone.storage.putShortcut(shortcut('s1'));
    await settled(phone);
    expect(store.dump()).not.toContain(secret);
    expect(store.dump()).not.toContain('providers');

    const laptop = device(store);
    await settled(laptop);
    expect(await laptop.storage.loadSettings()).toMatchObject({ onboarded: true, run: { effort: 'high' } });
    expect(await laptop.storage.getAllShortcuts()).toEqual([shortcut('s1')]);
    expect(laptop.notices).toEqual(expect.arrayContaining([{ type: 'settings' }, { type: 'shortcuts' }]));

    // A change there keeps this device's keys.
    await laptop.storage.updateSettings!((s) => ({ ...s!, run: { ...s!.run, effort: 'low' } }));
    await settled(laptop, phone);
    expect(await phone.storage.loadSettings()).toEqual({ ...settings, run: { ...settings.run, effort: 'low' } });
  });

  it('of a first start do not replace the ones in the account', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.saveSettings({ ...DEFAULT_SETTINGS, onboarded: true, ui: { ...DEFAULT_SETTINGS.ui, haptics: false } });
    await settled(phone);
    const laptop = device(store);
    await laptop.storage.saveSettings(DEFAULT_SETTINGS);
    await settled(laptop, phone);
    expect(await laptop.storage.loadSettings()).toMatchObject({ onboarded: true, ui: { haptics: false } });
    expect(await phone.storage.loadSettings()).toMatchObject({ onboarded: true, ui: { haptics: false } });
  });

  it('are deleted everywhere, and the newest edit wins', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putShortcut(shortcut('s1'));
    await phone.storage.putShortcut(shortcut('s2'));
    await settled(phone);
    let laptop = device(store);
    await settled(laptop);
    await laptop.storage.deleteShortcut('s1');
    await settled(laptop, phone);
    expect((await phone.storage.getAllShortcuts()).map((s) => s.id)).toEqual(['s2']);

    // Changed on the laptop while it was closed to the account, and on the phone meanwhile.
    for (const [here, there, wins] of [
      [30, 20, 'laptop'],
      [40, 50, 'phone'],
    ] as const) {
      laptop.storage.account.stop();
      await laptop.storage.putShortcut(shortcut('s2', { content: 'laptop', updatedAt: here }));
      await phone.storage.putShortcut(shortcut('s2', { content: 'phone', updatedAt: there }));
      await settled(phone);
      laptop = laptop.reload();
      await settled(phone, laptop);
      for (const d of [phone, laptop]) expect((await d.storage.getAllShortcuts())[0].content).toBe(wins);
    }
  });

  it('leave untouched built-ins out, and tell what the seeding needs to know of the others', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const seed = (name: string) => ({ name, kind: 'snippet', title: name, description: '', whenToUse: '', tags: [], content: name, seedVersion: 2 }) as never;
    const entries = { one: { seedVersion: 2, hash: 'h1' }, two: { seedVersion: 2, hash: 'h2' }, three: { seedVersion: 2, hash: 'h3' } };
    for (const name of ['one', 'two', 'three']) await phone.storage.putShortcut(shortcutFromSeed(seed(name), 1));
    await phone.storage.kvSet(SEED_MANIFEST_KEY, { v: 1, entries } satisfies SeedManifest);
    await settled(phone);
    expect(store.paths('library/')).toEqual([]);

    const [two] = (await phone.storage.getAllShortcuts()).filter((s) => s.name === 'two');
    await phone.storage.putShortcut({ ...two, content: 'edited', version: 2, updatedAt: 5 });
    await phone.storage.deleteShortcut('bi_three');
    await settled(phone);
    expect(store.paths('library/')).toEqual(['library/bi_three', 'library/bi_two']);

    const laptop = device(store);
    await settled(laptop);
    expect((await laptop.storage.getAllShortcuts()).map((s) => [s.id, s.content])).toEqual([['bi_two', 'edited']]);
    expect(await laptop.local.kvGet(SEED_MANIFEST_KEY)).toEqual({ v: 1, entries: { two: entries.two, three: entries.three } });
  });

  it('too large for plain JSON are compressed', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    const content = 'const x = 1;\n'.repeat(20_000);
    await phone.storage.putShortcut(shortcut('s1', { content }));
    await settled(phone);
    expect(store.dump().length).toBeLessThan(20_000);
    const laptop = device(store);
    await settled(laptop);
    expect((await laptop.storage.getAllShortcuts())[0].content).toBe(content);
  });

  it('do not go back when an old write lands late', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putShortcut(shortcut('s1', { content: 'one' }));
    await settled(phone);
    const [path, old] = [...store.docs].find(([p]) => p.endsWith('/library/s1'))!;
    await phone.storage.putShortcut(shortcut('s1', { content: 'two', version: 2, updatedAt: 2 }));
    await settled(phone);
    store.apply(path, old);
    await settled(phone);
    expect((await phone.storage.getAllShortcuts())[0].content).toBe('two');
    expect(store.docs.get(path)).toMatchObject({ value: { content: 'two' } });
  });
});

describe('the connection', () => {
  it('does not take an unconfirmed answer for the account', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await phone.storage.saveSettings({ ...DEFAULT_SETTINGS, onboarded: true });
    await settled(phone);
    const laptop = device(store, createMemoryStorage(), USER, (client) => {
      client.cacheFirst = true;
      client.latencyMs = 20;
    });
    expect(await laptop.storage.account.waitFor('start', 2000)).toBe(true);
    expect((await laptop.storage.loadSettings())?.onboarded).toBe(true);
    expect(laptop.status().incoming).toBe(1);
    await settled(laptop);
    expect((await laptop.storage.listProjects()).length).toBe(1);
  });

  it('waits while offline and catches up', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await settled(phone);
    phone.client.online = false;
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await vi.waitFor(() => expect(phone.status().state).toBe('waiting'));
    expect(codes(store)).toEqual([]);
    phone.client.reconnect();
    await settled(phone);
    expect(codes(store)).toEqual(['projects/p1']);
  });

  it('says when the account is full, and keeps the work here', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await settled(phone);
    phone.client.intercept = (method) => {
      if (method === 'set') throw { code: 'quota_exceeded' };
    };
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await vi.waitFor(() => expect(phone.status().state).toBe('full'));
    expect(await phone.storage.getProject('p1')).toBeDefined();
  });

  it('says when this person may not write', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = new FakeDatabase();
    const phone = device(store);
    await settled(phone);
    phone.client.intercept = (method) => {
      if (method === 'set') throw { code: 'invalid_argument', message: 'not permitted to write' };
    };
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await vi.waitFor(() => expect(phone.status().state).toBe('readonly'));
    const calls = phone.client.calls.length;
    await phone.storage.putProject(makeProject({ id: 'p2' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(phone.client.calls.slice(calls).filter((c) => c.startsWith('set'))).toEqual([]);
  });

  it('that ends for good leaves the app working on this device', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await settled(phone);
    phone.client.intercept = () => {
      throw { code: 'revoked' };
    };
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await vi.waitFor(() => expect(phone.status().state).toBe('off'));
    await phone.storage.putProject(makeProject({ id: 'p2' }));
    expect((await phone.storage.listProjects()).length).toBe(2);
    expect(await phone.storage.account.waitFor('media', 1000)).toBe(false);
    expect(await phone.storage.getBlob('p1', 'a1')).toBeUndefined();
  });

  it('answers late: nothing is lost that was made before', async () => {
    const store = new FakeDatabase();
    const local = createMemoryStorage();
    let status!: AccountStatus;
    const storage = createAccountStorage(local, FAST);
    storage.account.listen({ onStatus: (s) => (status = s) });
    open.push(storage);
    await storage.putProject(makeProject({ id: 'p1' }));
    await storage.putBlob('p1', 'a1', new Blob([new Uint8Array([9])]));
    await storage.putShortcut(shortcut('s1'));
    expect(status.state).toBe('connecting');
    expect(await storage.account.waitFor('start', 5)).toBe(false);
    storage.account.connect({ db: store.client().db, userId: USER });
    await vi.waitFor(() => expect(status.state).toBe('saved'));
    expect(store.paths().filter((p) => !p.startsWith('parts/'))).toEqual(['library/s1', 'media/p1.a1', 'projects/p1']);
  });
});

describe('Reset app', () => {
  it('empties the account and the other devices', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([1])]));
    await phone.storage.putShortcut(shortcut('s1'));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);

    await phone.storage.account.wipe();
    await vi.waitFor(() => expect(laptop.resets).toBe(1));
    expect(phone.resets).toBe(0);
    expect(store.paths()).toEqual(['']);
    // Nothing more goes there from either, and nobody is told that saving is "off": the app restarts.
    expect([await phone.storage.account.waitFor('start', 1), await laptop.storage.account.waitFor('start', 1)]).toEqual([false, false]);
    expect([phone.status().state, laptop.status().state]).not.toContain('off');

    // Both start over; the account's new library is theirs.
    const again = device(store, createMemoryStorage());
    await settled(again);
    expect(await again.storage.listProjects()).toEqual([]);
    await again.storage.putProject(makeProject({ id: 'p2' }));
    await settled(again);
    const next = again.reload();
    await settled(next);
    expect(next.resets).toBe(0);
    expect((await next.storage.listProjects()).map((p) => p.id)).toEqual(['p2']);
  });

  it('reaches a device that was closed at the time', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    const laptop = device(store);
    await settled(laptop);
    laptop.storage.account.stop();
    await phone.storage.account.wipe();
    const later = laptop.reload();
    await vi.waitFor(() => expect(later.resets).toBe(1));
    expect(store.paths()).toEqual(['']);
  });

  it('deletes nothing when the account cannot be reached', async () => {
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    phone.client.online = false;
    await expect(phone.storage.account.wipe()).rejects.toMatchObject({ code: 'unavailable' });
    phone.client.reconnect();
    await phone.storage.putProject(makeProject({ id: 'p2' }));
    await settled(phone);
    expect(codes(store)).toEqual(['projects/p1', 'projects/p2']);
  });

  it('is never half done: a reset that got there counts, whatever became of its answer', async () => {
    const isReset = (method: string, path: string) => method === 'set' && path.endsWith('/codevid');
    // The answer is lost.
    const store = new FakeDatabase();
    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1' }));
    await settled(phone);
    phone.client.intercept = (method, path) => {
      if (isReset(method, path))
        return () => {
          throw { code: 'unavailable', message: 'the answer was lost' };
        };
    };
    await phone.storage.account.wipe();
    expect(store.paths()).toEqual(['']);

    // It gets there after the user was told that the account doesn't answer.
    const slow = device(store, createMemoryStorage());
    await slow.storage.putProject(makeProject({ id: 'p2' }));
    await settled(slow);
    vi.spyOn(Math, 'random').mockReturnValue(1);
    slow.client.latencyMs = 80;
    await expect(slow.storage.account.wipe()).rejects.toThrow(/did not answer/);
    expect(slow.resets).toBe(0);
    await vi.waitFor(() => expect(slow.resets).toBe(1));
  });
});

describe('upkeep', () => {
  it('removes what no longer means anything, and nothing else', async () => {
    const store = new FakeDatabase();
    const root = `data/users/${USER}/codevid`;
    const now = Date.now();
    const base = { v: 1, epoch: '', set: '', n: 0, sum: '', size: 0, lineage: 'x:1' };
    // First copies that were never finished: one from days ago, one that may still be on its way.
    store.apply(`${root}/projects/cut`, { ...base, rev: '', at: now - 2 * DAY, sets: { 'w-0': 1 } });
    store.apply(`${root}/parts/projects.cut.w-0.0`, { rev: 'r', d: 'x' });
    store.apply(`${root}/projects/fresh`, { ...base, rev: '', at: now, sets: { 'w-0': 1 } });
    // From before a reset.
    store.apply(`${root}/projects/reset`, { ...base, epoch: 'before', rev: 'r', at: now, set: 'w-0', n: 1, sets: { 'w-0': 1 } });
    store.apply(`${root}/parts/projects.reset.w-0.0`, { rev: 'r', d: 'x' });
    store.apply(`${root}/library/reset`, { v: 1, epoch: 'before', rev: 'r', at: now, value: shortcut('reset') });
    // Deleted projects, long ago and lately, the second with a file that was missed.
    store.apply(`${root}/projects/old`, { ...base, rev: 'r', at: now - 200 * DAY, gone: true, sets: {} });
    store.apply(`${root}/projects/late`, { ...base, rev: 'r', at: now - 5 * DAY, gone: true, sets: {} });
    store.apply(`${root}/media/late.a1`, { ...base, rev: 'r', at: now, set: 'w-0', n: 1, sets: { 'w-0': 1 } });
    store.apply(`${root}/parts/media.late.a1.w-0.0`, { rev: 'r', d: '' });
    // Files of projects the account has never seen.
    store.apply(`${root}/media/unknown.a1`, { ...base, rev: 'r', at: now - 2 * DAY, sets: {} });
    store.apply(`${root}/media/soon.a1`, { ...base, rev: 'r', at: now - 1000, sets: {} });

    const phone = device(store);
    await phone.storage.putProject(makeProject({ id: 'p1', assets: [asset('a1')] }));
    await phone.storage.putBlob('p1', 'a1', new Blob([new Uint8Array([1])]));
    await settled(phone);
    await vi.waitFor(() => expect(store.paths('projects/')).toEqual(['projects/fresh', 'projects/late', 'projects/p1']));
    await settled(phone);
    expect(store.paths('media/')).toEqual(['media/p1.a1', 'media/soon.a1']);
    expect(store.paths('library/')).toEqual([]);
    expect(store.paths('parts/').length).toBe(2);
    expect(await phone.storage.getAllShortcuts()).toEqual([]);
  });
});
