// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildServiceWorker,
  collectPrecache,
  isHashedFileName,
  isPrecacheable,
  listPublicFiles,
  readServiceWorkerTemplate,
  revisionOf,
  serviceWorkerPlugin,
  type PrecacheEntry,
} from '../../scripts/vite-sw-plugin';

// ---------------------------------------------------------------------------------------------
// Build-time plugin
// ---------------------------------------------------------------------------------------------

let publicDir = '';

beforeEach(() => {
  publicDir = mkdtempSync(path.join(tmpdir(), 'cv-sw-public-'));
  const write = (rel: string, content: string) => {
    mkdirSync(path.dirname(path.join(publicDir, rel)), { recursive: true });
    writeFileSync(path.join(publicDir, rel), content);
  };
  write('preview.html', '<!doctype html><title>preview</title>');
  write('runtime/codevid.js', 'export const runtime = 1;');
  write('runtime/codevid.js.map', '{}');
  write('icons/icon.svg', '<svg/>');
  write('manifest.webmanifest', '{"name":"CodeVid Studio"}');
  write('.DS_Store', 'junk');
  write('.well-known/assetlinks.json', '[]');
  write('sw.js', '// stale worker');
});

afterEach(() => {
  rmSync(publicDir, { recursive: true, force: true });
});

const bundle = () => ({
  'index.html': { type: 'asset' as const, source: '<!doctype html><title>CodeVid Studio</title>' },
  'assets/index-BXk3_a9Z.js': { type: 'chunk' as const, code: 'console.log("app")' },
  'assets/index-BXk3_a9Z.js.map': { type: 'asset' as const, source: '{}' },
  'assets/index-Dq81xYzA.css': { type: 'asset' as const, source: 'body{}' },
  'assets/space-grotesk-latin-wght-normal-C3Hh0B4S.woff2': { type: 'asset' as const, source: new Uint8Array([1, 2, 3]) },
});

function precacheOf(source: string): PrecacheEntry[] {
  const match = /const PRECACHE = (.*);\n/.exec(source);
  if (!match) throw new Error('no PRECACHE in worker');
  return JSON.parse(match[1]) as PrecacheEntry[];
}

function runPlugin(enabled: boolean, files: Record<string, unknown>) {
  const plugin = serviceWorkerPlugin({ enabled, buildId: '2026-12-18T10:00:00.000Z' });
  const emitted: { type: string; fileName: string; source: string }[] = [];
  const warnings: string[] = [];
  (plugin.configResolved as (c: unknown) => void)({ root: process.cwd(), publicDir, build: { copyPublicDir: true, ssr: false, lib: false } });
  const hook = plugin.generateBundle as { order: string; handler: (this: unknown, o: unknown, b: unknown) => void };
  hook.handler.call({ emitFile: (f: (typeof emitted)[number]) => emitted.push(f), warn: (m: string) => warnings.push(m) }, {}, files);
  return { plugin, hook, emitted, warnings };
}

describe('serviceWorkerPlugin', () => {
  it('emits sw.js with the build id and every emitted and public file', () => {
    const { plugin, hook, emitted, warnings } = runPlugin(true, bundle());
    expect(plugin.apply).toBe('build');
    expect(hook.order).toBe('post');
    expect(warnings).toEqual([]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ type: 'asset', fileName: 'sw.js' });
    const source = emitted[0].source;
    expect(source).toContain('const BUILD_ID = "2026-12-18T10:00:00.000Z";');
    expect(source).not.toContain('__CODEVID_');
    const entries = precacheOf(source);
    expect(entries.map((e) => e[0])).toEqual([
      'assets/index-BXk3_a9Z.js',
      'assets/index-Dq81xYzA.css',
      'assets/space-grotesk-latin-wght-normal-C3Hh0B4S.woff2',
      'icons/icon.svg',
      'index.html',
      'manifest.webmanifest',
      'preview.html',
      'runtime/codevid.js',
    ]);
    const byFile = new Map(entries.map((e) => [e[0], e]));
    // Content-hashed build files are cache-first; html and public files are not.
    expect(byFile.get('assets/index-BXk3_a9Z.js')?.[2]).toBe(1);
    expect(byFile.get('assets/space-grotesk-latin-wght-normal-C3Hh0B4S.woff2')?.[2]).toBe(1);
    expect(byFile.get('index.html')?.[2]).toBe(0);
    expect(byFile.get('runtime/codevid.js')?.[2]).toBe(0);
    expect(byFile.get('index.html')?.[1]).toBe(revisionOf('<!doctype html><title>CodeVid Studio</title>'));
    expect(byFile.get('runtime/codevid.js')?.[1]).toBe(revisionOf('export const runtime = 1;'));
    // The worker is valid JavaScript.
    expect(() => new Function('self', source)).not.toThrow();
  });

  it('does nothing when disabled (artifact builds) and warns without index.html', () => {
    expect(runPlugin(false, bundle()).emitted).toEqual([]);
    const files: Record<string, unknown> = bundle();
    delete files['index.html'];
    expect(runPlugin(true, files).warnings[0]).toMatch(/index\.html/);
  });

  it('classifies files', () => {
    expect(isPrecacheable('assets/a-12345678.js')).toBe(true);
    expect(isPrecacheable('a.js.map')).toBe(false);
    expect(isPrecacheable('.env')).toBe(false);
    expect(isPrecacheable('x/.hidden/y.js')).toBe(false);
    expect(isPrecacheable('sw.js')).toBe(false);
    expect(isHashedFileName('assets/index-BXk3_a9Z.js')).toBe(true);
    expect(isHashedFileName('assets/three.module-D_x-1aB2.js')).toBe(true);
    expect(isHashedFileName('runtime/codevid.js')).toBe(false);
    expect(isHashedFileName('runtime/codevid-export.js')).toBe(false);
    expect(isHashedFileName('index.html')).toBe(false);
    expect(listPublicFiles(publicDir).map((f) => f.file)).toEqual(['icons/icon.svg', 'manifest.webmanifest', 'preview.html', 'runtime/codevid.js']);
    expect(listPublicFiles(path.join(publicDir, 'missing'))).toEqual([]);
    expect(collectPrecache({}, null)).toEqual([]);
  });

  it('refuses a template without its placeholders', () => {
    expect(() => buildServiceWorker('const BUILD_ID = 1;', 'x', [])).toThrow(/__CODEVID_BUILD_ID__/);
    const filled = buildServiceWorker(readServiceWorkerTemplate(), 'id\u2028', [['index.html', 'r', 0]]);
    expect(filled).toContain('"id\\u2028"');
  });
});

// ---------------------------------------------------------------------------------------------
// The generated worker, run against fake service-worker globals
// ---------------------------------------------------------------------------------------------

type Listener = (event: unknown) => void;

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (k: string | { url: string }) => (typeof k === 'string' ? k : k.url);
  const api = {
    async open(name: string) {
      let store = stores.get(name);
      if (!store) stores.set(name, (store = new Map()));
      const s = store;
      return {
        async match(key: string | { url: string }) {
          return s.get(keyOf(key))?.clone();
        },
        async put(key: string | { url: string }, response: Response) {
          s.set(keyOf(key), response.clone());
        },
      };
    },
    async match(key: string | { url: string }, options: { cacheName?: string } = {}) {
      if (!options.cacheName) throw new Error('the worker must name its cache');
      return stores.get(options.cacheName)?.get(keyOf(key))?.clone();
    },
    async has(name: string) {
      return stores.has(name);
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };
  return { stores, api };
}

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  destination: string;
  headers: Headers;
}

const ORIGIN = 'https://app.test';
const BASE = `${ORIGIN}/studio/`;

function req(url: string, init: Partial<Omit<FakeRequest, 'headers'>> & { headers?: Record<string, string> } = {}): FakeRequest {
  return {
    url: new URL(url, BASE).href,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
    destination: init.destination ?? '',
    headers: new Headers(init.headers ?? {}),
  };
}

const nav = (url: string, destination = 'document') => req(url, { mode: 'navigate', destination });

function fakeNetwork(files: Record<string, string>) {
  const net = {
    offline: false,
    hang: false,
    status: 200,
    files: { ...files },
    calls: [] as { url: string; cache?: string }[],
  };
  const fetch = vi.fn(async (request: { url: string; cache?: string }) => {
    net.calls.push({ url: request.url, cache: request.cache });
    if (net.hang) return new Promise<Response>(() => undefined);
    if (net.offline) throw new TypeError('Failed to fetch');
    const rel = request.url.startsWith(BASE) ? request.url.slice(BASE.length).split('?')[0] : null;
    const body = rel !== null ? net.files[rel === '' ? 'index.html' : rel] : undefined;
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(net.status === 200 ? body : 'server error', { status: net.status, headers: { vary: '*', 'content-type': 'text/plain' } });
  });
  return { net, fetch };
}

const FILES = {
  'index.html': '<!doctype html><title>shell v1</title>',
  'assets/index-BXk3_a9Z.js': 'app v1',
  'runtime/codevid.js': 'runtime v1',
  'preview.html': '<!doctype html><title>preview v1</title>',
};

const entriesFor = (files: Record<string, string>): PrecacheEntry[] =>
  Object.entries(files).map(([file, body]) => [file, revisionOf(body), isHashedFileName(file) ? 1 : 0]);

function bootWorker(buildId: string, entries: PrecacheEntry[], caches: ReturnType<typeof fakeCaches>, network: ReturnType<typeof fakeNetwork>) {
  const listeners: Record<string, Listener> = {};
  const self = {
    location: new URL('sw.js', BASE),
    registration: { scope: BASE },
    caches: caches.api,
    fetch: network.fetch,
    clients: { claim: vi.fn(async () => undefined) },
    skipWaiting: vi.fn(async () => undefined),
    crypto: globalThis.crypto,
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
  };
  new Function('self', buildServiceWorker(readServiceWorkerTemplate(), buildId, entries))(self);

  const lifecycle = async (type: 'install' | 'activate') => {
    let pending: Promise<unknown> | undefined;
    listeners[type]({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  };
  return {
    self,
    install: () => lifecycle('install'),
    activate: () => lifecycle('activate'),
    /** Background work (event.waitUntil) started by fetch events. */
    background: [] as Promise<unknown>[],
    /** The response the worker gives, or undefined when it lets the browser handle the request. */
    fetch(request: FakeRequest): Promise<Response> | undefined {
      let responded: Promise<Response> | undefined;
      listeners.fetch({ request, respondWith: (p: Promise<Response>) => (responded = p), waitUntil: (p: Promise<unknown>) => this.background.push(p) });
      return responded;
    },
    message(data: unknown, ports?: unknown[]) {
      listeners.message({ data, ports });
    },
  };
}

async function textOf(response: Promise<Response> | undefined): Promise<string> {
  if (!response) throw new Error('worker did not respond');
  return (await response).text();
}

describe('generated service worker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('precaches every entry with fresh (no-cache) fetches and revision stamps', async () => {
    const caches = fakeCaches();
    const network = fakeNetwork(FILES);
    const sw = bootWorker('b1', entriesFor(FILES), caches, network);
    await sw.install();
    expect(network.net.calls.map((c) => c.url).sort()).toEqual(Object.keys(FILES).map((f) => BASE + f).sort());
    expect(network.net.calls.every((c) => c.cache === 'no-cache')).toBe(true);
    const cacheName = 'codevid-precache:/studio/:b1';
    expect([...caches.stores.keys()]).toEqual([cacheName]);
    const cached = caches.stores.get(cacheName)?.get(BASE + 'index.html');
    expect(cached?.headers.get('x-codevid-rev')).toBe(revisionOf(FILES['index.html']));
    // Keyed by URL alone: a Vary header from the server must not make entries unmatchable.
    expect(cached?.headers.get('vary')).toBeNull();
    expect(cached?.headers.get('content-type')).toBe('text/plain');
  });

  it('an evicted hashed file is served from the network and put back; a replaced worker never re-creates its cache', async () => {
    const caches = fakeCaches();
    const network = fakeNetwork(FILES);
    const sw = bootWorker('b1', entriesFor(FILES), caches, network);
    await sw.install();
    const store = caches.stores.get('codevid-precache:/studio/:b1')!;
    store.delete(BASE + 'assets/index-BXk3_a9Z.js');
    expect(await textOf(sw.fetch(req('assets/index-BXk3_a9Z.js')))).toBe('app v1');
    await Promise.all(sw.background);
    expect(store.get(BASE + 'assets/index-BXk3_a9Z.js')?.headers.get('x-codevid-rev')).toBe(revisionOf('app v1'));

    // A newer version activated and deleted this cache while this worker still handles a request.
    await caches.api.delete('codevid-precache:/studio/:b1');
    expect(await textOf(sw.fetch(req('assets/index-BXk3_a9Z.js')))).toBe('app v1');
    expect(await textOf(sw.fetch(nav('./')))).toContain('shell v1');
    await Promise.all(sw.background);
    expect(caches.stores.has('codevid-precache:/studio/:b1')).toBe(false);
  });

  it('an update downloads only changed files, then activate removes only this app’s old caches', async () => {
    const caches = fakeCaches();
    await caches.api.open('codevid-precache:/other-app/:x');
    await caches.api.open('someone-elses-cache');
    const v1 = bootWorker('b1', entriesFor(FILES), caches, fakeNetwork(FILES));
    await v1.install();
    await v1.activate();

    const files2 = { ...FILES, 'runtime/codevid.js': 'runtime v2', 'assets/index-NEWHASH1.js': 'app v2' };
    delete (files2 as Record<string, string>)['assets/index-BXk3_a9Z.js'];
    const network2 = fakeNetwork(files2);
    const v2 = bootWorker('b2', entriesFor(files2), caches, network2);
    await v2.install();
    expect(network2.net.calls.map((c) => c.url).sort()).toEqual([BASE + 'assets/index-NEWHASH1.js', BASE + 'runtime/codevid.js']);
    expect([...caches.stores.keys()].sort()).toEqual(['codevid-precache:/other-app/:x', 'codevid-precache:/studio/:b1', 'codevid-precache:/studio/:b2', 'someone-elses-cache']);

    await v2.activate();
    expect([...caches.stores.keys()].sort()).toEqual(['codevid-precache:/other-app/:x', 'codevid-precache:/studio/:b2', 'someone-elses-cache']);
    expect(v2.self.clients.claim).toHaveBeenCalled();
    network2.net.offline = true;
    expect(await textOf(v2.fetch(req('runtime/codevid.js')))).toBe('runtime v2');
    expect(await textOf(v2.fetch(req('assets/index-NEWHASH1.js')))).toBe('app v2');
    // The old build's file went with its cache.
    await expect(v2.fetch(req('assets/index-BXk3_a9Z.js'))).rejects.toThrow(/Failed to fetch/);
  });

  it('offline, a page running a newer build gets its files from the waiting version’s cache', async () => {
    const caches = fakeCaches();
    const v1 = bootWorker('b1', entriesFor(FILES), caches, fakeNetwork(FILES));
    await v1.install();
    await v1.activate();
    const files2 = { ...FILES, 'assets/lazy-NEWHASH2.js': 'lazy chunk v2' };
    const v2 = bootWorker('b2', entriesFor(files2), caches, fakeNetwork(files2));
    await v2.install(); // waiting: v1 still controls the page

    const network = fakeNetwork(files2);
    v1.self.fetch = network.fetch;
    expect(await textOf(v1.fetch(req('assets/lazy-NEWHASH2.js')))).toBe('lazy chunk v2');
    network.net.offline = true;
    expect(await textOf(v1.fetch(req('assets/lazy-NEWHASH2.js?v=1')))).toBe('lazy chunk v2');
    await expect(v1.fetch(req('assets/never-built-12345678.js'))).rejects.toThrow(/Failed to fetch/);
  });

  it('install fails (and the old version stays) when a file cannot be downloaded', async () => {
    const network = fakeNetwork({ ...FILES });
    delete network.net.files['preview.html'];
    const sw = bootWorker('b1', entriesFor(FILES), fakeCaches(), network);
    await expect(sw.install()).rejects.toThrow(/preview\.html failed: HTTP 404/);
  });

  it('never touches cross-origin, non-GET or range requests', async () => {
    const network = fakeNetwork(FILES);
    const sw = bootWorker('b1', entriesFor(FILES), fakeCaches(), network);
    await sw.install();
    expect(sw.fetch(req('https://api.anthropic.com/v1/messages', { method: 'POST' }))).toBeUndefined();
    expect(sw.fetch(req('https://api.anthropic.com/v1/models'))).toBeUndefined();
    expect(sw.fetch(req('https://cdn.example.com/studio/index.html'))).toBeUndefined();
    expect(sw.fetch(nav('https://example.com/'))).toBeUndefined();
    expect(sw.fetch(req('index.html', { method: 'POST' }))).toBeUndefined();
    expect(sw.fetch(req('assets/index-BXk3_a9Z.js', { headers: { range: 'bytes=0-1' } }))).toBeUndefined();
    // Unknown same-origin files go to the network untouched while online.
    network.net.files['data/extra.json'] = '{"x":1}';
    expect(await textOf(sw.fetch(req('data/extra.json')))).toBe('{"x":1}');
  });

  it('serves this build from its cache on any connection, without asking the network', async () => {
    const network = fakeNetwork(FILES);
    const sw = bootWorker('b1', entriesFor(FILES), fakeCaches(), network);
    await sw.install();
    network.net.calls.length = 0;
    // A newer deploy is on the server; mixing its files with this build's would break the app.
    for (const file of Object.keys(FILES)) network.net.files[file] = 'next deploy';
    for (const state of ['online', 'hanging', 'offline'] as const) {
      network.net.hang = state === 'hanging';
      network.net.offline = state === 'offline';
      expect(await textOf(sw.fetch(nav('./?new=video#/projects'))), state).toContain('shell v1');
      expect(await textOf(sw.fetch(nav('index.html'))), state).toContain('shell v1');
      expect(await textOf(sw.fetch(nav('some/deep/path'))), state).toContain('shell v1');
      // A preview iframe gets its own page, never the app shell.
      expect(await textOf(sw.fetch(nav('preview.html?session=1', 'iframe'))), state).toContain('preview v1');
      expect(await textOf(sw.fetch(req('assets/index-BXk3_a9Z.js?x=1'))), state).toBe('app v1');
      expect(await textOf(sw.fetch(req('runtime/codevid.js'))), state).toBe('runtime v1');
    }
    expect(network.net.calls).toEqual([]);
  });

  it('pages it does not have come from the network, with an offline page as last resort', async () => {
    const network = fakeNetwork({ ...FILES, 'help.html': 'help' });
    const sw = bootWorker('b1', entriesFor(FILES), fakeCaches(), network);
    await sw.install();
    expect(await textOf(sw.fetch(nav('help.html', 'iframe')))).toBe('help');
    network.net.offline = true;
    const missing = await sw.fetch(nav('help.html', 'iframe'));
    expect(missing?.status).toBe(503);
    expect(await missing?.text()).toMatch(/offline/i);
  });

  it('install replaces a stale CDN copy of an unhashed file by asking at a fresh address', async () => {
    const caches = fakeCaches();
    const network = fakeNetwork(FILES);
    // The edge still has the previous deploy's page; only a new address reaches the current one.
    const stale = vi.fn(async (request: Request) => {
      if (request.url === BASE + 'index.html') return new Response('<!doctype html><title>previous deploy</title>');
      return network.fetch(request as never);
    });
    const sw = bootWorker('b1', entriesFor(FILES), caches, { ...network, fetch: stale as never });
    await sw.install();
    expect(stale.mock.calls.map(([r]) => r.url)).toContain(`${BASE}index.html?v=${revisionOf(FILES['index.html'])}`);
    expect(await textOf(sw.fetch(nav('./')))).toContain('shell v1');
  });

  it('install accepts files a host rewrites, instead of never installing', async () => {
    const rewritten = { ...FILES, 'index.html': '<!doctype html><title>shell v1</title><!-- injected by host -->' };
    const sw = bootWorker('b1', entriesFor(FILES), fakeCaches(), fakeNetwork(rewritten));
    await sw.install();
    expect(await textOf(sw.fetch(nav('./')))).toContain('injected by host');
  });

  it('an evicted unhashed file is only put back when the server still has this build’s copy', async () => {
    const caches = fakeCaches();
    const network = fakeNetwork(FILES);
    const sw = bootWorker('b1', entriesFor(FILES), caches, network);
    await sw.install();
    const store = caches.stores.get('codevid-precache:/studio/:b1')!;
    store.delete(BASE + 'runtime/codevid.js');
    network.net.files['runtime/codevid.js'] = 'runtime v2';
    expect(await textOf(sw.fetch(req('runtime/codevid.js')))).toBe('runtime v2');
    await Promise.all(sw.background);
    expect(store.has(BASE + 'runtime/codevid.js')).toBe(false);
    network.net.files['runtime/codevid.js'] = 'runtime v1';
    await textOf(sw.fetch(req('runtime/codevid.js')));
    await Promise.all(sw.background);
    expect(store.has(BASE + 'runtime/codevid.js')).toBe(true);
  });

  it('SKIP_WAITING activates the waiting worker; GET_VERSION answers with the build id', async () => {
    const sw = bootWorker('b7', entriesFor(FILES), fakeCaches(), fakeNetwork(FILES));
    sw.message(null);
    sw.message('SKIP_WAITING');
    expect(sw.self.skipWaiting).not.toHaveBeenCalled();
    sw.message({ type: 'SKIP_WAITING' });
    expect(sw.self.skipWaiting).toHaveBeenCalledTimes(1);
    const port = { postMessage: vi.fn() };
    sw.message({ type: 'GET_VERSION' }, [port]);
    expect(port.postMessage).toHaveBeenCalledWith({ buildId: 'b7' });
  });
});
