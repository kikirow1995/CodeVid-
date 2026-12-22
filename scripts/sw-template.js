/*
 * CodeVid Studio service worker — generated at build time by scripts/vite-sw-plugin.ts
 * from scripts/sw-template.js. Do not edit the generated dist/sw.js.
 *
 * Strategy
 *  - Cross-origin requests (Anthropic API, media providers, CDNs) are never touched or cached.
 *  - This build's own files (app shell, bundles, runtime, icons) come from this version's cache:
 *    the app opens at once on any connection, and never mixes files of two builds.
 *  - A new deploy installs in the background and waits. It takes over when the user taps "Reload"
 *    ({ type: 'SKIP_WAITING' }) or the next time the app starts with no window open.
 *  - Install checks every file against its content revision (a CDN can still serve the previous
 *    deploy's copy for a while) and copies unchanged files from the previous version's cache, so
 *    an update downloads only what changed. Activate deletes old caches of this app only.
 *  - Other same-origin GETs: network; offline, any version's cached copy.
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

/** The content revision the build gives a file: the start of its SHA-256 (see vite-sw-plugin.ts). */
async function revisionOf(response) {
  const hash = new Uint8Array(await self.crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

async function download(url, rev, immutable) {
  const get = async (address) => {
    const response = await self.fetch(new Request(address, { cache: 'no-cache', credentials: 'same-origin' }));
    if (!response.ok) throw new Error('Precaching ' + url + ' failed: HTTP ' + response.status);
    return response;
  };
  const response = await get(url);
  if (immutable || (await revisionOf(response.clone())) === rev) return response;
  // Another deploy's copy, or a host that rewrites files. A fresh address settles the first case.
  return get(url + '?v=' + rev);
}

async function precache() {
  const cache = await self.caches.open(CACHE_NAME);
  const older = await previousCaches();
  await Promise.all(
    [...ENTRIES].map(async ([url, { rev, immutable }]) => {
      const current = await cache.match(url);
      if (current && current.headers.get(REV_HEADER) === rev) return;
      for (const old of older) {
        const hit = await old.match(url);
        if (hit && hit.headers.get(REV_HEADER) === rev) {
          await cache.put(url, hit);
          return;
        }
      }
      await cache.put(url, await stamp(await download(url, rev, immutable), rev));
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

async function handleNavigation(request) {
  const url = new URL(request.url);
  const own = keyFor(url);
  // The app shell answers any in-scope page; other precached pages (preview.html) answer for themselves.
  const key = own || (request.destination === 'iframe' ? null : SHELL_URL);
  const cached = key ? await cachedCopy(key) : undefined;
  if (cached) return cached;
  try {
    return await self.fetch(request);
  } catch (error) {
    return new Response('<!doctype html><meta charset="utf-8"><title>Offline</title><p style="font:16px system-ui;padding:24px">You are offline. Connect to the internet and reload.</p>', {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
}

/** Put an evicted file back, unless the server has another build's copy of it by now. */
async function refill(key, response, entry) {
  try {
    if (!entry.immutable && (await revisionOf(response.clone())) !== entry.rev) return;
    // Only into this version's cache, and only while it exists (an old worker must not re-create its cache).
    if (!(await self.caches.has(CACHE_NAME))) return;
    const cache = await self.caches.open(CACHE_NAME);
    await cache.put(key, await stamp(response, entry.rev));
  } catch (error) {
    // Quota or a broken body: the response was still served.
  }
}

async function handlePrecached(event, key) {
  const cached = await cachedCopy(key);
  if (cached) return cached;
  const response = await self.fetch(event.request);
  if (response.ok) event.waitUntil(refill(key, response.clone(), ENTRIES.get(key)));
  return response;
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
