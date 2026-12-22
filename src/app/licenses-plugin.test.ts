import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { licensesText, packageDir, RUNTIME_PACKAGES } from '../../scripts/vite-licenses-plugin';

const root = path.resolve(import.meta.dirname, '../..');
const made: string[] = [];
function pkg(json: object, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cv-licence-'));
  made.push(dir);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(json));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('licenses.txt', () => {
  it('finds the package a module belongs to', () => {
    expect(packageDir('/app/node_modules/preact/dist/preact.mjs?v=1')).toBe('/app/node_modules/preact');
    expect(packageDir('/app/node_modules/@preact/signals/dist/x.js')).toBe('/app/node_modules/@preact/signals');
    expect(packageDir('/app/node_modules/a/node_modules/b/i.js')).toBe('/app/node_modules/a/node_modules/b');
    expect(packageDir('/app/src/main.tsx')).toBeNull();
  });

  it('quotes each licence with its package, version and source', () => {
    const b = pkg({ name: 'b', version: '2.0.0', license: 'MIT', repository: { url: 'git+https://github.com/x/b.git' } }, { LICENSE: '\n  MIT License\nCopyright (c) B\n', NOTICE: 'Thanks to C' });
    const a = pkg({ name: 'a', version: '1.0.0', license: 'ISC', repository: 'x/a' }, { 'license.md': 'ISC text' });
    const text = licensesText([b, a, b]);
    expect(text.indexOf('a 1.0.0 (ISC)\nhttps://github.com/x/a\n\nISC text')).toBeGreaterThan(0);
    expect(text).toContain('b 2.0.0 (MIT)\nhttps://github.com/x/b\n\n  MIT License\nCopyright (c) B\nThanks to C');
    expect(text.indexOf('a 1.0.0')).toBeLessThan(text.indexOf('b 2.0.0'));
    expect(text.split('b 2.0.0')).toHaveLength(2);
  });

  it('names the licence and author when the package ships no text, and refuses one that names none', () => {
    expect(licensesText([pkg({ name: 'c', version: '1.0.0', license: 'MIT', author: 'Cee <c@example.com>' })])).toContain('Copyright (c) Cee\nLicensed under the MIT licence.');
    expect(() => licensesText([pkg({ name: 'd', version: '1.0.0' })])).toThrow(/d names no licence/);
  });

  it('lists every package the runtime bundles contain', () => {
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, e.name);
        if (e.isDirectory()) walk(file);
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          for (const [, name] of readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\b[^'"();]*?from\s+['"]([^.'"][^'"]*)['"]/gm)) used.add(name.split('/')[0]);
        }
      }
    };
    walk(path.join(root, 'runtime/src'));
    expect([...used].sort()).toEqual([...RUNTIME_PACKAGES].sort());
    for (const name of RUNTIME_PACKAGES) expect(existsSync(path.join(root, 'node_modules', name, 'LICENSE'))).toBe(true);
  });
});
