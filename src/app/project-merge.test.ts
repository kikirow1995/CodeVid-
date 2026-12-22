import { describe, expect, it } from 'vitest';
import type { ChatMessage, Project, ProjectFile } from '../types';
import { mergeCopies, mergeProject } from './project-merge';

const limits = { messages: 500, versions: 30 };
const file = (path: string, content: string): ProjectFile => ({ path, content, updatedAt: 1 });
const msg = (id: string, createdAt: number): ChatMessage => ({ id, role: 'user', text: id, createdAt });

function project(patch: Partial<Project> = {}): Project {
  return {
    id: 'p',
    title: 'T',
    kind: 'video',
    style: 'auto',
    aspect: '16:9',
    files: {},
    assets: [],
    messages: [],
    versions: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

describe('mergeProject', () => {
  it('returns the remote copy when nothing changed here', () => {
    const base = project();
    const remote = project({ title: 'Remote' });
    expect(mergeProject(base, base, remote, limits)).toBe(remote);
  });

  it('keeps fields changed here (including removals) and takes the others from the remote copy', () => {
    const base = project({ rating: 1, title: 'Base' });
    const local = { ...base, rating: undefined, updatedAt: 5 } as Project;
    delete local.rating;
    const remote = project({ rating: 1, title: 'Renamed there', aspect: '9:16', updatedAt: 9 });
    const merged = mergeProject(base, local, remote, limits);
    expect(merged).not.toHaveProperty('rating');
    expect(merged.title).toBe('Renamed there');
    expect(merged.aspect).toBe('9:16');
    expect(merged.updatedAt).toBe(9);
  });

  it('merges files by path: changes here win, everything else follows the remote copy', () => {
    const shared = file('shared.js', 'v0');
    const keep = file('keep.js', 'k');
    const gone = file('gone.js', 'g');
    const base = project({ files: { 'shared.js': shared, 'keep.js': keep, 'gone.js': gone } });
    const local = { ...base, files: { 'shared.js': file('shared.js', 'mine'), 'keep.js': keep, 'mine.js': file('mine.js', 'm') } };
    const remote = project({ files: { 'shared.js': file('shared.js', 'theirs'), 'gone.js': file('gone.js', 'g'), 'theirs.js': file('theirs.js', 't') } });
    const merged = mergeProject(base, local, remote, limits);
    expect(Object.fromEntries(Object.entries(merged.files).map(([k, f]) => [k, f.content]))).toEqual({
      'shared.js': 'mine', // changed here
      'theirs.js': 't', // added there
      'mine.js': 'm', // added here
      // keep.js: deleted there, untouched here → deleted; gone.js: deleted here → deleted
    });
  });

  it('interleaves messages from both windows by time and keeps edits made here', () => {
    const m1 = msg('m1', 1);
    const base = project({ messages: [m1] });
    const local = { ...base, messages: [{ ...m1, text: 'edited' }, msg('mine', 3)] };
    const remote = project({ messages: [m1, msg('theirs-2', 2), msg('theirs-4', 4)] });
    const merged = mergeProject(base, local, remote, { ...limits, messages: 3 });
    expect(merged.messages.map((m) => m.id)).toEqual(['theirs-2', 'mine', 'theirs-4']);
    const all = mergeProject(base, local, remote, limits);
    expect(all.messages.map((m) => m.text)).toEqual(['edited', 'theirs-2', 'mine', 'theirs-4']);
  });

  it('keeps a message changed here even if the other window removed it, but not an asset', () => {
    const m = msg('m', 1);
    const asset = { id: 'a', name: 'a.png', kind: 'image', mime: 'image/png', size: 1, source: 'upload', status: 'ready', createdAt: 1 } as const;
    const base = project({ messages: [m], assets: [asset] });
    const local = { ...base, messages: [{ ...m, text: 'edited' }], assets: [{ ...asset, name: 'b.png' }] };
    const remote = project();
    const merged = mergeProject(base, local, remote, limits);
    expect(merged.messages.map((x) => x.text)).toEqual(['edited']);
    expect(merged.assets).toEqual([]);
  });
});

describe('mergeCopies', () => {
  const clone = (p: Project): Project => structuredClone(p);
  const at = (path: string, content: string, updatedAt: number): ProjectFile => ({ path, content, updatedAt });

  it('knows from the common copy what each side changed and removed', () => {
    const base = project({
      title: 'Base',
      aspect: '9:16',
      files: { 'a.js': file('a.js', 'a'), 'b.js': file('b.js', 'b'), 'c.js': file('c.js', 'c') },
      messages: [msg('m1', 1), msg('m2', 2)],
    });
    const local = clone({ ...base, title: 'Mine', files: { 'a.js': at('a.js', 'mine', 5), 'b.js': file('b.js', 'b') }, messages: [msg('m1', 1), msg('m2', 2), msg('mine', 3)], updatedAt: 5 });
    const remote = clone({ ...base, aspect: '1:1', files: { 'a.js': file('a.js', 'a'), 'b.js': at('b.js', 'theirs', 9), 'c.js': file('c.js', 'c') }, messages: [msg('m2', 2), msg('theirs', 4)], updatedAt: 9 });
    const merged = mergeCopies(local, remote, clone(base), limits);
    expect(Object.fromEntries(Object.values(merged.files).map((f) => [f.path, f.content]))).toEqual({ 'a.js': 'mine', 'b.js': 'theirs' });
    expect(merged).toMatchObject({ title: 'Mine', aspect: '1:1', updatedAt: 9 });
    expect(merged.messages.map((m) => m.id)).toEqual(['m2', 'mine', 'theirs']);
  });

  it('without a common copy loses nothing: the newest text wins, and entries of either side stay', () => {
    const mine = project({
      title: 'Older',
      files: { 'a.js': at('a.js', 'newer here', 8), 'b.js': at('b.js', 'older here', 2), 'mine.js': at('mine.js', 'm', 1) },
      messages: [msg('m1', 1), { ...msg('m2', 2), text: 'older' }],
      updatedAt: 8,
    });
    const theirs = project({
      title: 'Newer',
      files: { 'a.js': at('a.js', 'older there', 3), 'b.js': at('b.js', 'newer there', 9), 'theirs.js': at('theirs.js', 't', 1) },
      messages: [{ ...msg('m2', 2), text: 'newer' }, msg('m3', 3)],
      updatedAt: 9,
    });
    for (const merged of [mergeCopies(mine, theirs, undefined, limits), mergeCopies(theirs, mine, undefined, limits)]) {
      expect(Object.fromEntries(Object.values(merged.files).map((f) => [f.path, f.content]))).toEqual({
        'a.js': 'newer here',
        'b.js': 'newer there',
        'mine.js': 'm',
        'theirs.js': 't',
      });
      expect(merged.title).toBe('Newer');
      expect(merged.messages.map((m) => m.text)).toEqual(['m1', 'newer', 'm3']);
    }
  });
});
