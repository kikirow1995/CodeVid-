import { describe, expect, it } from 'vitest';
import { buildReference, docRank, type ReferenceDoc, type ReferenceNeeds } from './reference';

const NEEDS: ReferenceNeeds['needs'] = { threeD: false, game: false, voice: false, music: false, sfx: false, realisticMedia: false };
const doc = (name: string, kb: number): ReferenceDoc => ({ name, text: `# ${name}\n${'x'.repeat(kb * 1024)}` });
const DOCS = [doc('README.md', 26), doc('core.md', 18), doc('game.md', 27), doc('three.md', 20), doc('movie.md', 19), doc('gfx.md', 20), doc('fx.md', 18)];
const API = `export interface CV {\n${'  member(): void;\n'.repeat(2900)}}`; // ~46 KB

describe('runtime reference', () => {
  it('keeps the guide for the kind of piece when the compact reference has room for one more doc', () => {
    for (const [kind, guide] of [['game', 'game.md'], ['environment', 'three.md'], ['movie', 'movie.md']] as const) {
      const r = buildReference({ kind, needs: NEEDS, style: 'auto' }, { maxBytes: 84 * 1024, docs: DOCS, api: API });
      expect(r.included.slice(0, 3)).toEqual(['api.ts', 'README.md', guide]);
      expect(r.truncated).toEqual([guide]);
      expect(r.dropped).toContain('core.md');
      expect(r.bytes).toBeLessThanOrEqual(84 * 1024);
    }
  });

  it('includes every relevant guide in API mode, the kind guide right after README', () => {
    const r = buildReference({ kind: 'game', needs: NEEDS, style: 'auto' }, { docs: DOCS, api: API });
    expect(r.included).toEqual(['api.ts', 'README.md', 'game.md', 'core.md', 'gfx.md', 'fx.md']);
    expect(r.dropped).toEqual([]);
  });

  it('ranks a guide the piece only borrows from level with core.md', () => {
    expect(docRank('game.md', { kind: 'graphic', needs: { ...NEEDS, game: true }, style: 'auto' })).toBe(docRank('core.md', { kind: 'graphic', needs: NEEDS, style: 'auto' }));
    expect(docRank('three.md', { kind: 'graphic', needs: NEEDS, style: 'auto' })).toBeUndefined();
  });
});
