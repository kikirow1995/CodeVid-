/**
 * CodeVid Studio — service contracts between app modules.
 *
 * Every app module implements or consumes these interfaces. Shapes shared with the
 * runtime (preview reports, boot options) come from runtime/src/bridge-protocol.ts.
 * Domain types come from ./types. Changing an interface here is a cross-module change.
 *
 *   src/claude      → ClaudeConnection (API key mode + Claude-app mode), model catalogue
 *   src/agents      → Orchestrator (router, director, workers, integrator, QA, librarian)
 *   src/preview     → PreviewService (sandboxed iframe host, headless checks, recording, export)
 *   src/providers   → ProviderService (images, video, speech, sound, music)
 *   src/shortcuts   → ShortcutService (self-improving library)
 *   src/storage     → Storage (IndexedDB)
 *   src/app         → state (signals), actions, composition root (container.ts), PWA
 *   src/ui          → screens and components
 */

import type {
  AgentRole,
  AspectRatio,
  AssetMeta,
  ChatMessage,
  ConnectionMode,
  EffortLevel,
  ID,
  ImageRequest,
  MediaCapability,
  ModelInfo,
  MusicRequest,
  Project,
  ProjectFile,
  ProjectKind,
  ProjectSummary,
  ProjectVersion,
  ProviderId,
  ProviderInfo,
  RecordOptions,
  RecordResult,
  RunRequest,
  RunState,
  Settings,
  Shortcut,
  ShortcutIndexEntry,
  ShortcutKind,
  SoundRequest,
  SpeechRequest,
  StyleId,
  TokenUsage,
  VideoRequest,
} from './types';
import type {
  CapturedFrame,
  HeadlessOptions,
  HeadlessReport,
  LogEntry,
  PreviewInfoReport,
  SerializedError,
} from '../runtime/src/bridge-protocol';

// ═══════════════════════════════ Claude connection (src/claude) ═══════════════════════════════

export interface ConnectionCapabilities {
  mode: ConnectionMode;
  /** The live Models API is available (new models appear automatically). */
  listModels: boolean;
  /** Effort levels this connection can pass (per-model support is in ModelInfo.efforts). */
  efforts: EffortLevel[];
  /** Max tool-use rounds per agent run (Infinity for the API). */
  toolRounds: number;
  /** Tool results may carry images (vision feedback for QA). */
  toolResultImages: boolean;
  /**
   * User turns may carry images (reference uploads). Claude-app mode refines this (and maxInputBytes)
   * once the runtime has answered for the first time: testConnection() loads the final values.
   */
  inputImages: boolean;
  /**
   * How agents write project files: 'tools' = write_file/edit_file tools (API);
   * 'inline' = the inline file protocol in the answer text (Claude-app mode; see src/agents/inline-protocol.ts).
   */
  fileProtocol: 'tools' | 'inline';
  /** Concurrent agent requests that make sense. */
  maxParallel: number;
  /** A real system prompt is supported (Claude-app mode folds it into the first user turn). */
  systemPrompt: boolean;
  /** Token usage is reported (cost estimates). */
  usageReporting: boolean;
  /** A specific model can be requested (Claude-app: best effort, falls back to a tier). */
  modelChoice: boolean;
  /** Upper bound of input text per request in bytes (Claude-app: 256 KiB), Infinity if none. */
  maxInputBytes: number;
}

export type AgentImage = { mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; base64: string };

export type AgentContentBlock = { type: 'text'; text: string } | ({ type: 'image' } & AgentImage);

export interface AgentMessage {
  role: 'user' | 'assistant';
  content: string | AgentContentBlock[];
}

/** JSON-schema object for one tool argument object. */
export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

/** What a tool returns to the model. Throwing is equivalent to { text: error message, isError: true }. */
export type ToolOutput = string | { text: string; images?: AgentImage[]; isError?: boolean };

export interface ToolExecContext {
  agentId: string;
  toolUseId: string;
  signal: AbortSignal;
  /** Short progress note shown in the activity feed. */
  progress(message: string): void;
}

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
  /** Inputs are validated against inputSchema (required props, basic types) before execute is called. */
  execute(input: Record<string, unknown>, ctx: ToolExecContext): Promise<ToolOutput>;
  /** One-line human summary for the feed, e.g. "Wrote scene.js (212 lines)". */
  summarize?(input: Record<string, unknown>, output: ToolOutput | undefined): string;
  /** Can run concurrently with other calls of the same turn (reads, media requests). Default false. */
  parallelSafe?: boolean;
}

export interface AgentEvents {
  onTurnStart?(turn: number): void;
  onThinkingDelta?(text: string): void;
  onTextDelta?(text: string): void;
  onToolCallStart?(call: { id: string; name: string }): void;
  /**
   * Streaming tool input for live previews of files being written: each call carries the next raw
   * partial-JSON fragment for that tool_use id (not the accumulated JSON); concatenate them per id.
   */
  onToolInputDelta?(id: string, partialJson: string): void;
  onToolCallEnd?(call: { id: string; name: string; input: unknown; output: ToolOutput; isError: boolean; ms: number }): void;
  /** Token usage of one model response (an increment, not a running total); sum the calls. */
  onUsage?(usage: TokenUsage, model: string): void;
  onModelFallback?(info: { from: string; to: string; reason?: string }): void;
  onNotice?(message: string, level?: 'info' | 'warn'): void;
  /**
   * A dropped stream is being re-sent: discard this turn's partial text, thinking and tool input.
   * onTurnStart then fires again with the same turn number.
   */
  onStreamRetry?(turn: number, attempt: number): void;
}

/** Opaque, adapter-specific conversation state (the API adapter keeps raw content blocks, incl. thinking). */
export interface AgentTranscript {
  adapter: ConnectionMode;
  model: string;
  data: unknown;
}

export interface AgentRunSpec {
  agentId: string;
  role: AgentRole;
  model: string;
  effort?: EffortLevel;
  /** Stable system prompt (cached on the API). Keep volatile content out of it. */
  system: string;
  /** New user turn(s) appended to the conversation (volatile context goes here). */
  messages: AgentMessage[];
  tools: AgentTool[];
  /** Max model turns (tool rounds) before stopping with stopReason 'max_turns'. */
  maxTurns: number;
  /** Per-response output cap. Default chosen by the adapter from the model's limits. */
  maxTokens?: number;
  /** Adaptive thinking where supported. Default true. */
  thinking?: boolean;
  signal: AbortSignal;
  events?: AgentEvents;
  /** Continue an earlier transcript (QA fix rounds): spec.messages are appended to it. */
  resume?: AgentTranscript;
  /** Ask for a final JSON answer matching this schema (structured output where supported). */
  outputSchema?: Record<string, unknown>;
}

export type AgentStopReason = 'end_turn' | 'max_turns' | 'max_tokens' | 'refusal' | 'cancelled' | 'error';

export interface AgentResult {
  /** Visible text of the final turn. */
  text: string;
  /** All visible text across turns. */
  fullText: string;
  stopReason: AgentStopReason;
  usage: TokenUsage;
  turns: number;
  modelUsed: string;
  transcript: AgentTranscript;
  refusal?: { category?: string; explanation?: string };
  /** Parsed JSON when outputSchema was given and the answer parsed. */
  output?: unknown;
  error?: string;
  /** The structured error behind `error` when the connection failed (fix hint, rate-limit wait). */
  claudeError?: Pick<ClaudeErrorShape, 'code' | 'hint' | 'retryAfterMs'> & Partial<ClaudeErrorShape>;
}

export interface CompleteRequest {
  model: string;
  effort?: EffortLevel;
  system?: string;
  prompt: string | AgentMessage[];
  maxTokens?: number;
  /** Structured output: the result's `json` is the parsed value. */
  jsonSchema?: Record<string, unknown>;
  thinking?: boolean;
  signal?: AbortSignal;
  onTextDelta?(text: string): void;
}

export interface CompleteResult {
  text: string;
  json?: unknown;
  usage: TokenUsage;
  modelUsed: string;
  stopReason: string;
}

export interface ClaudeConnection {
  readonly capabilities: ConnectionCapabilities;
  /**
   * Cheap check that credentials work; never throws. `ask` (Claude-account mode) also sends a tiny
   * request, so Claude's permission question comes now: only from a tap.
   */
  testConnection(opts?: { ask?: boolean }): Promise<{ ok: boolean; message: string; models?: number }>;
  /** Live models (API) or the built-in catalogue (Claude-app). */
  listModels(): Promise<ModelInfo[]>;
  /** Run one agent's tool loop to completion. Never throws for model/tool problems: see stopReason/error. */
  runAgent(spec: AgentRunSpec): Promise<AgentResult>;
  /** One-shot completion (router, reviews, titles). Throws ClaudeError on failure. */
  complete(req: CompleteRequest): Promise<CompleteResult>;
}

export type ClaudeErrorCode =
  | 'auth' // bad/missing key
  | 'permission'
  | 'not_found' // model not available to this key
  | 'rate_limited'
  | 'overloaded'
  | 'billing' // credit balance too low
  | 'invalid_request'
  | 'too_large'
  | 'network'
  | 'cancelled'
  | 'refused'
  | 'not_granted' // Claude-app: viewer declined
  | 'unavailable' // Claude-app: sampling not available here
  | 'unknown';

/** Error type thrown by src/claude (complete/testConnection internals). */
export interface ClaudeErrorShape {
  name: 'ClaudeError';
  code: ClaudeErrorCode;
  message: string;
  /** Human-readable fix ("Add credits at console…", "Check your API key"). */
  hint?: string;
  retryAfterMs?: number;
  status?: number;
}

// ═══════════════════════════════ Preview (src/preview) ═══════════════════════════════

/** Everything the preview needs from a project (assets are resolved through AssetStore). */
export interface PreviewProject {
  id: ID;
  title: string;
  aspect: AspectRatio;
  style: StyleId;
  durationSec?: number;
  files: Record<string, ProjectFile>;
  assets: AssetMeta[];
  /** Seed for CV.random (stable per project). */
  seed?: number;
  /** Project kind: environments always load the 3D kit, even before their code mentions CV.three. */
  kind?: ProjectKind;
}

export interface BuiltDocument {
  html: string;
  /** CV.lib shortcut names inlined. */
  libs: string[];
  uses3d: boolean;
  /** Syntax errors found while assembling (file, line, message) — the document still builds. */
  syntaxErrors: { file: string; line: number; column: number; message: string }[];
}

export interface PreviewState {
  status: 'idle' | 'loading' | 'running' | 'error';
  time: number;
  duration: number | undefined;
  playing: boolean;
  fps: number;
  muted: boolean;
  audioLocked: boolean;
  info?: PreviewInfoReport;
  errors: SerializedError[];
  logs: LogEntry[];
  /** Incremented on every (re)load. */
  loadCount: number;
}

export interface MountOptions {
  autoplay?: boolean;
  muted?: boolean;
  debug?: boolean;
  /** Called on every state change (the controller also exposes `state`). */
  onState?(state: PreviewState): void;
}

export interface PreviewController {
  readonly iframe: HTMLIFrameElement;
  readonly state: PreviewState;
  /** Replace the project (rebuilds the document and reloads, keeping play/mute state). */
  update(project: PreviewProject): void;
  reload(opts?: { startAt?: number; paused?: boolean }): void;
  play(): void;
  pause(): void;
  toggle(): void;
  restart(): void;
  /** Forward: fast-forward in place; backward: reload at t. */
  seek(t: number): void;
  setMuted(muted: boolean): void;
  setVolume(v: number): void;
  setRate(rate: number): void;
  capture(opts?: { height?: number; format?: 'image/jpeg' | 'image/png' | 'image/webp'; quality?: number }): Promise<CapturedFrame>;
  /** Real-time recording of the mounted preview (restarts from 0 in record mode). */
  recordRealtime(opts: RecordOptions & { onProgress?(p: number): void; signal?: AbortSignal }): Promise<RecordResult>;
  stopRecording(): void;
  destroy(): void;
}

export interface HeadlessRunOptions extends HeadlessOptions {
  signal?: AbortSignal;
}

export interface PreviewService {
  /** Assemble the preview document (runtime inlined, CV.lib shortcuts, project files). */
  buildDocument(project: PreviewProject, opts: { mode: 'interactive' | 'headless' | 'record' }): Promise<BuiltDocument>;
  /**
   * Run the project in a hidden frame with virtual time; capture frames; collect errors.
   * Safe to call concurrently (e.g. two runs on different projects): at most two checks run at
   * once per service, the rest wait their turn.
   */
  runHeadless(project: PreviewProject, opts?: HeadlessRunOptions): Promise<HeadlessReport>;
  /** Interactive player inside `container`. */
  mount(container: HTMLElement, project: PreviewProject, opts?: MountOptions): PreviewController;
  /** Export a video: 'smooth' renders frame-exactly in a hidden frame; 'realtime' records live playback. */
  record(
    project: PreviewProject,
    opts: RecordOptions & { container?: 'auto' | 'mp4' | 'webm'; onProgress?(p: number, stage: string): void; signal?: AbortSignal },
  ): Promise<RecordResult>;
  /** A single self-contained HTML file (runtime + files + assets inlined) that plays anywhere. */
  exportStandaloneHtml(project: PreviewProject): Promise<Blob>;
  /**
   * The app froze or was killed last time while this project's piece ran. Ask before playing it
   * again; clearCrash() once the user chose to, or once its code changed.
   */
  crashedLastTime?(projectId: ID): boolean;
  clearCrash?(projectId: ID): void;
}

// ═══════════════════════════════ Providers (src/providers) ═══════════════════════════════

export interface MediaContext {
  signal?: AbortSignal;
  /** p in 0–1 when known. */
  onProgress?(p: number | undefined, message?: string): void;
  /** Resolve a project asset by name (reference images, image-to-video). */
  getAsset(name: string): Promise<Blob | undefined>;
}

export interface MediaOutput {
  blob: Blob;
  mime: string;
  provider: ProviderId;
  model: string;
  width?: number;
  height?: number;
  /** Seconds (audio/video). */
  duration?: number;
  /** Provider extras (revised prompt, seed, voice id…). */
  meta?: Record<string, unknown>;
}

export interface VoiceInfo {
  id: string;
  name: string;
  description?: string;
  gender?: string;
  accent?: string;
  previewUrl?: string;
}

export type ProviderErrorCode = 'no_provider' | 'auth' | 'quota' | 'rate_limited' | 'policy' | 'invalid' | 'cors' | 'network' | 'timeout' | 'cancelled' | 'unknown';

export interface ProviderService {
  readonly providers: ProviderInfo[];
  /** Providers with a key configured. */
  configured(): ProviderId[];
  isAvailable(cap: MediaCapability): boolean;
  /** Resolve which provider+model would serve a capability (preferences, then first configured). */
  pick(cap: MediaCapability, preferred?: ProviderId): { provider: ProviderId; model: string } | null;
  generateImage(req: ImageRequest, ctx: MediaContext): Promise<MediaOutput>;
  generateVideo(req: VideoRequest, ctx: MediaContext): Promise<MediaOutput>;
  generateSpeech(req: SpeechRequest, ctx: MediaContext): Promise<MediaOutput>;
  generateSound(req: SoundRequest, ctx: MediaContext): Promise<MediaOutput>;
  generateMusic(req: MusicRequest, ctx: MediaContext): Promise<MediaOutput>;
  listVoices(provider: ProviderId): Promise<VoiceInfo[]>;
  /** Validate a key with a cheap authenticated request; never throws. */
  testKey(provider: ProviderId, key: string): Promise<{ ok: boolean; message: string }>;
}

// ═══════════════════════════════ Shortcuts (src/shortcuts) ═══════════════════════════════

/** What agents/users submit; the service fills ids, stats, versions. */
export interface ShortcutDraft {
  name: string;
  kind: ShortcutKind;
  title: string;
  description: string;
  whenToUse: string;
  tags: string[];
  content: string;
  files?: Record<string, string>;
  example?: string;
  params?: string;
}

export interface ShortcutSaveResult {
  shortcut?: Shortcut;
  /** created/updated (new version of an existing one)/merged (into a near-duplicate)/rejected. */
  action: 'created' | 'updated' | 'merged' | 'rejected';
  reason?: string;
}

export interface ShortcutService {
  /** Install/upgrade built-in shortcuts (idempotent; never clobbers user edits). */
  ensureSeeded(): Promise<void>;
  list(filter?: { status?: Shortcut['status']; kind?: ShortcutKind; createdBy?: Shortcut['createdBy'] }): Promise<Shortcut[]>;
  get(nameOrId: string): Promise<Shortcut | undefined>;
  /** Ranked retrieval (BM25 over name/title/description/whenToUse/tags/content + usage stats). */
  search(query: string, opts?: { kinds?: ShortcutKind[]; limit?: number; includePending?: boolean }): Promise<ShortcutIndexEntry[]>;
  /** Compact index for prompts (most relevant to `query` first, else most useful). */
  index(opts?: { query?: string; limit?: number }): Promise<ShortcutIndexEntry[]>;
  /**
   * Validate (name, size, code syntax, a headless run of `example` for code shortcuts), dedupe
   * (near-duplicates become a new version or are merged), then store.
   */
  save(draft: ShortcutDraft, origin: { createdBy: Shortcut['createdBy']; projectId?: ID; runId?: ID; status?: Shortcut['status']; note?: string }): Promise<ShortcutSaveResult>;
  update(id: ID, patch: Partial<ShortcutDraft> & { status?: Shortcut['status']; note?: string }): Promise<Shortcut>;
  remove(id: ID): Promise<void>;
  /** Usage stats: call when shortcuts were used in a run; outcome from user rating/QA. */
  recordUse(names: string[], outcome?: 'win' | 'loss'): Promise<void>;
  /** CV.lib names referenced by project files (CV.lib.name / CV.lib['name']). */
  referencedIn(files: Record<string, { content: string }>): string[];
  /** Code to inline into previews for those names (code shortcuts only; unknown names skipped). */
  codeFor(names: string[]): Promise<{ name: string; code: string }[]>;
  exportJson(): Promise<string>;
  /**
   * `proposed` (part of `added`): items whose name was taken by a shortcut with a different body;
   * they wait in the approval inbox instead of replacing it. Optional for older implementations.
   */
  importJson(json: string): Promise<{ added: number; updated: number; skipped: number; proposed?: number }>;
  /** Subscribe to library changes (UI refresh). Returns unsubscribe. */
  subscribe(fn: () => void): () => void;
  /** Optional: re-read the library from storage (another window changed it), then notify subscribers. */
  refresh?(): Promise<void>;
}

// ═══════════════════════════════ Storage (src/storage) ═══════════════════════════════

/** A project as stored: `rev` counts its saves (absent in records from older builds). */
export type StoredProject = Project & { rev?: number };

export interface AssetStore {
  getBlob(projectId: ID, assetId: ID): Promise<Blob | undefined>;
  putBlob(projectId: ID, assetId: ID, blob: Blob): Promise<void>;
  deleteBlob(projectId: ID, assetId: ID): Promise<void>;
}

export interface Storage extends AssetStore {
  /** False when IndexedDB is unavailable (private mode, some artifact hosts): data lives in memory only. */
  readonly persistent: boolean;
  loadSettings(): Promise<Settings | undefined>;
  saveSettings(settings: Settings): Promise<void>;
  /**
   * Optional atomic read-modify-write of the settings record (one transaction): `change` gets
   * the stored settings (undefined when none were saved) and returns the settings to store.
   * Resolves what was stored. Lets a window change one preference without writing back another
   * window's older copy of everything else (e.g. an API key removed there).
   */
  updateSettings?(change: (stored: Settings | undefined) => Settings): Promise<Settings>;
  listProjects(): Promise<ProjectSummary[]>;
  /** The stored project, with its revision (`rev`) when the backend tracks revisions. */
  getProject(id: ID): Promise<StoredProject | undefined>;
  /**
   * Save the whole project; resolves its new revision (backends without revisions resolve
   * nothing). With `expectRev` the save is a compare-and-set between windows that share the
   * database: when the stored revision differs (another window saved since this one read it) or
   * the project is gone (deleted there), nothing is written and it rejects with an error named
   * 'ProjectConflictError' (`reason`: 'changed' | 'deleted').
   */
  putProject(project: Project, opts?: { expectRev?: number }): Promise<number | void>;
  /** Deletes the project and all its asset blobs. */
  deleteProject(id: ID): Promise<void>;
  getAllShortcuts(): Promise<Shortcut[]>;
  putShortcut(s: Shortcut): Promise<void>;
  deleteShortcut(id: ID): Promise<void>;
  /** Recent runs per project (trimmed RunState, newest last). */
  getRuns(projectId: ID): Promise<RunState[]>;
  putRun(run: RunState): Promise<void>;
  kvGet<T>(key: string): Promise<T | undefined>;
  kvSet<T>(key: string, value: T): Promise<void>;
  /** navigator.storage.estimate() + persist() status. */
  usage(): Promise<{ used: number; quota: number; persisted: boolean }>;
  requestPersistence(): Promise<boolean>;
}

// ═══════════════════════════════ Projects gateway (src/app) ═══════════════════════════════

/** The orchestrator's only door into project data (keeps UI state and storage in sync). */
export interface ProjectGateway {
  /** Latest in-memory state of a project (undefined if unknown). */
  get(projectId: ID): Project | undefined;
  writeFile(projectId: ID, path: string, content: string): Promise<void>;
  deleteFile(projectId: ID, path: string): Promise<void>;
  setMeta(
    projectId: ID,
    patch: Partial<Pick<Project, 'title' | 'description' | 'durationSec' | 'aspect' | 'style' | 'kind'>>,
  ): Promise<void>;
  addMessage(projectId: ID, msg: Omit<ChatMessage, 'id' | 'createdAt'>): Promise<ChatMessage>;
  /** Create an asset row (status 'pending' when no blob yet). Names are made unique. */
  createAsset(projectId: ID, meta: Omit<AssetMeta, 'id' | 'createdAt'>, blob?: Blob): Promise<AssetMeta>;
  finishAsset(projectId: ID, assetId: ID, blob: Blob, patch?: Partial<AssetMeta>): Promise<AssetMeta>;
  failAsset(projectId: ID, assetId: ID, error: string): Promise<void>;
  getAssetBlob(projectId: ID, assetId: ID): Promise<Blob | undefined>;
  getAssetBlobByName(projectId: ID, name: string): Promise<Blob | undefined>;
  snapshot(projectId: ID, label: string, runId?: ID): Promise<ProjectVersion>;
  restore(projectId: ID, versionId: ID): Promise<void>;
  setThumbnail(projectId: ID, dataUrl: string): Promise<void>;
  /** Persist run state (activity feed history). */
  saveRun(run: RunState): Promise<void>;
}

// ═══════════════════════════════ Orchestrator (src/agents) ═══════════════════════════════

export interface RunHandle {
  id: ID;
  cancel(): void;
  done: Promise<RunState>;
}

export interface OrchestratorDeps {
  getConnection(): ClaudeConnection | null;
  getModels(): ModelInfo[];
  getSettings(): Settings;
  projects: ProjectGateway;
  preview: PreviewService;
  shortcuts: ShortcutService;
  providers: ProviderService;
  /** Wake lock / haptics hooks (optional). */
  onRunActive?(active: boolean): void;
}

export interface Orchestrator {
  /** Start a run; `onUpdate` receives a fresh RunState snapshot (throttled ~10/s) on every change. */
  start(request: RunRequest, opts?: { onUpdate?(run: RunState): void }): RunHandle;
  /** Runs in flight. */
  active(): ID[];
}

// ═══════════════════════════════ Composition root (src/app/container.ts) ═══════════════════════════════

export interface AppServices {
  storage: Storage;
  /** Current connection for the active settings (null when not configured). */
  connection(): ClaudeConnection | null;
  preview: PreviewService;
  providers: ProviderService;
  shortcuts: ShortcutService;
  orchestrator: Orchestrator;
  projects: ProjectGateway;
}

/** Helpers re-exported for convenience. */
export type { ProjectKind, RunRequest };
