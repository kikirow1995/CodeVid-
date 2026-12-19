/*
 * CodeVid Studio service worker — generated at build time by scripts/vite-sw-plugin.ts
 * from scripts/sw-template.js. Do not edit the generated dist/sw.js.
 *
 * Strategy
 *  - Cross-origin requests (Anthropic API, media providers, CDNs) are never touched or cached.
 *  - Navigations: network first (latest deploy when online), the precached app shell when
 *    offline or when the network is too slow.
 *  - Precached content-hashed build files: cache first (immutable).
 *  - Precached files without a content hash in their name (runtime/*.js, preview.html, icons,
 *    manifest): network first with the precached copy as fallback, so a page loaded from the
 *    network never mixes a new app with an old runtime.
 *  - Other same-origin GETs: network; offline, any version's cached copy (a newer build that is
 *    installed but still waiting may have it).
 *  - Install copies unchanged files from the previous version's cache (per-file revisions), so
 *    an update downloads only what changed. Activate deletes old caches of this app only.
 *  - { type: 'SKIP_WAITING' } activates a waiting update (the app's "Reload" button).
 */
'use strict';

const BUILD_ID = __CODEVID_BUILD_ID__;
/** [path relative to this worker's folder (the build root), revision, 1 = content-hashed (immutable)] */
const PRECACHE = __CODEVID_PRECACHE__;

// Paths are relative to the build output root, which is where this worker is served from.
const BASE = new URL('./', self.location.href);
// The base path keeps two deployments on one origin (e.g. GitHub Pages projects) apart.
const CACHE_PREFIX = 'codevid-precache:' + BASE.pathname + ':';
const CACHE_NAME = CACHE_PREFIX + BUILD_ID;
const REV_HEADER = 'x-codevid-rev';
const NAV_TIMEOUT_MS = 4000;
const ASSET_TIMEOUT_MS = 3000;

const ENTRIES = new Map(PRECACHE.map(([path, rev, immutable]) => [new URL(path, BASE).href, { rev, immutable: immutable === 1 }]));
const SHELL_URL = new URL('index.html', BASE).href;

function keyFor(url) {
  const key = url.origin + url.pathname;
  return ENTRIES.has(key) ? key : null;
}

async function stamp(response, rev) {
  const headers = new Headers(response.headers);
  headers.set(REV_HEADER, rev);
  // Entries are keyed by URL alone; a Vary header (e.g. "Vary: *") could make them unmatchable.
  headers.delete('vary');
  // Re-wrapping also clears the "redirected" flag, which navigations refuse.
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

/** Read from this version's cache without creating it (caches.open would re-create a deleted cache). */
function cachedCopy(key) {
  return self.caches.match(key, { cacheName: CACHE_NAME });
}

/**
 * A same-origin file this version does not know, from any version's cache of this app. Covers a
 * page that loaded a newer build from the network (its worker is still waiting) and then went offline.
 */
async function fromAnyVersion(url) {
  const names = (await self.caches.keys()).filter((n) => n.startsWith(CACHE_PREFIX));
  for (const name of names.reverse()) {
    const hit = await self.caches.match(url.origin + url.pathname, { cacheName: name });
    if (hit) return hit;
  }
  return undefined;
}

async function handleUnknown(request, url) {
  try {
    return await self.fetch(request);
  } catch (error) {
    const hit = await fromAnyVersion(url);
    if (hit) return hit;
    throw error;
  }
}

async function previousCaches() {
  const names = await self.caches.keys();
  return Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).map((n) => self.caches.open(n)));
}

async function precache() {
  const cache = await self.caches.open(CACHE_NAME);
  const older = await previousCaches();
  await Promise.all(
    [...ENTRIES].map(async ([url, { rev }]) => {
      const current = await cache.match(url);
      if (current && current.headers.get(REV_HEADER) === rev) return;
      for (const old of older) {
        const hit = await old.match(url);
        if (hit && hit.headers.get(REV_HEADER) === rev) {
          await cache.put(url, hit);
          return;
        }
      }
      const response = await self.fetch(new Request(url, { cache: 'no-cache', credentials: 'same-origin' }));
      if (!response.ok) throw new Error('Precaching ' + url + ' failed: HTTP ' + response.status);
      await cache.put(url, await stamp(response, rev));
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await self.caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).map((n) => self.caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  else if (data.type === 'GET_VERSION' && event.ports && event.ports[0]) event.ports[0].postMessage({ buildId: BUILD_ID });
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Network first; the cached copy when the network fails, errors (5xx) or is too slow. */
async function networkFirst(request, cached, timeoutMs) {
  const network = self.fetch(request);
  if (!cached) return network;
  network.catch(() => undefined);
  try {
    const response = await withTimeout(network, timeoutMs);
    return response.status >= 500 ? cached : response;
  } catch (error) {
    return cached;
  }
}

async function handleNavigation(request) {
  const url = new URL(request.url);
  const own = keyFor(url);
  // The app shell answers any in-scope page; other precached pages (preview.html) answer for themselves.
  const fallbackKey = own && own !== SHELL_URL ? own : request.destination === 'iframe' ? null : SHELL_URL;
  const cached = fallbackKey ? await cachedCopy(fallbackKey) : undefined;
  try {
    return await networkFirst(request, cached, NAV_TIMEOUT_MS);
  } catch (error) {
    return new Response('<!doctype html><meta charset="utf-8"><title>Offline</title><p style="font:16px system-ui;padding:24px">You are offline. Connect to the internet and reload.</p>', {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
}

async function refill(key, response, rev) {
  try {
    // Only into this version's cache, and only while it exists (an old worker must not re-create its cache).
    if (!(await self.caches.has(CACHE_NAME))) return;
    const cache = await self.caches.open(CACHE_NAME);
    await cache.put(key, await stamp(response, rev));
  } catch (error) {
    // Quota or a broken body: the response was still served.
  }
}

async function handlePrecached(event, key) {
  const request = event.request;
  const cached = await cachedCopy(key);
  const entry = ENTRIES.get(key);
  if (entry.immutable) {
    if (cached) return cached;
    // Evicted entry: serve from the network and put it back in the background.
    const response = await self.fetch(request);
    if (response.ok) event.waitUntil(refill(key, response.clone(), entry.rev));
    return response;
  }
  return networkFirst(request, cached, ASSET_TIMEOUT_MS);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  const key = keyFor(url);
  if (key) event.respondWith(handlePrecached(event, key));
  else event.respondWith(handleUnknown(request, url));
});
