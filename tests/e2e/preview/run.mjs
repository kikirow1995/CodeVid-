#!/usr/bin/env node
/**
 * Preview e2e suite: real Chromium (Playwright), real public/preview.html, the real runtime and
 * the real src/preview host code.
 *
 *   node tests/e2e/preview/run.mjs [--skip-build]
 *
 * 1. Builds a runtime snapshot (node runtime/build.mjs --dev --outdir=/tmp/cv-app-preview/runtime-real);
 *    if that fails, the tiny fake runtime (fake-runtime.js) stands in and runtime-dependent checks are skipped.
 * 2. Bundles page.ts (createPreviewService + scenarios) with esbuild.
 * 3. Serves on http://localhost:5184:  /            test page (with the app's CSP)
 *                                      /preview.html, /runtime/*        real runtime
 *                                      /fake/…      fake runtime (hang, encoder failure)
 *                                      /silent/…    a preview.html that never answers
 *                                      /missing/…   an install without runtime bundles (404)
 * 4. Drives the scenarios at 390×844 and writes captures, screenshots and videos to
 *    /tmp/cv-app-preview/e2e/ (look at them!). Exits non-zero when a check fails.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const SCRATCH = '/tmp/cv-app-preview';
const OUT = path.join(SCRATCH, 'e2e');
const RUNTIME_DIR = path.join(SCRATCH, 'runtime-real');
const PORT = 5184;
const ORIGIN = `http://localhost:${PORT}`;
const args = process.argv.slice(2);

const requireTools = createRequire('/opt/node-tools/node_modules/');
const { chromium } = requireTools('playwright');

// ───────────────────────────── checks ─────────────────────────────

const results = [];
let currentStep = 'start';
function check(name, ok, detail) {
  currentStep = `after "${name}"`;
  results.push({ name, ok: !!ok, detail });
  const d = detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 500)}`;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d}`);
}
function skip(name, why) {
  results.push({ name, ok: true, skipped: why });
  console.log(`SKIP  ${name} — ${why}`);
}
function near(a, b, tol) {
  return typeof a === 'number' && Math.abs(a - b) <= tol;
}

function saveDataUrl(name, dataUrl) {
  const b64 = String(dataUrl).slice(String(dataUrl).indexOf(',') + 1);
  const file = path.join(OUT, name);
  writeFileSync(file, Buffer.from(b64, 'base64'));
  return file;
}

// ───────────────────────────── build ─────────────────────────────

mkdirSync(OUT, { recursive: true });
for (const f of ['shots', 'videos']) {
  rmSync(path.join(OUT, f), { recursive: true, force: true });
  mkdirSync(path.join(OUT, f), { recursive: true });
}

let realRuntime = true;
if (!(args.includes('--skip-build') && existsSync(path.join(RUNTIME_DIR, 'codevid.js')))) {
  console.log('Building the runtime snapshot…');
  const r = spawnSync(process.execPath, ['runtime/build.mjs', '--dev', `--outdir=${RUNTIME_DIR}`], { cwd: root, stdio: 'inherit', timeout: 300000 });
  if (r.status !== 0) {
    realRuntime = false;
    console.warn('The runtime build failed: the fake runtime stands in, and checks that need the real one are skipped.');
  }
}
const fakeRuntime = readFileSync(path.join(here, 'fake-runtime.js'), 'utf8');
const previewHtml = readFileSync(path.join(root, 'public', 'preview.html'), 'utf8');

console.log('Bundling the test page…');
await build({
  entryPoints: [path.join(here, 'page.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: path.join(OUT, 'page.js'),
  sourcemap: 'inline',
  logLevel: 'warning',
});

// The app's CSP (index.html): the host code must work without eval and with frame-src 'self'.
const APP_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: data: blob:; frame-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'self'; form-action 'none'; object-src 'none'";
const TEST_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>preview e2e</title><style>body{margin:0;background:#111;color:#eee;font:14px system-ui}</style></head>
<body><script type="module" src="/page.js"></script></body></html>`;

function runtimeFile(dir, name) {
  if (dir === 'fake') return name === 'codevid.js' ? fakeRuntime : `/* fake ${name} */`;
  if (dir === 'missing') return null;
  if (!realRuntime) return name === 'codevid.js' ? fakeRuntime : `/* fake ${name} */`;
  const file = path.join(RUNTIME_DIR, name);
  return existsSync(file) ? readFileSync(file) : null;
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', ORIGIN);
  const send = (status, type, body, headers = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
    res.end(body);
  };
  const p = url.pathname;
  if (p === '/' || p === '/index.html') return send(200, 'text/html; charset=utf-8', TEST_PAGE, { 'content-security-policy': APP_CSP });
  if (p === '/page.js') return send(200, 'text/javascript; charset=utf-8', readFileSync(path.join(OUT, 'page.js')));
  const m = /^\/(?:(fake|silent|missing)\/)?(preview\.html|runtime\/(codevid(?:-3d|-export)?\.js))$/.exec(p);
  if (m) {
    const [, dir = 'real', page, bundle] = m;
    if (page === 'preview.html') {
      if (dir === 'silent') return send(200, 'text/html; charset=utf-8', '<!doctype html><title>silent</title><p>never answers</p>');
      return send(200, 'text/html; charset=utf-8', previewHtml);
    }
    const body = runtimeFile(dir, bundle);
    if (body === null) return send(404, 'text/plain', 'not found');
    return send(200, 'text/javascript; charset=utf-8', body);
  }
  send(404, 'text/plain', 'not found');
});

await new Promise((resolve, reject) => {
  server.once('error', (err) =>
    reject(err.code === 'EADDRINUSE' ? new Error(`Port ${PORT} is in use: stop the other server first.`) : err),
  );
  server.listen(PORT, 'localhost', resolve);
});
console.log(`Serving on ${ORIGIN}`);

// ───────────────────────────── scenarios ─────────────────────────────

let historyAtStart = 0;
const browser = await chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] });
const hostErrors = [];
const frameErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  // Sandboxed frames may share the page's process, so their uncaught errors surface here too.
  page.on('pageerror', (err) =>
    (/\/preview\.html/.test(err.stack ?? '') ? frameErrors : hostErrors).push(`pageerror: ${err.message} @ ${(err.stack ?? '').split('\n').slice(1, 4).join(' | ')} (during: ${currentStep})`),
  );
  page.on('console', (msg) => {
    if (msg.type() === 'error' && msg.location()?.url?.startsWith(`${ORIGIN}/page.js`)) hostErrors.push(`console: ${msg.text()}`);
  });
  page.setDefaultTimeout(60000);
  await page.goto(`${ORIGIN}/`);
  await poll(page, () => window.cvReady === true, 'the test page');
  historyAtStart = await page.evaluate(() => window.cvTest.historyLength());

  await playerScenario(page);
  if (realRuntime) {
    await headlessScenario(page);
    await recordScenario(page);
    await standaloneScenario(context, page);
  } else {
    skip('headless, record and standalone scenarios', 'no real runtime build');
  }
  await failureScenario(page);
  check('host page: no uncaught errors or unhandled rejections', hostErrors.length === 0, hostErrors);
  if (frameErrors.length) console.log(`(errors inside preview frames, expected from the broken test pieces: ${JSON.stringify(frameErrors)})`);
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}

const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.skipped);
console.log(`\n${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped. Artifacts: ${OUT}`);
process.exit(failed.length ? 1 : 0);

// ───────────────────────────── helpers ─────────────────────────────

/** Poll from Node with page.evaluate: simple, and independent of the test page's strict CSP. */
async function poll(page, fn, what, arg, timeoutMs = 30000) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(fn, arg);
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
function state(page) {
  return page.evaluate(() => window.cvTest.state());
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function playerScenario(page) {
  console.log('\n— interactive player');
  await page.evaluate(() => window.cvTest.mount(300));
  await poll(page, () => window.cvTest.state()?.status === 'running' && window.cvTest.state().time > 1, 'the piece to run');
  const frames = await page.evaluate(() => window.cvTest.frames());
  check('one frame, sandboxed without allow-same-origin', frames.length === 1 && frames[0].sandbox === 'allow-scripts allow-pointer-lock', frames);
  check('frame allow list and title', frames[0]?.allow === 'autoplay; fullscreen; gamepad; accelerometer; gyroscope' && frames[0]?.title === 'Clock – preview', frames[0]);
  const rect = await page.evaluate(() => window.cvTest.stageRect());
  check('16:9 stage letterboxed in a 390×300 box', rect && near(rect.width, 390, 1) && near(rect.height, 219, 1.5) && near(rect.y, 40, 1.5), rect);

  await sleep(1200);
  const rate = await page.evaluate(() => window.cvTest.notificationRate(1000));
  check('state notifications throttled (≤ 16 per second while playing)', rate <= 16, { perSecond: rate });

  let s = await state(page);
  check('runtime info and duration reach PreviewState', s.info?.duration === 6 && s.duration === 6 && s.errors.length === 0, s);
  const cap1 = await page.evaluate(() => window.cvTest.capture(360));
  saveDataUrl('shots/player-capture-playing.png', cap1.data);
  check('capture() returns a 640×360 PNG of the playing piece', cap1.width === 640 && cap1.height === 360 && cap1.t > 1, { t: cap1.t, w: cap1.width, h: cap1.height });
  await page.screenshot({ path: path.join(OUT, 'shots/player-page.png') });

  // Forward seek: same frame, same load.
  s = await state(page);
  const loads = s.loadCount;
  const target = Math.min(5, s.time + 2);
  await page.evaluate((t) => window.cvTest.seek(t), target);
  await sleep(400);
  s = await state(page);
  const f2 = await page.evaluate(() => window.cvTest.frames());
  check('seek forward fast-forwards in place (no reload)', s.loadCount === loads && f2.length === 1 && s.time >= target - 0.05, { loadCount: s.loadCount, time: s.time, target });
  const cap2 = await page.evaluate(() => window.cvTest.capture(360));
  saveDataUrl('shots/player-capture-after-forward-seek.png', cap2.data);

  // Backward seek while paused: a fresh frame replays deterministically to t = 1.
  await page.evaluate(() => window.cvTest.pause());
  await page.evaluate(() => window.cvTest.seek(1));
  s = await state(page);
  check('seek backward reloads (loading, loadCount + 1)', s.loadCount === loads + 1 && s.status === 'loading', s);
  await poll(page, (n) => window.cvTest.state().status === 'running' && window.cvTest.state().loadCount === n, 'the reloaded piece', loads + 1);
  await sleep(300);
  s = await state(page);
  const f3 = await page.evaluate(() => window.cvTest.frames());
  check('after the reload: one frame, paused at t = 1', f3.length === 1 && f3[0].opacity === '' && !s.playing && near(s.time, 1, 0.05), { frames: f3.length, time: s.time, playing: s.playing });
  const cap3 = await page.evaluate(() => window.cvTest.capture(360));
  saveDataUrl('shots/player-capture-after-backward-seek.png', cap3.data);
  check('capture after the backward seek is at t = 1', near(cap3.t, 1, 0.05), { t: cap3.t });
  const historyNow = await page.evaluate(() => window.cvTest.historyLength());
  check('reloads add no browser history entries', historyNow === historyAtStart, { before: historyAtStart, after: historyNow });

  // Live code update keeps the playhead and pause state.
  await page.evaluate(() => window.cvTest.update('code'));
  await poll(page, (n) => window.cvTest.state().status === 'running' && window.cvTest.state().loadCount === n, 'the updated piece', loads + 2);
  await sleep(300);
  s = await state(page);
  check('update(code change) reloads at the playhead, still paused', near(s.time, 1, 0.05) && !s.playing, { time: s.time, playing: s.playing });
  const cap4 = await page.evaluate(() => window.cvTest.capture(360));
  saveDataUrl('shots/player-capture-after-update.png', cap4.data);

  // Play, then record in the visible frame.
  await page.evaluate(() => window.cvTest.play());
  await sleep(500);
  s = await state(page);
  check('play() resumes', s.playing && s.time > 1, { time: s.time, playing: s.playing });
  const rec = await page.evaluate(() => window.cvTest.recordInPlayer(1.5));
  saveDataUrl('shots/player-record-frame.png', rec.probe.frame);
  check('recordRealtime() in the player returns a playable video', rec.size > 0 && /^video\//.test(rec.mime) && rec.probe.height === 360 && near(rec.probe.duration, 1.5, 0.4), {
    mime: rec.mime,
    size: rec.size,
    probe: { duration: rec.probe.duration, w: rec.probe.width, h: rec.probe.height },
    progress: rec.progress,
  });
  await poll(page, () => window.cvTest.state().status === 'running', 'the player after recording');
  s = await state(page);
  check('after recording: back to the paused player at 0', !s.playing && near(s.time, 0, 0.05), { time: s.time, playing: s.playing });

  await page.evaluate(() => window.cvTest.update('other'));
  await poll(page, () => window.cvTest.state().status === 'running', 'the other project');
  s = await state(page);
  check('update(another project) starts it at 0', s.time < 1 && s.info?.duration === 3, { time: s.time, duration: s.info?.duration });
  const left = await page.evaluate(() => window.cvTest.destroy());
  check('destroy() removes everything it added', left === 0, { left });
}

async function headlessScenario(page) {
  console.log('\n— headless checks');
  const ok = await page.evaluate(() => window.cvTest.headless('clock', { duration: 3, captureTimes: [0.5, 1.5, 2.5] }));
  ok.frames.forEach((f, i) => saveDataUrl(`shots/headless-${i}-t${f.t.toFixed(2)}.${f.data.startsWith('data:image/png') ? 'png' : 'jpg'}`, f.data));
  check('clean piece: ok, 3 frames at the requested times', ok.ok && !ok.timedOut && ok.frames.length === 3 && ok.frames.every((f, i) => near(f.t, [0.5, 1.5, 2.5][i], 0.05)), {
    ok: ok.ok,
    frames: ok.frames.map((f) => [f.t, f.width, f.height]),
    errors: ok.errors,
    stats: ok.stats,
  });
  check('headless frames are 640×360 (captureHeight 360)', ok.frames.every((f) => f.width === 640 && f.height === 360));
  check('hidden frame removed after the check', ok.hiddenFramesLeft === 0);

  const err = await page.evaluate(() => window.cvTest.headless('error', { duration: 2 }));
  const e = err.errors.find((x) => /missingFunction/.test(x.message));
  check('runtime error reported with file and line', !err.ok && e && e.source === 'main.js' && e.line === 5, err.errors);

  const syn = await page.evaluate(() => window.cvTest.headless('syntax', { duration: 1 }));
  check(
    'syntax error reported by acorn with file/line/column; browser duplicate dropped',
    !syn.ok && syn.errors[0]?.source === 'main.js' && syn.errors[0]?.line === 2 && syn.errors[0]?.column === 13 && syn.errors.filter((x) => /SyntaxError/.test(x.message)).length === 1,
    syn.errors,
  );

  const conc = await page.evaluate(() => window.cvTest.concurrency());
  check('three checks at once: at most two hidden frames, all ok', conc.max <= 2 && conc.max >= 1 && conc.ok.every(Boolean) && conc.left === 0, conc);

  const ab = await page.evaluate(() => window.cvTest.abortHeadless());
  check('abort rejects with AbortError and removes the frame', ab.rejected && ab.name === 'AbortError' && ab.left === 0, ab);
}

async function recordScenario(page) {
  console.log('\n— video export');
  for (const method of ['smooth', 'realtime']) {
    const r = await page.evaluate((m) => window.cvTest.record(m, 2), method);
    const ext = r.mime.includes('mp4') ? 'mp4' : 'webm';
    saveDataUrl(`videos/record-${method}.${ext}`, r.data);
    saveDataUrl(`shots/record-${method}-frame.png`, r.probe.frame);
    check(`${method} export: playable ${ext}, 2 s, 640×360`, r.size > 0 && near(r.probe.duration, 2, 0.35) && r.probe.width === 640 && r.probe.height === 360, {
      mime: r.mime,
      size: r.size,
      duration: r.duration,
      probe: { duration: r.probe.duration, w: r.probe.width, h: r.probe.height },
      stages: r.stages,
      realMs: r.realMs,
    });
    check(`${method} export: progress is monotonic`, r.monotonic, r.stages);
  }
  const ab = await page.evaluate(() => window.cvTest.abortRecord());
  check('aborting an export rejects with AbortError and removes the frame', ab.rejected && ab.name === 'AbortError' && ab.left === 0, ab);
}

async function standaloneScenario(context, page) {
  console.log('\n— standalone HTML');
  const out = await page.evaluate(() => window.cvTest.standalone());
  const file = path.join(OUT, 'standalone.html');
  writeFileSync(file, out.html);
  check('standalone export is one text/html file', out.type === 'text/html;charset=utf-8' && out.html.length > 100000, { type: out.type, bytes: out.html.length });
  check('no runtime fetches left in the file (runtime inlined)', !/src=["'][^"']*runtime\/codevid/.test(out.html));

  const sp = await context.newPage();
  const errors = [];
  sp.on('pageerror', (e) => errors.push(e.message));
  await sp.goto(pathToFileURL(file).href);
  await sleep(2000);
  const info = await sp.evaluate(() => ({
    title: document.title,
    boot: window.__CV_BOOT__ && { channel: window.__CV_BOOT__.channel, mode: window.__CV_BOOT__.mode, assets: window.__CV_BOOT__.assets.length, libs: window.__CV_BOOT__.libs },
    cv: typeof window.CV,
    canvases: document.querySelectorAll('canvas').length,
    overlay: !!document.querySelector('button[aria-label="Tap to play with sound"]'),
  }));
  check('standalone file plays on its own (boot, runtime, canvas, title)', info.boot?.channel === 'standalone' && info.boot.mode === 'interactive' && info.boot.assets === 1 && info.cv === 'object' && info.canvases > 0 && info.title === 'Clock & "sound" </title>', info);
  await sp.screenshot({ path: path.join(OUT, 'shots/standalone.png') });
  const audio = await sp.evaluate(() => ({ ctx: window.CV?.audio?.ctx?.state, runtimePill: !!document.querySelector('[aria-label="Tap for sound"]') }));
  console.log(`  (audio context: ${audio.ctx}; runtime pill shown: ${audio.runtimePill})`);
  check('no duplicate sound overlays', !(info.overlay && audio.runtimePill), { ...audio, overlay: info.overlay });
  // Headless Chromium does not lock audio for this file, so play the lock message the bootstrap listens for.
  await sp.evaluate(() => window.postMessage({ type: 'cv:audio-locked', channel: 'standalone', locked: true }, '*'));
  await sleep(200);
  const shown = await sp.evaluate(() => !!document.querySelector('button[aria-label="Tap to play with sound"]'));
  check('cv:audio-locked shows "Tap to play with sound"', shown);
  await sp.screenshot({ path: path.join(OUT, 'shots/standalone-sound-overlay.png') });
  if (shown) {
    await sp.click('button[aria-label="Tap to play with sound"]');
    await sleep(300);
    const after = await sp.evaluate(() => ({ gone: !document.querySelector('button[aria-label="Tap to play with sound"]'), ctx: window.CV?.audio?.ctx?.state }));
    check('tapping the overlay unlocks audio and removes it', after.gone && after.ctx === 'running', after);
  }
  check('standalone page: no uncaught errors', errors.length === 0, errors);
  await sp.close();
}

async function failureScenario(page) {
  console.log('\n— failures');
  const silent = await page.evaluate(() => window.cvTest.failure('silent'));
  const last = (s) => s.state.errors.at(-1)?.message;
  check('a frame that never answers → error state with a helpful message', silent.state.status === 'error' && last(silent) === 'The preview runtime could not load. Check your connection, then tap Reload.', silent.state.errors);
  check('capture() on a failed preview rejects with that message', silent.capture === last(silent), silent.capture);

  const missing = await page.evaluate(() => window.cvTest.failure('missing'));
  check('missing runtime bundle (404) → error naming the file', /runtime\/codevid\.js: HTTP 404\)\. Reload the app/.test(last(missing) ?? ''), last(missing));

  const hang = await page.evaluate(() => window.cvTest.failure('never-starts'));
  check('a piece that never starts → "took too long to start"', /took too long to start/.test(last(hang) ?? ''), last(hang));

  const ht = await page.evaluate(() => window.cvTest.fakeHeadlessTimeout());
  check('headless deadline (timeoutMs + margin) → timedOut report, frame removed', ht.timedOut && !ht.ok && ht.realMs < 6000 && ht.left === 0 && /timed out after 3 s before the piece started/.test(ht.errors.at(-1) ?? ''), ht);

  const fb = await page.evaluate(() => window.cvTest.fakeSmoothFallback());
  check('smooth export failing on the encoder retries in real time and says so', fb.size > 0 && fb.stages.some((s) => /recorded in real time instead/.test(s)), fb);
}
