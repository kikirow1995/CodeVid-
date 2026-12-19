/**
 * Browser side of the preview e2e suite (bundled by run.mjs with esbuild). It uses the real
 * createPreviewService from src/preview with an in-memory asset store and shortcut library, and
 * exposes scenario helpers on window.cvTest that return plain JSON for Playwright.
 */
import { createPreviewService, type PreviewServiceDeps } from '../../../src/preview/index';
import type { AssetStore, HeadlessRunOptions, PreviewController, PreviewProject, PreviewState } from '../../../src/services';
import type { AssetMeta, ProjectFile } from '../../../src/types';

type Files = Record<string, ProjectFile>;

const ORIGIN = location.origin;
const blobs = new Map<string, Blob>();

const store: AssetStore = {
  getBlob: async (p, id) => blobs.get(`${p}/${id}`),
  putBlob: async (p, id, b) => void blobs.set(`${p}/${id}`, b),
  deleteBlob: async (p, id) => void blobs.delete(`${p}/${id}`),
};

/** CV.lib shortcuts the pieces use (the real service would read them from IndexedDB). */
const LIB: Record<string, string> = {
  wave: 'function (t) { return Math.sin(t * Math.PI); }',
};
const shortcuts = {
  referencedIn(files: Record<string, { content: string }>): string[] {
    const out = new Set<string>();
    for (const f of Object.values(files)) for (const m of f.content.matchAll(/CV\.lib\.(\w+)/g)) if (m[1] !== 'define') out.add(m[1]);
    return [...out];
  },
  async codeFor(names: string[]) {
    return names.filter((n) => n in LIB).map((name) => ({ name, code: LIB[name] }));
  },
};

function service(base: string, extra: Partial<PreviewServiceDeps> = {}) {
  return createPreviewService({ assets: store, shortcuts: () => shortcuts, baseUrl: `${ORIGIN}${base}`, ...extra });
}

const real = service('/');

const file = (path: string, content: string): ProjectFile => ({ path, content, updatedAt: 0 });
const filesOf = (map: Record<string, string>): Files => Object.fromEntries(Object.entries(map).map(([p, c]) => [p, file(p, c)]));

async function makeLogo(): Promise<AssetMeta> {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ff4f6d';
  g.beginPath();
  g.arc(128, 128, 120, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = 'bold 84px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('IMG', 128, 132);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
  blobs.set('clock/logo', blob);
  return { id: 'logo', name: 'logo.png', kind: 'image', mime: 'image/png', size: blob.size, source: 'upload', status: 'ready', createdAt: 0 };
}

/** index.html with an in-place helper script, a stylesheet, an image asset and a CV.lib shortcut. */
const CLOCK_MAIN = (accent: string) => `label(0); // defined by the deferred helpers.js
const stage = CV.stage({ aspect: '16:9', background: '#0e1226' });
CV.duration(6);
let logo = null;
CV.start(async () => { logo = await CV.load.image('logo.png'); });
CV.onDraw((ctx, t) => {
  const W = stage.width, H = stage.height;
  ctx.fillStyle = '#26305a'; ctx.fillRect(0, H - 90, W, 90);
  ctx.fillStyle = '${accent}'; ctx.fillRect(0, H - 90, W * (t / 6), 90);
  const x = 200 + (W - 400) * (t / 6);
  const y = H / 2 + 120 + CV.lib.wave(t) * 220;
  ctx.fillStyle = '#4fd1ff'; ctx.beginPath(); ctx.arc(x, y, 70, 0, Math.PI * 2); ctx.fill();
  if (logo) ctx.drawImage(logo, W - 320, 50, 250, 250);
  CV.draw.text(label(t), W / 2, H / 2 - 120, { size: 190, weight: 800, color: '#ffffff', align: 'center' });
});
`;

let logoMeta: AssetMeta | null = null;
async function clockProject(over: Partial<PreviewProject> = {}, accent = '#ffb347'): Promise<PreviewProject> {
  logoMeta ??= await makeLogo();
  return {
    id: 'clock',
    title: 'Clock',
    aspect: '16:9',
    style: 'cinematic',
    durationSec: 6,
    seed: 7,
    assets: [logoMeta],
    files: filesOf({
      // A deferred helper in <head>: it must still run after the markup and before main.js.
      'index.html': '<!doctype html><html><head><link rel="stylesheet" href="style.css"><script src="helpers.js" defer></script></head><body></body></html>',
      'style.css': 'body { background: #000; }',
      'helpers.js': "function label(t) { return 't = ' + t.toFixed(2) + ' s'; }",
      'main.js': CLOCK_MAIN(accent),
    }),
    ...over,
  };
}

const simple = (id: string, title: string, main: string, durationSec = 3): PreviewProject => ({
  id,
  title,
  aspect: '16:9',
  style: 'cinematic',
  durationSec,
  seed: 1,
  assets: [],
  files: filesOf({ 'main.js': main }),
});

const ERROR_PIECE = `CV.stage({ background: '#2a0d12' });
CV.duration(3);
CV.onDraw((ctx, t) => {
  CV.draw.text('t = ' + t.toFixed(1), 960, 540, { size: 160, weight: 800, color: '#fff', align: 'center' });
  if (t > 1) missingFunction(t);
});
`;
const SYNTAX_PIECE = 'CV.onDraw((ctx, t) => {\n  const x = ;\n});\n';
const AUDIO_PIECE = `${CLOCK_MAIN('#7cff8a')}
CV.audio.tone(440, 0.25, { at: 0.3 });
CV.every(1, () => CV.audio.sfx('tick'));
`;

// ───────────────────────────── helpers ─────────────────────────────

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitFor<T>(fn: () => T | undefined | false, timeoutMs: number, what: string): Promise<T> {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let v: T | undefined | false;
      try {
        v = fn();
      } catch (err) {
        reject(err);
        return;
      }
      if (v) resolve(v);
      else if (performance.now() - t0 > timeoutMs) reject(new Error(`Timed out waiting for ${what}`));
      else setTimeout(tick, 25);
    };
    tick();
  });
}

function summarize(s: PreviewState) {
  return {
    status: s.status,
    time: s.time,
    duration: s.duration,
    playing: s.playing,
    muted: s.muted,
    audioLocked: s.audioLocked,
    loadCount: s.loadCount,
    errors: s.errors.map((e) => ({ message: e.message, source: e.source, line: e.line, column: e.column, count: e.count })),
    logs: s.logs.map((l) => `${l.level}: ${l.text}`),
    info: s.info ? { version: s.info.version, duration: s.info.duration, stage: s.info.stage, assetsMissing: s.info.assetsMissing } : null,
  };
}

/** Decode a recorded video in this page: duration, size and one frame as PNG. */
async function probeVideo(blob: Blob, at: number) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.src = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve();
      v.onerror = () => reject(new Error(`video element error ${v.error?.code} ${v.error?.message ?? ''}`));
      setTimeout(() => reject(new Error('video did not load')), 10000);
    });
    let duration = v.duration;
    if (!Number.isFinite(duration)) {
      // MediaRecorder WebM files often lack a duration: seeking far makes the browser scan it.
      v.currentTime = 1e6;
      await new Promise((r) => (v.ondurationchange = r));
      duration = v.duration;
    }
    v.currentTime = Math.min(at, Math.max(0, duration - 0.05));
    await Promise.race([new Promise((r) => (v.onseeked = r)), sleep(5000)]);
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    return { duration, width: v.videoWidth, height: v.videoHeight, frame: c.toDataURL('image/png') };
  } finally {
    URL.revokeObjectURL(v.src);
  }
}

// ───────────────────────────── player ─────────────────────────────

let player: PreviewController | null = null;
let notifications: number[] = [];
let lastState: PreviewState | null = null;

function playerBox(height: number): HTMLElement {
  let el = document.getElementById('player');
  if (!el) {
    el = document.createElement('div');
    el.id = 'player';
    document.body.appendChild(el);
  }
  el.style.cssText = `width:100%;height:${height}px;background:#222`;
  return el;
}

const cvTest = {
  async mount(height = 300) {
    player?.destroy();
    notifications = [];
    player = real.mount(playerBox(height), await clockProject(), {
      onState: (s) => {
        notifications.push(performance.now());
        lastState = s;
      },
    });
    return true;
  },
  state: () => (lastState ? summarize(lastState) : null),
  controllerState: () => (player ? summarize(player.state) : null),
  /** onState calls per second over the last `ms` while playing. */
  notificationRate(ms = 1000) {
    const now = performance.now();
    return notifications.filter((t) => now - t <= ms).length / (ms / 1000);
  },
  frames: () =>
    [...document.querySelectorAll('#player iframe')].map((f) => ({
      sandbox: f.getAttribute('sandbox'),
      allow: f.getAttribute('allow'),
      title: f.getAttribute('title'),
      opacity: (f as HTMLElement).style.opacity,
      rect: f.getBoundingClientRect().toJSON(),
    })),
  stageRect: () => document.querySelector('#player .cv-preview-stage')?.getBoundingClientRect().toJSON() ?? null,
  historyLength: () => history.length,
  play: () => player!.play(),
  pause: () => player!.pause(),
  seek: (t: number) => player!.seek(t),
  setMuted: (m: boolean) => player!.setMuted(m),
  restart: () => player!.restart(),
  async update(kind: 'code' | 'other') {
    if (kind === 'code') player!.update(await clockProject({}, '#7cff8a'));
    else player!.update(simple('other', 'Other piece', ERROR_PIECE.replace('if (t > 1) missingFunction(t);', ''), 3));
  },
  async capture(height = 360) {
    const f = await player!.capture({ height, format: 'image/png' });
    return { t: f.t, width: f.width, height: f.height, data: await toDataUrl(f.blob) };
  },
  async recordInPlayer(duration: number) {
    const progress: number[] = [];
    const r = await player!.recordRealtime({ duration, height: 360, onProgress: (p) => progress.push(p) });
    const probe = await probeVideo(r.blob, duration / 2);
    return { mime: r.mime, size: r.blob.size, duration: r.duration, width: r.width, height: r.height, progress: progress.length, probe };
  },
  destroy() {
    player?.destroy();
    player = null;
    return document.querySelectorAll('#player *').length;
  },

  // ───────────────────────────── headless ─────────────────────────────

  async headless(kind: 'clock' | 'error' | 'syntax', opts: HeadlessRunOptions = {}) {
    const project = kind === 'clock' ? await clockProject() : kind === 'error' ? simple('err', 'Errors', ERROR_PIECE) : simple('syn', 'Syntax', SYNTAX_PIECE);
    const t0 = performance.now();
    const r = await real.runHeadless(project, opts);
    return {
      realMs: Math.round(performance.now() - t0),
      ok: r.ok,
      timedOut: r.timedOut,
      errors: r.errors.map((e) => ({ message: e.message, source: e.source, line: e.line, column: e.column, count: e.count, kind: e.kind })),
      logs: r.logs.map((l) => `${l.level}: ${l.text}`),
      stats: r.stats,
      info: { version: r.info.version, duration: r.info.duration, stage: r.info.stage, assetsMissing: r.info.assetsMissing },
      frames: await Promise.all(r.frames.map(async (f) => ({ t: f.t, width: f.width, height: f.height, data: await toDataUrl(f.blob) }))),
      hiddenFramesLeft: document.querySelectorAll('body > iframe').length,
    };
  },
  /** Three checks at once: at most two hidden frames may exist at any time. */
  async concurrency() {
    let max = 0;
    const count = () => (max = Math.max(max, document.querySelectorAll('body > iframe').length));
    const mo = new MutationObserver(count);
    mo.observe(document.body, { childList: true });
    const project = await clockProject();
    const runs = await Promise.all([1, 2, 3].map(() => real.runHeadless(project, { duration: 1.5, captureTimes: [1] })));
    mo.disconnect();
    return { max, ok: runs.map((r) => r.ok), left: document.querySelectorAll('body > iframe').length };
  },
  /** Abort while the hidden frame is loading (a check of a short piece finishes in ~150 ms). */
  async abortHeadless() {
    const ac = new AbortController();
    const mo = new MutationObserver(() => {
      if (document.querySelector('body > iframe')) setTimeout(() => ac.abort(), 30);
    });
    mo.observe(document.body, { childList: true });
    // Handle the outcome right away: awaiting it only after waitFor() would leave the rejection unhandled for a moment.
    const outcome = real.runHeadless(await clockProject(), { signal: ac.signal, duration: 5 }).then(
      () => ({ rejected: false, name: '' }),
      (err: Error) => ({ rejected: true, name: err.name }),
    );
    await waitFor(() => ac.signal.aborted, 10000, 'the abort');
    mo.disconnect();
    return { ...(await outcome), left: document.querySelectorAll('body > iframe').length };
  },

  // ───────────────────────────── export ─────────────────────────────

  async record(method: 'smooth' | 'realtime', duration: number) {
    const stages: string[] = [];
    let last = -1;
    let monotonic = true;
    const t0 = performance.now();
    const r = await real.record(await clockProject(), {
      method,
      duration,
      height: 360,
      onProgress: (p, stage) => {
        if (p < last) monotonic = false;
        last = p;
        if (!stages.includes(stage)) stages.push(stage);
      },
    });
    const realMs = Math.round(performance.now() - t0);
    const probe = await probeVideo(r.blob, Math.min(1, duration / 2));
    return { mime: r.mime, size: r.blob.size, duration: r.duration, width: r.width, height: r.height, stages, monotonic, realMs, probe, data: await toDataUrl(r.blob) };
  },
  /** Abort a smooth export as soon as it renders video frames. */
  async abortRecord() {
    const ac = new AbortController();
    const stages: string[] = [];
    const run = real.record(await clockProject(), {
      method: 'smooth',
      duration: 6,
      height: 360,
      signal: ac.signal,
      onProgress: (p, stage) => {
        stages.push(stage);
        if (stage === 'video' && p > 0) ac.abort();
      },
    });
    try {
      await run;
      return { rejected: false, name: '', stages: stages.length, left: document.querySelectorAll('body > iframe').length };
    } catch (err) {
      return { rejected: true, name: (err as Error).name, stages: stages.length, left: document.querySelectorAll('body > iframe').length };
    }
  },
  async standalone() {
    const project = await clockProject({ id: 'clock', title: 'Clock & "sound" </title>', files: { ...(await clockProject()).files, 'main.js': file('main.js', AUDIO_PIECE) } });
    const blob = await real.exportStandaloneHtml(project);
    return { type: blob.type, html: await blob.text() };
  },

  // ───────────────────────────── failures (fake runtime and broken installs) ─────────────────────────────

  async failure(kind: 'silent' | 'missing' | 'never-starts') {
    const svc =
      kind === 'silent'
        ? service('/silent/', { timings: { bootReadyMs: 1500, bootReadyAfterLoadMs: 800 } })
        : kind === 'missing'
          ? service('/missing/')
          : service('/fake/', { timings: { startedMs: 1500 } });
    const box = playerBox(200);
    let last: PreviewState | null = null;
    const c = svc.mount(box, simple('f', kind === 'never-starts' ? '[hang]' : 'Broken', 'CV.onDraw(function () {});'), { onState: (s) => (last = s) });
    try {
      await waitFor(() => last?.status === 'error', 15000, `${kind}: error state`);
      let capture = '';
      await c.capture().catch((err: Error) => (capture = err.message));
      return { state: summarize(last!), capture };
    } finally {
      c.destroy();
    }
  },
  async fakeHeadlessTimeout() {
    const svc = service('/fake/', { timings: { headlessMarginMs: 1000 } });
    const t0 = performance.now();
    const r = await svc.runHeadless(simple('h', '[hang]', 'CV.onDraw(function () {});'), { timeoutMs: 1500 });
    return { realMs: Math.round(performance.now() - t0), ok: r.ok, timedOut: r.timedOut, errors: r.errors.map((e) => e.message), left: document.querySelectorAll('body > iframe').length };
  },
  async fakeSmoothFallback() {
    const svc = service('/fake/');
    const stages: string[] = [];
    const r = await svc.record(simple('r', '[no-webcodecs]', 'CV.onDraw(function () {});'), { method: 'smooth', onProgress: (_p, s) => stages.push(s) });
    return { mime: r.mime, size: r.blob.size, stages };
  },
};

declare global {
  interface Window {
    cvTest: typeof cvTest;
    cvReady: boolean;
  }
}
window.cvTest = cvTest;
window.cvReady = true;
