import { describe, expect, it, vi } from 'vitest';
import { decodeProjectFile, encodeProjectFile, ProjectFileError, readProjectFile, type DecodedProject } from './project-file';
import type { AssetMeta, Project } from '../types';

const project: Project = {
  id: 'p1',
  title: 'Neon city',
  kind: 'scene',
  style: 'cyberpunk',
  aspect: '9:16',
  durationSec: 12,
  files: {
    'index.html': { path: 'index.html', content: '<canvas></canvas>', updatedAt: 5 },
    'scenes/main.js': { path: 'scenes/main.js', content: 'CV.start()', updatedAt: 6 },
  },
  assets: [
    { id: 'a1', name: 'hero.png', kind: 'image', mime: 'image/png', size: 4, source: 'upload', status: 'ready', createdAt: 1, width: 2, height: 2 },
    { id: 'a2', name: 'pending.mp3', kind: 'audio', mime: 'audio/mpeg', size: 0, source: 'generated', status: 'pending', createdAt: 2 },
  ],
  messages: [{ id: 'm1', role: 'user', text: 'make it glow', createdAt: 3, attachments: ['a1'] }],
  versions: [{ id: 'v1', createdAt: 4, label: 'Run 1', files: {} }],
  createdAt: 1,
  updatedAt: 7,
};

describe('.codevid.json', () => {
  it('round-trips files, messages and asset bytes (versions are left out)', async () => {
    const bytes = new Uint8Array(4 * 1024 * 1024 + 7).map((_, i) => (i * 31) % 256);
    const blobs: Record<string, Blob> = { a1: new Blob([bytes], { type: 'image/png' }) };
    const { blob, assetBytes, skipped } = await encodeProjectFile(project, async (id) => blobs[id], { appVersion: '1.0.0', now: 99 });
    expect(skipped).toEqual(['pending.mp3']);
    expect(assetBytes).toBe(bytes.length);
    const text = await blob.text();
    expect(() => JSON.parse(text)).not.toThrow();
    const decoded = decodeProjectFile(text, 100);
    expect(decoded.warnings).toEqual([]);
    expect(decoded.project).toMatchObject({ title: 'Neon city', kind: 'scene', style: 'cyberpunk', aspect: '9:16', durationSec: 12 });
    expect(Object.keys(decoded.project.files)).toEqual(['index.html', 'scenes/main.js']);
    expect(decoded.project.messages[0]).toMatchObject({ role: 'user', text: 'make it glow', attachments: ['a1'] });
    expect(decoded.assets).toHaveLength(1);
    expect(decoded.assets[0].meta).toMatchObject({ id: 'a1', name: 'hero.png', status: 'ready', width: 2 });
    const back = new Uint8Array(await decoded.assets[0].blob.arrayBuffer());
    expect(back.length).toBe(bytes.length);
    expect(back.every((b, i) => b === bytes[i])).toBe(true);
    expect('versions' in decoded.project).toBe(false);
  });

  it('rejects other files with a readable message', () => {
    expect(() => decodeProjectFile('not json')).toThrow(ProjectFileError);
    expect(() => decodeProjectFile('{"format":"other"}')).toThrow("isn't a CodeVid project");
    expect(() => decodeProjectFile('{"format":"codevid-project","version":99}')).toThrow('newer version');
  });

  it('drops unsafe paths and repairs bad metadata', () => {
    const doc = {
      format: 'codevid-project',
      version: 1,
      project: {
        title: '  ',
        kind: 'nonsense',
        aspect: '3:2',
        files: { '../evil.js': { content: 'x' }, 'ok.js': 'plain string content', 'bad.js': { content: 5 } },
        messages: [{ role: 'hacker', text: 'x' }, { role: 'assistant', text: 'fine' }],
        thumbnail: 'javascript:alert(1)',
      },
      assets: [{ meta: { name: '../../x.png', mime: 'image/png' }, data: 'AAEC' }],
    };
    const d = decodeProjectFile(JSON.stringify(doc), 1);
    expect(d.project.title).toBe('Imported project');
    expect(d.project.kind).toBe('auto');
    expect(d.project.aspect).toBe('16:9');
    expect(Object.keys(d.project.files)).toEqual(['ok.js']);
    expect(d.warnings).toHaveLength(2);
    expect(d.project.messages.map((m) => m.role)).toEqual(['assistant']);
    expect(d.project.thumbnail).toBeUndefined();
    expect(d.assets[0].meta.name).toBe('x.png');
    expect(d.assets[0].meta.size).toBe(3);
  });
});

/** Read with the streaming reader; collects what onAsset stored. Never calls Blob.text(). */
async function read(source: Blob | string, chunkBytes?: number, now = 100) {
  const blob = typeof source === 'string' ? new Blob([source]) : source;
  const file = { size: blob.size, slice: (a?: number, b?: number) => blob.slice(a, b), text: () => Promise.reject(new Error('read as one string')) } as unknown as Blob;
  const stored: { meta: AssetMeta; bytes: Uint8Array }[] = [];
  const result = await readProjectFile(file, {
    now,
    chunkBytes,
    onAsset: async (meta, b) => {
      stored.push({ meta, bytes: new Uint8Array(await b.arrayBuffer()) });
    },
  });
  return { ...result, stored };
}

async function expectSame(text: string, chunkBytes?: number) {
  const whole: DecodedProject = decodeProjectFile(text, 100);
  const streamed = await read(text, chunkBytes);
  expect(streamed.project).toEqual(whole.project);
  expect(streamed.warnings).toEqual(whole.warnings);
  expect(streamed.assets).toEqual(whole.assets.map((a) => a.meta));
  expect(streamed.stored.map((s) => s.meta)).toEqual(streamed.assets);
  for (let i = 0; i < whole.assets.length; i++) {
    expect(Array.from(streamed.stored[i].bytes)).toEqual(Array.from(new Uint8Array(await whole.assets[i].blob.arrayBuffer())));
  }
  return streamed;
}

describe('.codevid.json, read in chunks', () => {
  it('reads an export without ever holding it as one string, storing assets one by one', async () => {
    const bytes = new Uint8Array(5 * 1024 * 1024 + 11).map((_, i) => (i * 7) % 251);
    const blobs: Record<string, Blob> = { a1: new Blob([bytes], { type: 'image/png' }) };
    const { blob } = await encodeProjectFile(project, async (id) => blobs[id], { appVersion: '1.0.0', now: 99 });
    for (const chunk of [7, 1000, 1024 * 1024, undefined]) {
      const r = await read(blob, chunk);
      expect(r.project).toMatchObject({ title: 'Neon city', kind: 'scene', aspect: '9:16', durationSec: 12 });
      expect(Object.keys(r.project.files)).toEqual(['index.html', 'scenes/main.js']);
      expect(r.assets).toHaveLength(1);
      expect(r.assets[0]).toMatchObject({ id: 'a1', name: 'hero.png', size: bytes.length, status: 'ready' });
      expect(r.stored[0].bytes.length).toBe(bytes.length);
      expect(r.stored[0].bytes.every((b, i) => b === bytes[i])).toBe(true);
    }
  });

  it('reads any layout the plain JSON reader accepts: pretty-printed, reordered, escaped', async () => {
    const b64 = btoa('héllo wörld, some bytes: \u0000\u00ff'.replace(/[^\x00-\xff]/g, '?'));
    const doc = {
      assets: [
        { data: b64, meta: { name: 'a/b.bin', mime: 'application/octet-stream', id: 'x1' } },
        { meta: { name: 'emoji 🎬.txt', id: 'x1' }, data: b64.match(/.{1,8}/g)!.join('\n') },
        { meta: { name: 'nodata.png' } },
        'not an object',
        { meta: { name: 'broken.png' }, data: '@@@@!' },
        { meta: { name: 'damaged.png' }, data: 'QUJDR' },
      ],
      project: {
        title: 'Ünïcödé 🎨 "quoted" {braces} [brackets] "assets":[',
        files: {
          'index.html': { content: '<p>"assets":[{"meta":1,"data":"QUJD"}]</p> \\ 漢字🙂'.repeat(50), updatedAt: 3 },
          'a\\b.js': 'x',
        },
        messages: [{ role: 'user', text: 'é'.repeat(3000), id: 'm' }],
      },
      version: 1,
      format: 'codevid-project',
    };
    for (const text of [JSON.stringify(doc), JSON.stringify(doc, null, 2), JSON.stringify(doc).replace(/\//g, '\\/')]) {
      for (const chunk of [1, 3, 5, 64, undefined]) {
        const r = await expectSame(text, chunk);
        expect(r.warnings).toContain('Skipped the damaged asset "damaged.png".');
      }
    }
    // \u escapes inside the base64 itself.
    const escaped = JSON.stringify({ format: 'codevid-project', version: 1, project: {}, assets: [{ meta: { name: 'u.bin' }, data: 'QUJD' }] }).replace('QUJD', '\\u0051UJD');
    const r = await expectSame(escaped, 2);
    expect(new TextDecoder().decode(r.stored[0].bytes)).toBe('ABC');
  });

  it('stops before storing anything from another kind of JSON file, and rejects broken files', async () => {
    const onAsset = vi.fn(async () => undefined);
    const other = JSON.stringify({ format: 'other-app', version: 1, assets: [{ meta: { name: 'x.png' }, data: 'AAAA' }] });
    await expect(readProjectFile(new Blob([other]), { onAsset })).rejects.toThrow("isn't a CodeVid project");
    expect(onAsset).not.toHaveBeenCalled();
    const newer = JSON.stringify({ format: 'codevid-project', version: 99, assets: [{ meta: { name: 'x.png' }, data: 'AAAA' }] });
    await expect(readProjectFile(new Blob([newer]), { onAsset })).rejects.toThrow('newer version');
    expect(onAsset).not.toHaveBeenCalled();
    const good = JSON.stringify({ format: 'codevid-project', version: 1, project: {}, assets: [{ meta: { name: 'x.png' }, data: 'AAAA' }] });
    await expect(readProjectFile(new Blob([good.slice(0, -3)]), { onAsset: async () => undefined })).rejects.toThrow('not valid JSON');
    await expect(readProjectFile(new Blob(['not json']), { onAsset })).rejects.toThrow(ProjectFileError);
    await expect(readProjectFile(new Blob(['']), { onAsset })).rejects.toThrow('not valid JSON');
    await expect(readProjectFile(new Blob([`${good}{}`]), { onAsset: async () => undefined })).rejects.toThrow('not valid JSON');
    await expect(readProjectFile(new Blob(['[1,2]']), { onAsset })).rejects.toThrow("isn't a CodeVid project");
  });
});

