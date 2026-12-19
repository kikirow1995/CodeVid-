import { describe, expect, it, vi } from 'vitest';
import type { PreviewProject } from '../services';
import { createBundleLoader, type FetchLike } from './bundles';
import { buildDocument, resolveLibs, type ShortcutCode } from './document';
import { checkSyntax } from './syntax';
import { project } from './testing';

const ok = (text: string) => ({ ok: true, status: 200, text: async () => text });

function fakeFetch(map: Record<string, string> = {}) {
  return vi.fn<FetchLike>(async (url: string) => {
    const name = url.slice(url.lastIndexOf('/') + 1);
    return ok(map[name] ?? `/*${name}*/`);
  });
}

const filesOf = (map: Record<string, string>): PreviewProject['files'] =>
  Object.fromEntries(Object.entries(map).map(([path, content]) => [path, { path, content, updatedAt: 0 }]));

/** A shortcut service fake: CV.lib.name / CV.lib['name'] references, code by name. */
function shortcutsWith(lib: Record<string, string>): ShortcutCode {
  return {
    referencedIn(files) {
      const names = new Set<string>();
      for (const f of Object.values(files)) for (const m of f.content.matchAll(/CV\.lib(?:\.(\w+)|\[['"](\w+)['"]\])/g)) names.add(m[1] ?? m[2]);
      return [...names];
    },
    async codeFor(names) {
      return names.filter((n) => n in lib).map((n) => ({ name: n, code: lib[n] }));
    },
  };
}

describe('runtime bundles', () => {
  it('fetches each bundle once, relative to the base URL', async () => {
    const fetch = fakeFetch();
    const bundles = createBundleLoader(() => 'https://app.example/studio/', fetch);
    const deps = { bundles, shortcuts: () => undefined };
    await buildDocument(deps, project(), 'interactive');
    await buildDocument(deps, project(), 'headless');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('https://app.example/studio/runtime/codevid.js');
  });

  it('adds the export bundle only in record mode and the 3D bundle only when needed', async () => {
    const fetch = fakeFetch();
    const deps = { bundles: createBundleLoader(() => 'https://a.test/', fetch), shortcuts: () => undefined };
    const plain = await buildDocument(deps, project(), 'interactive');
    expect(plain.html).not.toContain('codevid-export.js');
    expect(plain.uses3d).toBe(false);
    const rec = await buildDocument(deps, project(), 'record');
    expect(rec.html).toContain('/*codevid-export.js*/');
    const threeD = await buildDocument(deps, project({ files: filesOf({ 'main.js': 'const w = CV.three.world();' }) }), 'interactive');
    expect(threeD.uses3d).toBe(true);
    expect(threeD.html).toContain('/*codevid-3d.js*/');
    const env = await buildDocument(deps, { ...project(), kind: 'environment' } as PreviewProject, 'interactive');
    expect(env.uses3d).toBe(true);
  });

  it('explains missing, replaced and unreachable bundles, and retries after a failure', async () => {
    const notFound = createBundleLoader(() => 'https://a.test/', async () => ({ ok: false, status: 404, text: async () => '' }));
    await expect(notFound.get('codevid.js')).rejects.toThrow(/runtime\/codevid\.js: HTTP 404\). Reload the app/);
    const spa = createBundleLoader(() => 'https://a.test/', async () => ok('<!doctype html><title>app</title>'));
    await expect(spa.get('codevid.js')).rejects.toThrow(/got a web page instead/);
    let online = false;
    const flaky = createBundleLoader(() => 'https://a.test/', async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return ok('/*ok*/');
    });
    await expect(flaky.get('codevid.js')).rejects.toThrow(/Check your connection/);
    online = true;
    await expect(flaky.get('codevid.js')).resolves.toBe('/*ok*/');
  });

  it('lets one caller stop waiting without cancelling the shared fetch', async () => {
    let resolve!: (v: ReturnType<typeof ok>) => void;
    const bundles = createBundleLoader(() => 'https://a.test/', () => new Promise((r) => (resolve = r)));
    const ac = new AbortController();
    const first = bundles.get('codevid.js', ac.signal);
    const second = bundles.get('codevid.js');
    ac.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    resolve(ok('/*late*/'));
    await expect(second).resolves.toBe('/*late*/');
  });
});

describe('CV.lib shortcuts', () => {
  it('inlines referenced code shortcuts (and the ones they use) in guarded define calls', async () => {
    const shortcuts = shortcutsWith({
      glowText: 'function(text){ return CV.lib.easeBounce(text.length); }',
      easeBounce: 'function(t){ return t; }',
      unused: 'function(){}',
    });
    const deps = { bundles: createBundleLoader(() => 'https://a.test/', fakeFetch()), shortcuts: () => shortcuts };
    const built = await buildDocument(deps, project({ files: filesOf({ 'main.js': "CV.lib.glowText('hi'); CV.lib['glowText']('x');" }) }), 'interactive');
    expect(built.libs).toEqual(['easeBounce', 'glowText']);
    expect(built.html).toContain('try{CV.lib.define("glowText",(function(text){');
    expect(built.html).toContain('catch(e){console.error("[CV.lib glowText]",e)}');
    expect(built.html.indexOf('"easeBounce"')).toBeLessThan(built.html.indexOf('"glowText"'));
    expect(built.html).not.toContain('unused');
  });

  it('builds without libraries when the shortcut service is missing or failing', async () => {
    const files = filesOf({ 'main.js': 'CV.lib.wave()' });
    expect(await resolveLibs(() => undefined, files)).toEqual({ libs: [], notices: [] });
    const broken: ShortcutCode = { referencedIn: () => ['wave'], codeFor: async () => Promise.reject(new Error('IndexedDB closed')) };
    const res = await resolveLibs(() => broken, files);
    expect(res.libs).toEqual([]);
    expect(res.notices[0]).toMatch(/Shortcut code could not be loaded \(IndexedDB closed\)/);
    const deps = { bundles: createBundleLoader(() => 'https://a.test/', fakeFetch()), shortcuts: () => broken };
    const built = await buildDocument(deps, project({ files }), 'interactive');
    expect(built.html).toContain('console.warn("[CodeVid] Shortcut code could not be loaded');
  });
});

describe('syntax errors', () => {
  const deps = () => ({ bundles: createBundleLoader(() => 'https://a.test/', fakeFetch()), shortcuts: () => shortcutsWith({ bad: 'function( {' }) });

  it('reports file, 1-based line/column and message, and still builds the document', async () => {
    const built = await buildDocument(
      deps(),
      project({
        files: filesOf({
          'main.js': 'CV.onDraw(() => {});\nconst x = ;\n',
          'ok.js': 'const fine = 1;',
          'index.html': '<body>\n<script>\nlet a = 1;\n  let b = ;\n</script>\n<script type="module" src="mod.js"></script></body>',
          'mod.js': 'import x from "https://unpkg.com/x"; export default x;',
          'uses.js': 'CV.lib.bad()',
        }),
      }),
      'interactive',
    );
    expect(built.html).toContain('<body>');
    expect(built.syntaxErrors).toEqual(
      expect.arrayContaining([
        { file: 'main.js', line: 2, column: 11, message: 'SyntaxError: Unexpected token' },
        { file: 'index.html', line: 4, column: 11, message: 'SyntaxError: Unexpected token' },
        { file: 'lib/bad.js', line: 1, column: 12, message: 'SyntaxError: Unexpected token' },
      ]),
    );
    // module scripts parse as modules; plain files as classic scripts
    expect(built.syntaxErrors.find((e) => e.file === 'mod.js')).toBeUndefined();
    expect(built.syntaxErrors).toHaveLength(3);
  });

  it('flags import/export in classic scripts (projects share one global scope)', () => {
    expect(checkSyntax('a.js', 'export const a = 1;')?.message).toMatch(/'import' and 'export' may appear only with 'sourceType: module'/);
    expect(checkSyntax('a.js', 'export const a = 1;', { module: true })).toBeNull();
  });
});
