import { describe, expect, it } from 'vitest';
import { createStorage } from './index';
import { createMemoryStorage } from './memory';
import { LIMITS } from './limits';
import { DEFAULT_SETTINGS } from '../app/defaults';
import type { AgentState, Project, RunState, Shortcut } from '../types';

function project(id: string, patch: Partial<Project> = {}): Project {
  return {
    id,
    title: `Project ${id}`,
    kind: 'video',
    style: 'auto',
    aspect: '16:9',
    files: { 'index.html': { path: 'index.html', content: '<canvas></canvas>', updatedAt: 1 } },
    assets: [],
    messages: [],
    versions: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function run(id: string, projectId: string, startedAt: number, agents: AgentState[] = []): RunState {
  return {
    id,
    projectId,
    request: { projectId, prompt: 'p', kind: 'video', style: 'auto', aspect: '16:9', prefs: DEFAULT_SETTINGS.run },
    status: 'done',
    agents,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    learnedShortcuts: [],
    pendingMedia: 0,
    log: [],
    startedAt,
  };
}

describe('createStorage', () => {
  it('falls back to memory when IndexedDB is missing (happy-dom has none)', async () => {
    const storage = await createStorage({ dbName: 'test-fallback', timeoutMs: 200 });
    expect(storage.kind).toBe('memory');
    expect(storage.persistent).toBe(false);
  });
});

describe('memory storage', () => {
  it('round-trips settings without sharing references', async () => {
    const s = createMemoryStorage();
    expect(await s.loadSettings()).toBeUndefined();
    const settings = structuredClone(DEFAULT_SETTINGS);
    await s.saveSettings(settings);
    settings.onboarded = true;
    const loaded = await s.loadSettings();
    expect(loaded?.onboarded).toBe(false);
    loaded!.ui.haptics = false;
    expect((await s.loadSettings())?.ui.haptics).toBe(true);
  });

  it('stores projects, lists summaries newest first and caps versions at 30', async () => {
    const s = createMemoryStorage();
    const versions = Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, createdAt: i, label: `v${i}`, files: {} }));
    await s.putProject(project('a', { updatedAt: 10, versions }));
    await s.putProject(project('b', { updatedAt: 20, thumbnail: 'data:image/jpeg;base64,AA' }));
    const list = await s.listProjects();
    expect(list.map((p) => p.id)).toEqual(['b', 'a']);
    expect(list[1]).toMatchObject({ fileCount: 1, assetCount: 0, title: 'Project a' });
    expect(list[0].thumbnail).toContain('data:image/jpeg');
    const a = await s.getProject('a');
    expect(a?.versions).toHaveLength(LIMITS.versions);
    expect(a?.versions[0].id).toBe('v10');
    expect(a?.versions.at(-1)?.id).toBe('v39');
  });

  it('deleting a project removes its blobs and runs but nothing else', async () => {
    const s = createMemoryStorage();
    await s.putProject(project('a'));
    await s.putProject(project('ab'));
    await s.putBlob('a', 'x', new Blob(['1']));
    await s.putBlob('ab', 'x', new Blob(['2']));
    await s.putRun(run('r1', 'a', 1));
    await s.putRun(run('r2', 'ab', 1));
    await s.deleteProject('a');
    expect(await s.getProject('a')).toBeUndefined();
    expect(await s.getBlob('a', 'x')).toBeUndefined();
    expect(await s.getRuns('a')).toEqual([]);
    expect(await (await s.getBlob('ab', 'x'))?.text()).toBe('2');
    expect(await s.getRuns('ab')).toHaveLength(1);
    expect((await s.listProjects()).map((p) => p.id)).toEqual(['ab']);
  });

  it('keeps the newest 20 runs per project, oldest first', async () => {
    const s = createMemoryStorage();
    for (let i = 0; i < 25; i++) await s.putRun(run(`r${i}`, 'p', 1000 + i));
    await s.putRun(run('other', 'q', 5));
    const runs = await s.getRuns('p');
    expect(runs).toHaveLength(LIMITS.runsPerProject);
    expect(runs[0].id).toBe('r5');
    expect(runs.at(-1)?.id).toBe('r24');
    expect(await s.getRuns('q')).toHaveLength(1);
  });

  it('trims agent text, thinking and tool input previews when storing runs', async () => {
    const s = createMemoryStorage();
    const agent: AgentState = {
      id: 'a1',
      role: 'builder',
      title: 'Builder',
      model: 'm',
      status: 'done',
      text: 'x'.repeat(20_000) + 'THE END',
      thinking: 'y'.repeat(9_000),
      toolCalls: [{ id: 't', name: 'write_file', status: 'done', inputPreview: 'z'.repeat(5000), startedAt: 1 }],
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      turns: 1,
    };
    await s.putRun(run('r', 'p', 1, [agent]));
    const [stored] = await s.getRuns('p');
    const a = stored.agents[0];
    expect(new TextEncoder().encode(a.text).length).toBeLessThanOrEqual(LIMITS.agentText);
    expect(a.text.endsWith('THE END')).toBe(true);
    expect(new TextEncoder().encode(a.thinking).length).toBeLessThanOrEqual(LIMITS.thinking);
    expect(new TextEncoder().encode(a.toolCalls[0].inputPreview).length).toBeLessThanOrEqual(LIMITS.toolInputPreview);
  });

  it('stores shortcuts, kv values (undefined deletes) and clears everything', async () => {
    const s = createMemoryStorage();
    const sc = { id: 's1', name: 'glow' } as Shortcut;
    await s.putShortcut(sc);
    expect(await s.getAllShortcuts()).toEqual([sc]);
    await s.deleteShortcut('s1');
    expect(await s.getAllShortcuts()).toEqual([]);
    await s.kvSet('models', { fetchedAt: 5 });
    expect(await s.kvGet<{ fetchedAt: number }>('models')).toEqual({ fetchedAt: 5 });
    await s.kvSet('models', undefined);
    expect(await s.kvGet('models')).toBeUndefined();
    const add = (list: string[] = []) => [...list, 'x'];
    await Promise.all([s.kvUpdate('list', add), s.kvUpdate('list', add)]);
    expect(await s.kvGet('list')).toEqual(['x', 'x']);
    await s.kvUpdate('list', () => undefined);
    expect(await s.kvGet('list')).toBeUndefined();
    await s.putProject(project('a'));
    await s.saveSettings(DEFAULT_SETTINGS);
    await s.clearAll();
    expect(await s.listProjects()).toEqual([]);
    expect(await s.loadSettings()).toBeUndefined();
  });

  it('is closed for good after close(): later writes reject instead of re-creating data (Reset app)', async () => {
    const s = createMemoryStorage();
    await s.putProject(project('a'));
    await s.clearAll();
    s.close();
    await expect(s.putProject(project('b'))).rejects.toThrow(/closed/);
    await expect(s.putRun({ id: 'r', projectId: 'b', startedAt: 1 } as never)).rejects.toThrow(/closed/);
    await expect(s.saveSettings(DEFAULT_SETTINGS)).rejects.toThrow(/closed/);
    await expect(s.listProjects()).rejects.toThrow(/closed/);
  });

  it('reports usage without claiming persistence', async () => {
    const s = createMemoryStorage();
    const usage = await s.usage();
    expect(usage.persisted).toBe(false);
    expect(await s.requestPersistence()).toBe(false);
  });
});

describe('revisions (several windows on one database)', () => {
  it('counts saves and refuses a compare-and-set on a changed or deleted project', async () => {
    const s = createMemoryStorage();
    expect(await s.putProject(project('p'))).toBe(1);
    expect(await s.putProject(project('p'), { expectRev: 1 })).toBe(2);
    expect((await s.getProject('p'))?.rev).toBe(2);
    expect((await s.listProjects())[0]).not.toHaveProperty('rev');
    await expect(s.putProject(project('p', { title: 'stale' }), { expectRev: 1 })).rejects.toMatchObject({ name: 'ProjectConflictError', reason: 'changed' });
    expect((await s.getProject('p'))?.title).toBe('Project p');
    await s.deleteProject('p');
    await expect(s.putProject(project('p'), { expectRev: 2 })).rejects.toMatchObject({ name: 'ProjectConflictError', reason: 'deleted' });
    expect(await s.getProject('p')).toBeUndefined();
    // Without expectRev a save is unconditional (new projects, imports).
    expect(await s.putProject(project('p'))).toBe(1);
  });

  it('updates settings read-modify-write', async () => {
    const s = createMemoryStorage();
    await s.saveSettings({ ...structuredClone(DEFAULT_SETTINGS), connection: { mode: 'api' } });
    const stored = await s.updateSettings!((cur) => ({ ...cur!, onboarded: true }));
    expect(stored.onboarded).toBe(true);
    expect(stored.connection).toEqual({ mode: 'api' });
    expect((await s.loadSettings())?.onboarded).toBe(true);
  });
});
