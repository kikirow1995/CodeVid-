import { describe, expect, it } from 'vitest';
import { MediaManager, type MediaJobView, assetName, defaultMediaCap } from './media';
import { FakeProjects, FakeProviders, makeProject } from './testing/fakes';
import { CancelledError } from './util';

function setup(o: { available?: string[]; autoResolve?: boolean; limits?: { total?: number; video?: number } } = {}) {
  const project = makeProject();
  const projects = new FakeProjects(project);
  const providers = new FakeProviders();
  for (const c of o.available ?? ['image', 'video', 'speech', 'sound', 'music']) providers.available.add(c as never);
  providers.autoResolve = o.autoResolve ?? false;
  const ac = new AbortController();
  const changes: MediaJobView[][] = [];
  const logs: string[] = [];
  const media = new MediaManager({
    projects,
    providers,
    projectId: project.id,
    signal: ac.signal,
    defaults: { aspect: '9:16', style: 'auto' },
    onChange: (jobs) => changes.push(jobs),
    log: (_l, m) => logs.push(m),
    secrets: () => ['sk-ant-secret-value-123456'],
    limits: o.limits,
  });
  const asset = (name: string) => projects.get(project.id)!.assets.find((a) => a.name === name);
  return { project, projects, providers, ac, media, changes, logs, asset };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('assetName', () => {
  it('makes safe names with a fitting extension', () => {
    expect(assetName('Neon City.png', 'image')).toBe('Neon-City.png');
    expect(assetName('../../etc/passwd', 'image')).toBe('passwd.png');
    expect(assetName('voice line.wav', 'speech')).toBe('voice-line.wav');
    expect(assetName('clip.png', 'video')).toBe('clip.mp4');
    expect(assetName('...', 'music')).toBe('');
    const long = assetName(`${'a'.repeat(120)}.webp`, 'image');
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('.webp')).toBe(true);
  });

  it('waits longer for video than for other media', () => {
    expect(defaultMediaCap('video')).toBe(12 * 60_000);
    expect(defaultMediaCap('image')).toBe(4 * 60_000);
  });
});

describe('MediaManager', () => {
  it('creates a pending asset right away and finishes it in the background', async () => {
    const s = setup();
    const r = await s.media.start('image', { name: 'hero.png', prompt: 'A hero shot', aspect: 'weird' });
    expect(r.ok).toBe(true);
    expect(s.asset('hero.png')).toMatchObject({ status: 'pending', kind: 'image', source: 'generated', prompt: 'A hero shot' });
    expect(s.media.pending()).toBe(1);
    // The project's aspect is used when the requested one is not valid.
    expect((s.providers.jobs[0].request as { aspect?: string }).aspect).toBe('9:16');

    s.providers.jobs[0].resolve(s.providers.output('image'));
    const { missing, failed } = await s.media.waitForAll({ signal: s.ac.signal, capMs: () => 5000 });
    expect(missing).toEqual([]);
    expect(failed).toEqual([]);
    expect(s.asset('hero.png')).toMatchObject({ status: 'ready', width: 1024 });
    expect(s.media.jobs()[0]).toMatchObject({ status: 'done', assetName: 'hero.png' });
    expect(s.changes.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps names unique and reports the final name', async () => {
    const s = setup({ autoResolve: true });
    const a = await s.media.start('image', { name: 'bg.png', prompt: 'one' });
    const b = await s.media.start('image', { name: 'bg.png', prompt: 'two' });
    expect(a.ok && a.job.assetName).toBe('bg.png');
    expect(b.ok && b.job.assetName).toBe('bg-2.png');
    expect(s.providers.jobs[1].request.name).toBe('bg-2.png');
  });

  it('validates input and availability with actionable errors', async () => {
    const s = setup({ available: ['image'] });
    expect(await s.media.start('image', { name: 'x.png' })).toMatchObject({ ok: false, error: expect.stringContaining('prompt') });
    expect(await s.media.start('image', { prompt: 'p' })).toMatchObject({ ok: false, error: expect.stringContaining('file name') });
    expect(await s.media.start('speech', { name: 'a.mp3', text: 'hi' })).toMatchObject({ ok: false, error: expect.stringContaining('No speech generator') });
    expect(s.projects.get(s.project.id)!.assets).toHaveLength(0);
  });

  it('enforces per-run limits', async () => {
    const s = setup({ limits: { total: 3, video: 1 } });
    expect((await s.media.start('video', { name: 'a.mp4', prompt: 'p' })).ok).toBe(true);
    expect(await s.media.start('video', { name: 'b.mp4', prompt: 'p' })).toMatchObject({ ok: false, error: expect.stringContaining('video generations') });
    expect((await s.media.start('sound', { name: 'c.mp3', prompt: 'p' })).ok).toBe(true);
    expect((await s.media.start('music', { name: 'd.mp3', prompt: 'p' })).ok).toBe(true);
    expect(await s.media.start('image', { name: 'e.png', prompt: 'p' })).toMatchObject({ ok: false, error: expect.stringContaining('maximum') });
  });

  it('enforces the limits for generations started at the same time (parallel tool calls)', async () => {
    const s = setup({ limits: { total: 5, video: 2 } });
    // Asset creation takes a while (storage write): every start passes the checks before any job exists.
    const create = s.projects.createAsset.bind(s.projects);
    s.projects.createAsset = async (...args) => {
      await new Promise((r) => setTimeout(r, 5));
      return create(...args);
    };
    const videos = await Promise.all(Array.from({ length: 6 }, (_, i) => s.media.start('video', { name: `clip${i}.mp4`, prompt: 'a cat walking' })));
    expect(videos.filter((r) => r.ok)).toHaveLength(2);
    const images = await Promise.all(Array.from({ length: 8 }, (_, i) => s.media.start('image', { name: `img${i}.png`, prompt: 'a cat' })));
    expect(images.filter((r) => r.ok)).toHaveLength(3);
    expect(s.media.jobs()).toHaveLength(5);
    expect(s.project && s.projects.get(s.project.id)!.assets).toHaveLength(5);
  });

  it('frees a held slot when the asset cannot be created', async () => {
    const s = setup({ limits: { total: 1, video: 1 } });
    const create = s.projects.createAsset.bind(s.projects);
    let fail = true;
    s.projects.createAsset = async (...args) => {
      if (fail) {
        fail = false;
        throw new Error('storage is full');
      }
      return create(...args);
    };
    expect(await s.media.start('video', { name: 'a.mp4', prompt: 'p' })).toMatchObject({ ok: false, error: expect.stringContaining('storage is full') });
    expect((await s.media.start('video', { name: 'b.mp4', prompt: 'p' })).ok).toBe(true);
  });

  it('marks failures on the asset without leaking keys', async () => {
    const s = setup();
    await s.media.start('music', { name: 'bed.mp3', prompt: 'lofi' });
    s.providers.jobs[0].reject(new Error('401 for key sk-ant-secret-value-123456'));
    const { failed } = await s.media.waitForAll({ signal: s.ac.signal, capMs: () => 5000 });
    expect(failed).toHaveLength(1);
    expect(s.asset('bed.mp3')?.status).toBe('failed');
    expect(s.asset('bed.mp3')?.error).not.toContain('sk-ant-secret-value-123456');
    expect(s.logs.join('\n')).not.toContain('sk-ant-secret-value-123456');
  });

  it('stops waiting at the cap and leaves the job running', async () => {
    const s = setup();
    await s.media.start('video', { name: 'slow.mp4', prompt: 'p' });
    const t0 = Date.now();
    const { missing } = await s.media.waitForAll({ signal: s.ac.signal, capMs: () => 30 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(missing.map((j) => j.assetName)).toEqual(['slow.mp4']);
    expect(s.media.pending()).toBe(1);
    // It still lands later.
    s.providers.jobs[0].resolve(s.providers.output('video'));
    await settle();
    await settle();
    expect(s.asset('slow.mp4')?.status).toBe('ready');
  });

  it('cancels generations with the run', async () => {
    const s = setup();
    await s.media.start('image', { name: 'a.png', prompt: 'p' });
    const wait = s.media.waitForAll({ signal: s.ac.signal, capMs: () => 60_000 });
    s.ac.abort();
    await expect(wait).rejects.toBeInstanceOf(CancelledError);
    await settle();
    await settle();
    expect(s.asset('a.png')).toMatchObject({ status: 'failed', error: 'Generation cancelled.' });
    expect(await s.media.start('image', { name: 'b.png', prompt: 'p' })).toMatchObject({ ok: false });
  });
});
