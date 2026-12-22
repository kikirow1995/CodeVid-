/**
 * Service worker registration and the update flow.
 *
 * The worker (generated at build time by scripts/vite-sw-plugin.ts) serves the installed build from
 * its cache. A new deploy installs in the background and waits; `updateReady` turns on and the
 * shell offers "Reload", which calls applyUpdate() → SKIP_WAITING → controllerchange → reload.
 * Without that, the new version takes over the next time the app starts.
 * Registered only in production, non-artifact builds (artifacts cannot use service workers).
 */
import { updateReady } from './state';

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const RELOAD_FALLBACK_MS = 4000;
const VERSION_TIMEOUT_MS = 2000;

let registration: ServiceWorkerRegistration | null = null;
let lastCheck = 0;
let applying = false;
let reloading = false;

export const serviceWorkerEnabled = (): boolean =>
  import.meta.env.PROD && !__ARTIFACT_BUILD__ && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext;

function reload(): void {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

/** The build a worker serves (null when it doesn't answer). */
function buildOf(worker: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const done = (build: string | null) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(build);
    };
    const timer = setTimeout(() => done(null), VERSION_TIMEOUT_MS);
    channel.port1.onmessage = (e: MessageEvent<{ buildId?: unknown } | null>) => done(typeof e.data?.buildId === 'string' ? e.data.buildId : null);
    try {
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    } catch {
      done(null);
    }
  });
}

/** A version is waiting behind the running one: offer it, unless this page already runs that build. */
async function offerUpdate(worker: ServiceWorker): Promise<void> {
  if ((await buildOf(worker)) === __BUILD_ID__) worker.postMessage({ type: 'SKIP_WAITING' });
  else if (worker.state === 'installed') updateReady.value = true;
}

function watchWorker(worker: ServiceWorker | null): void {
  if (!worker) return;
  const check = () => {
    // With an existing controller this is an update (first installs activate silently).
    if (worker.state === 'installed' && navigator.serviceWorker.controller) void offerUpdate(worker);
  };
  check();
  worker.addEventListener('statechange', check);
}

async function checkForUpdate(force = false): Promise<void> {
  if (!registration) return;
  if (!force && Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
  lastCheck = Date.now();
  try {
    await registration.update();
  } catch {
    // Offline or the server is unreachable: try again later.
  }
}

/** Register the worker (no-op in dev, tests and artifact builds). Never throws. */
export async function registerServiceWorker(): Promise<void> {
  if (!serviceWorkerEnabled() || registration) return;
  try {
    registration = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    lastCheck = Date.now();
    watchWorker(registration.waiting);
    watchWorker(registration.installing);
    registration.addEventListener('updatefound', () => watchWorker(registration?.installing ?? null));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Only reload when the user asked for the update; a first install claiming the page must not.
      if (applying) reload();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void checkForUpdate();
    });
  } catch (e) {
    console.warn('[pwa] Service worker registration failed; the app will not work offline.', e instanceof Error ? e.message : e);
  }
}

/** Activate the waiting worker and reload into the new version. */
export function applyServiceWorkerUpdate(): void {
  const waiting = registration?.waiting;
  updateReady.value = false;
  if (!waiting) {
    reload();
    return;
  }
  applying = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
  // If controllerchange never arrives (e.g. the worker was replaced again), reload anyway.
  setTimeout(reload, RELOAD_FALLBACK_MS);
}

/** Check for a new version now (Settings → About). */
export function checkForAppUpdate(): Promise<void> {
  return checkForUpdate(true);
}
