#!/usr/bin/env node
/**
 * Runtime test harness — runs a project through the REAL preview path (sandboxed iframe +
 * public/preview.html + bridge protocol) in headless Chromium, without the app.
 *
 *   node runtime/dev/harness.mjs <file.js> [more.js …] [options]
 *
 * Options
 *   --mode=headless|interactive|record   default headless
 *   --3d                 inline codevid-3d.js        --export   inline codevid-export.js (auto in record mode)
 *   --aspect=16:9        --seed=1         --duration=6 (headless simulate seconds / record length)
 *   --captures=0.5,2,4   headless capture times       --height=360 (capture/record height)
 *   --method=smooth|realtime  (record)    --fps=30
 *   --seconds=3          interactive: real seconds to play before capturing
 *   --asset=name=path    add a project asset (repeatable)
 *   --css=file.css       --html=body.html   --lib=name=file.js (CV.lib shortcut, repeatable)
 *   --viewport=640x360   --out=DIR (default: scratch dir under /tmp)  --timeout=60000
 *   --runtime-dir=DIR    read bundles from DIR instead of public/runtime (pair with build.mjs --outdir)
 *   --start-at=S         boot.startAt: fast-forward to S seconds before the first frame (seek-by-reload)
 *   --paused             boot.paused: start paused (interactive)
 *   --controls=LIST      interactive: host:control messages at real seconds after cv:started,
 *                        e.g. --controls=pause@1,seek:4@1.5,play@2,rate:0.5@2.5,debug@0.5
 *   --resize=LIST        interactive: resize the preview iframe at real seconds after cv:started
 *                        (phone rotation / split view), e.g. --resize=360x640@1,640x360@2.5
 *   --offline            block every request outside the harness origin (Google Fonts, CDNs) to
 *                        check offline fallbacks; the report lists fontsFailed
 *   --no-audio           record: boot.record.includeAudio = false
 *   --no-export          record without codevid-export.js (tests the realtime fallback when the
 *                        export add-on is missing or fails to load)
 *   --container=auto|mp4|webm   record container (default auto)
 *   --verbose            print every frame message
 * Exit code 1 when the piece reports errors or fails to start.
 *
 * Writes DIR/report.json, DIR/frame-<t>.jpg (headless/interactive) or DIR/recording.<ext> (record).
 *
 * runtime/examples/<module>-*.js exercise one module each; runtime/examples/readme/*.js are the ten
 * projects printed in runtime/docs/README.md (keep both copies identical). 3D ones need --3d and a
 * longer --timeout; 02 needs --aspect=9:16; 04 needs its four --asset files.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const files = argv.filter((a) => !a.startsWith('--'));
const opt = (name, def) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return def;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
};
const many = (name) => argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));

if (!files.length) {
  console.error('usage: node runtime/dev/harness.mjs <file.js> [options]  (see header)');
  process.exit(2);
}

const mode = opt('mode', 'headless');
const aspect = opt('aspect', '16:9');
const out = path.resolve(opt('out', path.join(os.tmpdir(), 'cv-harness', path.basename(files[0], '.js'))));
mkdirSync(out, { recursive: true });
const timeout = Number(opt('timeout', 60000));
const verbose = !!opt('verbose', false);
const [vw, vh] = String(opt('viewport', aspect === '9:16' ? '360x640' : aspect === '1:1' ? '480x480' : '640x360'))
  .split('x')
  .map(Number);

const runtimeDir = path.resolve(String(opt('runtime-dir', path.join(root, 'public', 'runtime'))));
const readRuntime = (name) => {
  const p = path.join(runtimeDir, name);
  if (!existsSync(p)) throw new Error(`${p} missing — run: node runtime/build.mjs --dev`);
  return readFileSync(p, 'utf8');
};
const esc = (js) => js.replace(/<\/(script)/gi, '<\\/$1');
const mimeOf = (f) => {
  const ext = path.extname(f).toLowerCase().slice(1);
  return (
    {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
      mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
      json: 'application/json', txt: 'text/plain', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
    }[ext] || 'application/octet-stream'
  );
};
const kindOf = (mime) => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'other');

// ── assemble the document exactly like the app's preview host does ──
const use3d = !!opt('3d', false) || files.some((f) => /CV\.three|THREE\./.test(readFileSync(f, 'utf8')));
const useExport = (!!opt('export', false) || mode === 'record') && !opt('no-export', false);
const libs = many('lib').map((s) => {
  const [name, file] = s.split('=');
  return { name, code: readFileSync(file, 'utf8') };
});
const css = opt('css', '') ? readFileSync(opt('css'), 'utf8') : '';
const bodyHtml = opt('html', '') ? readFileSync(opt('html'), 'utf8') : '';
const doc = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">',
  '<title>harness</title>',
  '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none}</style>',
  `<script>${esc(readRuntime('codevid.js'))}\n//# sourceURL=codevid.js</script>`,
  use3d ? `<script>${esc(readRuntime('codevid-3d.js'))}\n//# sourceURL=codevid-3d.js</script>` : '',
  useExport ? `<script>${esc(readRuntime('codevid-export.js'))}\n//# sourceURL=codevid-export.js</script>` : '',
  ...libs.map(
    (l) =>
      `<script>try{CV.lib.define(${JSON.stringify(l.name)},(function(){${esc(l.code)}\n})());}catch(e){console.error('[lib ${l.name}]',e);}\n//# sourceURL=lib/${l.name}.js</script>`,
  ),
  css ? `<style>${css}</style>` : '',
  '</head><body>',
  bodyHtml,
  ...files.map((f) => `<script>${esc(readFileSync(f, 'utf8'))}\n//# sourceURL=${path.basename(f)}</script>`),
  '</body></html>',
].join('\n');

const assets = many('asset').map((s) => {
  const [name, file] = s.split('=');
  const buf = readFileSync(file);
  const mime = mimeOf(file);
  return { name, mime, kind: kindOf(mime), size: buf.length, b64: buf.toString('base64') };
});

const boot = {
  v: 1,
  channel: 'h' + Math.random().toString(36).slice(2),
  mode,
  aspect,
  seed: Number(opt('seed', 1)),
  muted: mode !== 'record',
  volume: 1,
  autoplay: true,
  durationHint: opt('duration', undefined) !== undefined ? Number(opt('duration')) : undefined,
  title: 'harness',
  assets: [],
  epoch: Date.now(),
  device: { touch: false, reducedMotion: false, pixelRatio: 1 },
  debug: !!opt('debug', false),
};
if (opt('start-at', undefined) !== undefined) boot.startAt = Number(opt('start-at'));
if (opt('paused', false)) boot.paused = true;
const controls = String(opt('controls', ''))
  .split(',')
  .filter(Boolean)
  .map((c) => {
    const [what, at] = c.split('@');
    const [action, value] = what.split(':');
    return { action, value: value === undefined ? undefined : Number(value), at: Number(at || 0) };
  })
  .sort((a, b) => a.at - b.at);
const resizes = String(opt('resize', ''))
  .split(',')
  .filter(Boolean)
  .map((r) => {
    const [size, at] = r.split('@');
    const [w, h] = size.split('x').map(Number);
    return { w, h, at: Number(at || 0) };
  })
  .filter((r) => r.w > 0 && r.h > 0)
  .sort((a, b) => a.at - b.at);
if (mode === 'headless') {
  boot.headless = {
    duration: opt('duration', undefined) !== undefined ? Number(opt('duration')) : undefined,
    captureTimes: opt('captures', '') ? String(opt('captures')).split(',').map(Number) : undefined,
    captureHeight: Number(opt('height', 360)),
    timeoutMs: Math.max(5000, timeout - 5000),
  };
}
if (mode === 'record') {
  boot.record = {
    method: opt('method', 'smooth'),
    fps: Number(opt('fps', 30)),
    height: Number(opt('height', 720)),
    duration: opt('duration', undefined) !== undefined ? Number(opt('duration')) : undefined,
    includeAudio: !opt('no-audio', false),
    container: opt('container', 'auto'),
  };
}

const hostHtml = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#111}
iframe{border:0;width:${vw}px;height:${vh}px;display:block}</style></head><body><script>
window.__msgs = []; window.__done = null;
window.__start = function (doc, boot, assets) {
  boot.assets = assets.map(function (a) {
    var bin = atob(a.b64), u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return { name: a.name, mime: a.mime, kind: a.kind, size: a.size, buffer: u8.buffer };
  });
  window.__boot = boot;
  var f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');
  f.setAttribute('allow', 'autoplay; fullscreen; gamepad');
  window.addEventListener('message', function (ev) {
    if (ev.source !== f.contentWindow) return;
    var m = ev.data || {};
    if (m.type === 'cv:boot-ready') { f.contentWindow.postMessage({ type: 'host:load', html: doc, boot: boot }, '*'); return; }
    if (m.channel !== boot.channel) return;
    window.__msgs.push(m);
  });
  f.src = '/preview.html';
  document.body.appendChild(f);
  window.__frame = f;
};
window.__send = function (m) { m.channel = window.__boot.channel; window.__frame.contentWindow.postMessage(m, '*'); };
window.__resize = function (w, h) { window.__frame.style.width = w + 'px'; window.__frame.style.height = h + 'px'; };
window.__b64 = async function (blob) {
  var buf = new Uint8Array(await blob.arrayBuffer()), s = '';
  for (var i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
};
</script></body></html>`;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: vw + 20, height: vh + 20 } });
const consoleLines = [];
page.on('console', (m) => {
  const line = `[${m.type()}] ${m.text()}`;
  consoleLines.push(line);
  if (verbose) console.log('  console', line);
});
page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
if (opt('offline', false)) {
  // Everything outside the harness origin fails like it would without a network.
  await page.route((url) => !String(url).startsWith('https://cv.test/'), (route) => route.abort('internetdisconnected'));
}
await page.route('https://cv.test/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/__host.html') return route.fulfill({ body: hostHtml, contentType: 'text/html' });
  const file = path.join(root, 'public', decodeURIComponent(url.pathname));
  if (!file.startsWith(path.join(root, 'public')) || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({ body: readFileSync(file), contentType: mimeOf(file).replace('application/octet-stream', 'text/html') });
});
await page.goto('https://cv.test/__host.html');
const t0 = Date.now();
await page.evaluate(([d, b, a]) => window.__start(d, b, a), [doc, boot, assets]);

const waitFor = async (types, ms) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const found = await page.evaluate((ts) => window.__msgs.find((m) => ts.includes(m.type)) || null, types);
    if (found) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const report = { mode, file: files.map((f) => path.relative(root, f)), out, ok: true, realMs: 0 };
let exitCode = 0;
try {
  if (mode === 'headless') {
    const got = await waitFor(['cv:headless-result'], timeout);
    if (!got) throw new Error('timeout waiting for cv:headless-result');
    const res = await page.evaluate(async () => {
      const m = window.__msgs.find((x) => x.type === 'cv:headless-result');
      const frames = [];
      for (const f of m.report.frames) frames.push({ t: f.t, width: f.width, height: f.height, type: f.blob.type, b64: await window.__b64(f.blob) });
      return { report: { ...m.report, frames: [] }, frames };
    });
    Object.assign(report, res.report);
    report.frames = res.frames.map((f) => {
      const file = path.join(out, `frame-${f.t.toFixed(2)}.${f.type.includes('png') ? 'png' : f.type.includes('webp') ? 'webp' : 'jpg'}`);
      writeFileSync(file, Buffer.from(f.b64, 'base64'));
      return { t: f.t, width: f.width, height: f.height, file };
    });
    if (!res.report.ok) exitCode = 1;
  } else if (mode === 'interactive') {
    const started = await waitFor(['cv:started'], timeout);
    if (!started) throw new Error('timeout waiting for cv:started');
    const tStart = Date.now();
    const events = [
      ...controls.map((c) => ({ at: c.at, run: () => page.evaluate((m) => window.__send(m), { type: 'host:control', action: c.action, ...(c.value === undefined ? {} : { value: c.value }) }) })),
      ...resizes.map((r) => ({
        at: r.at,
        run: async () => {
          const vp = page.viewportSize();
          if (vp && (vp.width < r.w + 20 || vp.height < r.h + 20)) await page.setViewportSize({ width: Math.max(vp.width, r.w + 20), height: Math.max(vp.height, r.h + 20) });
          await page.evaluate(([w, h]) => window.__resize(w, h), [r.w, r.h]);
        },
      })),
    ].sort((a, b) => a.at - b.at);
    for (const ev of events) {
      const wait = tStart + ev.at * 1000 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await ev.run();
    }
    const rest = tStart + Number(opt('seconds', 3)) * 1000 - Date.now();
    if (rest > 0) await new Promise((r) => setTimeout(r, rest));
    await page.evaluate(() => window.__send({ type: 'host:capture', id: 'c1', height: 360 }));
    await waitFor(['cv:capture-result'], 10000);
    const cap = await page.evaluate(async () => {
      const m = window.__msgs.find((x) => x.type === 'cv:capture-result');
      return m && m.frame ? { t: m.frame.t, b64: await window.__b64(m.frame.blob) } : { error: m ? m.error : 'no capture' };
    });
    if (cap.b64) writeFileSync(path.join(out, 'interactive.jpg'), Buffer.from(cap.b64, 'base64'));
    report.capture = cap.b64 ? path.join(out, 'interactive.jpg') : cap.error;
    await page.screenshot({ path: path.join(out, 'page.png') });
  } else if (mode === 'record') {
    const got = await waitFor(['cv:record-result', 'cv:record-error'], timeout);
    if (!got) throw new Error('timeout waiting for cv:record-result');
    const res = await page.evaluate(async () => {
      const m = window.__msgs.find((x) => x.type === 'cv:record-result' || x.type === 'cv:record-error');
      if (m.type === 'cv:record-error') return { error: m.message };
      return { mime: m.mime, duration: m.duration, width: m.width, height: m.height, fps: m.fps, method: m.method, b64: await window.__b64(m.blob) };
    });
    if (res.error) throw new Error('record error: ' + res.error);
    const file = path.join(out, `recording.${res.mime.includes('mp4') ? 'mp4' : 'webm'}`);
    writeFileSync(file, Buffer.from(res.b64, 'base64'));
    Object.assign(report, { recording: file, mime: res.mime, duration: res.duration, width: res.width, height: res.height, fps: res.fps, bytes: res.b64.length * 0.75 });
  }
} catch (e) {
  report.ok = false;
  report.failure = String(e && e.message ? e.message : e);
  exitCode = 1;
}
report.realMs = Date.now() - t0;
const msgs = await page.evaluate(() => window.__msgs.filter((m) => m.type !== 'cv:headless-result' && m.type !== 'cv:record-result' && m.type !== 'cv:capture-result').map((m) => JSON.parse(JSON.stringify(m))));
report.messages = msgs.filter((m) => m.type !== 'cv:time').slice(0, 200);
report.lastTime = msgs.filter((m) => m.type === 'cv:time').slice(-1)[0];
const errs = msgs.filter((m) => m.type === 'cv:error');
if (errs.length) exitCode = 1;
report.console = consoleLines.slice(-200);
writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
await browser.close();

const summary = {
  ok: exitCode === 0,
  mode,
  realMs: report.realMs,
  failure: report.failure,
  errors: (report.errors || errs.map((m) => m.error)).map((e) => `${e.kind}: ${e.message}${e.source ? ` (${e.source}:${e.line})` : ''}`),
  frames: report.frames ? report.frames.map((f) => f.file) : undefined,
  recording: report.recording,
  lastTime: mode === 'interactive' && report.lastTime ? { time: report.lastTime.time, playing: report.lastTime.playing, fps: report.lastTime.fps, frame: report.lastTime.frame } : undefined,
  stats: report.stats,
  info: report.info,
  report: path.join(out, 'report.json'),
};
console.log(JSON.stringify(summary, null, 2));
process.exit(exitCode);
