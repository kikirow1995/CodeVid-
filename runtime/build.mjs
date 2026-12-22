#!/usr/bin/env node
/**
 * Builds the CodeVid runtime bundles into public/runtime/:
 *   codevid.js         core + gfx + fx + audio + game + movie + recorder   (always inlined into previews)
 *   codevid-3d.js      three.js + 3D kit (inlined when a project uses CV.three / THREE)
 *   codevid-export.js  mediabunny frame-exact encoder (inlined for 'record' mode)
 *
 * Usage: node runtime/build.mjs [--dev] [--watch] [--only=core|3d|export] [--outdir=DIR] [--modules=gfx,fx,…]
 *   --dev      unminified (readable stack traces while developing)
 *   --watch    rebuild on change (implies --dev)
 *   --outdir   write bundles somewhere else (default public/runtime) — use a private dir while
 *              other people edit the tree, then pass the same dir to the harness (--runtime-dir)
 *   --modules  install only these codevid.js modules (others become empty stubs), so a module
 *              can be built/tested while another module is mid-edit. Names: gfx fx audio game movie recorder
 */
import { build, context } from 'esbuild';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const watch = args.includes('--watch');
const dev = watch || args.includes('--dev');
const only = (args.find((a) => a.startsWith('--only=')) || '').slice('--only='.length);
const outArg = (args.find((a) => a.startsWith('--outdir=')) || '').slice('--outdir='.length);
const outdir = outArg ? path.resolve(outArg) : path.join(root, 'public', 'runtime');
const modArg = args.find((a) => a.startsWith('--modules='));
const MODULES = ['gfx', 'fx', 'audio', 'game', 'movie', 'recorder'];
const keep = modArg ? new Set(modArg.slice('--modules='.length).split(',').filter(Boolean)) : new Set(MODULES);
mkdirSync(outdir, { recursive: true });

const ENTRIES = [
  { key: 'core', entry: 'runtime/src/index.ts', out: 'codevid.js', globalName: undefined },
  { key: '3d', entry: 'runtime/src/three/index.ts', out: 'codevid-3d.js', globalName: undefined },
  { key: 'export', entry: 'runtime/src/export/index.ts', out: 'codevid-export.js', globalName: undefined },
].filter((e) => !only || e.key === only);

/** Escape "</script" so bundles can be inlined in <script> tags safely. */
const inlineSafe = {
  name: 'inline-safe',
  setup(b) {
    b.onEnd((result) => {
      for (const file of result.outputFiles || []) {
        const text = file.text.replace(/<\/(script)/gi, '<\\/$1');
        writeFileSync(file.path, text);
      }
    });
  },
};

/** Replace modules not in --modules with empty installers. */
const stubModules = {
  name: 'stub-modules',
  setup(b) {
    b.onResolve({ filter: /^\.\/(gfx|fx|audio|game|movie|recorder)$/ }, (a) => {
      const name = a.path.slice(2);
      if (keep.has(name) || !a.importer.endsWith(path.join('runtime', 'src', 'index.ts'))) return undefined;
      return { path: name, namespace: 'cv-stub' };
    });
    b.onLoad({ filter: /.*/, namespace: 'cv-stub' }, (a) => {
      const fn = 'install' + a.path[0].toUpperCase() + a.path.slice(1);
      return { contents: `export function ${fn}(k) { void k; }`, loader: 'js' };
    });
  },
};

const options = (e) => ({
  absWorkingDir: root,
  entryPoints: [e.entry],
  outfile: path.join(outdir, e.out),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  // Safari 15+ / Chrome 100+ / Firefox 100+ (phones from ~2021 on).
  target: ['es2020', 'safari15', 'chrome100', 'firefox100'],
  minify: !dev,
  // keepNames wraps functions in __name(); mediabunny serialises some functions into Worker blobs
  // via Function.toString(), where __name does not exist — so never for the export bundle.
  keepNames: dev && e.key !== 'export',
  sourcemap: false,
  legalComments: 'eof', // Bundled packages' licence notices: exported pages carry these files.
  charset: 'utf8',
  write: false,
  logLevel: 'warning',
  define: {
    __CV_VERSION__: JSON.stringify(pkg.version),
    __CV_DEV__: JSON.stringify(dev),
  },
  banner: { js: `/* CodeVid runtime ${pkg.version} — ${e.out} */` },
  inject: e.key === 'core' ? [] : ['runtime/real-timers.js'],
  plugins: [stubModules, inlineSafe],
});

const kb = (file) => `${(statSync(path.join(outdir, file)).size / 1024).toFixed(1)} KB`;

if (watch) {
  for (const e of ENTRIES) {
    const ctx = await context(options(e));
    await ctx.watch();
    console.log(`[runtime] watching ${e.entry} → public/runtime/${e.out}`);
  }
} else {
  const started = Date.now();
  await Promise.all(ENTRIES.map((e) => build(options(e))));
  for (const e of ENTRIES) console.log(`[runtime] ${e.out.padEnd(20)} ${kb(e.out)}`);
  console.log(`[runtime] built in ${Date.now() - started} ms${dev ? ' (dev)' : ''} → ${path.relative(root, outdir) || outdir}${modArg ? ` (modules: ${[...keep].join(',') || 'none'})` : ''}`);
}
