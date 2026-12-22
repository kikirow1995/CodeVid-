/** Settings, connection and model-list actions. */
import { KNOWN_MODELS } from '../claude';
import type { Storage } from '../services';
import { EFFORT_LEVELS, type ProviderId, type Settings } from '../types';
import type { AppActions } from './actions-types';
import { getCoreServices, resetConnection } from './container';
import { mergeDeep, normalizeSettings } from './defaults';
import { deferIntent, runIntent, takeDeferredIntent } from './launch-intent';
import { MODELS_KV_KEY, isCachedModels, isFresh, pinnedModelNotice, type CachedModels } from './models-cache';
import { cleanDuration, isAspect, isProjectKind, isStyleId } from './project-model';
import { errorText, redactSecrets } from './redact';
import { connectionState, inClaudeApp, models, modelsState, online, settings } from './state';

// ───────────── pure helpers ─────────────

const LOCAL_HTTP = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const url = value.trim().replace(/\/+$/, '');
  if (!url) return undefined;
  return /^https:\/\//i.test(url) || LOCAL_HTTP.test(url) ? url : undefined;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Normalised, valid settings: missing fields filled, empty strings removed, numbers clamped. */
export function cleanSettings(input: Settings): Settings {
  const s = normalizeSettings(input);
  const connection: Settings['connection'] = { mode: s.connection.mode === 'claude-app' ? 'claude-app' : 'api' };
  const apiKey = typeof s.connection.apiKey === 'string' ? s.connection.apiKey.trim() : '';
  if (apiKey) connection.apiKey = apiKey;
  const baseUrl = cleanUrl(s.connection.baseUrl);
  if (baseUrl) connection.baseUrl = baseUrl;

  const run = { ...s.run };
  if (run.agents !== 'auto') run.agents = Number.isFinite(Number(run.agents)) ? clampInt(run.agents, 1, 8, 1) : 'auto';
  if (run.effort !== 'auto' && !EFFORT_LEVELS.includes(run.effort)) run.effort = 'auto';
  if (typeof run.model !== 'string' || !run.model.trim()) run.model = 'auto';
  run.allowPremium = !!run.allowPremium;
  run.refusalFallback = !!run.refusalFallback;

  const keys: Settings['providers']['keys'] = {};
  for (const [id, key] of Object.entries(s.providers.keys ?? {})) {
    if (typeof key === 'string' && key.trim()) keys[id as ProviderId] = key.trim();
  }
  // '' means "the provider's default model": drop it (mergeDeep can't delete keys).
  const models: Settings['providers']['models'] = {};
  for (const [id, model] of Object.entries(s.providers.models ?? {})) {
    if (typeof model === 'string' && model.trim()) models[id] = model.trim();
  }
  const providers: Settings['providers'] = { ...s.providers, keys, models };
  const relay = cleanUrl(s.providers.corsProxyUrl);
  if (relay) providers.corsProxyUrl = relay;
  else delete providers.corsProxyUrl;

  const defaults: Settings['defaults'] = {
    kind: isProjectKind(s.defaults.kind) ? s.defaults.kind : 'auto',
    style: isStyleId(s.defaults.style) ? s.defaults.style : 'auto',
    aspect: isAspect(s.defaults.aspect) ? s.defaults.aspect : '16:9',
    durationSec: cleanDuration(s.defaults.durationSec) ?? 15,
  };
  return {
    ...s,
    version: 1,
    connection,
    run,
    providers,
    qa: { visualCheck: !!s.qa.visualCheck, maxFixRounds: clampInt(s.qa.maxFixRounds, 0, 5, 2) },
    defaults,
    onboarded: !!s.onboarded,
  };
}

export function connectionFieldsChanged(a: Settings, b: Settings): boolean {
  return a.connection.mode !== b.connection.mode || a.connection.apiKey !== b.connection.apiKey || a.connection.baseUrl !== b.connection.baseUrl;
}

/** Inside Claude, account mode is the default when no key is set; outside it, account mode cannot work. */
export function withEnvironmentDefaults(s: Settings, inClaude: boolean): Settings {
  if (inClaude && !s.connection.apiKey && s.connection.mode !== 'claude-app') {
    return { ...s, connection: { ...s.connection, mode: 'claude-app' } };
  }
  if (!inClaude && s.connection.mode === 'claude-app') {
    return { ...s, connection: { ...s.connection, mode: 'api' } };
  }
  return s;
}

/** A human-readable problem with a pasted API key, or null when it looks plausible. */
export function checkApiKeyFormat(key: string, customBaseUrl: boolean): string | null {
  if (/\s/.test(key)) return 'The key contains spaces or line breaks. Copy it again and paste just the key.';
  if (/[^\x21-\x7e]/.test(key)) return 'The key contains unexpected characters. Copy it again from the Claude Console.';
  if (customBaseUrl) return key.length >= 8 ? null : 'That key is too short.';
  if (key.startsWith('sk-ant-admin')) return "That's an Admin key. Create a regular API key in the Claude Console → API keys.";
  if (!key.startsWith('sk-ant-')) return 'That doesn\'t look like an Anthropic API key (they start with "sk-ant-"). Copy one from the Claude Console → API keys.';
  if (key.length < 40) return 'That key looks incomplete. Copy the whole key from the Claude Console.';
  return null;
}

export function missingConnectionMessage(mode: Settings['connection']['mode'], inClaude: boolean): string {
  if (inClaude) return "Claude isn't available in this view yet. Open this artifact in the Claude app, or add an API key in Settings.";
  if (mode === 'claude-app') return 'Claude-account mode works only inside the Claude app. Add an Anthropic API key in Settings.';
  return 'Add your Anthropic API key in Settings to start creating.';
}

/** Reflect whether a connection exists for the current settings (does not test it). */
export function syncConnectionState(): void {
  const s = settings.peek();
  const mode = s.connection.mode;
  let conn = null;
  try {
    conn = getCoreServices().connection();
  } catch {
    conn = null;
  }
  if (!conn) {
    connectionState.value = { mode, status: 'missing', message: missingConnectionMessage(mode, inClaudeApp.peek()) };
  } else if (mode === 'claude-app') {
    connectionState.value = { mode, status: 'ok', message: 'Using your Claude account.' };
  } else {
    const cur = connectionState.peek();
    if (cur.mode !== mode || cur.status === 'missing') connectionState.value = { mode, status: 'checking' };
  }
}

export async function readModelsCache(storage: Storage): Promise<CachedModels | undefined> {
  try {
    const cached = await storage.kvGet<unknown>(MODELS_KV_KEY);
    return isCachedModels(cached) ? cached : undefined;
  } catch {
    return undefined;
  }
}

/** Show cached models (or the built-in catalogue) immediately at startup. */
export function applyCachedModels(cache: CachedModels | undefined): void {
  if (cache?.models.length) {
    models.value = cache.models;
    modelsState.value = { status: 'ready', source: cache.source, fetchedAt: cache.fetchedAt };
  } else {
    models.value = KNOWN_MODELS;
    modelsState.value = { status: 'ready', source: 'known' };
  }
}

// ───────────── actions ─────────────

type SettingsActions = Pick<AppActions, 'updateSettings' | 'setApiKey' | 'testConnection' | 'refreshModels' | 'setProviderKey' | 'completeOnboarding'>;

let testSeq = 0;
let refreshing: Promise<void> | null = null;
let queuedForce: Promise<void> | null = null;
const notifiedPins = new Set<string>();

/** Settings saves of this window: started (sequence) and still running. */
let saveSeq = 0;
let savesInFlight = 0;
/** Another window saved settings while one of ours was running: re-read once ours are done. */
let adoptAfterSaves = false;

const sameSettings = (a: Settings, b: Settings) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The connection changed: rebuild it, update the status, re-test and reload models. */
function onConnectionChanged(self: AppActions): void {
  resetConnection();
  syncConnectionState();
  if (!getCoreServices().connection()) return;
  void self.testConnection().then((r) => {
    if (r.ok) void self.refreshModels(true);
  });
}

/**
 * Apply a settings change here at once, then save it as a read-modify-write of the STORED
 * settings: this window never writes back its older copy of fields that another window changed
 * meanwhile (e.g. an API key removed there). Afterwards this window shows what was stored.
 * Never rejects (a failed save is reported with a toast).
 */
async function saveChange(self: AppActions, change: (base: Settings) => Settings): Promise<void> {
  const before = settings.peek();
  settings.value = change(before);
  const seq = ++saveSeq;
  savesInFlight++;
  try {
    const { storage, sync } = getCoreServices();
    const inClaude = inClaudeApp.peek();
    const onStored = (stored: Settings | undefined) => change(stored ? withEnvironmentDefaults(normalizeSettings(stored), inClaude) : before);
    let saved: Settings;
    if (storage.updateSettings) {
      saved = await storage.updateSettings(onStored);
    } else {
      saved = onStored(await storage.loadSettings());
      await storage.saveSettings(saved);
    }
    // A newer change of this window is still saving: its result includes this one.
    if (seq === saveSeq && !sameSettings(saved, settings.peek())) settings.value = saved;
    sync?.post({ type: 'settings' });
  } catch (e) {
    self.toast(`Couldn't save your settings: ${errorText(e)}`, 'error');
  } finally {
    savesInFlight--;
    if (savesInFlight === 0 && adoptAfterSaves) {
      adoptAfterSaves = false;
      void adoptStoredSettings(self);
    }
  }
}

/**
 * Another window saved settings: show them here too, and rebuild the connection when its fields
 * changed. While this window is saving, waits for that save (whose result may predate theirs).
 */
export async function adoptStoredSettings(self: AppActions): Promise<void> {
  if (savesInFlight > 0) {
    adoptAfterSaves = true;
    return;
  }
  const seq = saveSeq;
  let stored: Settings | undefined;
  try {
    stored = await getCoreServices().storage.loadSettings();
  } catch {
    return;
  }
  if (!stored) return;
  if (seq !== saveSeq || savesInFlight > 0) {
    adoptAfterSaves = true;
    if (savesInFlight === 0) void adoptStoredSettings(self);
    return;
  }
  const prev = settings.peek();
  const next = withEnvironmentDefaults(normalizeSettings(stored), inClaudeApp.peek());
  if (sameSettings(prev, next)) return;
  settings.value = next;
  if (connectionFieldsChanged(prev, next)) onConnectionChanged(self);
}

export function settingsActions(self: AppActions): SettingsActions {

  /** Never rejects: callers chain on it (queued forced refreshes) and fire it in the background. */
  async function refresh(force: boolean): Promise<void> {
    try {
      await refreshUnguarded(force);
    } catch (e) {
      modelsState.value = { ...modelsState.peek(), status: 'error', error: errorText(e, "Couldn't load the model list.") };
    }
  }

  async function refreshUnguarded(force: boolean): Promise<void> {
    const { storage, connection } = getCoreServices();
    const cache = await readModelsCache(storage);
    if (!force && isFresh(cache, Date.now())) {
      if (modelsState.peek().fetchedAt !== cache!.fetchedAt) applyCachedModels(cache);
      return;
    }
    const conn = connection();
    if (!conn) {
      if (!models.peek().length) applyCachedModels(cache);
      return;
    }
    modelsState.value = { ...modelsState.peek(), status: 'loading', error: undefined };
    const previous = models.peek();
    try {
      const list = await conn.listModels();
      if (!Array.isArray(list) || list.length === 0) throw new Error('The model list came back empty.');
      const source = list.every((m) => m.source === 'known') ? 'known' : 'api';
      const fetchedAt = Date.now();
      models.value = list;
      modelsState.value = { status: 'ready', source, fetchedAt };
      await storage.kvSet<CachedModels>(MODELS_KV_KEY, { fetchedAt, source, models: list }).catch(() => undefined);
      const pinned = settings.peek().run.model;
      const notice = pinnedModelNotice(pinned, list, previous.length ? previous : cache?.models ?? []);
      if (notice && !notifiedPins.has(pinned)) {
        notifiedPins.add(pinned);
        self.toast(notice, 'warn', { action: { label: 'Models', run: () => self.navigate({ name: 'settings', section: 'models' }) } });
      }
    } catch (e) {
      const fallback = cache?.models.length ? cache : undefined;
      models.value = fallback?.models ?? KNOWN_MODELS;
      modelsState.value = {
        status: 'error',
        source: fallback?.source ?? 'known',
        error: errorText(e, "Couldn't load the model list."),
        fetchedAt: fallback?.fetchedAt,
      };
    }
  }

  return {
    async updateSettings(patch) {
      const prev = settings.peek();
      await saveChange(self, (base) => cleanSettings(mergeDeep(base, patch)));
      if (connectionFieldsChanged(prev, settings.peek())) onConnectionChanged(self);
    },

    async setApiKey(key) {
      const trimmed = (key ?? '').trim();
      const prev = settings.peek();
      if (!trimmed) {
        const mode = inClaudeApp.peek() ? 'claude-app' : 'api';
        await saveChange(self, (base) => {
          const connection: Settings['connection'] = { mode };
          if (base.connection.baseUrl) connection.baseUrl = base.connection.baseUrl;
          return { ...base, connection };
        });
        resetConnection();
        syncConnectionState();
        return { ok: true, message: 'API key removed.' };
      }
      const problem = checkApiKeyFormat(trimmed, !!prev.connection.baseUrl);
      if (problem) return { ok: false, message: problem };
      await saveChange(self, (base) => ({ ...base, connection: { ...base.connection, apiKey: trimmed, mode: 'api' } }));
      resetConnection();
      syncConnectionState();
      const result = await self.testConnection();
      if (result.ok) void self.refreshModels(true);
      return result;
    },

    async testConnection() {
      const seq = ++testSeq;
      const mode = settings.peek().connection.mode;
      let conn = null;
      try {
        conn = getCoreServices().connection();
      } catch {
        conn = null;
      }
      if (!conn) {
        syncConnectionState();
        return { ok: false, message: connectionState.peek().message ?? missingConnectionMessage(mode, inClaudeApp.peek()) };
      }
      if (!online.peek()) {
        const message = "You're offline. Connect to the internet and try again.";
        connectionState.value = { mode, status: 'error', message };
        return { ok: false, message };
      }
      connectionState.value = { mode, status: 'checking' };
      let result: { ok: boolean; message: string };
      try {
        const r = await conn.testConnection();
        result = { ok: !!r.ok, message: redactSecrets(r.message || (r.ok ? 'Connected.' : "Couldn't connect.")) };
      } catch (e) {
        result = { ok: false, message: errorText(e, "Couldn't connect. Check your API key in Settings.") };
      }
      // A newer test (or a settings change) supersedes this one.
      if (seq === testSeq && settings.peek().connection.mode === mode) {
        connectionState.value = { mode, status: result.ok ? 'ok' : 'error', message: result.message };
      }
      return result;
    },

    refreshModels(force = false) {
      if (!refreshing) {
        refreshing = refresh(force).finally(() => {
          refreshing = null;
        });
        return refreshing;
      }
      if (!force) return refreshing;
      // A forced refresh (new key) must not be swallowed by one already in flight.
      queuedForce ??= refreshing.then(() => {
        queuedForce = null;
        return self.refreshModels(true);
      });
      return queuedForce;
    },

    async setProviderKey(provider, key) {
      const trimmed = (key ?? '').trim();
      await saveChange(self, (base) => {
        const keys = { ...base.providers.keys };
        if (trimmed) keys[provider] = trimmed;
        else delete keys[provider];
        return { ...base, providers: { ...base.providers, keys } };
      });
      const { providers } = getCoreServices();
      const name = providers.providers.find((p) => p.id === provider)?.name ?? provider;
      if (!trimmed) return { ok: true, message: `${name} key removed.` };
      if (!online.peek()) return { ok: false, message: `Saved. You're offline, so the ${name} key couldn't be checked yet.` };
      try {
        const r = await providers.testKey(provider, trimmed);
        return { ok: !!r.ok, message: redactSecrets(r.message || (r.ok ? `${name} key works.` : `${name} rejected the key.`)) };
      } catch (e) {
        return { ok: false, message: errorText(e, `Couldn't check the ${name} key.`) };
      }
    },

    async completeOnboarding() {
      await self.updateSettings({ onboarded: true });
      const intent = takeDeferredIntent();
      if (intent) {
        try {
          await runIntent(self, intent);
          return;
        } catch {
          deferIntent(null);
        }
      }
      self.navigate({ name: 'projects' }, { replace: true });
    },
  };
}
