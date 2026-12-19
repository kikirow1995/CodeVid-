/**
 * Stand-ins used when an optional service fails to initialise (or is still a stub), so the
 * app shell keeps working and every feature degrades with a clear, fixable message.
 */
import type { Orchestrator, PreviewService, ProviderService, ShortcutService } from '../services';

const reject = (message: string) => () => Promise.reject(new Error(message));

export function unavailablePreview(reason: string): PreviewService {
  const message = `The preview isn't available right now (${reason}). Reload the app to try again.`;
  return {
    buildDocument: reject(message),
    runHeadless: reject(message),
    mount() {
      throw new Error(message);
    },
    record: reject(message),
    exportStandaloneHtml: reject(message),
  };
}

export function unavailableProviders(reason: string): ProviderService {
  const message = `Media generation isn't available right now (${reason}).`;
  return {
    providers: [],
    configured: () => [],
    isAvailable: () => false,
    pick: () => null,
    generateImage: reject(message),
    generateVideo: reject(message),
    generateSpeech: reject(message),
    generateSound: reject(message),
    generateMusic: reject(message),
    listVoices: async () => [],
    testKey: async () => ({ ok: false, message }),
  };
}

export function emptyShortcuts(reason: string): ShortcutService {
  return {
    ensureSeeded: async () => undefined,
    list: async () => [],
    get: async () => undefined,
    search: async () => [],
    index: async () => [],
    save: async () => ({ action: 'rejected', reason: `The shortcut library isn't available (${reason}).` }),
    update: reject(`The shortcut library isn't available (${reason}).`),
    remove: async () => undefined,
    recordUse: async () => undefined,
    referencedIn: () => [],
    codeFor: async () => [],
    exportJson: async () => '[]',
    importJson: reject(`The shortcut library isn't available (${reason}).`),
    subscribe: () => () => undefined,
  };
}

export function unavailableOrchestrator(reason: string): Orchestrator {
  return {
    start() {
      throw new Error(`Building isn't available right now (${reason}). Reload the app to try again.`);
    },
    active: () => [],
  };
}
