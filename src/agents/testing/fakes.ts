/**
 * In-memory fakes of the services the orchestrator uses, for unit tests: a scripted
 * ClaudeConnection (API or Claude-account capabilities), a ProjectGateway, a PreviewService
 * with queued headless reports, a ShortcutService and a ProviderService with controllable jobs.
 * Nothing here touches the network.
 */
import type {
  AgentEvents,
  AgentResult,
  AgentRunSpec,
  AgentTool,
  ClaudeConnection,
  CompleteRequest,
  CompleteResult,
  ConnectionCapabilities,
  MediaContext,
  MediaOutput,
  OrchestratorDeps,
  PreviewService,
  ProjectGateway,
  ProviderService,
  ShortcutDraft,
  ShortcutSaveResult,
  ShortcutService,
  ToolOutput,
} from '../../services';
import type {
  AssetMeta,
  ChatMessage,
  HeadlessReport,
  MediaCapability,
  ModelInfo,
  Project,
  ProjectVersion,
  ProviderInfo,
  RunRequest,
  RunState,
  Settings,
  Shortcut,
  ShortcutIndexEntry,
  TokenUsage,
} from '../../types';
import { ZERO_USAGE } from '../../types';

let seq = 0;
const id = (p: string) => `${p}${++seq}`;

// ───────────────────────────── settings, models, projects

export function makeSettings(patch: { run?: Partial<Settings['run']>; learning?: Partial<Settings['learning']>; qa?: Partial<Settings['qa']>; apiKey?: string; providerKeys?: Settings['providers']['keys'] } = {}): Settings {
  return {
    version: 1,
    connection: { mode: 'api', apiKey: patch.apiKey ?? 'sk-ant-test-key-0123456789' },
    run: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true, ...patch.run },
    providers: { keys: patch.providerKeys ?? {}, preferred: {}, models: {} },
    learning: { autoLearn: true, requireApproval: false, ...patch.learning },
    qa: { visualCheck: true, maxFixRounds: 2, ...patch.qa },
    ui: { showThinking: true, haptics: false, keepAwake: false },
    defaults: { kind: 'auto', style: 'auto', aspect: '16:9', durationSec: 10 },
    onboarded: true,
  };
}

function model(id: string, family: ModelInfo['family'], tier: ModelInfo['tier'], version: number, price: [number, number]): ModelInfo {
  return {
    id,
    displayName: id.replace(/^claude-/, 'Claude ').replace(/-/g, ' '),
    family,
    tier,
    version,
    lifecycle: 'active',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    vision: true,
    structuredOutputs: true,
    pricing: { input: price[0], output: price[1] },
    source: 'api',
  };
}

export const TEST_MODELS: ModelInfo[] = [
  model('claude-fable-5-2', 'fable', 'premium', 5.2, [15, 75]),
  model('claude-opus-5-5', 'opus', 'max', 5.5, [4, 20]),
  model('claude-sonnet-5-5', 'sonnet', 'balanced', 5.5, [2, 10]),
  model('claude-haiku-5-5', 'haiku', 'fast', 5.5, [1, 5]),
];

export function makeProject(patch: Partial<Project> = {}): Project {
  const now = Date.now();
  return {
    id: patch.id ?? id('p'),
    title: 'Untitled video',
    kind: 'auto',
    style: 'auto',
    aspect: '16:9',
    files: {},
    assets: [],
    messages: [],
    versions: [],
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

export function makeRequest(project: Project, patch: Partial<RunRequest> = {}): RunRequest {
  return {
    projectId: project.id,
    prompt: 'Make a neon synthwave title animation for my channel',
    kind: 'auto',
    style: 'auto',
    aspect: '16:9',
    prefs: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true },
    ...patch,
  };
}

export class FakeProjects implements ProjectGateway {
  readonly projects = new Map<string, Project>();
  readonly blobs = new Map<string, Blob>();
  readonly runs: RunState[] = [];
  readonly thumbnails: string[] = [];
  readonly writes: string[] = [];

  constructor(...initial: Project[]) {
    for (const p of initial) this.projects.set(p.id, p);
  }

  get(projectId: string): Project | undefined {
    return this.projects.get(projectId);
  }

  private mutate(projectId: string, fn: (p: Project) => Project): Project {
    const p = this.projects.get(projectId);
    if (!p) throw new Error('Project not found');
    const next = { ...fn(p), updatedAt: Date.now() };
    this.projects.set(projectId, next);
    return next;
  }

  async writeFile(projectId: string, path: string, content: string): Promise<void> {
    this.writes.push(path);
    this.mutate(projectId, (p) => ({ ...p, files: { ...p.files, [path]: { path, content, updatedAt: Date.now() } } }));
  }

  async deleteFile(projectId: string, path: string): Promise<void> {
    this.mutate(projectId, (p) => {
      const files = { ...p.files };
      delete files[path];
      return { ...p, files };
    });
  }

  async setMeta(projectId: string, patch: Partial<Pick<Project, 'title' | 'description' | 'durationSec' | 'aspect' | 'style' | 'kind'>>): Promise<void> {
    this.mutate(projectId, (p) => ({ ...p, ...patch }));
  }

  async addMessage(projectId: string, msg: Omit<ChatMessage, 'id' | 'createdAt'>): Promise<ChatMessage> {
    const m: ChatMessage = { ...msg, id: id('m'), createdAt: Date.now() };
    this.mutate(projectId, (p) => ({ ...p, messages: [...p.messages, m] }));
    return m;
  }

  async createAsset(projectId: string, meta: Omit<AssetMeta, 'id' | 'createdAt'>, blob?: Blob): Promise<AssetMeta> {
    const p = this.projects.get(projectId);
    if (!p) throw new Error('Project not found');
    let name = meta.name;
    for (let n = 2; p.assets.some((a) => a.name === name); n++) name = meta.name.replace(/(\.[a-z0-9]+)$/i, `-${n}$1`);
    const asset: AssetMeta = { ...meta, name, id: id('a'), createdAt: Date.now() };
    if (blob) this.blobs.set(asset.id, blob);
    this.mutate(projectId, (x) => ({ ...x, assets: [...x.assets, asset] }));
    return asset;
  }

  async finishAsset(projectId: string, assetId: string, blob: Blob, patch?: Partial<AssetMeta>): Promise<AssetMeta> {
    this.blobs.set(assetId, blob);
    let out: AssetMeta | undefined;
    this.mutate(projectId, (p) => ({
      ...p,
      assets: p.assets.map((a) => (a.id === assetId ? (out = { ...a, ...patch, status: 'ready', size: blob.size }) : a)),
    }));
    if (!out) throw new Error('Asset not found');
    return out;
  }

  async failAsset(projectId: string, assetId: string, error: string): Promise<void> {
    this.mutate(projectId, (p) => ({ ...p, assets: p.assets.map((a) => (a.id === assetId ? { ...a, status: 'failed', error } : a)) }));
  }

  async getAssetBlob(_projectId: string, assetId: string): Promise<Blob | undefined> {
    return this.blobs.get(assetId);
  }

  async getAssetBlobByName(projectId: string, name: string): Promise<Blob | undefined> {
    const a = this.projects.get(projectId)?.assets.find((x) => x.name === name);
    return a ? this.blobs.get(a.id) : undefined;
  }

  async snapshot(projectId: string, label: string, runId?: string): Promise<ProjectVersion> {
    const p = this.projects.get(projectId);
    if (!p) throw new Error('Project not found');
    const v: ProjectVersion = { id: id('v'), createdAt: Date.now(), label, runId, files: { ...p.files } };
    this.mutate(projectId, (x) => ({ ...x, versions: [...x.versions, v] }));
    return v;
  }

  async restore(): Promise<void> {}

  async setThumbnail(projectId: string, dataUrl: string): Promise<void> {
    this.thumbnails.push(dataUrl);
    this.mutate(projectId, (p) => ({ ...p, thumbnail: dataUrl }));
  }

  async saveRun(run: RunState): Promise<void> {
    this.runs.push(run);
  }
}

// ───────────────────────────── preview

export function jpegBlob(seed = 1): Blob {
  // Not a decodable image: the image helpers pass small JPEG blobs through as-is in tests.
  return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, seed, 1, 2, 3, 4, 5, 0xff, 0xd9])], { type: 'image/jpeg' });
}

export function headlessReport(patch: Partial<HeadlessReport> & { errorMessages?: string[] } = {}): HeadlessReport {
  const { errorMessages, ...rest } = patch;
  return {
    ok: !errorMessages?.length,
    info: {
      version: 'test',
      mode: 'headless',
      stage: { width: 1920, height: 1080, aspect: 16 / 9 },
      duration: 8,
      uses: { three: false, audio: true, game: false, movie: false, fx: [], stage: true, extraCanvases: 0 },
      assetsMissing: [],
      fontsFailed: [],
    },
    errors: (errorMessages ?? []).map((message, i) => ({ message, source: 'main.js', line: 10 + i, column: 5, kind: 'error' as const, t: 1.5 })),
    logs: [{ level: 'log', text: 'started', t: 0 }],
    frames: [0, 2, 4, 6].map((t, i) => ({ t, blob: jpegBlob(i + 1), width: 640, height: 360 })),
    stats: { simulated: 8, frames: 480, avgFrameMs: 4, maxFrameMs: 12, realMs: 900, blankFrames: 0, startMs: 120 },
    timedOut: false,
    ...rest,
  };
}

export class FakePreview implements PreviewService {
  /** Reports returned by successive runHeadless calls (the last one repeats). */
  reports: (HeadlessReport | Error)[] = [headlessReport()];
  calls: { files: string[]; duration?: number }[] = [];

  async buildDocument(): Promise<never> {
    throw new Error('not used in tests');
  }

  async runHeadless(project: Parameters<PreviewService['runHeadless']>[0], opts?: Parameters<PreviewService['runHeadless']>[1]): Promise<HeadlessReport> {
    this.calls.push({ files: Object.keys(project.files).sort(), duration: opts?.duration });
    if (opts?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const r = this.reports.length > 1 ? this.reports.shift() : this.reports[0];
    if (!r) return headlessReport();
    if (r instanceof Error) throw r;
    return r;
  }

  mount(): never {
    throw new Error('not used in tests');
  }

  async record(): Promise<never> {
    throw new Error('not used in tests');
  }

  async exportStandaloneHtml(): Promise<never> {
    throw new Error('not used in tests');
  }
}

// ───────────────────────────── shortcuts

export function makeShortcut(patch: Partial<Shortcut> & Pick<Shortcut, 'name' | 'kind'>): Shortcut {
  const now = Date.now();
  return {
    id: id('s'),
    title: patch.name,
    description: `${patch.name} description`,
    whenToUse: `when you need ${patch.name}`,
    tags: [],
    content: patch.kind === 'code' ? 'function (x) { return x; }' : `# ${patch.name}`,
    createdBy: 'builtin',
    status: 'active',
    version: 1,
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

export class FakeShortcuts implements ShortcutService {
  items: Shortcut[] = [];
  saved: { draft: ShortcutDraft; origin: Parameters<ShortcutService['save']>[1] }[] = [];
  uses: { names: string[]; outcome?: 'win' | 'loss' }[] = [];

  async ensureSeeded(): Promise<void> {}

  async list(filter?: { status?: Shortcut['status']; kind?: Shortcut['kind'] }): Promise<Shortcut[]> {
    return this.items.filter((s) => (!filter?.status || s.status === filter.status) && (!filter?.kind || s.kind === filter.kind));
  }

  async get(nameOrId: string): Promise<Shortcut | undefined> {
    return this.items.find((s) => s.name === nameOrId || s.id === nameOrId);
  }

  async search(query: string, opts?: { kinds?: Shortcut['kind'][]; limit?: number }): Promise<ShortcutIndexEntry[]> {
    const words = query.toLowerCase().split(/\W+/).filter(Boolean);
    return this.items
      .filter((s) => s.status === 'active' && (!opts?.kinds || opts.kinds.includes(s.kind)))
      .map((s) => ({ s, score: words.filter((w) => `${s.name} ${s.title} ${s.tags.join(' ')}`.toLowerCase().includes(w)).length }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, opts?.limit ?? 10)
      .map(({ s, score }) => ({ name: s.name, kind: s.kind, title: s.title, whenToUse: s.whenToUse, tags: s.tags, score }));
  }

  async index(opts?: { query?: string; limit?: number }): Promise<ShortcutIndexEntry[]> {
    return this.items.filter((s) => s.status === 'active').slice(0, opts?.limit ?? 30).map((s) => ({ name: s.name, kind: s.kind, title: s.title, whenToUse: s.whenToUse, tags: s.tags }));
  }

  async save(draft: ShortcutDraft, origin: Parameters<ShortcutService['save']>[1]): Promise<ShortcutSaveResult> {
    this.saved.push({ draft, origin });
    const existing = this.items.find((s) => s.name === draft.name);
    const shortcut = makeShortcut({ ...draft, createdBy: origin.createdBy, status: origin.status ?? 'active', version: existing ? existing.version + 1 : 1 });
    this.items = [...this.items.filter((s) => s.name !== draft.name), shortcut];
    return { shortcut, action: existing ? 'updated' : 'created' };
  }

  async update(): Promise<Shortcut> {
    throw new Error('not used in tests');
  }

  async remove(): Promise<void> {}

  async recordUse(names: string[], outcome?: 'win' | 'loss'): Promise<void> {
    this.uses.push({ names, outcome });
  }

  referencedIn(files: Record<string, { content: string }>): string[] {
    const out = new Set<string>();
    for (const f of Object.values(files)) for (const m of f.content.matchAll(/CV\.lib\.([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
    return [...out];
  }

  async codeFor(): Promise<{ name: string; code: string }[]> {
    return [];
  }

  async exportJson(): Promise<string> {
    return '[]';
  }

  async importJson(): Promise<{ added: number; updated: number; skipped: number }> {
    return { added: 0, updated: 0, skipped: 0 };
  }

  subscribe(): () => void {
    return () => {};
  }
}

// ───────────────────────────── providers

interface PendingJob {
  cap: MediaCapability;
  request: { name: string; prompt: string };
  ctx: MediaContext;
  resolve(out: MediaOutput): void;
  reject(e: unknown): void;
}

export class FakeProviders implements ProviderService {
  readonly providers: ProviderInfo[] = [];
  available = new Set<MediaCapability>();
  /** Resolve generations immediately (true) or leave them pending for the test to settle. */
  autoResolve = true;
  jobs: PendingJob[] = [];

  configured(): never[] {
    return [];
  }

  isAvailable(cap: MediaCapability): boolean {
    return this.available.has(cap);
  }

  pick(cap: MediaCapability): { provider: 'fal'; model: string } | null {
    return this.available.has(cap) ? { provider: 'fal', model: `test-${cap}` } : null;
  }

  private gen(cap: MediaCapability, request: { name: string; prompt: string }, ctx: MediaContext): Promise<MediaOutput> {
    return new Promise<MediaOutput>((resolve, reject) => {
      const job: PendingJob = { cap, request, ctx, resolve, reject };
      this.jobs.push(job);
      ctx.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      if (this.autoResolve) queueMicrotask(() => job.resolve(this.output(cap)));
    });
  }

  output(cap: MediaCapability): MediaOutput {
    const mime = cap === 'image' ? 'image/png' : cap === 'video' ? 'video/mp4' : 'audio/mpeg';
    return { blob: new Blob([new Uint8Array([1, 2, 3])], { type: mime }), mime, provider: 'fal', model: `test-${cap}`, ...(cap === 'image' ? { width: 1024, height: 576 } : { duration: 4 }) };
  }

  generateImage(req: Parameters<ProviderService['generateImage']>[0], ctx: MediaContext): Promise<MediaOutput> {
    return this.gen('image', req, ctx);
  }
  generateVideo(req: Parameters<ProviderService['generateVideo']>[0], ctx: MediaContext): Promise<MediaOutput> {
    return this.gen('video', req, ctx);
  }
  generateSpeech(req: Parameters<ProviderService['generateSpeech']>[0], ctx: MediaContext): Promise<MediaOutput> {
    return this.gen('speech', req, ctx);
  }
  generateSound(req: Parameters<ProviderService['generateSound']>[0], ctx: MediaContext): Promise<MediaOutput> {
    return this.gen('sound', req, ctx);
  }
  generateMusic(req: Parameters<ProviderService['generateMusic']>[0], ctx: MediaContext): Promise<MediaOutput> {
    return this.gen('music', req, ctx);
  }
  async listVoices(): Promise<never[]> {
    return [];
  }
  async testKey(): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: 'ok' };
  }
}

// ───────────────────────────── Claude connection

export const API_CAPS: ConnectionCapabilities = {
  mode: 'api',
  listModels: true,
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  toolRounds: Infinity,
  toolResultImages: true,
  inputImages: true,
  fileProtocol: 'tools',
  maxParallel: 4,
  systemPrompt: true,
  usageReporting: true,
  modelChoice: true,
  maxInputBytes: Infinity,
};

export const APP_CAPS: ConnectionCapabilities = {
  mode: 'claude-app',
  listModels: false,
  efforts: ['low', 'medium', 'high'],
  toolRounds: 4,
  toolResultImages: false,
  inputImages: false,
  fileProtocol: 'inline',
  maxParallel: 2,
  systemPrompt: false,
  usageReporting: false,
  modelChoice: true,
  maxInputBytes: 256 * 1024,
};

export const USAGE: TokenUsage = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 };

export type AgentHandler = (spec: AgentRunSpec, n: number) => Promise<AgentResult> | AgentResult;
export type CompleteHandler = (req: CompleteRequest) => Promise<CompleteResult> | CompleteResult;

export class FakeConnection implements ClaudeConnection {
  agentCalls: AgentRunSpec[] = [];
  completeCalls: CompleteRequest[] = [];

  constructor(
    public capabilities: ConnectionCapabilities,
    public onAgent: AgentHandler,
    public onComplete: CompleteHandler = () => ({ text: '', usage: ZERO_USAGE, modelUsed: 'claude-haiku-5-5', stopReason: 'end_turn' }),
  ) {}

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: 'ok' };
  }

  async listModels(): Promise<ModelInfo[]> {
    return TEST_MODELS;
  }

  async runAgent(spec: AgentRunSpec): Promise<AgentResult> {
    this.agentCalls.push(spec);
    return this.onAgent(spec, this.agentCalls.length);
  }

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    this.completeCalls.push(req);
    return this.onComplete(req);
  }
}

export function agentResult(spec: AgentRunSpec, patch: Partial<AgentResult> = {}): AgentResult {
  return {
    text: 'Done.',
    fullText: 'Done.',
    stopReason: 'end_turn',
    usage: USAGE,
    turns: 1,
    modelUsed: spec.model,
    transcript: { adapter: spec.model ? 'api' : 'api', model: spec.model, data: { messages: spec.messages.length, resumed: !!spec.resume } },
    ...patch,
  };
}

export type Step = { tool: string; input: Record<string, unknown> } | { text: string };

/** Play a scripted API-mode agent: each tool step runs the real tool with streaming events. */
export async function playAgent(spec: AgentRunSpec, steps: Step[], finalText = 'Here it is.'): Promise<AgentResult> {
  const ev: AgentEvents = spec.events ?? {};
  let turn = 0;
  let text = '';
  const outputs: { tool: string; output: ToolOutput; isError: boolean }[] = [];
  for (const step of steps) {
    if (spec.signal.aborted) return agentResult(spec, { stopReason: 'cancelled', text: '', fullText: text, turns: turn });
    ev.onTurnStart?.(++turn);
    if ('text' in step) {
      ev.onTextDelta?.(step.text);
      text += step.text;
      continue;
    }
    const callId = id('tu');
    const tool = spec.tools.find((t: AgentTool) => t.name === step.tool);
    ev.onToolCallStart?.({ id: callId, name: step.tool });
    const json = JSON.stringify(step.input);
    for (let i = 0; i < json.length; i += 40) ev.onToolInputDelta?.(callId, json.slice(i, i + 40));
    let output: ToolOutput;
    let isError = false;
    if (!tool) {
      output = { text: `Unknown tool ${step.tool}`, isError: true };
      isError = true;
    } else {
      try {
        output = await tool.execute(step.input, { agentId: spec.agentId, toolUseId: callId, signal: spec.signal, progress: () => {} });
        isError = typeof output !== 'string' && !!output.isError;
      } catch (e) {
        output = { text: e instanceof Error ? e.message : String(e), isError: true };
        isError = true;
      }
    }
    outputs.push({ tool: step.tool, output, isError });
    ev.onToolCallEnd?.({ id: callId, name: step.tool, input: step.input, output, isError, ms: 1 });
    ev.onUsage?.({ input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, spec.model);
  }
  ev.onTurnStart?.(++turn);
  ev.onTextDelta?.(finalText);
  ev.onUsage?.({ input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, spec.model);
  return agentResult(spec, {
    text: finalText,
    fullText: text + finalText,
    turns: turn,
    usage: { input: 100 * (steps.length + 1), output: 50 * (steps.length + 1), cacheRead: 0, cacheWrite: 0 },
    transcript: { adapter: 'api', model: spec.model, data: { outputs } },
  });
}

/** Stream a Claude-account answer in chunks through onTextDelta (inline protocol). */
export async function playInline(spec: AgentRunSpec, answer: string, patch: Partial<AgentResult> = {}, chunk = 37): Promise<AgentResult> {
  spec.events?.onTurnStart?.(1);
  for (let i = 0; i < answer.length; i += chunk) {
    if (spec.signal.aborted) return agentResult(spec, { stopReason: 'cancelled', text: answer.slice(0, i), fullText: answer.slice(0, i), usage: ZERO_USAGE });
    spec.events?.onTextDelta?.(answer.slice(i, i + chunk));
    await Promise.resolve();
  }
  return agentResult(spec, { text: answer, fullText: answer, usage: ZERO_USAGE, transcript: { adapter: 'claude-app', model: spec.model, data: [] }, ...patch });
}

export interface Harness {
  deps: OrchestratorDeps;
  projects: FakeProjects;
  preview: FakePreview;
  shortcuts: FakeShortcuts;
  providers: FakeProviders;
  connection: FakeConnection;
  settings: Settings;
  activeChanges: boolean[];
}

export function makeHarness(o: { project: Project; connection: FakeConnection; settings?: Settings; models?: ModelInfo[] }): Harness {
  const projects = new FakeProjects(o.project);
  const preview = new FakePreview();
  const shortcuts = new FakeShortcuts();
  const providers = new FakeProviders();
  const settings = o.settings ?? makeSettings();
  const activeChanges: boolean[] = [];
  const deps: OrchestratorDeps = {
    getConnection: () => o.connection,
    getModels: () => o.models ?? TEST_MODELS,
    getSettings: () => settings,
    projects,
    preview,
    shortcuts,
    providers,
    onRunActive: (a) => activeChanges.push(a),
  };
  return { deps, projects, preview, shortcuts, providers, connection: o.connection, settings, activeChanges };
}

/** JSON answer for a CompleteRequest with a schema, routed by the schema's shape. */
export function schemaKind(req: CompleteRequest): 'router' | 'plan' | 'review' | 'librarian' | 'title' | 'other' {
  const props = (req.jsonSchema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  if ('complexity' in props) return 'router';
  if ('tasks' in props) return 'plan';
  if ('pass' in props) return 'review';
  if ('shortcuts' in props) return 'librarian';
  if (!req.jsonSchema && typeof req.prompt === 'string' && /title/i.test(req.prompt)) return 'title';
  return 'other';
}

export function completeResult(json: unknown, model = 'claude-haiku-5-5'): CompleteResult {
  return { text: JSON.stringify(json), json, usage: { input: 200, output: 80, cacheRead: 0, cacheWrite: 0 }, modelUsed: model, stopReason: 'end_turn' };
}
