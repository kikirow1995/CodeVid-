/**
 * Static checks for every built-in shortcut: each one must pass the same validation the
 * library applies to AI-made shortcuts, names must be unique, every style id has exactly one
 * style shortcut, and templates only call code shortcuts that exist.
 * (Executing them is covered by seeds-run.test.ts and, in a real browser, by
 * tests/shortcuts/validate-seeds.mjs.)
 */
import { describe, expect, it } from 'vitest';
import type { StyleId } from '../types';
import { referencedIn, referencedNames } from './references';
import { shortcutFromSeed } from './seeding';
import { BUILTIN_SEEDS } from './seeds';
import { SearchIndex, searchShortcuts } from './search';
import { LIMITS, NAME_PATTERN, checkCodeSyntax, checkScriptSyntax, validateDraft } from './validate';
import { utf8Bytes } from './util';

const STYLE_IDS: readonly StyleId[] = [
  'auto', 'photoreal', 'cinematic', 'cartoon', 'anime', '3d-animated', 'claymation', 'pixel-art', 'low-poly',
  'watercolor', 'comic', 'noir', 'cyberpunk', 'retro-vhs', 'minimal', 'vaporwave', 'storybook', 'sketch',
];

const byKind = (kind: string) => BUILTIN_SEEDS.filter((s) => s.kind === kind);
const codeNames = new Set(byKind('code').map((s) => s.name));

describe('built-in seeds', () => {
  it('has the planned mix of kinds', () => {
    const counts: Record<string, number> = {};
    for (const s of BUILTIN_SEEDS) counts[s.kind] = (counts[s.kind] || 0) + 1;
    expect(counts).toEqual({ code: 28, template: 8, recipe: 8, prompt: 5, style: 18 });
  });

  it('has unique camelCase names (case-insensitively unique too)', () => {
    const lower = new Set<string>();
    for (const s of BUILTIN_SEEDS) {
      expect(s.name, s.name).toMatch(NAME_PATTERN);
      expect(lower.has(s.name.toLowerCase()), `duplicate ${s.name}`).toBe(false);
      lower.add(s.name.toLowerCase());
    }
  });

  it.each(BUILTIN_SEEDS.map((s) => [s.name, s] as const))('%s passes library validation', (_name, seed) => {
    expect(validateDraft(seed, { requireExample: seed.kind === 'code' })).toEqual([]);
    expect(Number.isInteger(seed.seedVersion) && seed.seedVersion >= 1).toBe(true);
    expect(seed.tags.length).toBeGreaterThan(0);
    expect(seed.tags.every((t) => t === t.toLowerCase().trim())).toBe(true);
  });

  it('installs as active built-ins', () => {
    for (const seed of BUILTIN_SEEDS) {
      const s = shortcutFromSeed(seed, 1_800_000_000_000);
      expect(s).toMatchObject({ id: `bi_${seed.name}`, name: seed.name, createdBy: 'builtin', status: 'active', version: 1 });
    }
  });
});

describe('code seeds', () => {
  const code = byKind('code');

  it.each(code.map((s) => [s.name, s] as const))('%s is one function expression with a runnable example', (_name, seed) => {
    expect(checkCodeSyntax(seed.content)).toMatchObject({ ok: true, form: 'function' });
    expect(referencedNames(seed.example || '')).toContain(seed.name);
    expect(checkScriptSyntax(seed.example || '')).toEqual({ ok: true });
    expect(seed.params, 'document the options').toBeTruthy();
    // Deterministic by construction: no wall-clock or unseeded randomness, no dynamic code.
    for (const part of [seed.content, seed.example || '']) {
      expect(part).not.toMatch(/Math\.random|Date\.now|performance\.now|new Date\(/);
      expect(part).not.toMatch(/\beval\s*\(|new Function|innerHTML|document\.write/);
    }
    // Every controller can be removed again.
    expect(seed.content).toMatch(/destroy\s*(?::|\()/);
  });

  it('only call other code shortcuts that exist', () => {
    for (const s of code) for (const dep of referencedNames(s.content)) expect(codeNames.has(dep), `${s.name} → ${dep}`).toBe(true);
  });
});

describe('template seeds', () => {
  const templates = byKind('template');

  it.each(templates.map((s) => [s.name, s] as const))('%s is a complete project', (_name, seed) => {
    const files = seed.files || {};
    expect(Object.keys(files)).toContain('index.html');
    expect(Object.keys(files)).toContain('main.js');
    let total = 0;
    for (const [path, text] of Object.entries(files)) {
      total += utf8Bytes(text);
      if (path.endsWith('.js')) expect(checkScriptSyntax(text), path).toEqual({ ok: true });
      expect(text, path).not.toMatch(/Math\.random|Date\.now|\beval\s*\(|new Function|innerHTML/);
    }
    expect(total).toBeLessThanOrEqual(LIMITS.templateBytes);
    // Every <script src> in index.html exists.
    for (const m of files['index.html'].matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) expect(files[m[1]], m[1]).toBeTypeOf('string');
    // The markdown explains the files it ships.
    for (const path of Object.keys(files).filter((p) => p.endsWith('.js') && p !== 'shot.js')) expect(seed.content, path).toContain(path);
  });

  it('only use code shortcuts that exist', () => {
    const used = new Set<string>();
    for (const t of templates) {
      const refs = referencedIn(Object.fromEntries(Object.entries(t.files || {}).map(([p, content]) => [p, { content }])));
      for (const name of refs) {
        expect(codeNames.has(name), `${t.name} uses CV.lib.${name}`).toBe(true);
        used.add(name);
      }
    }
    // The templates are the showcase for the code library: most of it is exercised.
    expect(used.size).toBeGreaterThanOrEqual(12);
  });

  it('covers the planned formats', () => {
    expect(templates.map((t) => t.name).sort()).toEqual(
      ['animatedInfographic', 'cinematicTrailer', 'flyThrough3D', 'narratedExplainer', 'platformerGame', 'socialReel', 'topDownArcade', 'twoCharacterShort'],
    );
  });
});

describe('style seeds', () => {
  const styles = byKind('style');

  it('has exactly one style shortcut per style id', () => {
    const ids = styles.map((s) => (JSON.parse(s.content) as { id: string }).id);
    expect([...ids].sort()).toEqual([...STYLE_IDS].sort());
  });

  it.each(styles.map((s) => [s.name, s] as const))('%s carries a usable style sheet', (_name, seed) => {
    const sheet = JSON.parse(seed.content) as Record<string, unknown>;
    expect(sheet).toMatchObject({ id: expect.any(String), apply: expect.stringContaining('CV.style.apply'), palette: expect.any(Array) });
    expect((sheet.palette as string[]).every((c) => /^#[0-9a-f]{6}$/i.test(c))).toBe(true);
    for (const key of ['background', 'ink', 'accent']) expect(sheet[key], key).toMatch(/^#[0-9a-f]{6}$/i);
    expect(sheet.imagePrompt).toBeTypeOf('string');
    expect(sheet.do).toBeInstanceOf(Array);
    expect(sheet.dont).toBeInstanceOf(Array);
    expect(seed.tags[0]).toBe('style');
  });
});

describe('markdown seeds', () => {
  it.each([...byKind('recipe'), ...byKind('prompt')].map((s) => [s.name, s] as const))('%s is a well-formed guide', (_name, seed) => {
    expect(seed.content).toMatch(/^# \S/);
    expect(seed.files).toBeUndefined();
    // Code samples inside guides must be valid JavaScript.
    for (const m of seed.content.matchAll(/```js\n([\s\S]*?)```/g)) expect(checkScriptSyntax(m[1]), m[1].slice(0, 80)).toEqual({ ok: true });
  });

  it('prompt guides keep their placeholders', () => {
    for (const p of byKind('prompt')) expect(p.content, p.name).toMatch(/\{[a-z][\w -]*\}/i);
  });
});

describe('retrieval over the built-in library', () => {
  const now = 1_800_000_000_000;
  const index = new SearchIndex(BUILTIN_SEEDS.map((s) => shortcutFromSeed(s, now)));
  const top = (query: string, kind?: 'code' | 'template' | 'recipe' | 'prompt' | 'style') => searchShortcuts(index, query, { kinds: kind ? [kind] : undefined, limit: 3, now }).map((s) => s.name);

  it.each([
    ['a lower third with the speaker name', 'lowerThird'],
    ['countdown from ten', 'countdownTimer'],
    ['rolling end credits', 'creditsRoll'],
    ['bar chart race of the biggest companies', 'barChartRace'],
    ['camp fire at night with sparks', 'campfire'],
    ['rotating product shot of a phone', 'productTurntable3D'],
    ['dialogue box for an RPG', 'dialogueBox'],
    ['ocean waves at the beach', 'oceanWaves'],
  ])('"%s" finds %s', (query, name) => {
    expect(top(query, 'code')[0]).toBe(name);
  });

  it.each([
    ['movie trailer', 'cinematicTrailer'],
    ['vertical tiktok reel with captions', 'socialReel'],
    ['jump and run game with coins', 'platformerGame'],
    ['3D drone flight over a valley', 'flyThrough3D'],
    ['explainer video with narration', 'narratedExplainer'],
    ['short film with two characters talking', 'twoCharacterShort'],
  ])('template "%s" finds %s', (query, name) => {
    expect(top(query, 'template')).toContain(name);
  });

  it('finds styles by their look', () => {
    expect(top('anime style', 'style')[0]).toBe('styleAnime');
    expect(top('pixel art retro game look', 'style')[0]).toBe('stylePixelArt');
    expect(top('film noir black and white', 'style')[0]).toBe('styleNoir');
  });
});
