/** Test fakes for the shortcut library (used by *.test.ts only). */
import type { PreviewProject, PreviewService, ShortcutDraft, Storage } from '../services';
import type { HeadlessReport, Shortcut } from '../types';

export interface FakeStorage extends Storage {
  rows: Map<string, Shortcut>;
  kv: Map<string, unknown>;
  puts: number;
  failPuts: boolean;
}

export function fakeStorage(initial: Shortcut[] = []): FakeStorage {
  const rows = new Map(initial.map((s) => [s.id, structuredClone(s)]));
  const kv = new Map<string, unknown>();
  const none = () => Promise.reject(new Error('not used in shortcut tests'));
  const store: FakeStorage = {
    rows,
    kv,
    puts: 0,
    failPuts: false,
    persistent: false,
    async getAllShortcuts() {
      return [...rows.values()].map((s) => structuredClone(s));
    },
    async putShortcut(s: Shortcut) {
      if (store.failPuts) throw new Error('QuotaExceededError');
      store.puts++;
      rows.set(s.id, structuredClone(s));
    },
    async deleteShortcut(id: string) {
      rows.delete(id);
    },
    async kvGet<T>(key: string) {
      return structuredClone(kv.get(key)) as T | undefined;
    },
    async kvSet<T>(key: string, value: T) {
      kv.set(key, structuredClone(value));
    },
    loadSettings: async () => undefined,
    saveSettings: none,
    listProjects: async () => [],
    getProject: async () => undefined,
    putProject: none,
    deleteProject: none,
    getRuns: async () => [],
    putRun: none,
    usage: async () => ({ used: 0, quota: 0, persisted: false }),
    requestPersistence: async () => false,
    getBlob: async () => undefined,
    putBlob: none,
    deleteBlob: none,
  };
  return store;
}

export function report(partial: Partial<HeadlessReport> = {}): HeadlessReport {
  return {
    ok: true,
    info: {
      version: 'test',
      mode: 'headless',
      stage: { width: 1920, height: 1080, aspect: 16 / 9 },
      duration: 3,
      uses: { three: false, audio: false, game: false, movie: false, fx: [], stage: true, extraCanvases: 0 },
      assetsMissing: [],
      fontsFailed: [],
    },
    errors: [],
    logs: [],
    frames: [],
    stats: { simulated: 3, frames: 90, avgFrameMs: 1, maxFrameMs: 2, realMs: 100, blankFrames: 0, startMs: 10 },
    timedOut: false,
    ...partial,
  };
}

/** A preview whose headless runs return `make(project)` and record what was run. */
export function fakePreview(make: (p: PreviewProject) => HeadlessReport | Promise<HeadlessReport>): PreviewService & { runs: PreviewProject[] } {
  const runs: PreviewProject[] = [];
  const no = () => Promise.reject(new Error('not used'));
  return {
    runs,
    buildDocument: no,
    async runHeadless(project) {
      runs.push(project);
      return make(project);
    },
    mount() {
      throw new Error('not used');
    },
    record: no,
    exportStandaloneHtml: no,
  };
}

export function codeDraft(name: string, over: Partial<ShortcutDraft> = {}): ShortcutDraft {
  return {
    name,
    kind: 'code',
    title: `${name} helper`,
    description: `Draws the ${name} effect on the stage.`,
    whenToUse: `When a piece needs ${name}.`,
    tags: ['test'],
    content: `function ${name}(opts) { opts = opts || {}; return { name: '${name}' }; }`,
    example: `CV.lib.${name}({});`,
    ...over,
  };
}

export function recipeDraft(name: string, over: Partial<ShortcutDraft> = {}): ShortcutDraft {
  return {
    name,
    kind: 'recipe',
    title: `Recipe ${name}`,
    description: `How to do ${name}.`,
    whenToUse: `When asked for ${name}.`,
    tags: [],
    content: `# ${name}\n\n1. Step one.\n2. Step two.`,
    ...over,
  };
}
