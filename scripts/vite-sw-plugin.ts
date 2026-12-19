// OWNER: app-core. Generates `sw.js` at build time: a precache list of every emitted file plus
// every file in public/ (index.html, preview.html, runtime/*.js, icons, manifest, fonts), each
// with a content revision, and the build id. The worker itself is scripts/sw-template.js.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, ResolvedConfig } from 'vite';

export interface ServiceWorkerPluginOptions {
  enabled: boolean;
  buildId: string;
}

/** [path relative to the output root, content revision, 1 = content-hashed name (cache first)]. */
export type PrecacheEntry = [file: string, revision: string, immutable: 0 | 1];

export const SW_FILE_NAME = 'sw.js';
const TEMPLATE_FILE = 'sw-template.js';
const BUILD_ID_PLACEHOLDER = '__CODEVID_BUILD_ID__';
const PRECACHE_PLACEHOLDER = '__CODEVID_PRECACHE__';

/** Short content hash used as the per-file revision. */
export function revisionOf(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

/** Files that are never precached: dotfiles (any segment), source maps, the worker itself. */
export function isPrecacheable(file: string): boolean {
  const segments = file.split('/');
  if (segments.some((s) => s === '' || s.startsWith('.'))) return false;
  if (file.endsWith('.map')) return false;
  if (file === SW_FILE_NAME) return false;
  return true;
}

/** Bundle files whose name carries a content hash (Vite's `[name]-[hash].ext`) never change. */
export function isHashedFileName(file: string): boolean {
  if (file.endsWith('.html')) return false;
  const base = file.slice(file.lastIndexOf('/') + 1);
  return /-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(base);
}

/** Every precacheable file under `dir`, as posix paths relative to it, with revisions. */
export function listPublicFiles(dir: string): { file: string; revision: string }[] {
  const out: { file: string; revision: string }[] = [];
  const walk = (abs: string, rel: string) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const childAbs = path.join(abs, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile() && isPrecacheable(childRel)) out.push({ file: childRel, revision: revisionOf(readFileSync(childAbs)) });
    }
  };
  if (existsSync(dir)) walk(dir, '');
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** Fill the worker template. Throws if the template lost a placeholder. */
export function buildServiceWorker(template: string, buildId: string, entries: readonly PrecacheEntry[]): string {
  for (const placeholder of [BUILD_ID_PLACEHOLDER, PRECACHE_PLACEHOLDER]) {
    if (template.split(placeholder).length !== 2) throw new Error(`sw-template.js must contain ${placeholder} exactly once`);
  }
  // JSON is valid JS except for U+2028/2029 in old engines; file names never contain them, but be safe.
  const json = (value: unknown) => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return template.replace(BUILD_ID_PLACEHOLDER, () => json(buildId)).replace(PRECACHE_PLACEHOLDER, () => json(entries));
}

export function readServiceWorkerTemplate(root?: string): string {
  const candidates = [fileURLToPath(new URL(`./${TEMPLATE_FILE}`, import.meta.url))];
  if (root) candidates.push(path.resolve(root, 'scripts', TEMPLATE_FILE));
  for (const file of candidates) if (existsSync(file)) return readFileSync(file, 'utf8');
  throw new Error(`Service worker template not found (looked in ${candidates.join(', ')})`);
}

/** Collect precache entries from the output bundle and the public directory (bundle wins). */
export function collectPrecache(
  bundle: Record<string, { type: 'chunk'; code: string } | { type: 'asset'; source: string | Uint8Array }>,
  publicDir: string | null,
): PrecacheEntry[] {
  const entries = new Map<string, PrecacheEntry>();
  for (const [file, item] of Object.entries(bundle)) {
    if (!isPrecacheable(file)) continue;
    const content = item.type === 'chunk' ? item.code : item.source;
    entries.set(file, [file, revisionOf(content), isHashedFileName(file) ? 1 : 0]);
  }
  if (publicDir) {
    for (const { file, revision } of listPublicFiles(publicDir)) {
      if (!entries.has(file)) entries.set(file, [file, revision, 0]);
    }
  }
  return [...entries.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

export function serviceWorkerPlugin(opts: ServiceWorkerPluginOptions): Plugin {
  let config: ResolvedConfig | undefined;
  return {
    name: 'codevid-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle: {
      order: 'post',
      handler(_output, bundle) {
        if (!opts.enabled || !config || config.build.ssr || config.build.lib) return;
        const publicDir = config.publicDir && config.build.copyPublicDir !== false ? config.publicDir : null;
        const entries = collectPrecache(bundle as Parameters<typeof collectPrecache>[0], publicDir);
        if (!entries.some(([file]) => file === 'index.html')) {
          this.warn('index.html is not in the build output; the offline app shell will be missing.');
        }
        const source = buildServiceWorker(readServiceWorkerTemplate(config.root), opts.buildId, entries);
        this.emitFile({ type: 'asset', fileName: SW_FILE_NAME, source });
      },
    },
  };
}
