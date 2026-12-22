import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorage } from '../storage/memory';
import { LIMITS } from '../storage/limits';
import type { AppStorage } from '../storage/types';
import type { Project, RunState } from '../types';
import { createProjectGateway, ProjectNotFoundError, type AppProjectGateway } from './projects';
import { newProject, INTERRUPTED_ASSET_ERROR } from './project-model';
import { DEFAULT_SETTINGS } from './defaults';
import { currentProject, projectList } from './state';
import { PathError } from './paths';
import type { SyncChannel, SyncMessage } from './sync';

/** Memory storage whose project puts are slow and must never overlap for the same project. */
function slowStorage(delay: () => number) {
  const inner = createMemoryStorage();
  const puts: Project[] = [];
  let inFlight = 0;
  let overlapped = false;
  const storage: AppStorage = {
    ...inner,
    async putProject(p) {
      inFlight++;
      if (inFlight > 1) overlapped = true;
      await new Promise((r) => setTimeout(r, delay()));
      await inner.putProject(p);
      puts.push(structuredClone(p));
      inFlight--;
    },
  };
  return { storage, puts, overlapped: () => overlapped };
}

const blank = (id = 'p1') => newProject(id, { kind: 'video' }, DEFAULT_SETTINGS.defaults, [], 1000);

describe('project gateway', () => {
  beforeEach(() => {
    currentProject.value = null;
    projectList.value = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never loses concurrent writes and never overlaps puts', async () => {
    const slow = slowStorage(() => Math.random() * 8);
    const gw = createProjectGateway({ storage: slow.storage, debounceMs: 2, maxWaitMs: 10 });
    await gw.add(blank());
    const writes: Promise<void>[] = [];
    for (let i = 0; i < 60; i++) {
      writes.push(gw.writeFile('p1', `scenes/s${i}.js`, `// scene ${i}`));
      if (i % 7 === 0) await new Promise((r) => setTimeout(r, 3));
    }
    await Promise.all(writes);
    await gw.flush();
    expect(slow.overlapped()).toBe(false);
    const stored = await slow.storage.getProject('p1');
    expect(Object.keys(stored!.files)).toHaveLength(60);
    // Coalesced: far fewer puts than writes, and each put is at least as new as the previous.
    expect(slow.puts.length).toBeLessThan(40);
    for (let i = 1; i < slow.puts.length; i++) {
      expect(Object.keys(slow.puts[i].files).length).toBeGreaterThanOrEqual(Object.keys(slow.puts[i - 1].files).length);
    }
  });

  it('resolves a write only after a put containing it has finished', async () => {
    const slow = slowStorage(() => 5);
    const gw = createProjectGateway({ storage: slow.storage, debounceMs: 1 });
    await gw.add(blank());
    await gw.writeFile('p1', 'main.js', 'CV.start()');
    expect(slow.puts.at(-1)?.files['main.js']?.content).toBe('CV.start()');
  });

  it('loads unloaded projects once even under concurrent writes', async () => {
    const storage = createMemoryStorage();
    await storage.putProject(blank());
    const getSpy = vi.spyOn(storage, 'getProject');
    const gw = createProjectGateway({ storage, debounceMs: 1 });
    await Promise.all([gw.writeFile('p1', 'a.js', 'a'), gw.writeFile('p1', 'b.js', 'b'), gw.writeFile('p1', 'c.js', 'c')]);
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(Object.keys(gw.get('p1')!.files).sort()).toEqual(['a.js', 'b.js', 'c.js']);
    expect(Object.keys((await storage.getProject('p1'))!.files).sort()).toEqual(['a.js', 'b.js', 'c.js']);
  });

  it('validates paths and rejects unknown projects', async () => {
    const gw = createProjectGateway({ storage: createMemoryStorage(), debounceMs: 1 });
    await gw.add(blank());
    await expect(gw.writeFile('p1', '../evil.js', 'x')).rejects.toBeInstanceOf(PathError);
    await expect(gw.writeFile('nope', 'a.js', 'x')).rejects.toBeInstanceOf(ProjectNotFoundError);
    await gw.writeFile('p1', './dir//a.js', 'x');
    expect(Object.keys(gw.get('p1')!.files)).toEqual(['dir/a.js']);
    await gw.deleteFile('p1', 'dir/a.js');
    await gw.deleteFile('p1', 'missing.js');
    expect(gw.get('p1')!.files).toEqual({});
  });

  it('mirrors the open project and the list into signals', async () => {
    const gw = createProjectGateway({ storage: createMemoryStorage(), debounceMs: 1 });
    const p = await gw.add(blank());
    currentProject.value = p;
    expect(projectList.value.map((s) => s.id)).toEqual(['p1']);
    await gw.writeFile('p1', 'index.html', '<p>hi</p>');
    expect(currentProject.value?.files['index.html'].content).toBe('<p>hi</p>');
    expect(projectList.value[0].fileCount).toBe(1);
    await gw.setMeta('p1', { title: '  Space   trip ', aspect: '9:16', kind: 'bogus' as never });
    expect(currentProject.value).toMatchObject({ title: 'Space trip', aspect: '9:16', kind: 'video' });
  });

  it('makes asset names unique, even for concurrent creations', async () => {
    const storage = createMemoryStorage();
    const gw = createProjectGateway({ storage, debounceMs: 1 });
    await gw.add(blank());
    const base = { kind: 'image' as const, mime: 'image/png', size: 0, source: 'upload' as const, status: 'ready' as const };
    const [a, b, c] = await Promise.all([
      gw.createAsset('p1', { ...base, name: 'hero.png' }, new Blob(['a'], { type: 'image/png' })),
      gw.createAsset('p1', { ...base, name: 'hero.png' }, new Blob(['bb'], { type: 'image/png' })),
      gw.createAsset('p1', { ...base, name: 'HERO.png', status: 'pending' }),
    ]);
    expect([a.name, b.name, c.name]).toEqual(['hero.png', 'hero-2.png', 'HERO-3.png']);
    expect(a.status).toBe('ready');
    expect(b.size).toBe(2);
    expect(c.status).toBe('pending');
    expect(await (await gw.getAssetBlobByName('p1', 'hero-2.png'))?.text()).toBe('bb');
    // Pending assets have no bytes yet.
    expect(await gw.getAssetBlobByName('p1', 'HERO-3.png')).toBeUndefined();
    const done = await gw.finishAsset('p1', c.id, new Blob(['ccc'], { type: 'image/webp' }), { name: 'hero.webp', mime: 'image/webp' });
    expect(done).toMatchObject({ status: 'ready', name: 'hero.webp', size: 3, mime: 'image/webp' });
    await gw.failAsset('p1', a.id, 'boom with key sk-ant-api03-SECRETSECRETSECRET');
    const failed = gw.get('p1')!.assets.find((x) => x.id === a.id)!;
    expect(failed.status).toBe('failed');
    expect(failed.error).not.toContain('SECRETSECRET');
  });

  it('renames assets keeping the extension and updates quoted references', async () => {
    const gw = createProjectGateway({ storage: createMemoryStorage(), debounceMs: 1 });
    await gw.add(blank());
    await gw.writeFile('p1', 'main.js', "CV.draw.image('hero.png', 0, 0); const other = 'hero.png.bak';");
    const asset = await gw.createAsset('p1', { name: 'hero.png', kind: 'image', mime: 'image/png', size: 0, source: 'upload', status: 'ready' }, new Blob(['x']));
    await gw.createAsset('p1', { name: 'sky.png', kind: 'image', mime: 'image/png', size: 0, source: 'upload', status: 'ready' }, new Blob(['y']));
    const r = await gw.renameAsset('p1', asset.id, 'sky.jpg', { updateReferences: true });
    expect(r.asset.name).toBe('sky-2.png');
    expect(r.updatedFiles).toEqual(['main.js']);
    expect(gw.get('p1')!.files['main.js'].content).toBe("CV.draw.image('sky-2.png', 0, 0); const other = 'hero.png.bak';");
  });

  it('caps versions and snapshots "Before restore" unless already saved', async () => {
    const gw = createProjectGateway({ storage: createMemoryStorage(), debounceMs: 1 });
    await gw.add(blank());
    let first = '';
    for (let i = 0; i < LIMITS.versions + 5; i++) {
      await gw.writeFile('p1', 'main.js', `v${i}`);
      const v = await gw.snapshot('p1', `Run ${i}`, `run-${i}`);
      if (i === 10) first = v.id;
    }
    const p = gw.get('p1')!;
    expect(p.versions).toHaveLength(LIMITS.versions);
    expect(p.versions[0].label).toBe('Run 5');
    // Current files equal the newest version: no extra "Before restore".
    await gw.restore('p1', first);
    expect(gw.get('p1')!.files['main.js'].content).toBe('v10');
    expect(gw.get('p1')!.versions.at(-1)!.label).toBe(`Run ${LIMITS.versions + 4}`);
    // After an unsaved edit, restore snapshots it first.
    await gw.writeFile('p1', 'main.js', 'edited');
    await gw.restore('p1', first);
    const after = gw.get('p1')!;
    expect(after.versions.at(-1)!.label).toBe('Before restore');
    expect(after.versions.at(-1)!.files['main.js'].content).toBe('edited');
    expect(after.versions).toHaveLength(LIMITS.versions);
    await expect(gw.restore('p1', 'missing')).rejects.toThrow('no longer available');
  });

  it('repairs interrupted generations when loading from storage', async () => {
    const storage = createMemoryStorage();
    const p = blank();
    p.assets = [{ id: 'a', name: 'x.png', kind: 'image', mime: 'image/png', size: 0, source: 'generated', status: 'pending', createdAt: 1 }];
    await storage.putProject(p);
    const gw = createProjectGateway({ storage, debounceMs: 1 });
    const loaded = await gw.load('p1');
    expect(loaded!.assets[0]).toMatchObject({ status: 'failed', error: INTERRUPTED_ASSET_ERROR });
    await gw.flush();
    expect((await storage.getProject('p1'))!.assets[0].status).toBe('failed');
  });

  it('keeps state and reports when storage is full, then retries', async () => {
    const inner = createMemoryStorage();
    let full = true;
    const storage: AppStorage = {
      ...inner,
      async putProject(p) {
        if (full) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        return inner.putProject(p);
      },
    };
    const errors: unknown[] = [];
    const gw = createProjectGateway({ storage, debounceMs: 1, onPersistError: (e) => errors.push(e) });
    await gw.add(blank());
    await gw.writeFile('p1', 'a.js', 'a');
    expect(errors.length).toBeGreaterThan(0);
    expect((errors[0] as Error).message).toContain('Storage is full');
    expect(gw.get('p1')!.files['a.js'].content).toBe('a');
    expect(gw.hasPendingWrites()).toBe(true);
    full = false;
    await gw.flush();
    expect((await inner.getProject('p1'))!.files['a.js'].content).toBe('a');
  });

  it('coalesces run saves and deletes everything with the project', async () => {
    const storage = createMemoryStorage();
    const putRun = vi.spyOn(storage, 'putRun');
    const gw = createProjectGateway({ storage, debounceMs: 1 });
    await gw.add(blank());
    const run = { id: 'r1', projectId: 'p1', status: 'building', startedAt: 1, agents: [], log: [] } as unknown as RunState;
    await Promise.all([1, 2, 3, 4, 5].map((n) => gw.saveRun({ ...run, pendingMedia: n })));
    expect(putRun.mock.calls.length).toBeLessThanOrEqual(2);
    expect((await storage.getRuns('p1'))[0].pendingMedia).toBe(5);
    const asset = await gw.createAsset('p1', { name: 'a.mp3', kind: 'audio', mime: 'audio/mpeg', size: 0, source: 'upload', status: 'ready' }, new Blob(['x']));
    await gw.remove('p1');
    expect(gw.get('p1')).toBeUndefined();
    expect(await storage.getProject('p1')).toBeUndefined();
    expect(await storage.getBlob('p1', asset.id)).toBeUndefined();
    expect(await storage.getRuns('p1')).toEqual([]);
    await expect(gw.writeFile('p1', 'late.js', 'x')).rejects.toBeInstanceOf(ProjectNotFoundError);
  });

  it('accepts only small image data URLs as thumbnails', async () => {
    const gw: AppProjectGateway = createProjectGateway({ storage: createMemoryStorage(), debounceMs: 1 });
    await gw.add(blank());
    await gw.setThumbnail('p1', 'data:image/jpeg;base64,AAAA');
    expect(gw.get('p1')!.thumbnail).toBe('data:image/jpeg;base64,AAAA');
    await expect(gw.setThumbnail('p1', 'javascript:alert(1)')).rejects.toThrow();
  });
});

/** In-process stand-in for BroadcastChannel: what one window posts reaches the others, async. */
function syncBus() {
  const windows = new Set<Set<(m: SyncMessage) => void>>();
  return (): SyncChannel => {
    const mine = new Set<(m: SyncMessage) => void>();
    windows.add(mine);
    return {
      post(message) {
        for (const other of windows) {
          if (other === mine) continue;
          setTimeout(() => other.forEach((fn) => fn(structuredClone(message))), 0);
        }
      },
      subscribe(fn) {
        mine.add(fn);
        return () => mine.delete(fn);
      },
      close() {
        windows.delete(mine);
      },
    };
  };
}

const until = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('several windows on one database', () => {
  beforeEach(() => {
    currentProject.value = null;
    projectList.value = [];
  });

  it("a window with an older copy merges its change instead of overwriting the other window's work", async () => {
    const storage = createMemoryStorage();
    const a = createProjectGateway({ storage, debounceMs: 1 });
    const b = createProjectGateway({ storage, debounceMs: 1 });
    await a.add(blank());
    await b.load('p1'); // B opened the project while it was still empty.
    await a.writeFile('p1', 'index.html', '<canvas></canvas>');
    await a.writeFile('p1', 'main.js', 'CV.start()');
    await a.snapshot('p1', 'Build 1');
    await a.addMessage('p1', { role: 'assistant', text: 'Done' });
    await a.flush();

    await b.setRating('p1', 1);
    await b.addMessage('p1', { role: 'user', text: 'Make it blue' });
    await b.flush();

    const stored = (await storage.getProject('p1'))!;
    expect(Object.keys(stored.files).sort()).toEqual(['index.html', 'main.js']);
    expect(stored.versions.map((v) => v.label)).toEqual(['Build 1']);
    expect(stored.messages.map((m) => m.text)).toEqual(['Done', 'Make it blue']);
    expect(stored.rating).toBe(1);
    // B now holds A's work too, and A's next save keeps B's changes.
    expect(Object.keys(b.get('p1')!.files).sort()).toEqual(['index.html', 'main.js']);
    await a.writeFile('p1', 'main.js', 'CV.start(2)');
    await a.flush();
    const after = (await storage.getProject('p1'))!;
    expect(after.rating).toBe(1);
    expect(after.files['main.js'].content).toBe('CV.start(2)');
    expect(after.messages.map((m) => m.text)).toEqual(['Done', 'Make it blue']);
  });

  it('keeps edits of different files from both windows; the same file keeps the later save', async () => {
    const storage = createMemoryStorage();
    const a = createProjectGateway({ storage, debounceMs: 1 });
    const b = createProjectGateway({ storage, debounceMs: 1 });
    await a.add(blank());
    await a.writeFile('p1', 'shared.js', 'v0');
    await a.writeFile('p1', 'old.js', 'old');
    await b.load('p1');
    await Promise.all([a.writeFile('p1', 'a.js', 'from A'), b.writeFile('p1', 'b.js', 'from B')]);
    await a.writeFile('p1', 'shared.js', 'A saved first');
    await b.writeFile('p1', 'shared.js', 'B saved last');
    await b.deleteFile('p1', 'old.js');
    await Promise.all([a.flush(), b.flush()]);
    const contents = (p: Project) => Object.fromEntries(Object.entries(p.files).map(([k, f]) => [k, f.content]));
    const expected = { 'a.js': 'from A', 'b.js': 'from B', 'shared.js': 'B saved last' };
    expect(contents((await storage.getProject('p1'))!)).toEqual(expected);
    expect(contents(b.get('p1')!)).toEqual(expected);
  });

  it('a stale window does not re-create a project deleted in another window', async () => {
    const storage = createMemoryStorage();
    const a = createProjectGateway({ storage, debounceMs: 1 });
    const removed: string[] = [];
    const b = createProjectGateway({ storage, debounceMs: 1, onRemoteDelete: (id) => removed.push(id) });
    await a.add(blank());
    const p = (await b.load('p1'))!;
    await a.remove('p1');
    currentProject.value = p; // open in B
    await b.setMeta('p1', { title: 'Renamed in B' });
    await b.flush();
    expect(await storage.getProject('p1')).toBeUndefined();
    expect(await storage.listProjects()).toEqual([]);
    expect(b.get('p1')).toBeUndefined();
    expect(currentProject.value).toBeNull();
    expect(removed).toEqual(['p1']);
    await expect(b.writeFile('p1', 'x.js', 'x')).rejects.toBeInstanceOf(ProjectNotFoundError);
  });

  it('assets deleted in another window stay deleted; assets added in both are kept', async () => {
    const storage = createMemoryStorage();
    const a = createProjectGateway({ storage, debounceMs: 1 });
    const b = createProjectGateway({ storage, debounceMs: 1 });
    await a.add(blank());
    const meta = { kind: 'image' as const, mime: 'image/png', size: 0, source: 'upload' as const, status: 'ready' as const };
    const doomed = await a.createAsset('p1', { ...meta, name: 'old.png' }, new Blob(['o']));
    await b.load('p1');
    await a.removeAsset('p1', doomed.id);
    await a.createAsset('p1', { ...meta, name: 'a.png' }, new Blob(['a']));
    await b.renameAsset('p1', doomed.id, 'renamed'); // a change to an asset A deleted
    await b.createAsset('p1', { ...meta, name: 'b.png' }, new Blob(['b']));
    await Promise.all([a.flush(), b.flush()]);
    const stored = (await storage.getProject('p1'))!;
    expect(stored.assets.map((x) => x.name).sort()).toEqual(['a.png', 'b.png']);
  });

  it('with a sync channel, other windows see saves and deletions without saving anything', async () => {
    const storage = createMemoryStorage();
    const bus = syncBus();
    const a = createProjectGateway({ storage, debounceMs: 1, sync: bus() });
    const removed: string[] = [];
    const b = createProjectGateway({ storage, debounceMs: 1, sync: bus(), onRemoteDelete: (id) => removed.push(id) });
    await a.add(blank());
    await b.load('p1');
    const puts = vi.spyOn(storage, 'putProject');
    await a.writeFile('p1', 'main.js', 'CV.start()');
    await until(() => b.get('p1')?.files['main.js']?.content === 'CV.start()');
    expect(puts).toHaveBeenCalledTimes(1); // only A wrote
    // B's own change is saved on top of A's at once (no conflict round).
    await b.writeFile('p1', 'scene.js', 'B');
    expect(puts).toHaveBeenCalledTimes(2);
    expect(Object.keys((await storage.getProject('p1'))!.files).sort()).toEqual(['main.js', 'scene.js']);
    await until(() => a.get('p1')?.files['scene.js']?.content === 'B');

    // B refreshes its project list when A creates a project, and drops one A deletes.
    const listRefresh = vi.spyOn(b, 'loadList');
    await a.add(blank('p2'));
    await until(() => listRefresh.mock.calls.length > 0);
    await a.remove('p1');
    await until(() => removed.length > 0);
    expect(removed).toEqual(['p1']);
    expect(b.get('p1')).toBeUndefined();
    await expect(b.writeFile('p1', 'late.js', 'x')).rejects.toBeInstanceOf(ProjectNotFoundError);
    a.dispose();
    b.dispose();
  });
});

