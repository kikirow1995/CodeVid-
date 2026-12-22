/** Lifecycle (init/reset/install/update), navigation and feedback actions. */
import { effect } from '@preact/signals';
import type { AppActions } from './actions-types';
import { busy, orchestratorBusy, page } from './activity';
import { revokeAllUrls, revokeAssetUrl } from './asset-urls';
import { prefetchDownloads } from './claude-host';
import { createServices, getCoreServices, hasServices, type CoreServices } from './container';
import { normalizeSettings } from './defaults';
import { detectClaudeAppWithin, isIos, watchEnvironment, type BeforeInstallPromptEvent } from './environment';
import { vibrate } from './haptics';
import { INTENT_PARAMS, deferIntent, readLaunchIntent, runIntent } from './launch-intent';
import { applyServiceWorkerUpdate, registerServiceWorker } from './pwa';
import { errorText } from './redact';
import { goBack, navigateTo, routeFromLocation, startRouter } from './router';
import { cancelAllWork, settleAllWork } from './run-registry';
import { setKeepAwake } from './wake-lock';
import { clearToasts, dismiss, show } from './toasts';
import { adoptStoredSettings, applyCachedModels, readModelsCache, syncConnectionState, withEnvironmentDefaults } from './actions-settings';
import { isFresh } from './models-cache';
import { deleteDatabase, DB_NAME, isAppStorage, isQuotaError } from '../storage';
import {
  accountStatus,
  activeRuns,
  appError,
  appReady,
  connectionState,
  currentProject,
  exportJobs,
  inClaudeApp,
  installPrompt,
  isStandalone,
  online,
  route,
  settings,
  startupNote,
  storageInfo,
  unsavedWork,
  type Route,
} from './state';

type CoreActions = Pick<
  AppActions,
  'init' | 'navigate' | 'back' | 'toast' | 'dismissToast' | 'haptic' | 'resetApp' | 'promptInstall' | 'applyUpdate' | 'refreshStorageInfo' | 'requestPersistence'
>;

const CLAUDE_DETECT_TIMEOUT_MS = 2500;
/** Longest a device without settings waits for the ones in the user's Claude account. */
const ACCOUNT_START_MS = 10_000;
/** Longest a reset waits for stopped runs to wind down before it deletes the data. */
const RESET_SETTLE_MS = 1500;

let initPromise: Promise<void> | null = null;
/** "Reset app" is wiping storage and will restart the page: no flushes, no leave prompt. */
let resetting = false;
let lastPersistErrorAt = 0;

export function coreActions(self: AppActions): CoreActions {
  async function refreshStorageInfo(services: CoreServices): Promise<void> {
    try {
      const usage = await services.storage.usage();
      storageInfo.value = { persistent: services.storage.persistent, used: usage.used, quota: usage.quota, persisted: usage.persisted };
    } catch {
      storageInfo.value = { ...storageInfo.peek(), persistent: services.storage.persistent };
    }
  }

  function onPersistError(e: unknown): void {
    // One message per burst: a full disk fails every write.
    const now = Date.now();
    if (now - lastPersistErrorAt < 15_000) return;
    lastPersistErrorAt = now;
    if (isQuotaError(e)) {
      self.toast((e as Error).message, 'error', { action: { label: 'Storage', run: () => self.navigate({ name: 'settings', section: 'storage' }) } });
    } else {
      self.toast(`Couldn't save your work to this device: ${errorText(e)}. It is kept while the app stays open.`, 'error');
    }
  }

  let warnedTabOnly = false;
  /** Nothing survives this tab: say so once. In Claude, work is normally in the account as well. */
  function warnIfTabOnly(services: CoreServices): void {
    const kept = services.account && !['off', 'readonly'].includes(accountStatus.peek()?.state ?? '');
    if (warnedTabOnly || services.storage.persistent || kept) return;
    warnedTabOnly = true;
    self.toast(
      inClaudeApp.peek()
        ? 'Storage is not available here, so your work lives only in this tab. Export projects to keep them.'
        : "This browser isn't saving data (private mode?). Your work lives only in this tab.",
      'warn',
      { timeoutMs: 10_000 },
    );
  }

  /** Delete everything on this device and start over. */
  async function clearDevice(): Promise<void> {
    resetting = true;
    cancelAllWork();
    const services = hasServices() ? getCoreServices() : null;
    let dbName: string | undefined;
    if (services) {
      const { storage, projects } = services;
      // Nothing may write after the wipe: pending saves, stopped runs' final state and the
      // page-hide flush would otherwise re-create the database with the deleted projects.
      projects.dispose();
      services.sync?.close();
      await settleAllWork(RESET_SETTLE_MS);
      if (isAppStorage(storage)) {
        dbName = storage.dbName;
        // Deleting the database below covers a failure.
        await storage.clearAll().catch(() => undefined);
        // Closed for good: later operations reject instead of re-opening (re-creating) the database.
        storage.close();
      }
    }
    if (typeof indexedDB !== 'undefined') await deleteDatabase(dbName ?? DB_NAME);
    for (const job of exportJobs.peek()) if (job.result?.url) URL.revokeObjectURL(job.result.url);
    revokeAllUrls();
    clearToasts();
    page.restart();
  }

  function onRouteChange(next: Route): void {
    if (next.name === 'studio' && currentProject.peek()?.id !== next.projectId) void self.openProject(next.projectId);
  }

  function wirePageLifecycle(services: CoreServices): void {
    const flush = () => {
      if (!resetting) void services.projects.flush().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', (e) => {
      if (resetting || !(busy.peek() || unsavedWork.peek())) return;
      // Desktop browsers ask before leaving while a build or export runs, or work isn't saved anywhere yet.
      e.preventDefault();
      e.returnValue = '';
    });
    effect(() => setKeepAwake(settings.value.ui.keepAwake && busy.value));
  }

  async function backgroundStartup(services: CoreServices, modelsCacheFresh: boolean): Promise<void> {
    void registerServiceWorker();
    await refreshStorageInfo(services);
    if (isStandalone.peek() && services.storage.persistent && !storageInfo.peek().persisted) {
      const persisted = await services.storage.requestPersistence().catch(() => false);
      storageInfo.value = { ...storageInfo.peek(), persisted };
    }
    if (!services.connection() || !online.peek()) return;
    if (settings.peek().connection.mode === 'api') await self.testConnection();
    if (!modelsCacheFresh && connectionState.peek().status !== 'error') await self.refreshModels(false);
  }

  async function doInit(): Promise<void> {
    try {
      watchEnvironment({
        onOnline: () => {
          if (connectionState.peek().status === 'error' && hasServices()) void self.testConnection();
        },
        onInstalled: () => self.toast('CodeVid Studio is installed. Open it from your Home Screen.', 'success'),
      });
      const [inClaude, services] = await Promise.all([
        detectClaudeAppWithin(CLAUDE_DETECT_TIMEOUT_MS, (late) => {
          inClaudeApp.value = late;
          settings.value = withEnvironmentDefaults(settings.peek(), late);
          syncConnectionState();
          if (late) void prefetchDownloads();
        }),
        createServices({
          onPersistError,
          onAssetChanged: revokeAssetUrl,
          onRunActive: (active) => {
            orchestratorBusy.value = active;
          },
          onVersionChange: () =>
            self.toast('CodeVid was updated in another tab.', 'warn', { action: { label: 'Reload', run: () => page.reload() }, timeoutMs: 0 }),
          onRemoteDelete: (projectId) => {
            const at = route.peek();
            if (at.name !== 'studio' || at.projectId !== projectId) return;
            self.navigate({ name: 'projects' }, { replace: true });
            self.toast(`This project was deleted ${accountStatus.peek() ? 'on another device or in another window' : 'in another window'}.`, 'info');
          },
          onAccount: {
            onStatus: (status) => {
              accountStatus.value = status;
              if (appReady.peek() && hasServices()) warnIfTabOnly(getCoreServices());
            },
            onReset: () => void clearDevice(),
          },
        }),
      ]);
      inClaudeApp.value = inClaude;
      if (inClaude) void prefetchDownloads();

      let stored;
      try {
        stored = await services.storage.loadSettings();
        if (services.account && !stored?.onboarded) {
          // New to this device, or this browser forgets: the user may well have been here before.
          startupNote.value = 'Looking for your work in your Claude account…';
          if (await services.account.waitFor('start', ACCOUNT_START_MS)) stored = await services.storage.loadSettings();
        }
      } catch (e) {
        self.toast(`Couldn't read your saved settings: ${errorText(e)}`, 'warn');
      }
      settings.value = withEnvironmentDefaults(normalizeSettings(stored), inClaudeApp.peek());
      storageInfo.value = { persistent: services.storage.persistent };
      warnIfTabOnly(services);
      syncConnectionState();

      await services.projects.loadList().catch((e: unknown) => self.toast(`Couldn't load your projects: ${errorText(e)}`, 'error'));
      const modelsCache = await readModelsCache(services.storage);
      applyCachedModels(modelsCache);
      void services.shortcuts.ensureSeeded().catch((e: unknown) => console.warn('[shortcuts] seeding failed:', errorText(e)));

      const intent = readLaunchIntent(location.search);
      const onboarded = settings.peek().onboarded;
      const initial: Route = onboarded ? routeFromLocation() : { name: 'onboarding' };
      startRouter(initial, { dropParams: INTENT_PARAMS, onChange: onRouteChange });
      if (intent && onboarded) void runIntent(self, intent).catch((e: unknown) => self.toast(errorText(e), 'error'));
      else deferIntent(intent);
      if (initial.name === 'studio') void self.openProject(initial.projectId);

      wirePageLifecycle(services);
      // Settings saved in another window or on another device (projects and shortcuts follow on their own).
      services.sync?.subscribe((message) => {
        if (message.type !== 'settings' || resetting) return;
        const { onboarded: before } = settings.peek();
        void adoptStoredSettings(self).then(() => {
          // The welcome tour was finished there.
          if (!before && settings.peek().onboarded && route.peek().name === 'onboarding') self.navigate({ name: 'projects' }, { replace: true });
        });
      });
      startupNote.value = null;
      appReady.value = true;
      void backgroundStartup(services, isFresh(modelsCache, Date.now())).catch((e: unknown) => console.warn('[init] background startup:', errorText(e)));
    } catch (e) {
      appError.value = `CodeVid couldn't start: ${errorText(e)} Reload the page to try again.`;
    }
  }

  return {
    init() {
      initPromise ??= doInit();
      return initPromise;
    },

    async refreshStorageInfo() {
      if (hasServices()) await refreshStorageInfo(getCoreServices());
    },

    async requestPersistence() {
      if (!hasServices()) return false;
      const { storage } = getCoreServices();
      if (!storage.persistent) return false;
      const persisted = await storage.requestPersistence().catch(() => false);
      storageInfo.value = { ...storageInfo.peek(), persisted };
      return persisted;
    },

    navigate(next, opts) {
      navigateTo(next, opts);
    },

    back() {
      goBack();
    },

    toast(message, kind = 'info', opts = {}) {
      show(message, kind, opts);
    },

    dismissToast(id) {
      dismiss(id);
    },

    haptic(kind = 'light') {
      if (settings.peek().ui.haptics) vibrate(kind);
    },

    async resetApp() {
      const account = hasServices() ? getCoreServices().account : undefined;
      // First, because this device can always be cleared, and its copy would come back from the account.
      await account?.wipe().catch(() => {
        throw new Error("Your Claude account isn't answering, so nothing has been deleted yet. Check your connection and try again.");
      });
      await clearDevice();
    },

    async promptInstall() {
      const event = installPrompt.peek() as BeforeInstallPromptEvent | null;
      if (!event || typeof event.prompt !== 'function') {
        if (isStandalone.peek()) self.toast('CodeVid Studio is already installed.', 'info');
        else if (isIos()) self.toast('To install on iPhone or iPad: tap the Share button, then “Add to Home Screen”.', 'info', { timeoutMs: 10_000 });
        else self.toast('To install: open your browser menu and choose “Install app” or “Add to Home screen”.', 'info', { timeoutMs: 10_000 });
        return;
      }
      // The event can be used once.
      installPrompt.value = null;
      try {
        await event.prompt();
        const choice = await event.userChoice;
        if (choice.outcome === 'accepted') self.haptic('success');
      } catch (e) {
        self.toast(`Couldn't show the install prompt: ${errorText(e)}`, 'warn');
      }
    },

    applyUpdate() {
      const apply = () => {
        const flushed = hasServices() ? getCoreServices().projects.flush().catch(() => undefined) : Promise.resolve();
        void flushed.then(() => applyServiceWorkerUpdate());
      };
      if (activeRuns.peek().length > 0 || exportJobs.peek().some((j) => j.status === 'running')) {
        self.toast('A build or export is still running. Reload when it finishes.', 'warn', {
          action: { label: 'Reload anyway', run: apply },
        });
        return;
      }
      apply();
    },
  };
}
