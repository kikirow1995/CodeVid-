/**
 * CodeVid Studio — shared domain contracts.
 *
 * Every module imports its cross-module types from here (and service interfaces
 * from `./services`). Do not redefine these shapes elsewhere. Changing a shape
 * here is a cross-module change: keep it backwards compatible.
 */

// ───────────────────────────── Basics ─────────────────────────────

export type ID = string;
/** Milliseconds since epoch (Date.now()). */
export type Timestamp = number;

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What the user wants to make. 'auto' lets the router decide from the prompt. */
export type ProjectKind = 'auto' | 'video' | 'graphic' | 'scene' | 'movie' | 'game' | 'environment';
export const PROJECT_KINDS: readonly ProjectKind[] = ['auto', 'video', 'graphic', 'scene', 'movie', 'game', 'environment'];

export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5' | '21:9';
export const ASPECT_RATIOS: readonly AspectRatio[] = ['16:9', '9:16', '1:1', '4:5', '21:9'];

/** Style ids understood by both the app (prompts) and the runtime (`CV.style`). */
export type StyleId =
  | 'auto'
  | 'photoreal'
  | 'cinematic'
  | 'cartoon'
  | 'anime'
  | '3d-animated'
  | 'claymation'
  | 'pixel-art'
  | 'low-poly'
  | 'watercolor'
  | 'comic'
  | 'noir'
  | 'cyberpunk'
  | 'retro-vhs'
  | 'minimal'
  | 'vaporwave'
  | 'storybook'
  | 'sketch';

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
export const ZERO_USAGE: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

// ───────────────────────────── Settings ─────────────────────────────

/** 'api' = Anthropic API key (standalone PWA). 'claude-app' = running inside Claude as an artifact (viewer's own Claude account). */
export type ConnectionMode = 'api' | 'claude-app';

export interface RunPreferences {
  /** Model id, or 'auto' to let the router pick per run. */
  model: 'auto' | string;
  effort: 'auto' | EffortLevel;
  /** Number of agents (1–8) or 'auto'. */
  agents: 'auto' | number;
  /** Allow the router to pick premium-tier models (Fable/Mythos). Off by default (cost). */
  allowPremium: boolean;
  /** Use the server-side refusal fallback (beta) where supported. */
  refusalFallback: boolean;
}

export type ProviderId = 'openai' | 'elevenlabs' | 'gemini' | 'fal';
export type MediaCapability = 'image' | 'video' | 'speech' | 'sound' | 'music';

export interface ProviderSettings {
  keys: Partial<Record<ProviderId, string>>;
  /** Optional CORS relay (see proxy/worker.js). Requests to providers go through `${corsProxyUrl}/<host>/<path>`. */
  corsProxyUrl?: string;
  /** Preferred provider per capability ('auto' = first configured that supports it). */
  preferred: Partial<Record<MediaCapability, ProviderId | 'auto'>>;
  /** Preferred model per provider+capability, e.g. { 'gemini:video': 'veo-3.1-generate-preview' }. */
  models: Partial<Record<string, string>>;
}

export interface Settings {
  version: 1;
  connection: {
    mode: ConnectionMode;
    /** Stored on-device only (IndexedDB). Never logged, never sent anywhere but api.anthropic.com (or baseUrl). */
    apiKey?: string;
    /** Optional custom base URL (e.g. a self-hosted gateway). Defaults to https://api.anthropic.com. */
    baseUrl?: string;
  };
  run: RunPreferences;
  providers: ProviderSettings;
  learning: {
    /** After each run, extract reusable shortcuts automatically. */
    autoLearn: boolean;
    /** Learned shortcuts wait in an inbox for approval instead of going live immediately. */
    requireApproval: boolean;
  };
  qa: {
    /** Run the project headlessly after a build, look at screenshots (vision) and fix issues. */
    visualCheck: boolean;
    maxFixRounds: number;
  };
  ui: {
    showThinking: boolean;
    haptics: boolean;
    /** Keep the screen awake while a run is in progress (Wake Lock API). */
    keepAwake: boolean;
  };
  defaults: {
    kind: ProjectKind;
    style: StyleId;
    aspect: AspectRatio;
    durationSec: number;
  };
  /** Set once the user has finished onboarding. */
  onboarded: boolean;
}

// ───────────────────────────── Models ─────────────────────────────

export type ModelFamily = 'fable' | 'mythos' | 'opus' | 'sonnet' | 'haiku' | 'other';
/** Router tiers: fast=Haiku-class, balanced=Sonnet-class, max=Opus-class, premium=Fable/Mythos-class. */
export type ModelTier = 'fast' | 'balanced' | 'max' | 'premium';

export interface ModelInfo {
  id: string;
  displayName: string;
  family: ModelFamily;
  tier: ModelTier;
  /** Parsed version number used to find the newest per family, e.g. 5.5. NaN when unknown. */
  version: number;
  /** RFC 3339 release time from the Models API, if known. */
  createdAt?: string;
  lifecycle: 'active' | 'deprecated' | 'retired';
  maxInputTokens?: number;
  maxOutputTokens?: number;
  /** Effort levels the model accepts ([] = effort not supported: omit the parameter). */
  efforts: EffortLevel[];
  /** Model accepts thinking {type:'adaptive'}. */
  adaptiveThinking: boolean;
  vision: boolean;
  structuredOutputs: boolean;
  /** USD per million tokens, when known. */
  pricing?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  /** 'api' = came from the live Models API; 'known' = built-in catalogue (offline / Claude-app mode). */
  source: 'api' | 'known';
  /** Not one model but "the newest of this tier" (Claude-app mode): used by Auto, never offered in pickers. */
  newestOfTier?: true;
}

// ───────────────────────────── Projects ─────────────────────────────

export interface ProjectFile {
  /** Relative POSIX path, e.g. "index.html", "scenes/intro.js". No leading slash, no "..". */
  path: string;
  content: string;
  updatedAt: Timestamp;
}

export type AssetKind = 'image' | 'video' | 'audio' | 'other';

export interface AssetMeta {
  id: ID;
  /** Unique within the project; code references it as CV.asset('<name>'). e.g. "hero.png", "narration-1.mp3". */
  name: string;
  kind: AssetKind;
  mime: string;
  size: number;
  /** Seconds, for audio/video. */
  duration?: number;
  width?: number;
  height?: number;
  source: 'generated' | 'upload' | 'recording' | 'export';
  /** e.g. "openai:gpt-image-1", "gemini:veo-3.1-generate-preview". */
  provider?: string;
  prompt?: string;
  /** For pending generations: the asset row exists before the blob does. */
  status: 'ready' | 'pending' | 'failed';
  error?: string;
  createdAt: Timestamp;
}

export interface ChatMessage {
  id: ID;
  role: 'user' | 'assistant' | 'system';
  /** Plain text / light markdown. */
  text: string;
  createdAt: Timestamp;
  runId?: ID;
  /** Asset ids attached by the user (reference images, audio). */
  attachments?: ID[];
}

export interface ProjectVersion {
  id: ID;
  createdAt: Timestamp;
  label: string;
  runId?: ID;
  files: Record<string, ProjectFile>;
}

export interface Project {
  id: ID;
  title: string;
  kind: ProjectKind;
  style: StyleId;
  aspect: AspectRatio;
  durationSec?: number;
  description?: string;
  /** path → file. The entry point is always "index.html". */
  files: Record<string, ProjectFile>;
  assets: AssetMeta[];
  messages: ChatMessage[];
  /** Newest last. Capped (see storage). */
  versions: ProjectVersion[];
  /** Small JPEG data URL. */
  thumbnail?: string;
  /** Last user rating of the latest result: feeds shortcut ranking. */
  rating?: 1 | -1;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Lightweight row for project lists. */
export interface ProjectSummary {
  id: ID;
  title: string;
  kind: ProjectKind;
  style: StyleId;
  aspect: AspectRatio;
  thumbnail?: string;
  fileCount: number;
  assetCount: number;
  updatedAt: Timestamp;
}

// ───────────────────────────── Shortcuts (self-improving library) ─────────────────────────────

/**
 * - code:     a JS function the runtime exposes as CV.lib.<name>(...). `content` is a function expression.
 * - template: a complete starter project; `files` holds it.
 * - recipe:   step-by-step technique / pipeline knowledge for the agents (markdown).
 * - prompt:   a reusable prompt pattern, e.g. for image/video generation (markdown with {placeholders}).
 * - style:    a look definition (palette, fx, fonts, motion, music mood) as JSON in `content`.
 * - preference: something learned about this user's taste ("prefers 9:16 with bold captions").
 */
export type ShortcutKind = 'code' | 'template' | 'recipe' | 'prompt' | 'style' | 'preference';

export interface Shortcut {
  id: ID;
  /** camelCase identifier, unique. For kind 'code' it is the CV.lib name. */
  name: string;
  kind: ShortcutKind;
  title: string;
  /** One or two sentences: what it does. */
  description: string;
  /** When an agent should reach for it. */
  whenToUse: string;
  tags: string[];
  /** Code (function expression), markdown, or JSON depending on kind. */
  content: string;
  /** kind 'template' only: complete project files (path → content). */
  files?: Record<string, string>;
  /** For kind 'code': a short usage example (a full project script that calls it). */
  example?: string;
  /** For kind 'code': parameter documentation, one line per param. */
  params?: string;
  createdBy: 'builtin' | 'ai' | 'user';
  /** 'active' shortcuts are offered to agents; 'pending' wait in the learning inbox; 'archived' are hidden. */
  status: 'active' | 'pending' | 'archived';
  sourceProjectId?: ID;
  sourceRunId?: ID;
  version: number;
  history?: { version: number; content: string; updatedAt: Timestamp; note?: string }[];
  stats: { uses: number; wins: number; losses: number; lastUsedAt?: Timestamp };
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** What the agents see in their context: compact index entries. */
export interface ShortcutIndexEntry {
  name: string;
  kind: ShortcutKind;
  title: string;
  whenToUse: string;
  tags: string[];
  /** Ranking score at retrieval time. */
  score?: number;
}

// ───────────────────────────── Runs / agents ─────────────────────────────

export type AgentRole =
  | 'router' // picks model/effort/agents (auto mode)
  | 'director' // plans the production and splits it into tasks
  | 'builder' // single-agent mode: does everything
  | 'visual' // 2D/3D scene building, animation
  | 'audio' // voice, music, sound design
  | 'game' // mechanics, controls, level design
  | 'world' // environments, terrain, sky, weather
  | 'writer' // script, story, captions, shot list
  | 'media' // generates images/video/voice via providers
  | 'integrator' // merges workers' output into a working project
  | 'qa' // headless run + visual check
  | 'librarian'; // extracts reusable shortcuts after a run

export interface RunRequest {
  projectId: ID;
  prompt: string;
  kind: ProjectKind;
  style: StyleId;
  aspect: AspectRatio;
  durationSec?: number;
  /** User-attached reference assets (ids in the project). */
  attachments?: ID[];
  prefs: RunPreferences;
}

/** Decisions made by the router (or copied from explicit user choices). */
export interface RunDecision {
  kind: Exclude<ProjectKind, 'auto'>;
  complexity: 'tiny' | 'simple' | 'moderate' | 'complex' | 'epic';
  /** Model for the director/builder/integrator. */
  leadModel: string;
  /** Model for worker agents (may equal leadModel). */
  workerModel: string;
  leadEffort?: EffortLevel;
  workerEffort?: EffortLevel;
  agents: number;
  needs: { threeD: boolean; game: boolean; voice: boolean; music: boolean; sfx: boolean; realisticMedia: boolean };
  /** Human-readable explanation (shown in the UI when auto picked things). */
  reasoning: string;
  /** Which fields were chosen automatically. */
  auto: { model: boolean; effort: boolean; agents: boolean; kind: boolean };
}

export interface PlanTask {
  id: string;
  role: AgentRole;
  title: string;
  instructions: string;
  /** Files this task owns (may create/overwrite). Workers may read every file. */
  files: string[];
  /** Task ids that must finish first. */
  dependsOn: string[];
}

export interface RunPlan {
  title: string;
  summary: string;
  /** Architecture notes shared with every worker (file layout, shared names, timing). */
  contract: string;
  tasks: PlanTask[];
}

export type RunStatus =
  | 'queued'
  | 'routing'
  | 'planning'
  | 'building'
  | 'integrating'
  | 'testing'
  | 'fixing'
  | 'learning'
  | 'done'
  | 'error'
  | 'cancelled';

export type ToolCallStatus = 'streaming' | 'running' | 'done' | 'error';

export interface ToolCallState {
  id: string;
  name: string;
  status: ToolCallStatus;
  /** Live preview of the (possibly partial) input, truncated for display. */
  inputPreview: string;
  /** One-line human summary once finished, e.g. "Wrote scene.js (212 lines)". */
  summary?: string;
  startedAt: Timestamp;
  endedAt?: Timestamp;
}

export interface AgentState {
  id: ID;
  role: AgentRole;
  title: string;
  model: string;
  effort?: EffortLevel;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  /** Visible assistant text (streamed). */
  text: string;
  /** Summarized thinking (streamed) when available. */
  thinking: string;
  toolCalls: ToolCallState[];
  usage: TokenUsage;
  turns: number;
  error?: string;
  startedAt?: Timestamp;
  endedAt?: Timestamp;
}

export interface RunLogEntry {
  at: Timestamp;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface QaReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** Small JPEG data URLs of captured frames. */
  screenshots: string[];
  /** Vision review verdict, if a visual check ran. */
  review?: { pass: boolean; issues: string[]; summary: string };
}

export interface RunState {
  id: ID;
  projectId: ID;
  request: RunRequest;
  status: RunStatus;
  decision?: RunDecision;
  plan?: RunPlan;
  agents: AgentState[];
  qa?: QaReport;
  usage: TokenUsage;
  /** Estimated USD cost, when pricing is known for every model used. */
  costUsd?: number;
  /** Ids of shortcuts saved (or proposed) during this run. */
  learnedShortcuts: ID[];
  /** Media generations still in flight. */
  pendingMedia: number;
  log: RunLogEntry[];
  /** Final message shown to the user. */
  summary?: string;
  error?: string;
  startedAt: Timestamp;
  endedAt?: Timestamp;
}

// ───────────────────────────── Media generation ─────────────────────────────

export interface MediaRequestBase {
  /** Asset name to create in the project, e.g. "forest-shot.mp4". Extension may be corrected. */
  name: string;
  prompt: string;
  /** Preferred provider; falls back to settings.providers.preferred. */
  provider?: ProviderId;
  model?: string;
}

export interface ImageRequest extends MediaRequestBase {
  aspect?: AspectRatio;
  style?: StyleId;
  /** Asset names of reference images to condition on, where the provider supports it. */
  references?: string[];
  transparent?: boolean;
}

export interface VideoRequest extends MediaRequestBase {
  aspect?: AspectRatio;
  durationSec?: number;
  /** Asset name of a still to animate (image-to-video), where supported. */
  image?: string;
  withAudio?: boolean;
  negativePrompt?: string;
}

export interface SpeechRequest extends MediaRequestBase {
  /** The words to speak (`prompt` carries delivery direction, e.g. "warm, excited, whispering"). */
  text: string;
  /** Provider voice id or a descriptive voice name ("deep male narrator"). */
  voice?: string;
  speed?: number;
}

export interface SoundRequest extends MediaRequestBase {
  durationSec?: number;
  loop?: boolean;
}

export interface MusicRequest extends MediaRequestBase {
  durationSec?: number;
  instrumental?: boolean;
}

export interface MediaResult {
  asset: AssetMeta;
  blob: Blob;
}

export interface MediaJob {
  id: ID;
  projectId: ID;
  capability: MediaCapability;
  assetId: ID;
  assetName: string;
  provider: ProviderId;
  model: string;
  status: 'running' | 'done' | 'failed';
  progress?: number;
  message?: string;
  startedAt: Timestamp;
  endedAt?: Timestamp;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** Capabilities this provider can serve. */
  capabilities: MediaCapability[];
  /** Default model per capability. */
  defaultModels: Partial<Record<MediaCapability, string>>;
  /** Selectable models per capability (shown in settings). */
  models: Partial<Record<MediaCapability, { id: string; label: string }[]>>;
  keyUrl: string;
  /** True when the provider is known to block direct browser calls (needs the CORS relay). */
  needsProxy: boolean;
  notes?: string;
}

// ───────────────────────────── Preview / runtime bridge ─────────────────────────────
// Preview reports are shared with the runtime: see runtime/src/bridge-protocol.ts.
export type {
  BootMode as PreviewMode,
  PreviewInfoReport,
  SerializedError as PreviewError,
  LogEntry as PreviewLog,
  HeadlessReport,
  HeadlessOptions,
  CapturedFrame,
} from '../runtime/src/bridge-protocol';

export interface RecordOptions {
  /** Seconds. Defaults to the project's timeline duration, else 10. */
  duration?: number;
  /** Default 30. */
  fps?: number;
  /** 'smooth' = frame-stepped WebCodecs export (exact frames, default). 'realtime' = MediaRecorder of live playback. */
  method?: 'realtime' | 'smooth';
  /** Target height in px (e.g. 1080). Width follows the aspect ratio. */
  height?: number;
  includeAudio?: boolean;
}

export interface RecordResult {
  blob: Blob;
  mime: string;
  duration: number;
  width: number;
  height: number;
  /** How it was recorded: 'realtime' also after an automatic fallback from a failed smooth export. */
  method?: 'smooth' | 'realtime';
  /** Frames per second of the encoded video. */
  fps?: number;
  /** 'unsupported': the piece has sound, but this browser could not put it in the file. */
  audio?: 'included' | 'none' | 'unsupported';
  /** Narration spoken by the device's own voice is not in the file. */
  speechMissing?: boolean;
}
