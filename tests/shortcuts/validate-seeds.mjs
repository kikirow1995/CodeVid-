#!/usr/bin/env node
/**
 * Runs every built-in CODE and TEMPLATE shortcut through the real preview path (headless
 * Chromium + public/preview.html + the runtime bundles) using runtime/dev/harness.mjs, and
 * writes a summary plus contact sheets of the captured frames to look at.
 *
 *   node tests/shortcuts/validate-seeds.mjs [options]
 *
 * Options
 *   --runtime-dir=DIR   runtime bundles to use (default /tmp/cv-app-shortcuts/runtime; built when missing)
 *   --build             (re)build the runtime first: node runtime/build.mjs --dev --outdir=DIR
 *   --out=DIR           results (default /tmp/cv-app-shortcuts/validate)
 *   --only=a,b,c        validate only these shortcut names
 *   --kind=code|template
 *   --concurrency=N     parallel harness runs (default 3)
 *   --height=N          capture height (default 360)
 *   --no-sheets         skip the contact sheets
 *
 * Exit code 1 when any shortcut fails (errors reported by the runtime, a failed start, or a
 * harness crash). Runs that only produce warnings pass but are listed. Templates that size
 * themselves (CV.movie, voice scripts) run twice so the captures span their real length. Style
 * shortcuts are compared with the runtime presets (runtime/src/fx/styles/defs.ts); drift is
 * reported, not fatal.
 */
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  // --name=value, --name value, or --name alone.
  const at = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (at < 0) return def;
  if (argv[at].includes('=')) return argv[at].slice(argv[at].indexOf('=') + 1);
  const next = argv[at + 1];
  return next && !next.startsWith('--') ? next : true;
};

const runtimeDir = path.resolve(String(opt('runtime-dir', '/tmp/cv-app-shortcuts/runtime')));
const outDir = path.resolve(String(opt('out', '/tmp/cv-app-shortcuts/validate')));
const only = opt('only', '') ? new Set(String(opt('only')).split(',').map((s) => s.trim()).filter(Boolean)) : null;
const kindFilter = opt('kind', '');
const concurrency = Math.max(1, Number(opt('concurrency', 3)) || 3);
const height = Number(opt('height', 360)) || 360;
const sheets = !opt('no-sheets', false);

// ── runtime snapshot ──
if (opt('build', false) || !existsSync(path.join(runtimeDir, 'codevid.js'))) {
  console.log(`[seeds] building runtime → ${runtimeDir}`);
  const r = spawnSync(process.execPath, [path.join(root, 'runtime/build.mjs'), '--dev', `--outdir=${runtimeDir}`], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('[seeds] runtime build failed');
    process.exit(1);
  }
}
const threeReady = existsSync(path.join(runtimeDir, 'codevid-3d.js')) && statSync(path.join(runtimeDir, 'codevid-3d.js')).size > 20_000;

// ── load the seeds (TypeScript → ESM via esbuild) ──
mkdirSync(outDir, { recursive: true });
const esbuild = require(path.join(root, 'node_modules/esbuild'));
const bundle = path.join(outDir, 'seeds.bundle.mjs');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src/shortcuts/seeds/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundle,
  logLevel: 'warning',
});
const { BUILTIN_SEEDS } = await import(pathToFileURL(bundle).href + `?v=${Date.now()}`);
const byName = new Map(BUILTIN_SEEDS.map((s) => [s.name, s]));

// ── style seeds vs the runtime presets ──
// Style shortcuts document what CV.style.apply(id) sets (palette, type, motion, texture, music).
// They were generated from runtime/src/fx/styles/defs.ts; report drift so they can be refreshed.
function styleDrift() {
  try {
    const out = path.join(outDir, 'style-defs.bundle.mjs');
    esbuild.buildSync({ entryPoints: [path.join(root, 'runtime/src/fx/styles/defs.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
    return import(pathToFileURL(out).href + `?v=${Date.now()}`).then(({ STYLE_DEFS }) => {
      const issues = [];
      const seen = new Set();
      for (const seed of BUILTIN_SEEDS.filter((x) => x.kind === 'style')) {
        const sheet = JSON.parse(seed.content);
        const def = STYLE_DEFS[sheet.id];
        seen.add(sheet.id);
        if (!def) {
          issues.push(`${seed.name}: the runtime has no style "${sheet.id}"`);
          continue;
        }
        const pairs = [
          ['palette', sheet.palette, def.palette],
          ['background', sheet.background, def.background],
          ['ink', sheet.ink, def.ink],
          ['accent', sheet.accent, def.accent],
          ['type.display', sheet.type?.display, def.fonts?.display],
          ['type.body', sheet.type?.body, def.fonts?.body],
          ['motion.ease', sheet.motion?.ease, def.ease],
          ['texture.fx', sheet.texture?.fx, def.fx],
          ['music', sheet.music, def.music],
        ];
        for (const [field, a, b] of pairs) if (JSON.stringify(a) !== JSON.stringify(b)) issues.push(`${seed.name}.${field} differs from the runtime preset`);
      }
      for (const id of Object.keys(STYLE_DEFS)) if (!seen.has(id)) issues.push(`runtime style "${id}" has no style shortcut`);
      return issues;
    });
  } catch (e) {
    return Promise.resolve([`could not load runtime/src/fx/styles/defs.ts (${e && e.message})`]);
  }
}

// ── helpers ──
const LIB_REF = /\bCV\s*\.\s*lib\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)|\bCV\s*\.\s*lib\s*\[\s*(['"`])([^'"`]+)\2\s*\]/g;
function libRefs(source) {
  const out = new Set();
  for (const m of String(source || '').matchAll(LIB_REF)) {
    const name = m[1] || m[3];
    if (name && name !== 'define') out.add(name);
  }
  return out;
}
/** Code seeds needed by these sources, including what those seeds reference themselves. */
function libClosure(sources) {
  const need = new Set();
  const queue = sources.flatMap((s) => [...libRefs(s)]);
  while (queue.length) {
    const name = queue.shift();
    if (need.has(name)) continue;
    const seed = byName.get(name);
    if (!seed || seed.kind !== 'code') continue;
    need.add(name);
    queue.push(...libRefs(seed.content), ...libRefs(seed.example));
  }
  return [...need];
}
const ASPECT = /aspect\s*:\s*['"](16:9|9:16|1:1|4:5|21:9)['"]/;
const DURATION = /CV\s*\.\s*duration\s*\(\s*(\d+(?:\.\d+)?)\s*\)/;
const uses3d = (text) => /CV\s*\.\s*three|\bTHREE\./.test(text);
const round2 = (n) => Math.round(n * 100) / 100;
// Templates are whole pieces: watch them longer and capture more frames than code shortcuts.
const DURATION_CONST = /\bDURATION\s*=\s*(\d+(?:\.\d+)?)\s*;/;
function durationOf(kind, text) {
  const declared = Number((DURATION.exec(text) || DURATION_CONST.exec(text) || [])[1]);
  if (kind === 'template') return Math.min(24, declared || 20);
  return Math.min(14, declared || 6);
}
function captureTimes(duration, kind) {
  const fractions = kind === 'template' ? [0.08, 0.25, 0.42, 0.58, 0.75, 0.92] : [0.12, 0.35, 0.6, 0.88];
  return fractions.map((f) => round2(Math.max(0.2, duration * f)));
}
function writeLib(dir, name) {
  const seed = byName.get(name);
  const file = path.join(dir, `lib-${name}.js`);
  // harness.mjs wraps lib files as (function(){ FILE \n})() — return the shortcut value.
  writeFileSync(file, `return (${String(seed.content).replace(/[\s;]+$/, '')}\n);\n`);
  return `--lib=${name}=${file}`;
}
function templateParts(files) {
  const index = files['index.html'] || '';
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(index);
  let body = bodyMatch ? bodyMatch[1] : index.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<\/?html[^>]*>|<!doctype[^>]*>/gi, '');
  const referenced = [];
  body = body.replace(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/gi, (_, src) => {
    referenced.push(src.replace(/^\.\//, ''));
    return '';
  });
  const styles = [...index.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  const css = Object.keys(files).filter((p) => p.endsWith('.css')).sort().map((p) => files[p]);
  const js = Object.keys(files).filter((p) => p.endsWith('.js'));
  const unref = js.filter((p) => !referenced.includes(p)).sort((a, b) => (a === 'main.js' ? 1 : b === 'main.js' ? -1 : a < b ? -1 : 1));
  const ordered = [...referenced.filter((p) => js.includes(p)), ...unref];
  return { body, css: [...css, ...styles].join('\n'), scripts: ordered };
}

/** durationOverride: the length the piece reported on a first run (movies size themselves). */
function plan(seed, durationOverride) {
  const dir = path.join(outDir, seed.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const args = [];
  let sources;
  let text;
  if (seed.kind === 'code') {
    const main = path.join(dir, 'main.js');
    writeFileSync(main, seed.example || `CV.lib.${seed.name}();\n`);
    args.push(main);
    sources = [seed.example, seed.content];
    text = `${seed.content}\n${seed.example}`;
  } else {
    const files = seed.files || {};
    const parts = templateParts(files);
    for (const p of Object.keys(files)) {
      const target = path.join(dir, 'files', p);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, files[p]);
    }
    args.push(...parts.scripts.map((p) => path.join(dir, 'files', p)));
    if (parts.body.trim()) {
      writeFileSync(path.join(dir, 'body.html'), parts.body);
      args.push(`--html=${path.join(dir, 'body.html')}`);
    }
    if (parts.css.trim()) {
      writeFileSync(path.join(dir, 'project.css'), parts.css);
      args.push(`--css=${path.join(dir, 'project.css')}`);
    }
    sources = Object.values(files);
    text = sources.join('\n');
  }
  const libs = libClosure(sources);
  for (const name of libs) args.push(writeLib(dir, name));
  const libText = libs.map((n) => byName.get(n).content).join('\n');
  const aspect = (ASPECT.exec(text) || [])[1] || '16:9';
  const duration = durationOverride || durationOf(seed.kind, text);
  const three = uses3d(text) || uses3d(libText);
  if (three) args.push('--3d');
  args.push(
    `--runtime-dir=${runtimeDir}`,
    `--aspect=${aspect}`,
    `--duration=${duration}`,
    `--captures=${captureTimes(duration, seed.kind).join(',')}`,
    `--height=${height}`,
    `--out=${dir}`,
    `--timeout=${three ? 300000 : 120000}`,
  );
  return { seed, dir, args, aspect, duration, three, libs };
}

function runHarness(job) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(root, 'runtime/dev/harness.mjs'), ...job.args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.on('data', () => undefined);
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => {
      let report = null;
      try {
        report = JSON.parse(readFileSync(path.join(job.dir, 'report.json'), 'utf8'));
      } catch {
        /* the harness crashed before writing a report */
      }
      resolve({ job, code, report, stderr: stderr.trim().slice(-2000), ms: Date.now() - started });
    });
  });
}

function summarize(result) {
  const { job, code, report, stderr } = result;
  const errors = (report?.errors || []).map((e) => `${e.kind || 'error'}: ${e.message}${e.line ? ` (${e.source || ''}:${e.line})` : ''}`);
  const warnings = (report?.logs || []).filter((l) => l.level === 'warn' || l.level === 'error').map((l) => `${l.level}: ${l.text}`);
  const frames = (report?.frames || []).map((f) => f.file);
  const blank = report?.stats?.blankFrames || 0;
  const ok = code === 0 && !!report && report.ok !== false && errors.length === 0;
  const notes = [];
  if (!report) notes.push(`harness crashed: ${stderr.split('\n').slice(-3).join(' | ')}`);
  if (report?.timedOut) notes.push('timed out');
  if (frames.length && blank >= frames.length) notes.push('all captured frames are blank');
  if (job.three && !threeReady) notes.push('3D runtime bundle not ready — validated the 2D fallback path only');
  if (report?.info?.fontsFailed?.length) notes.push(`fonts failed: ${report.info.fontsFailed.join(', ')}`);
  return { name: job.seed.name, kind: job.seed.kind, ok, aspect: job.aspect, duration: job.duration, libs: job.libs, three: job.three, errors, warnings: [...new Set(warnings)].slice(0, 12), notes, frames, realMs: result.ms };
}

async function contactSheets(results) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1240, height: 800 }, deviceScaleFactor: 1 });
  const files = [];
  const perSheet = 5;
  for (let i = 0; i < results.length; i += perSheet) {
    const chunk = results.slice(i, i + perSheet);
    const rows = chunk
      .map((r) => {
        const imgs = r.frames
          .map((f) => `<img src="data:image/jpeg;base64,${readFileSync(f).toString('base64')}" style="height:${r.aspect === '9:16' ? 300 : 168}px">`)
          .join('');
        const status = r.ok ? '<b style="color:#4ade80">ok</b>' : '<b style="color:#f87171">FAIL</b>';
        const issues = [...r.errors, ...r.notes].slice(0, 3).map((e) => `<div style="color:#fca5a5">${e.replace(/[<>&]/g, '')}</div>`).join('');
        return `<div style="margin:6px 0 10px"><div style="font:600 15px system-ui;color:#eee">${r.name} <span style="color:#888">(${r.kind}, ${r.aspect}, ${r.duration}s)</span> ${status}</div>${issues}<div style="display:flex;gap:6px;margin-top:4px">${imgs}</div></div>`;
      })
      .join('');
    await page.setContent(`<html><body style="margin:10px;background:#111">${rows}</body></html>`);
    const file = path.join(outDir, `sheet-${String(i / perSheet + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: file, fullPage: true });
    files.push(file);
  }
  await browser.close();
  return files;
}

// ── run ──
const targets = BUILTIN_SEEDS.filter((s) => (s.kind === 'code' || s.kind === 'template') && (!only || only.has(s.name)) && (!kindFilter || s.kind === kindFilter));
if (!targets.length) {
  console.error('[seeds] nothing to validate');
  process.exit(2);
}
console.log(`[seeds] validating ${targets.length} shortcut(s) with ${concurrency} worker(s); 3D bundle ${threeReady ? 'ready' : 'NOT ready'}`);
const jobs = targets.map((seed) => plan(seed));
const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      let job = jobs[next++];
      let raw = await runHarness(job);
      // Pieces that size themselves (CV.movie scenes, voice scripts) report their real length:
      // run once more so the captures spread over every scene and none falls past the end.
      const real = Number(raw.report?.info?.duration);
      if (job.seed.kind === 'template' && Number.isFinite(real) && real > 1 && Math.abs(real - job.duration) > 0.5) {
        job = plan(job.seed, Math.min(40, Math.ceil(real * 10) / 10));
        raw = await runHarness(job);
      }
      const r = summarize(raw);
      results.push(r);
      const mark = r.ok ? 'ok  ' : 'FAIL';
      console.log(`${mark} ${r.name.padEnd(24)} ${String(r.realMs).padStart(6)} ms  ${[...r.errors, ...r.notes].slice(0, 2).join(' | ')}`);
    }
  }),
);
results.sort((a, b) => targets.indexOf(byName.get(a.name)) - targets.indexOf(byName.get(b.name)));
const drift = await styleDrift();
if (drift.length) console.log(`[seeds] style shortcuts out of sync with the runtime presets (refresh src/shortcuts/seeds/styles.ts):\n  ${drift.join('\n  ')}`);
const summary = {
  runtimeDir,
  threeReady,
  styleDrift: drift,
  total: results.length,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).map((r) => r.name),
  results,
};
if (sheets) {
  try {
    summary.sheets = await contactSheets(results);
  } catch (e) {
    summary.sheetsError = String(e && e.message);
  }
}
writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`[seeds] ${summary.passed}/${summary.total} passed → ${path.join(outDir, 'summary.json')}`);
if (summary.sheets) console.log(`[seeds] contact sheets: ${summary.sheets.join(', ')}`);
process.exit(summary.failed.length ? 1 : 0);
