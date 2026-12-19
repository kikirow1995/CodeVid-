/**
 * Fake actions and services for the ui-shell harness: no network, no IndexedDB. Every AppActions
 * method is replaced except toast / dismissToast / haptic, which use the real (service-free) queue.
 */
import { actions } from '../../../src/app/actions';
import type { AppActions } from '../../../src/app/actions-types';
import { setServices } from '../../../src/app/container';
import { mergeDeep } from '../../../src/app/defaults';
import { connectionState, currentProject, inClaudeApp, models, modelsState, projectList, route, runs, settings, updateReady } from '../../../src/app/state';
import type { AppServices } from '../../../src/services';
import type { Project, ProjectSummary, RunState, Shortcut } from '../../../src/types';
import { fixtureShortcuts } from './fixtures';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`;

/** Calls made, for the screenshot script to assert on (`window.__calls`). */
export const calls: { name: string; args: unknown[] }[] = [];
(window as unknown as { __calls: typeof calls }).__calls = calls;

function log(name: string, args: unknown[]) {
  // Never record secrets: key arguments are reduced to their length.
  const safe = args.map((a) => (typeof a === 'string' && /^(sk-|AIza)/.test(a) ? `<key ${a.length}>` : a));
  calls.push({ name, args: safe });
}

function toProject(s: ProjectSummary): Project {
  return {
    id: s.id,
    title: s.title,
    kind: s.kind,
    style: s.style,
    aspect: s.aspect,
    durationSec: 15,
    files: {},
    assets: [],
    messages: [],
    versions: [],
    createdAt: s.updatedAt,
    updatedAt: s.updatedAt,
  } as unknown as Project;
}

function summaryOf(p: Project, thumbnail?: string): ProjectSummary {
  return { id: p.id, title: p.title, kind: p.kind, style: p.style, aspect: p.aspect, thumbnail, fileCount: 0, assetCount: 0, updatedAt: p.updatedAt };
}

const fakes: Partial<AppActions> = {
  async init() {
    log('init', []);
  },
  navigate(next, opts) {
    log('navigate', [next, opts]);
    route.value = next;
  },
  back() {
    log('back', []);
    route.value = { name: 'projects' };
  },

  async updateSettings(patch) {
    log('updateSettings', [patch]);
    settings.value = mergeDeep(settings.peek(), patch);
  },
  async setApiKey(key) {
    log('setApiKey', [key]);
    const k = (key ?? '').trim();
    if (!k) {
      settings.value = { ...settings.peek(), connection: { mode: inClaudeApp.peek() ? 'claude-app' : 'api' } };
      connectionState.value = { mode: 'api', status: 'missing', message: 'Add your Anthropic API key in Settings to start creating.' };
      return { ok: true, message: 'API key removed.' };
    }
    if (!k.startsWith('sk-ant-')) return { ok: false, message: 'That doesn\'t look like an Anthropic API key (they start with "sk-ant-").' };
    settings.value = { ...settings.peek(), connection: { ...settings.peek().connection, mode: 'api', apiKey: k } };
    connectionState.value = { mode: 'api', status: 'checking' };
    await wait(700);
    const result = k.includes('BAD') ? { ok: false, message: 'Anthropic rejected the key (401). Check you copied the whole key.' } : { ok: true, message: `Connected. ${models.peek().length} models available.` };
    connectionState.value = { mode: 'api', status: result.ok ? 'ok' : 'error', message: result.message };
    return result;
  },
  async testConnection() {
    log('testConnection', []);
    const mode = settings.peek().connection.mode;
    connectionState.value = { mode, status: 'checking' };
    await wait(600);
    const result = { ok: true, message: mode === 'claude-app' ? 'Using your Claude account.' : `Connected. ${models.peek().length} models available.` };
    connectionState.value = { mode, status: 'ok', message: result.message };
    return result;
  },
  async refreshModels(force) {
    log('refreshModels', [force]);
    modelsState.value = { ...modelsState.peek(), status: 'loading' };
    await wait(900);
    modelsState.value = { status: 'ready', source: 'api', fetchedAt: Date.now() };
  },
  async setProviderKey(provider, key) {
    log('setProviderKey', [provider, key]);
    const keys = { ...settings.peek().providers.keys };
    if (key) keys[provider] = key;
    else delete keys[provider];
    settings.value = { ...settings.peek(), providers: { ...settings.peek().providers, keys } };
    if (!key) return { ok: true, message: 'Key removed.' };
    await wait(700);
    return key.includes('BAD') ? { ok: false, message: 'The provider rejected the key (401).' } : { ok: true, message: 'Key works.' };
  },
  async completeOnboarding() {
    log('completeOnboarding', []);
    settings.value = { ...settings.peek(), onboarded: true };
    route.value = { name: 'projects' };
  },
  async resetApp() {
    log('resetApp', []);
    actions.toast('Reset requested (harness: nothing deleted).', 'warn');
  },
  async promptInstall() {
    log('promptInstall', []);
    actions.toast('Install prompt (harness)', 'info');
  },
  applyUpdate() {
    log('applyUpdate', []);
    updateReady.value = false;
    actions.toast('Updating… (harness)', 'info');
  },

  async createProject(init = {}) {
    log('createProject', [init]);
    const now = Date.now();
    const p = toProject({
      id: newId('p'),
      title: init.title ?? 'Untitled project',
      kind: init.kind ?? 'auto',
      style: init.style ?? 'auto',
      aspect: init.aspect ?? '16:9',
      fileCount: 0,
      assetCount: 0,
      updatedAt: now,
    });
    projectList.value = [summaryOf(p), ...projectList.peek()];
    currentProject.value = p;
    return p;
  },
  async openProject(id) {
    log('openProject', [id]);
    const s = projectList.peek().find((p) => p.id === id);
    if (!s) {
      actions.toast('That project no longer exists.', 'warn');
      return;
    }
    currentProject.value = toProject(s);
  },
  closeProject() {
    log('closeProject', []);
    currentProject.value = null;
  },
  async updateProject(id, patch) {
    log('updateProject', [id, patch]);
    projectList.value = projectList.peek().map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)) as ProjectSummary[];
  },
  async duplicateProject(id) {
    log('duplicateProject', [id]);
    const s = projectList.peek().find((p) => p.id === id);
    if (!s) return null;
    const copy = { ...s, id: newId('p'), title: `${s.title} copy`, updatedAt: Date.now() };
    projectList.value = [copy, ...projectList.peek()];
    actions.toast(`Duplicated as “${copy.title}”.`, 'success');
    return toProject(copy);
  },
  async deleteProject(id) {
    log('deleteProject', [id]);
    const s = projectList.peek().find((p) => p.id === id);
    projectList.value = projectList.peek().filter((p) => p.id !== id);
    actions.toast(s ? `Deleted “${s.title}”.` : 'Project deleted.', 'info');
  },
  async exportProjectFile(id) {
    log('exportProjectFile', [id]);
    actions.toast('Saved project file (harness).', 'success');
  },
  async importProjectFile(file) {
    log('importProjectFile', [file.name]);
    const now = Date.now();
    const p = toProject({ id: newId('p'), title: file.name.replace(/\.codevid\.json$|\.json$/i, '') || 'Imported project', kind: 'video', style: 'auto', aspect: '16:9', fileCount: 0, assetCount: 0, updatedAt: now });
    projectList.value = [summaryOf(p), ...projectList.peek()];
    actions.toast(`Imported “${p.title}”.`, 'success');
    return p;
  },

  async startRun(input) {
    log('startRun', [input]);
    const project = currentProject.peek();
    if (!project) return null;
    const run = {
      id: newId('run'),
      projectId: project.id,
      request: { prompt: input.prompt },
      status: 'planning',
      agents: [],
      usage: {},
      learnedShortcuts: [],
      pendingMedia: 0,
      log: [],
      startedAt: Date.now(),
    } as unknown as RunState;
    runs.value = { ...runs.peek(), [run.id]: run };
    return run.id;
  },
  cancelRun(runId) {
    log('cancelRun', [runId]);
    const r = runs.peek()[runId];
    if (r) runs.value = { ...runs.peek(), [runId]: { ...r, status: 'cancelled' } };
  },
  runsFor(projectId) {
    return Object.values(runs.peek()).filter((r) => r.projectId === projectId);
  },

  async writeFile() {},
  async deleteFile() {},
  async restoreVersion() {},
  async addAssetFromFile() {
    return null;
  },
  async deleteAsset() {},
  async renameAsset() {},
  async getAssetUrl() {
    return undefined;
  },
  async rateResult() {},
  async exportVideo() {},
  cancelExport() {},
  async exportHtml() {},
  async saveFile() {},
  async generateMedia() {
    return null;
  },
};

export function installFakes(opts: { pendingShortcuts: boolean }): void {
  Object.assign(actions, fakes);
  const pending = opts.pendingShortcuts ? fixtureShortcuts() : [];
  const listeners = new Set<() => void>();
  const shortcuts = {
    ensureSeeded: async () => undefined,
    list: async (filter?: { status?: Shortcut['status'] }) => pending.filter((s) => !filter?.status || s.status === filter.status),
    get: async () => undefined,
    search: async () => [],
    index: async () => [],
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    referencedIn: () => [],
    codeFor: async () => [],
    exportJson: async () => '[]',
    importJson: async () => ({ added: 0, updated: 0, skipped: 0 }),
  };
  setServices({ shortcuts } as unknown as AppServices);
}
