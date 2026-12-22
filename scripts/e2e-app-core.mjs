#!/usr/bin/env node
// Browser checks for the app core (storage + PWA) with Playwright's Chromium, phone viewport.
//
//   node scripts/e2e-app-core.mjs [--out /tmp/cv-app-app-core] [--port 5183]
//
// 1. Real IndexedDB: createStorage() from src/storage, served by the Vite dev server; data
//    written in one page load is read back after a reload (limits, cascades, blobs, kv, usage);
//    two pages (windows) on one project merge their saves instead of overwriting each other.
// 2. Production build (vite build → <out>/dist) served by `vite preview`:
//    - the service worker registers, precaches every file of the build and controls the page;
//    - the manifest parses without errors in Chromium and every icon it lists is a real PNG/SVG;
//    - the app's IndexedDB survives reloads;
//    - the shell loads offline, both with network emulation and with the server stopped;
//    - a new build installs as a waiting worker, SKIP_WAITING activates it, old caches go away.
// Does not run `npm run build` (that rebuilds public/runtime); public/runtime must already exist.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const OUT = path.resolve(arg('--out', '/tmp/cv-app-app-core'));
const PORT = Number(arg('--port', '5183'));
const DIST = path.join(OUT, 'dist');
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' };

function loadPlaywright() {
  for (const dir of [process.env.PLAYWRIGHT_MODULE_DIR, '/opt/node-tools/node_modules/', path.join(root, 'node_modules') + path.sep]) {
    if (!dir) continue;
    try {
      return createRequire(dir.endsWith(path.sep) ? dir : dir + path.sep)('playwright');
    } catch {
      // next
    }
  }
  throw new Error('Playwright is not installed. Set PLAYWRIGHT_MODULE_DIR to a node_modules folder that contains it.');
}

// ── result bookkeeping ──────────────────────────────────────────────────────────────────────
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

// ── servers ─────────────────────────────────────────────────────────────────────────────────
let server = null;

async function startServer(args, label) {
  await stopServer();
  // --bypass-lock: other agents may run their own Vite servers for this checkout on other ports.
  const child = spawn('npx', ['vite', ...args, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
    cwd: root,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  server = child;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${label} exited early:\n${output}`);
    try {
      const res = await fetch(`${BASE}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${label} did not start on port ${PORT}:\n${output}`);
}

async function stopServer() {
  const child = server;
  server = null;
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((r) => child.once('exit', r));
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // already gone
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }, 3000);
  await exited;
  clearTimeout(timer);
  // Wait until the port is free.
  for (let i = 0; i < 40; i++) {
    try {
      await fetch(`${BASE}/`);
      await new Promise((r) => setTimeout(r, 100));
    } catch {
      return;
    }
  }
}

function build() {
  execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir', '--logLevel', 'warn', '--bypass-lock'], { cwd: root, env, stdio: 'inherit' });
  const sw = readFileSync(path.join(DIST, 'sw.js'), 'utf8');
  const precache = JSON.parse(/const PRECACHE = (.*);\n/.exec(sw)[1]);
  const buildId = JSON.parse(/const BUILD_ID = (.*);\n/.exec(sw)[1]);
  return { precache, buildId };
}

// ── 1. IndexedDB storage on the dev server ──────────────────────────────────────────────────
async function storageChecks(browser) {
  await startServer([], 'vite dev server');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A static same-origin document without the app, so only this test touches IndexedDB.
  await page.goto(`${BASE}/manifest.webmanifest`);

  const first = await page.evaluate(async () => {
    const m = await import('/src/storage/index.ts');
    const { DEFAULT_SETTINGS } = await import('/src/app/defaults.ts');
    await m.deleteDatabase('codevid-e2e');
    const s = await m.createStorage({ dbName: 'codevid-e2e' });
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.onboarded = true;
    await s.saveSettings(settings);
    const project = (id, extra = {}) => ({
      id,
      title: `Project ${id}`,
      kind: 'video',
      style: 'auto',
      aspect: '16:9',
      files: { 'index.html': { path: 'index.html', content: '<canvas></canvas>', updatedAt: 1 } },
      assets: [],
      messages: [],
      versions: [],
      createdAt: 1,
      updatedAt: 1,
      ...extra,
    });
    const versions = Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, createdAt: i, label: `v${i}`, files: {} }));
    await s.putProject(project('p1', { updatedAt: 5, versions }));
    await s.putProject(project('p2', { updatedAt: 9 }));
    await s.putBlob('p1', 'a1', new Blob([new Uint8Array(300_000).fill(7)], { type: 'video/mp4' }));
    await s.putBlob('p2', 'a2', new Blob(['keep'], { type: 'text/plain' }));
    const bigText = 'x'.repeat(20_000);
    for (let i = 0; i < 25; i++) {
      await s.putRun({
        id: `r${i}`,
        projectId: 'p1',
        request: { projectId: 'p1', prompt: 'p', kind: 'video', style: 'auto', aspect: '16:9', prefs: DEFAULT_SETTINGS.run },
        status: 'done',
        agents: [
          {
            id: 'a',
            role: 'director',
            title: 'Director',
            model: 'm',
            status: 'done',
            text: bigText,
            thinking: bigText,
            toolCalls: [{ id: 't', name: 'write_file', status: 'done', inputPreview: bigText }],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            turns: 1,
          },
        ],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        learnedShortcuts: [],
        pendingMedia: 0,
        log: [],
        startedAt: 1000 + i,
      });
    }
    await s.putRun({ id: 'other', projectId: 'p2', request: { projectId: 'p2', prompt: 'p', kind: 'video', style: 'auto', aspect: '16:9', prefs: DEFAULT_SETTINGS.run }, status: 'done', agents: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, learnedShortcuts: [], pendingMedia: 0, log: [], startedAt: 1 });
    await s.kvSet('e2e', { n: 1 });
    await s.kvSet('gone', 'x');
    await s.kvSet('gone', undefined);
    const persisted = await s.requestPersistence();
    s.close();
    return { kind: s.kind, persistent: s.persistent, persisted };
  });
  check('IndexedDB storage opens (not the memory fallback)', first.kind === 'indexeddb' && first.persistent === true, JSON.stringify(first));

  await page.reload();
  const second = await page.evaluate(async () => {
    const m = await import('/src/storage/index.ts');
    const s = await m.createStorage({ dbName: 'codevid-e2e' });
    const settings = await s.loadSettings();
    const list = await s.listProjects();
    const p1 = await s.getProject('p1');
    const blob = await s.getBlob('p1', 'a1');
    const runs = await s.getRuns('p1');
    const usage = await s.usage();
    const out = {
      onboarded: settings?.onboarded,
      list: list.map((p) => p.id),
      versions: p1?.versions.length,
      firstVersion: p1?.versions[0]?.id,
      blob: blob ? { size: blob.size, type: blob.type, byte: new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0] } : null,
      runIds: runs.map((r) => r.id),
      textBytes: runs[0] ? new TextEncoder().encode(runs[0].agents[0].text).length : -1,
      thinkingBytes: runs[0] ? new TextEncoder().encode(runs[0].agents[0].thinking ?? '').length : -1,
      previewBytes: runs[0] ? new TextEncoder().encode(runs[0].agents[0].toolCalls[0].inputPreview ?? '').length : -1,
      kv: await s.kvGet('e2e'),
      gone: await s.kvGet('gone'),
      usage,
    };
    await s.deleteProject('p1');
    out.afterDelete = {
      project: (await s.getProject('p1')) ?? null,
      blob: (await s.getBlob('p1', 'a1')) ?? null,
      runs: (await s.getRuns('p1')).length,
      otherBlob: (await s.getBlob('p2', 'a2'))?.size ?? null,
      otherRuns: (await s.getRuns('p2')).length,
      list: (await s.listProjects()).map((p) => p.id),
    };
    await s.clearAll();
    out.afterClear = { list: (await s.listProjects()).length, settings: (await s.loadSettings()) ?? null };
    s.close();
    await m.deleteDatabase('codevid-e2e');
    return out;
  });
  check('settings survive a reload', second.onboarded === true);
  check('project summaries survive a reload (newest first)', JSON.stringify(second.list) === '["p2","p1"]', JSON.stringify(second.list));
  check('versions capped at the newest 30', second.versions === 30 && second.firstVersion === 'v10', `${second.versions} from ${second.firstVersion}`);
  check('asset blobs survive a reload', second.blob?.size === 300_000 && second.blob?.type === 'video/mp4' && second.blob?.byte === 7, JSON.stringify(second.blob));
  check('runs: newest 20 per project, oldest first', second.runIds.length === 20 && second.runIds[0] === 'r5' && second.runIds[19] === 'r24', second.runIds.join(','));
  check(
    'run text trimmed to 8 KB, thinking 4 KB, tool input 1 KB',
    second.textBytes <= 8192 && second.textBytes > 7000 && second.thinkingBytes <= 4096 && second.previewBytes <= 1024,
    `${second.textBytes} / ${second.thinkingBytes} / ${second.previewBytes}`,
  );
  check('kv values survive; kvSet(undefined) deletes', second.kv?.n === 1 && second.gone === undefined);
  check('usage() reports an estimate', second.usage.used > 0 && second.usage.quota > 0, JSON.stringify(second.usage));
  check(
    'deleteProject removes its blobs and runs only',
    second.afterDelete.project === null && second.afterDelete.blob === null && second.afterDelete.runs === 0 && second.afterDelete.otherBlob === 4 && second.afterDelete.otherRuns === 1,
    JSON.stringify(second.afterDelete),
  );
  check('clearAll empties every store', second.afterClear.list === 0 && second.afterClear.settings === null);

  // Two windows (two pages: two database connections and a real BroadcastChannel) on one project.
  const other = await context.newPage();
  other.on('pageerror', (e) => errors.push(e.message));
  await other.goto(`${BASE}/manifest.webmanifest`);
  const windowSetup = (p) =>
    p.evaluate(async () => {
      const { createStorage, deleteDatabase } = await import('/src/storage/index.ts');
      const { createProjectGateway } = await import('/src/app/projects.ts');
      const { createSyncChannel } = await import('/src/app/sync.ts');
      const storage = await createStorage({ dbName: 'codevid-e2e-windows' });
      window.__e2e = { storage, deleteDatabase, removed: [] };
      window.__e2e.gw = createProjectGateway({
        storage,
        debounceMs: 5,
        sync: createSyncChannel('codevid-sync:codevid-e2e-windows'),
        onRemoteDelete: (id) => window.__e2e.removed.push(id),
      });
    });
  await windowSetup(page);
  await windowSetup(other);
  await page.evaluate(async () => {
    const { newProject } = await import('/src/app/project-model.ts');
    const { DEFAULT_SETTINGS } = await import('/src/app/defaults.ts');
    await window.__e2e.gw.add(newProject('w1', { kind: 'video' }, DEFAULT_SETTINGS.defaults, [], 1000));
  });
  await other.evaluate(() => window.__e2e.gw.load('w1'));
  await page.evaluate(async () => {
    await window.__e2e.gw.writeFile('w1', 'main.js', 'CV.start()');
    await window.__e2e.gw.snapshot('w1', 'Build 1');
    await window.__e2e.gw.flush();
  });
  const refreshed = await other
    .waitForFunction(() => window.__e2e.gw.get('w1')?.files['main.js']?.content === 'CV.start()', null, { timeout: 5000 })
    .then(() => true, () => false);
  check('a second window sees the first one\'s saves (BroadcastChannel)', refreshed);
  // A hidden window gets no refresh; its save must merge, not overwrite.
  await other.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await page.evaluate(async () => {
    await window.__e2e.gw.writeFile('w1', 'a.js', 'from the first window');
    await window.__e2e.gw.flush();
  });
  await other.evaluate(async () => {
    await window.__e2e.gw.setRating('w1', 1);
    await window.__e2e.gw.flush();
  });
  const merged = await page.evaluate(async () => {
    const p = await window.__e2e.storage.getProject('w1');
    return { files: Object.keys(p.files).sort(), versions: p.versions.length, rating: p.rating };
  });
  check(
    'a stale window merges its change instead of overwriting newer work',
    JSON.stringify(merged.files) === '["a.js","main.js"]' && merged.versions === 1 && merged.rating === 1,
    JSON.stringify(merged),
  );
  await page.evaluate(() => window.__e2e.gw.remove('w1'));
  const late = await other.evaluate(async () => {
    try {
      await window.__e2e.gw.setMeta('w1', { title: 'late' });
    } catch {
      // already dropped
    }
    await window.__e2e.gw.flush();
    return { removed: window.__e2e.removed, cached: Boolean(window.__e2e.gw.get('w1')) };
  });
  const stored = await page.evaluate(async () => {
    const p = await window.__e2e.storage.getProject('w1');
    window.__e2e.storage.close();
    await window.__e2e.deleteDatabase('codevid-e2e-windows');
    return p ?? null;
  });
  await other.evaluate(() => window.__e2e.storage.close());
  check('a project deleted in one window is not re-created by another', stored === null && !late.cached && late.removed.includes('w1'), JSON.stringify(late));
  check('no page errors during storage checks', errors.length === 0, errors.join(' | '));
  await context.close();
  await stopServer();
}

// ── 2. Production build: service worker, manifest, offline ─────────────────────────────────
async function pwaChecks(browser) {
  const first = build();
  await startServer(['preview', '--outDir', DIST], 'vite preview');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED/.test(m.text())) problems.push(`console: ${m.text()}`);
  });

  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 });
  const head = await page.evaluate(() => ({
    afterTitle: document.querySelector('title')?.nextElementSibling?.getAttribute('name'),
    search: document.querySelector('meta[name="claude:search"]')?.getAttribute('content') ?? '',
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '',
    inlineScripts: [...document.scripts].filter((s) => !s.src).length,
  }));
  check('claude:search meta right after <title>', head.afterTitle === 'claude:search' && head.search.length > 40, head.search);
  check('CSP kept, no inline scripts', head.csp.includes("script-src 'self' 'wasm-unsafe-eval'") && head.inlineScripts === 0);

  const sw = await page.evaluate(async () => {
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, j) => setTimeout(() => j(new Error('no service worker after 20 s')), 20_000))]);
    return { scope: reg.scope, script: reg.active?.scriptURL };
  });
  check('service worker registers and activates', sw.script === `${BASE}/sw.js` && sw.scope === `${BASE}/`, JSON.stringify(sw));

  await page.reload();
  await page.waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 });
  const cacheState = await page.evaluate(async () => {
    const keys = await caches.keys();
    const own = keys.filter((k) => k.startsWith('codevid-precache:'));
    const cache = own[0] ? await caches.open(own[0]) : null;
    const requests = cache ? await cache.keys() : [];
    const allUrls = [];
    for (const k of keys) for (const r of await (await caches.open(k)).keys()) allUrls.push(r.url);
    return {
      controlled: Boolean(navigator.serviceWorker.controller),
      keys,
      count: requests.length,
      foreign: allUrls.filter((u) => new URL(u).origin !== location.origin),
    };
  });
  check('page is controlled by the worker after reload', cacheState.controlled);
  check(
    'precache holds every build + public file',
    cacheState.keys.length === 1 && cacheState.keys[0] === `codevid-precache:/:${first.buildId}` && cacheState.count === first.precache.length,
    `${cacheState.count}/${first.precache.length} in ${cacheState.keys.join(', ')}`,
  );
  check('nothing cross-origin is cached', cacheState.foreign.length === 0, cacheState.foreign.join(', '));
  const files = first.precache.map(([f]) => f);
  check(
    'precache includes shell, preview, runtime, icons, manifest, fonts',
    ['index.html', 'preview.html', 'runtime/codevid.js', 'icons/icon-192.png', 'manifest.webmanifest'].every((f) => files.includes(f)) && files.some((f) => f.endsWith('.woff2')),
  );

  // Manifest as Chromium parses it, plus every icon it references.
  const cdp = await context.newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  const parsedErrors = manifest.errors ?? [];
  check('manifest parses without errors', manifest.url === `${BASE}/manifest.webmanifest` && parsedErrors.length === 0, JSON.stringify(parsedErrors));
  const json = JSON.parse(manifest.data);
  check(
    'manifest fields',
    json.name === 'CodeVid Studio' && json.short_name === 'CodeVid' && json.id && json.start_url === './' && json.scope === './' && json.display === 'standalone' && json.orientation === 'any' && json.background_color === '#0b0c10' && json.theme_color === '#0b0c10' && json.categories?.length > 0,
  );
  const shortcutUrls = (json.shortcuts ?? []).map((s) => s.url);
  check('manifest shortcuts: New video / New game', shortcutUrls.includes('./?new=video') && shortcutUrls.includes('./?new=game'), shortcutUrls.join(', '));
  const iconSpecs = [...json.icons, ...(json.shortcuts ?? []).flatMap((s) => s.icons ?? [])];
  const iconResults = [];
  for (const icon of iconSpecs) {
    const res = await fetch(new URL(icon.src, `${BASE}/`));
    const bytes = new Uint8Array(await res.arrayBuffer());
    let ok = res.ok;
    if (icon.type === 'image/png') {
      const view = new DataView(bytes.buffer);
      const [w, h] = [view.getUint32(16), view.getUint32(20)];
      ok = ok && `${w}x${h}` === icon.sizes;
    } else {
      ok = ok && new TextDecoder().decode(bytes).includes('<svg');
    }
    iconResults.push(`${icon.src}:${ok ? 'ok' : 'BAD'}`);
  }
  check('every manifest icon exists with its declared size', iconResults.every((r) => r.endsWith(':ok')) && json.icons.some((i) => i.purpose === 'maskable'), iconResults.join(' '));
  try {
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    check('Chromium reports the app installable', installabilityErrors.length === 0, JSON.stringify(installabilityErrors));
  } catch (e) {
    check('Chromium reports the app installable', false, `CDP: ${e.message}`);
  }

  // The app's own IndexedDB survives reloads.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('codevid');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ at: 'e2e' }, 'e2e-marker');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 });
  const db = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('codevid');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const stores = [...db.objectStoreNames];
    const marker = await new Promise((resolve) => {
      const req = db.transaction('kv').objectStore('kv').get('e2e-marker');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    const version = db.version;
    db.close();
    return { stores, marker, version };
  });
  check(
    'app IndexedDB (v1, all stores) survives reloads',
    db.version === 1 && db.marker?.at === 'e2e' && ['blobs', 'kv', 'projects', 'runs', 'settings', 'shortcuts', 'summaries'].every((s) => db.stores.includes(s)),
    JSON.stringify(db),
  );
  await page.screenshot({ path: path.join(OUT, 'online.png') });

  // Offline with network emulation.
  await context.setOffline(true);
  await page.reload();
  const offlineEmulated = await page
    .waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  check('shell loads offline (network emulation)', offlineEmulated);
  await page.goto(`${BASE}/#/settings`);
  const deepLinkOffline = await page
    .waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  check('hash deep link loads offline', deepLinkOffline);
  await context.setOffline(false);

  // Offline for real: the server is gone.
  await stopServer();
  await page.goto(`${BASE}/`);
  const serverDown = await page
    .waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  check('shell loads with the server stopped', serverDown);
  await page.screenshot({ path: path.join(OUT, 'offline.png') });
  // Informational: can a sandboxed preview frame load offline? (Its navigation must go through the worker.)
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.id = 'e2e-preview';
    f.setAttribute('sandbox', 'allow-scripts');
    f.src = './preview.html';
    f.style.cssText = 'position:fixed;width:10px;height:10px;opacity:0';
    document.body.append(f);
  });
  await page.waitForTimeout(1500);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  const frameTitle = frame ? await frame.title().catch(() => '') : '';
  // Chromium does not route navigations of sandboxed frames without allow-same-origin through the
  // worker, so an iframe pointing at ./preview.html cannot load offline (the preview module can use
  // a blob:/srcdoc document built from the precached preview.html instead).
  console.log(`INFO  sandboxed iframe src=./preview.html with the server down: ${frame?.url() ?? 'none'} ${JSON.stringify(frameTitle)}`);
  const previewViaWorker = await page.evaluate(async () => {
    const res = await fetch('./preview.html');
    return res.ok && (await res.text()).includes('CodeVid preview');
  });
  check('preview.html is available offline to the app (for blob:/srcdoc frames)', previewViaWorker);

  // Update flow, as a user sees it: finish onboarding (so the shell with its update banner shows),
  // deploy a new build, the waiting worker turns on the banner, "Reload" activates it (pwa.ts:
  // SKIP_WAITING → controllerchange → reload) and the old cache is deleted.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('codevid');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put({ onboarded: true }, 'settings');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  const second = build();
  await startServer(['preview', '--outDir', DIST], 'vite preview');
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 });
  const waiting = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
    const deadline = Date.now() + 20_000;
    while (!reg.waiting && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    return { waiting: Boolean(reg.waiting), active: reg.active?.scriptURL };
  });
  check('a new build installs as a waiting worker', waiting.waiting, JSON.stringify(waiting));
  const reloadButton = page.getByRole('button', { name: 'Reload', exact: true });
  const bannerShown = await reloadButton
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('the shell shows the update banner (updateReady)', bannerShown);
  await page.screenshot({ path: path.join(OUT, 'update-ready.png') });
  if (bannerShown) {
    const reloaded = page.waitForEvent('load', { timeout: 15_000 }).then(
      () => true,
      () => false,
    );
    await reloadButton.click();
    check('"Reload" activates the update and reloads the page', await reloaded);
    await page.waitForFunction(() => document.getElementById('app')?.childElementCount > 0, null, { timeout: 15_000 });
  } else {
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((reg) => reg.waiting?.postMessage({ type: 'SKIP_WAITING' })));
  }
  const after = await page.evaluate(async () => {
    const deadline = Date.now() + 15_000;
    let keys = await caches.keys();
    // The activate handler deletes old caches before the worker reaches "activated".
    while (Date.now() < deadline) {
      const reg = await navigator.serviceWorker.getRegistration();
      keys = await caches.keys();
      if (!reg.waiting && reg.active?.state === 'activated' && keys.length === 1) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const controller = navigator.serviceWorker.controller;
    const buildId = controller
      ? await new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (e) => resolve(e.data?.buildId ?? null);
          controller.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
          setTimeout(() => resolve(null), 3000);
        })
      : null;
    return { keys, buildId };
  });
  check(
    'the new version controls the page and the old cache is gone',
    after.buildId === second.buildId && second.buildId !== first.buildId && after.keys.length === 1 && after.keys[0] === `codevid-precache:/:${second.buildId}`,
    `${after.buildId}; ${after.keys.join(', ')}`,
  );
  check('no page errors or console errors', problems.length === 0, problems.slice(0, 5).join(' | '));
  await context.close();
  await stopServer();
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(path.join(root, 'public', 'runtime', 'codevid.js'))) console.warn('WARN  public/runtime is missing; run `npm run build:runtime` first.');
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  try {
    await storageChecks(browser);
    await pwaChecks(browser);
  } finally {
    await browser.close();
    await stopServer();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${OUT}`);
  if (failed.length) process.exitCode = 1;
}

process.on('SIGINT', () => {
  void stopServer().finally(() => process.exit(130));
});

main().catch(async (error) => {
  console.error(error instanceof Error ? error.stack : error);
  await stopServer();
  process.exitCode = 1;
});
