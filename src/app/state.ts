/**
 * Global app state (Preact signals). UI components read these; only actions (./actions.ts)
 * and the composition root write them. Keep this file free of side effects.
 */
import { computed, signal } from '@preact/signals';
import type {
  ConnectionMode,
  ID,
  ModelInfo,
  Project,
  ProjectSummary,
  RecordResult,
  RunState,
  Settings,
} from '../types';
import type { AccountStatus } from './account/sync';
import { DEFAULT_SETTINGS } from './defaults';

// ───────────────────────────── Routing ─────────────────────────────

export type StudioTab = 'chat' | 'code' | 'assets' | 'history';

export type Route =
  | { name: 'onboarding' }
  | { name: 'projects' }
  | { name: 'studio'; projectId: ID; tab?: StudioTab }
  | { name: 'shortcuts'; shortcutId?: ID }
  | { name: 'settings'; section?: 'connection' | 'models' | 'providers' | 'learning' | 'quality' | 'interface' | 'defaults' | 'storage' | 'about' };

export const route = signal<Route>({ name: 'projects' });

// ───────────────────────────── Feedback ─────────────────────────────

export interface Toast {
  id: ID;
  message: string;
  kind: 'info' | 'success' | 'warn' | 'error';
  action?: { label: string; run: () => void };
  timeoutMs: number;
}
export const toasts = signal<Toast[]>([]);

// ───────────────────────────── App lifecycle ─────────────────────────────

/** True once settings, projects and services are initialised. */
export const appReady = signal(false);
/** What the splash says while start-up waits for something. */
export const startupNote = signal<string | null>(null);
/** Fatal init error (storage broken etc.). */
export const appError = signal<string | null>(null);
/** A new version of the app is waiting (service worker); the shell offers "Reload". */
export const updateReady = signal(false);
/** Android/desktop install prompt event (BeforeInstallPromptEvent), when available. */
export const installPrompt = signal<Event | null>(null);
/** Running as an installed app (display-mode standalone / iOS navigator.standalone). */
export const isStandalone = signal(false);
/** Running inside Claude as an artifact (Claude-account mode available). */
export const inClaudeApp = signal(false);
export const online = signal(typeof navigator === 'undefined' ? true : navigator.onLine);

export const storageInfo = signal<{ persistent: boolean; used?: number; quota?: number; persisted?: boolean }>({
  persistent: true,
});
/** Inside Claude: how saving to the user's Claude account is going. Null everywhere else. */
export const accountStatus = signal<AccountStatus | null>(null);
/** Work is kept in the user's Claude account as well, not only on this device. */
export const savesToAccount = computed(() => {
  const state = accountStatus.value?.state;
  return state !== undefined && state !== 'off' && state !== 'readonly';
});
/** Closing the page now would lose work: this browser keeps nothing, and the account hasn't got everything yet. */
export const unsavedWork = computed(() => !storageInfo.value.persistent && ['saving', 'waiting', 'full'].includes(accountStatus.value?.state ?? ''));

// ───────────────────────────── Settings & connection ─────────────────────────────

export const settings = signal<Settings>(DEFAULT_SETTINGS);

export const connectionState = signal<{
  mode: ConnectionMode;
  status: 'missing' | 'checking' | 'ok' | 'error';
  message?: string;
}>({ mode: 'api', status: 'missing' });

export const models = signal<ModelInfo[]>([]);
export const modelsState = signal<{ status: 'idle' | 'loading' | 'ready' | 'error'; source: 'api' | 'known'; error?: string; fetchedAt?: number }>({
  status: 'idle',
  source: 'known',
});
/** Active (non-retired) models, newest first per family. */
export const activeModels = computed(() => models.value.filter((m) => m.lifecycle !== 'retired' && !m.newestOfTier));

// ───────────────────────────── Projects ─────────────────────────────

export const projectList = signal<ProjectSummary[]>([]);
export const currentProject = signal<Project | null>(null);

// ───────────────────────────── Runs ─────────────────────────────

/** Live and recent runs by id (recent runs are loaded per project when it opens). */
export const runs = signal<Record<ID, RunState>>({});
const TERMINAL = new Set(['done', 'error', 'cancelled']);
export const activeRuns = computed(() => Object.values(runs.value).filter((r) => !TERMINAL.has(r.status)));
/** Runs of the open project, oldest first. */
export const currentRuns = computed(() => {
  const p = currentProject.value;
  if (!p) return [];
  return Object.values(runs.value)
    .filter((r) => r.projectId === p.id)
    .sort((a, b) => a.startedAt - b.startedAt);
});

// ───────────────────────────── Exports ─────────────────────────────

export interface ExportJob {
  id: ID;
  projectId: ID;
  kind: 'video' | 'html';
  label: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  stage?: string;
  result?: RecordResult & { url: string; filename: string };
  error?: string;
  startedAt: number;
}
export const exportJobs = signal<ExportJob[]>([]);
