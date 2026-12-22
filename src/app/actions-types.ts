/**
 * Contract for app actions (implemented in ./actions.ts). UI calls these; they update the
 * signals in ./state.ts and persist through the services. Actions never throw for expected
 * failures — they toast and return a falsy/neutral value — unless documented otherwise.
 */
import type {
  AspectRatio,
  AssetMeta,
  ID,
  MediaCapability,
  Project,
  ProjectKind,
  ProviderId,
  RecordOptions,
  RunPreferences,
  RunState,
  Settings,
  StyleId,
} from '../types';
import type { DeepPartial } from './defaults';
import type { Route, Toast } from './state';

export interface StartRunInput {
  prompt: string;
  kind?: ProjectKind;
  style?: StyleId;
  aspect?: AspectRatio;
  durationSec?: number;
  /** Asset ids of the current project attached as references. */
  attachments?: ID[];
  /** Overrides of settings.run for this run only. */
  prefs?: Partial<RunPreferences>;
}

export interface AppActions {
  /** Load settings/projects, init services, register the service worker, detect environment. */
  init(): Promise<void>;
  navigate(route: Route, opts?: { replace?: boolean }): void;
  back(): void;
  toast(message: string, kind?: Toast['kind'], opts?: { action?: Toast['action']; timeoutMs?: number }): void;
  dismissToast(id: ID): void;
  /** Vibration feedback when enabled in settings and supported. */
  haptic(kind?: 'light' | 'medium' | 'success' | 'error'): void;

  // ── settings & connection
  updateSettings(patch: DeepPartial<Settings>): Promise<void>;
  /** Save (or clear) the Anthropic API key, test it and refresh models. */
  setApiKey(key: string | undefined): Promise<{ ok: boolean; message: string }>;
  /** `ask`: in Claude-account mode, let Claude ask for permission now (only from a tap). */
  testConnection(opts?: { ask?: boolean }): Promise<{ ok: boolean; message: string }>;
  /** Reload the model list (live Models API when available; cached for 6 h unless forced). */
  refreshModels(force?: boolean): Promise<void>;
  setProviderKey(provider: ProviderId, key: string | undefined): Promise<{ ok: boolean; message: string }>;
  completeOnboarding(): Promise<void>;
  /** Wipe all local data (UI confirms first). */
  resetApp(): Promise<void>;
  /** Android/desktop: show the browser's install prompt. */
  promptInstall(): Promise<void>;
  /** Activate a waiting service worker and reload. */
  applyUpdate(): void;
  /** Re-read space used, quota and the persisted flag into state.storageInfo. Never throws. */
  refreshStorageInfo(): Promise<void>;
  /**
   * Ask the browser to keep CodeVid's data when space runs low (navigator.storage.persist).
   * Updates state.storageInfo.persisted and resolves whether it was granted. Never throws.
   */
  requestPersistence(): Promise<boolean>;

  // ── projects
  createProject(init?: Partial<Pick<Project, 'title' | 'kind' | 'style' | 'aspect' | 'durationSec'>> & { templateShortcutId?: ID }): Promise<Project>;
  openProject(id: ID): Promise<void>;
  closeProject(): void;
  updateProject(id: ID, patch: Partial<Pick<Project, 'title' | 'kind' | 'style' | 'aspect' | 'durationSec' | 'description'>>): Promise<void>;
  duplicateProject(id: ID): Promise<Project | null>;
  deleteProject(id: ID): Promise<void>;
  /**
   * Exception to the rule above: REJECTS (without a toast) when the file can't be written (invalid
   * path, over 2 MB, file limit, project gone), with a readable message. The caller shows it and
   * keeps the user's text; resolving means the write is in the project.
   */
  writeFile(projectId: ID, path: string, content: string): Promise<void>;
  deleteFile(projectId: ID, path: string): Promise<void>;
  restoreVersion(projectId: ID, versionId: ID): Promise<void>;
  addAssetFromFile(projectId: ID, file: File): Promise<AssetMeta | null>;
  deleteAsset(projectId: ID, assetId: ID): Promise<void>;
  renameAsset(projectId: ID, assetId: ID, name: string): Promise<void>;
  /** Object URL for displaying an asset (cached; revoked when the project closes). */
  getAssetUrl(projectId: ID, assetId: ID): Promise<string | undefined>;
  /** Thumbs up/down on the latest result (feeds shortcut ranking), with optional feedback text. */
  rateResult(projectId: ID, rating: 1 | -1 | undefined, feedback?: string): Promise<void>;
  /** Share/download the project as a .codevid.json file (files + assets). */
  exportProjectFile(id: ID): Promise<void>;
  importProjectFile(file: File): Promise<Project | null>;

  // ── runs
  /** Start a run on the open project. Returns the run id, or null when it could not start (toasted). */
  startRun(input: StartRunInput): Promise<ID | null>;
  cancelRun(runId: ID): void;
  runsFor(projectId: ID): RunState[];

  // ── media & exports
  /**
   * Export a video; progress in state.exportJobs; a notice offers to save/share the result, unless
   * `watching()` says the caller still shows the export itself.
   */
  exportVideo(projectId: ID, opts: RecordOptions & { container?: 'auto' | 'mp4' | 'webm'; watching?: () => boolean }): Promise<void>;
  cancelExport(jobId: ID): void;
  /** Export a standalone HTML file that plays anywhere. */
  exportHtml(projectId: ID): Promise<void>;
  /** Save a blob: Web Share (files) on phones, download link on desktop, `downloads` capability in Claude. */
  saveFile(blob: Blob, filename: string): Promise<void>;
  /** Manually generate a media asset from the Assets tab (uses ProviderService). */
  generateMedia(projectId: ID, capability: MediaCapability, request: { name: string; prompt: string; text?: string; voice?: string; durationSec?: number }): Promise<AssetMeta | null>;
}
