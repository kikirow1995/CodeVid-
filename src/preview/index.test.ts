import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../types';
import { createPreviewService, seedFromId, toPreviewProject } from './index';
import { fakeIframes, manualEnv, project } from './testing';

const restores: (() => void)[] = [];
afterEach(() => {
  for (const r of restores.splice(0)) r();
});

function service() {
  const fetch = vi.fn(async (url: string) => ({ ok: true, status: 200, text: async () => `/*${url.slice(url.lastIndexOf('/') + 1)}*/` }));
  const manual = manualEnv();
  const svc = createPreviewService({
    assets: { getBlob: async () => undefined, putBlob: async () => {}, deleteBlob: async () => {} },
    shortcuts: () => undefined,
    baseUrl: 'https://app.test/studio/',
    fetch,
    frameEnv: manual.env,
    document,
  });
  return { svc, fetch, manual };
}

describe('createPreviewService', () => {
  it('loads the runtime bundles next to the app', async () => {
    const { svc, fetch } = service();
    const built = await svc.buildDocument({ ...project(), kind: 'environment' } as Parameters<typeof svc.buildDocument>[0], { mode: 'record' });
    expect(fetch.mock.calls.map((c) => c[0]).sort()).toEqual([
      'https://app.test/studio/runtime/codevid-3d.js',
      'https://app.test/studio/runtime/codevid-export.js',
      'https://app.test/studio/runtime/codevid.js',
    ]);
    expect(built.uses3d).toBe(true);
  });

  it('mounts players that load public/preview.html', () => {
    const iframes = fakeIframes(document);
    restores.push(iframes.restore);
    const { svc } = service();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const c = svc.mount(container, project());
    expect(iframes.frames[0].win.url).toBe('https://app.test/studio/preview.html');
    c.destroy();
    expect(container.childElementCount).toBe(0);
    container.remove();
  });
});

describe('toPreviewProject', () => {
  it('keeps what the preview needs, plus the kind and a stable seed', () => {
    const p = {
      id: 'proj-1',
      title: 'Orbit',
      kind: 'environment',
      style: 'cinematic',
      aspect: '9:16',
      durationSec: 12,
      files: {},
      assets: [],
      messages: [],
      versions: [],
      createdAt: 0,
      updatedAt: 0,
    } as unknown as Project;
    const out = toPreviewProject(p);
    expect(out).toEqual({ id: 'proj-1', title: 'Orbit', kind: 'environment', style: 'cinematic', aspect: '9:16', durationSec: 12, files: p.files, assets: p.assets, seed: seedFromId('proj-1') });
    expect(out.files).toBe(p.files);
  });
});
