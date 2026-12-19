/**
 * Service worker registration and the update flow.
 *
 * The worker (generated at build time by scripts/vite-sw-plugin.ts) precaches the whole app.
 * A new deploy installs in the background and waits; `updateReady` turns on and the shell
 * offers "Reload", which calls applyUpdate() → SKIP_WAITING → controllerchange → reload.
 * Registered only in production, non-artifact builds (artifacts cannot use service workers).
 */
import { updateReady } from './state';

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const RELOAD_FALLBACK_MS = 4000;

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

function watchWorker(worker: ServiceWorker | null): void {
  if (!worker) return;
  const check = () => {
    // With an existing controller this is an update (first installs activate silently).
    if (worker.state === 'installed' && navigator.serviceWorker.controller) updateReady.value = true;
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
    if (registration.waiting && navigator.serviceWorker.controller) updateReady.value = true;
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
