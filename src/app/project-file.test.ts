import { describe, expect, it } from 'vitest';
import { decodeProjectFile, encodeProjectFile, ProjectFileError } from './project-file';
import type { Project } from '../types';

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
