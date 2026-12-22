import { describe, expect, it } from 'vitest';
import { makeProject } from '../../agents/testing/fakes';
import type { ProjectFile } from '../../types';
import { base64ToBytes, bytesToBase64 } from '../base64';
import { canonical, compress, digest, expand, mediaAsset, mediaKey, mediaOwner, packProject, unpackProject } from './codec';
import { covers, extend, join } from './lineage';

const file = (path: string, content: string, updatedAt = 1): ProjectFile => ({ path, content, updatedAt });

describe('packed projects', () => {
  const project = makeProject({
    id: 'p',
    files: { 'main.js': file('main.js', 'three', 3), 'same.js': file('same.js', 'same') },
    versions: [
      { id: 'v1', label: 'One', createdAt: 1, files: { 'main.js': file('main.js', 'one'), 'same.js': file('same.js', 'same') } },
      { id: 'v2', label: 'Two', createdAt: 2, files: { 'main.js': file('main.js', 'two', 2), 'gone.js': file('gone.js', '') } },
    ] as never,
  });

  it('come back as they were, without their local revision', () => {
    expect(unpackProject(packProject({ ...project, rev: 7 }))).toEqual(project);
  });

  it('hold every text once', () => {
    const { texts } = JSON.parse(packProject(project)) as { texts: string[] };
    expect([...texts].sort()).toEqual(['', 'one', 'same', 'three', 'two']);
  });

  it('are the same text for the same content, and rejected when damaged', () => {
    expect(packProject(structuredClone(project))).toBe(packProject(project));
    expect(() => unpackProject('{"meta":{},"files":{"a.js":[3,1]},"versions":[],"texts":[]}')).toThrow(/a\.js/);
    expect(() => unpackProject('nonsense')).toThrow();
  });
});

it('compression and base64 survive every byte and script', async () => {
  const text = 'ünïcödé 🎬 '.repeat(5000);
  const data = await compress(text);
  expect(data.length).toBeLessThan(text.length / 10);
  expect(await expand(data)).toBe(text);
  await expect(expand(data.slice(0, 40))).rejects.toThrow();
  for (const n of [0, 1, 2, 3, 255, 100_000]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 7) % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  }
});

it('digests tell texts apart, and canonical JSON ignores the order of keys', () => {
  expect(new Set(['', 'a', 'b', 'ab', 'ba', 'a'.repeat(1000)].map(digest)).size).toBe(6);
  expect(canonical({ b: 1, a: { d: [2, { y: 1, x: undefined }], c: 'x' } })).toBe('{"a":{"c":"x","d":[2,{"y":1}]},"b":1}');
});

it('media keys name their project and asset', () => {
  const key = mediaKey('project-1', 'asset-2');
  expect([mediaOwner(key), mediaAsset(key)]).toEqual(['project-1', 'asset-2']);
});

describe('lineage', () => {
  it('tells what a copy includes', () => {
    const phone = extend('', 'phone', 1);
    const laptop = extend(phone, 'laptop', 4);
    expect(laptop).toBe('laptop:4,phone:1');
    expect(covers(laptop, phone)).toBe(true);
    expect(covers(phone, laptop)).toBe(false);
    const apart = extend(phone, 'phone', 1);
    expect(apart).toBe('phone:2');
    expect([covers(apart, laptop), covers(laptop, apart)]).toEqual([false, false]);
    expect(covers(join(laptop, apart), laptop) && covers(join(laptop, apart), apart)).toBe(true);
    expect(covers('', '')).toBe(true);
    expect(covers('phone:1', '')).toBe(true);
    expect(covers('damaged,:3,x:NaN', 'x:1')).toBe(false);
  });

  it('forgets the device that saved longest ago', () => {
    let lineage = '';
    for (let i = 0; i < 40; i++) lineage = extend(lineage, `d${i}`, 1);
    expect(lineage.split(',')).toHaveLength(24);
    expect(lineage.startsWith('d39:1,d38:1')).toBe(true);
  });
});
