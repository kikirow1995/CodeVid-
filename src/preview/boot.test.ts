import { describe, expect, it, vi } from 'vitest';
import type { AssetStore } from '../services';
import { AssetBlobCache, createBoot, dataFileBlobs, headlessBootOptions, newChannel, recordBootOptions, toBootAssets, transferList } from './boot';
import { seedFromId } from './seed';
import { asset, project } from './testing';

describe('createBoot', () => {
  it('builds a bridge-protocol boot from the project and playback options', () => {
    const boot = createBoot(project({ durationSec: 12 }), {
      mode: 'interactive',
      muted: true,
      volume: 0.5,
      autoplay: false,
      paused: true,
      startAt: 3.5,
      libs: ['wave'],
      assets: [],
      channel: 'cvtest',
      epoch: 1000,
      device: { touch: true, reducedMotion: false, pixelRatio: 3 },
    });
    expect(boot).toEqual({
      v: 1,
      channel: 'cvtest',
      mode: 'interactive',
      aspect: '16:9',
      seed: 42,
      muted: true,
      volume: 0.5,
      autoplay: false,
      paused: true,
      startAt: 3.5,
      style: 'cinematic',
      durationHint: 12,
      title: 'Test piece',
      libs: ['wave'],
      assets: [],
      epoch: 1000,
      device: { touch: true, reducedMotion: false, pixelRatio: 3 },
    });
  });

  it('derives the seed from the id, omits a zero startAt and clamps the volume', () => {
    const boot = createBoot(project({ seed: undefined, id: 'proj-x' }), { mode: 'headless', muted: true, volume: 7, autoplay: true, startAt: 0, assets: [] });
    expect(boot.seed).toBe(seedFromId('proj-x'));
    expect(boot.startAt).toBeUndefined();
    expect(boot.volume).toBe(1);
    expect(boot.device).toEqual({ touch: expect.any(Boolean), reducedMotion: expect.any(Boolean), pixelRatio: expect.any(Number) });
  });

  it('never carries anything but project data and playback options', () => {
    const boot = createBoot(project(), { mode: 'record', muted: false, volume: 1, autoplay: true, assets: [], record: recordBootOptions({}, 'smooth') });
    expect(Object.keys(boot).sort()).toEqual(['aspect', 'assets', 'autoplay', 'channel', 'device', 'durationHint', 'epoch', 'mode', 'muted', 'record', 'seed', 'style', 'title', 'v', 'volume']);
  });

  it('makes a fresh random channel per load', () => {
    const a = newChannel();
    expect(a).toMatch(/^cv[0-9a-f]{24}$/);
    expect(newChannel()).not.toBe(a);
  });
});

describe('boot options', () => {
  it('fills the bridge-protocol headless defaults and keeps valid overrides', () => {
    expect(headlessBootOptions()).toEqual({ captureHeight: 360, format: 'image/jpeg', quality: 0.8, fps: 30, simulateInput: true, timeoutMs: 25000 });
    expect(headlessBootOptions({ duration: 4, captureTimes: [1, -1, Number.NaN, 2], timeoutMs: 5000, format: 'image/png', simulateInput: false })).toMatchObject({
      duration: 4,
      captureTimes: [1, 2],
      timeoutMs: 5000,
      format: 'image/png',
      simulateInput: false,
    });
  });

  it('leaves the record duration to the piece unless requested', () => {
    expect(recordBootOptions({}, 'smooth')).toEqual({ method: 'smooth', fps: 30, height: 1080, includeAudio: true, container: 'auto' });
    expect(recordBootOptions({ duration: 6, fps: 60, height: 720.4, includeAudio: false, container: 'webm' }, 'realtime')).toEqual({
      method: 'realtime',
      fps: 60,
      height: 720,
      duration: 6,
      includeAudio: false,
      container: 'webm',
    });
  });
});

describe('assets', () => {
  const store = (blobs: Record<string, Blob | Error>): AssetStore & { getBlob: ReturnType<typeof vi.fn> } => ({
    getBlob: vi.fn(async (_p: string, id: string) => {
      const b = blobs[id];
      if (b instanceof Error) throw b;
      return b;
    }),
    putBlob: async () => {},
    deleteBlob: async () => {},
  });

  it('reads READY assets once, caches them and names the ones that failed', async () => {
    const s = store({ a1: new Blob([new Uint8Array([1, 2, 3, 4])]), a3: new Error('gone') });
    const cache = new AssetBlobCache(s);
    const p = project({
      assets: [asset({ id: 'a1', name: 'hero.png' }), asset({ id: 'a2', name: 'later.mp3', status: 'pending' }), asset({ id: 'a3', name: 'lost.png' })],
    });
    const first = await cache.read(p);
    expect(first.blobs.map((b) => b.meta.name)).toEqual(['hero.png']);
    expect(first.failed).toEqual(['lost.png']);
    await cache.read(p);
    expect(s.getBlob.mock.calls.filter((c) => c[1] === 'a1')).toHaveLength(1);
    expect(s.getBlob.mock.calls.filter((c) => c[1] === 'a2')).toHaveLength(0);
  });

  it("hands the project's data files over like assets, but not code or notes", async () => {
    const file = (content: string) => ({ content }) as ReturnType<typeof project>['files'][string];
    const blobs = dataFileBlobs({
      'main.js': file('CV.stage()'),
      'style.css': file('body{}'),
      'index.html': file('<p>'),
      'notes.md': file('- ideas'),
      'levels/one.JSON': file('{"rows":[1,2]}'),
      'lyrics.txt': file('la la'),
      'logo.svg': file('<svg/>'),
    });
    expect(blobs.map((b) => [b.meta.name, b.meta.kind, b.blob.type])).toEqual([
      ['levels/one.JSON', 'other', 'application/json'],
      ['logo.svg', 'image', 'image/svg+xml'],
      ['lyrics.txt', 'other', 'text/plain'],
    ]);
    const { assets } = await toBootAssets(blobs);
    expect(JSON.parse(new TextDecoder().decode(assets[0].buffer))).toEqual({ rows: [1, 2] });
  });

  it('creates fresh, transferable buffers for every load', async () => {
    const blobs = [{ meta: asset({ name: 'hero.png', mime: '' }), blob: new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/png' }) }];
    const one = await toBootAssets(blobs);
    const two = await toBootAssets(blobs);
    expect(one.assets[0]).toMatchObject({ name: 'hero.png', mime: 'image/png', kind: 'image', size: 4 });
    expect(one.assets[0].buffer).not.toBe(two.assets[0].buffer);
    expect([...new Uint8Array(two.assets[0].buffer)]).toEqual([9, 8, 7, 6]);
    const boot = createBoot(project(), { mode: 'interactive', muted: false, volume: 1, autoplay: true, assets: [...one.assets, one.assets[0]] });
    expect(transferList(boot)).toEqual([one.assets[0].buffer]);
  });
});
