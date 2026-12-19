/**
 * Executes every built-in code shortcut and template against a strict mock of the CV runtime:
 * no exceptions, no NaN/Infinity reaching the drawing API, balanced save/restore, unknown sound
 * or sprite names, and destroy() that really removes what a controller created. Rendering and
 * timing are checked for real in a browser by tests/shortcuts/validate-seeds.mjs.
 *
 * (new Function is fine here: tests run in Node, never under the app's CSP.)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { BUILTIN_SEEDS } from './seeds';
import type { SeedShortcut } from './seeds/types';
import { createMockCV, type MockRun } from './testing/mock-cv';
import { normalizeLibCode } from './validate';

const CODE = BUILTIN_SEEDS.filter((s) => s.kind === 'code');
const TEMPLATES = BUILTIN_SEEDS.filter((s) => s.kind === 'template');

/** Register every code seed the way the preview inlines them: CV.lib.define(name, (CODE)). */
function defineLibrary(run: MockRun, win: Record<string, unknown>): void {
  for (const s of CODE) {
    const value = new Function('CV', 'window', `return (${normalizeLibCode(s.content)}\n);`)(run.CV, win);
    run.CV.lib.define(s.name, value);
  }
}

/** Project scripts in preview order: index.html <script src> order, then the rest A→Z with main.js last. */
function scriptOrder(files: Record<string, string>): string[] {
  const listed = [...(files['index.html'] || '').matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]).filter((p) => p in files);
  const rest = Object.keys(files)
    .filter((p) => p.endsWith('.js') && !listed.includes(p))
    .sort((a, b) => (a === 'main.js' ? 1 : b === 'main.js' ? -1 : a.localeCompare(b)));
  return [...listed, ...rest];
}

/** Classic scripts share one global scope: run them as one body, like consecutive <script>s. */
function runProject(run: MockRun, files: Record<string, string>): Record<string, unknown> {
  const win: Record<string, unknown> = {};
  defineLibrary(run, win);
  const body = scriptOrder(files)
    .map((p) => `// ── ${p}\n${files[p]}`)
    .join('\n;\n');
  new Function('CV', 'window', body)(run.CV, win);
  return win;
}

function durationOf(seed: SeedShortcut, fallback: number): number {
  const text = Object.values(seed.files || {}).join('\n') + '\n' + (seed.example || '');
  const m = /CV\.duration\(\s*([\d.]+)\s*\)|\bDURATION\s*=\s*([\d.]+)\s*;/.exec(text);
  const n = m ? Number(m[1] || m[2]) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 24) : fallback;
}

const isGame = (s: SeedShortcut) => s.tags.includes('game');
const isPortrait = (s: SeedShortcut) => /aspect:\s*'9:16'/.test(s.example || '') || /aspect:\s*'9:16'/.test(Object.values(s.files || {}).join('\n'));

describe('code seeds run cleanly', () => {
  it.each(CODE.map((s) => [s.name, s] as const))('%s: example runs without problems', (_name, seed) => {
    const run = createMockCV({ aspect: isPortrait(seed) ? '9:16' : '16:9' });
    defineLibrary(run, {});
    new Function('CV', 'window', seed.example || '')(run.CV, {});
    run.step(durationOf(seed, 6));
    if (isGame(seed)) {
      run.restartGames();
      run.step(2);
    }
    expect(run.problems).toEqual([]);
    expect(run.drawCalls, 'draws something').toBeGreaterThan(0);
  });

  it.each(CODE.map((s) => [s.name, s] as const))('%s: works with no options and destroy() cleans up', (_name, seed) => {
    const run = createMockCV();
    defineLibrary(run, {});
    const before = run.live();
    const ctl = run.CV.lib[seed.name]();
    expect(ctl, 'returns a controller').toBeTypeOf('object');
    run.step(2);
    expect(run.problems).toEqual([]);
    expect(ctl.destroy).toBeTypeOf('function');
    ctl.destroy();
    run.step(0.5);
    expect(run.problems).toEqual([]);
    if (!isGame(seed)) {
      // A game kit owns the game it made (there is no game.destroy in the API); everything
      // else must leave the stage as it found it.
      expect(run.live()).toEqual(before);
    }
    ctl.destroy(); // idempotent
    expect(run.problems).toEqual([]);
  });

  it('the 3D product turntable builds its fallback without CV.three', () => {
    const seed = CODE.find((s) => s.name === 'productTurntable3D')!;
    const run = createMockCV({ three: false });
    defineLibrary(run, {});
    const ctl = run.CV.lib.productTurntable3D({ name: 'Nova X', tagline: 'Light, years ahead.' });
    run.step(3);
    expect(ctl.world).toBeFalsy();
    expect(run.problems).toEqual([]);
    expect(seed.content).toContain('CV.three');
  });
});

describe('templates run cleanly', () => {
  it.each(TEMPLATES.map((s) => [s.name, s] as const))('%s', (_name, seed) => {
    const run = createMockCV({ aspect: isPortrait(seed) ? '9:16' : '16:9' });
    const win = runProject(run, seed.files || {});
    expect(win.App, 'scripts share window.App').toBeTypeOf('object');
    run.step(durationOf(seed, 20));
    if (isGame(seed)) {
      run.restartGames();
      run.step(3);
    }
    expect(run.problems).toEqual([]);
    expect(run.drawCalls).toBeGreaterThan(0);
  });

  it('flyThrough3D uses CV.three when present and its 2D fallback otherwise', () => {
    const seed = TEMPLATES.find((s) => s.name === 'flyThrough3D')!;
    const flat = createMockCV({ three: false });
    runProject(flat, seed.files || {});
    flat.step(6);
    expect(flat.problems).toEqual([]);
    expect(seed.files?.['world.js']).toContain('CV.three.world');
  });
});
