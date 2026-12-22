// Generates `licenses.txt` at build time: the licence of every open-source package whose code or
// fonts end up in the app or in the runtime bundles (their licences ask for it). Settings → About
// shows the file; exported pages carry the runtime's own notices (legalComments in runtime/build.mjs).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

export const LICENSES_FILE = 'licenses.txt';
/** Bundled into public/runtime by runtime/build.mjs, where Vite can't see them (the test keeps this list right). */
export const RUNTIME_PACKAGES: readonly string[] = ['mediabunny', 'three'];

/** The folder of the package a module belongs to: "/x/node_modules/@a/b/c.js" → "/x/node_modules/@a/b". */
export function packageDir(id: string): string | null {
  const file = id.replace(/^\0+/, '').split('?')[0].replace(/\\/g, '/');
  const marker = '/node_modules/';
  const at = file.lastIndexOf(marker);
  if (at < 0) return null;
  const [scope, name] = file.slice(at + marker.length).split('/');
  return file.slice(0, at + marker.length) + (scope.startsWith('@') ? `${scope}/${name}` : scope);
}

interface PackageJson {
  name?: string;
  version?: string;
  license?: string;
  author?: string | { name?: string };
  homepage?: string;
  repository?: string | { url?: string };
}

function sourceUrl(pkg: PackageJson): string {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const url = (repo ?? '').replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^github:/, 'https://github.com/').replace(/\.git$/, '');
  return /^https?:\/\//.test(url) ? url : /^[\w.-]+\/[\w.-]+$/.test(url) ? `https://github.com/${url}` : (pkg.homepage ?? '');
}

/** One package's entry: its own licence text, or (a few ship none) the licence it names and its author. */
function entry(dir: string): { name: string; text: string } {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as PackageJson;
  const name = pkg.name ?? path.basename(dir);
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i.test(f)).sort();
  const texts = files.map((f) => readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd());
  if (!files.some((f) => !/^notice/i.test(f))) {
    if (!pkg.license) throw new Error(`${name} names no licence. Find out what it allows before shipping it.`);
    const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
    texts.unshift(`${author ? `Copyright (c) ${author.replace(/\s*<.*>/, '')}\n` : ''}Licensed under the ${pkg.license} licence. (The package includes no licence text.)`);
  }
  const head = `${name} ${pkg.version ?? ''}`.trim() + (pkg.license ? ` (${pkg.license})` : '');
  return { name, text: [head, sourceUrl(pkg), '', ...texts].filter((line, i) => line !== '' || i === 2).join('\n') };
}

export function licensesText(dirs: Iterable<string>): string {
  const entries = [...new Set(dirs)].map(entry).sort((a, b) => a.name.localeCompare(b.name));
  const rule = `\n\n${'─'.repeat(40)}\n\n`;
  const intro = 'CodeVid Studio is built with these open-source packages. Thank you to the people who make them.';
  return [intro, ...entries.map((e) => e.text)].join(rule) + '\n';
}

export function licensesPlugin(): Plugin {
  let config: ResolvedConfig | undefined;
  return {
    name: 'codevid-licenses',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle(_output, bundle) {
      const root = config?.root ?? process.cwd();
      const dirs = new Set(RUNTIME_PACKAGES.map((name) => path.join(root, 'node_modules', name)));
      const add = (id: string) => {
        const dir = packageDir(path.isAbsolute(id) || id.startsWith('\0') ? id : path.join(root, id));
        if (dir && existsSync(path.join(dir, 'package.json'))) dirs.add(dir);
      };
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') item.moduleIds.forEach(add);
        else item.originalFileNames.forEach(add);
      }
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: licensesText(dirs) });
    },
  };
}
