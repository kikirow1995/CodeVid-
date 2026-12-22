/**
 * Background media generation for a run. A request creates a pending asset right away
 * (createAsset) and returns its final name so agents keep coding; the provider call runs in the
 * background with the run's AbortSignal and ends in finishAsset or failAsset. Before QA the
 * orchestrator waits for pending jobs (capped per capability).
 */
import type { MediaContext, MediaOutput, ProjectGateway, ProviderService } from '../services';
import type { AspectRatio, AssetKind, AssetMeta, ImageRequest, MediaCapability, MusicRequest, SoundRequest, SpeechRequest, StyleId, VideoRequest } from '../types';
import { ASPECT_RATIOS } from '../types';
import { scrubSecrets } from './secrets';
import { CancelledError, clamp, friendlyError, newId, truncate } from './util';

export interface MediaJobView {
  id: string;
  capability: MediaCapability;
  assetId: string;
  assetName: string;
  status: 'running' | 'done' | 'failed';
  provider?: string;
  progress?: number;
  message?: string;
  error?: string;
  startedAt: number;
  endedAt?: number;
}

export interface MediaManagerDeps {
  projects: ProjectGateway;
  providers: ProviderService;
  projectId: string;
  /** The run's signal: cancelling the run cancels its generations. */
  signal: AbortSignal;
  defaults: { aspect: AspectRatio; style: StyleId };
  onChange?(jobs: MediaJobView[]): void;
  log?(level: 'info' | 'warn' | 'error', message: string): void;
  secrets?: () => string[];
  limits?: { total?: number; video?: number };
}

export type StartResult = { ok: true; job: MediaJobView } | { ok: false; error: string };

const EXT: Record<MediaCapability, { ok: string[]; def: string }> = {
  image: { ok: ['.png', '.jpg', '.jpeg', '.webp'], def: '.png' },
  video: { ok: ['.mp4', '.webm', '.mov'], def: '.mp4' },
  speech: { ok: ['.mp3', '.wav', '.ogg', '.m4a', '.aac'], def: '.mp3' },
  sound: { ok: ['.mp3', '.wav', '.ogg', '.m4a', '.aac'], def: '.mp3' },
  music: { ok: ['.mp3', '.wav', '.ogg', '.m4a', '.aac'], def: '.mp3' },
};

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

const KIND: Record<MediaCapability, AssetKind> = { image: 'image', video: 'video', speech: 'audio', sound: 'audio', music: 'audio' };

export class MediaManager {
  private list: MediaJobView[] = [];
  private promises = new Map<string, Promise<void>>();
  /** Starts past the limit checks whose asset is still being created (they count toward the limits). */
  private starting = { total: 0, video: 0 };

  constructor(private readonly deps: MediaManagerDeps) {}

  jobs(): MediaJobView[] {
    return this.list.map((j) => ({ ...j }));
  }

  pending(): number {
    return this.list.filter((j) => j.status === 'running').length;
  }

  available(cap: MediaCapability): boolean {
    try {
      return !!this.deps.providers.isAvailable(cap);
    } catch {
      return false;
    }
  }

  /** Validate, create the pending asset and start generating in the background. */
  async start(cap: MediaCapability, input: Record<string, unknown>): Promise<StartResult> {
    if (this.deps.signal.aborted) return { ok: false, error: 'The run was cancelled.' };
    if (!this.available(cap)) return { ok: false, error: `No ${cap} generator is connected. Use CV instead (${cap === 'image' || cap === 'video' ? 'draw it with CV.draw, shapes, particles or the 3D kit' : 'CV.audio.music/sfx/ambience or CV.voice'}).` };
    const limits = { total: this.deps.limits?.total ?? 16, video: this.deps.limits?.video ?? 4 };
    const started = this.list.length + this.starting.total;
    if (started >= limits.total) return { ok: false, error: `This run has already started ${started} generations, the maximum. Reuse the assets you have.` };
    if (cap === 'video' && this.list.filter((j) => j.capability === 'video').length + this.starting.video >= limits.video) {
      return { ok: false, error: `This run has already started ${limits.video} video generations, the maximum. Reuse those clips or animate stills with CV.` };
    }

    const parsed = this.parse(cap, input);
    if ('error' in parsed) return { ok: false, error: parsed.error };
    const { request, name } = parsed;

    let pick: { provider: string; model: string } | null = null;
    try {
      pick = this.deps.providers.pick(cap, request.provider);
    } catch {
      pick = null;
    }
    const ext = extOf(name);
    // Parallel tool calls start generations at once: hold the slot while the asset is created.
    const video = cap === 'video' ? 1 : 0;
    this.starting.total++;
    this.starting.video += video;
    let asset: AssetMeta;
    try {
      asset = await this.deps.projects.createAsset(this.deps.projectId, {
        name,
        kind: KIND[cap],
        mime: MIME[ext] ?? 'application/octet-stream',
        size: 0,
        source: 'generated',
        provider: pick ? `${pick.provider}:${pick.model}` : undefined,
        prompt: truncate(String(cap === 'speech' ? (request as SpeechRequest).text : request.prompt), 2000),
        status: 'pending',
      });
    } catch (e) {
      return { ok: false, error: `Couldn't create the asset: ${friendlyError(e)}` };
    } finally {
      this.starting.total--;
      this.starting.video -= video;
    }

    const job: MediaJobView = {
      id: newId('mj'),
      capability: cap,
      assetId: asset.id,
      assetName: asset.name,
      status: 'running',
      provider: pick ? `${pick.provider}:${pick.model}` : undefined,
      startedAt: Date.now(),
    };
    this.list.push(job);
    this.changed();
    this.deps.log?.('info', `Generating ${cap} "${asset.name}"${job.provider ? ` with ${job.provider}` : ''}…`);
    this.promises.set(job.id, this.run(job, cap, { ...request, name: asset.name }));
    return { ok: true, job: { ...job } };
  }

  /** Wait until every job has settled or passed its cap. Returns the jobs still running. */
  async waitForAll(opts: { signal: AbortSignal; capMs: (cap: MediaCapability) => number; onWait?(running: MediaJobView[]): void }): Promise<{ missing: MediaJobView[]; failed: MediaJobView[] }> {
    for (;;) {
      if (opts.signal.aborted) throw new CancelledError();
      const running = this.list.filter((j) => j.status === 'running');
      const now = Date.now();
      const waiting = running.filter((j) => j.startedAt + opts.capMs(j.capability) > now);
      if (!waiting.length) return { missing: running.map((j) => ({ ...j })), failed: this.list.filter((j) => j.status === 'failed').map((j) => ({ ...j })) };
      opts.onWait?.(waiting.map((j) => ({ ...j })));
      const nextDeadline = Math.min(...waiting.map((j) => j.startedAt + opts.capMs(j.capability)));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, Math.max(50, nextDeadline - Date.now()));
        const onAbort = () => done();
        opts.signal.addEventListener('abort', onAbort, { once: true });
        let settled = false;
        function done() {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          opts.signal.removeEventListener('abort', onAbort);
          resolve();
        }
        for (const j of waiting) this.promises.get(j.id)?.then(done, done);
      });
    }
  }

  private async run(job: MediaJobView, cap: MediaCapability, request: MediaRequestAny): Promise<void> {
    const { projects, providers, projectId, signal } = this.deps;
    const ctx: MediaContext = {
      signal,
      onProgress: (p, message) => {
        this.patch(job.id, { progress: typeof p === 'number' && Number.isFinite(p) ? clamp(p, 0, 1) : undefined, message: message ? truncate(message, 120) : undefined });
      },
      getAsset: (name) => projects.getAssetBlobByName(projectId, name),
    };
    try {
      const out = await generate(providers, cap, request, ctx);
      if (signal.aborted) throw new CancelledError();
      await projects.finishAsset(projectId, job.assetId, out.blob, {
        mime: out.mime || out.blob.type,
        size: out.blob.size,
        width: out.width,
        height: out.height,
        duration: out.duration,
        provider: `${out.provider}:${out.model}`,
        status: 'ready',
        error: undefined,
      });
      this.patch(job.id, { status: 'done', endedAt: Date.now(), progress: 1, provider: `${out.provider}:${out.model}` });
      this.deps.log?.('info', `${capLabel(cap)} "${job.assetName}" is ready.`);
    } catch (e) {
      const cancelled = signal.aborted;
      const message = cancelled ? 'Generation cancelled.' : scrubSecrets(friendlyError(e), this.deps.secrets?.() ?? []);
      try {
        await projects.failAsset(projectId, job.assetId, message);
      } catch {
        /* the asset row may be gone (project deleted) */
      }
      this.patch(job.id, { status: 'failed', endedAt: Date.now(), error: message });
      if (!cancelled) this.deps.log?.('warn', `${capLabel(cap)} "${job.assetName}" failed: ${message}`);
    }
  }

  private patch(id: string, p: Partial<MediaJobView>): void {
    const j = this.list.find((x) => x.id === id);
    if (!j) return;
    Object.assign(j, p);
    this.changed();
  }

  private changed(): void {
    try {
      this.deps.onChange?.(this.jobs());
    } catch {
      /* listener errors don't affect generation */
    }
  }

  private parse(cap: MediaCapability, input: Record<string, unknown>): { request: MediaRequestAny; name: string } | { error: string } {
    const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim() : '');
    const num = (k: string) => (typeof input[k] === 'number' && Number.isFinite(input[k]) ? (input[k] as number) : undefined);
    const bool = (k: string) => (typeof input[k] === 'boolean' ? (input[k] as boolean) : undefined);
    const name = assetName(str('name'), cap);
    if (!name) return { error: 'Give the asset a file name, e.g. "hero.png", "narration-1.mp3".' };
    const prompt = str('prompt');
    const aspect = (ASPECT_RATIOS as readonly string[]).includes(str('aspect')) ? (str('aspect') as AspectRatio) : this.deps.defaults.aspect;
    const provider = str('provider') as MediaRequestAny['provider'] | '';
    const base = { name, prompt, ...(provider ? { provider } : {}), ...(str('model') ? { model: str('model') } : {}) };
    switch (cap) {
      case 'image': {
        if (!prompt) return { error: 'An image needs a prompt describing it.' };
        const refs = Array.isArray(input.references) ? (input.references as unknown[]).filter((r): r is string => typeof r === 'string').slice(0, 4) : undefined;
        const style = str('style') || (this.deps.defaults.style !== 'auto' ? this.deps.defaults.style : '');
        const req: ImageRequest = { ...base, aspect, ...(style ? { style: style as StyleId } : {}), ...(refs?.length ? { references: refs } : {}), ...(bool('transparent') !== undefined ? { transparent: bool('transparent') } : {}) };
        return { request: req, name };
      }
      case 'video': {
        if (!prompt) return { error: 'A video needs a prompt describing the shot.' };
        const d = num('durationSec');
        const req: VideoRequest = {
          ...base,
          aspect,
          ...(d !== undefined ? { durationSec: clamp(d, 1, 20) } : {}),
          ...(str('image') ? { image: str('image') } : {}),
          ...(bool('withAudio') !== undefined ? { withAudio: bool('withAudio') } : {}),
          ...(str('negativePrompt') ? { negativePrompt: str('negativePrompt') } : {}),
        };
        return { request: req, name };
      }
      case 'speech': {
        const text = str('text');
        if (!text) return { error: 'Speech needs `text`: the exact words to say (put the delivery in `prompt`).' };
        const speed = num('speed');
        const req: SpeechRequest = { ...base, text, ...(str('voice') ? { voice: str('voice') } : {}), ...(speed !== undefined ? { speed: clamp(speed, 0.5, 2) } : {}) };
        return { request: req, name };
      }
      case 'sound': {
        if (!prompt) return { error: 'A sound effect needs a prompt naming the source, action and space.' };
        const d = num('durationSec');
        const req: SoundRequest = { ...base, ...(d !== undefined ? { durationSec: clamp(d, 0.5, 30) } : {}), ...(bool('loop') !== undefined ? { loop: bool('loop') } : {}) };
        return { request: req, name };
      }
      case 'music': {
        if (!prompt) return { error: 'Music needs a prompt: genre, mood, tempo, instruments and arc.' };
        const d = num('durationSec');
        const req: MusicRequest = { ...base, ...(d !== undefined ? { durationSec: clamp(d, 3, 300) } : {}), ...(bool('instrumental') !== undefined ? { instrumental: bool('instrumental') } : {}) };
        return { request: req, name };
      }
    }
  }
}

type MediaRequestAny = ImageRequest | VideoRequest | SpeechRequest | SoundRequest | MusicRequest;

function generate(p: ProviderService, cap: MediaCapability, req: MediaRequestAny, ctx: MediaContext): Promise<MediaOutput> {
  switch (cap) {
    case 'image':
      return p.generateImage(req as ImageRequest, ctx);
    case 'video':
      return p.generateVideo(req as VideoRequest, ctx);
    case 'speech':
      return p.generateSpeech(req as SpeechRequest, ctx);
    case 'sound':
      return p.generateSound(req as SoundRequest, ctx);
    case 'music':
      return p.generateMusic(req as MusicRequest, ctx);
  }
}

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** Safe asset file name with an extension that fits the capability. */
export function assetName(raw: string, cap: MediaCapability): string {
  let base = raw.split(/[\\/]/).pop() ?? '';
  base = base.replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '').replace(/^[.-]+/, '');
  if (!base) return '';
  const ext = extOf(base);
  const rules = EXT[cap];
  if (!rules.ok.includes(ext)) base = (ext ? base.slice(0, -ext.length) : base) + rules.def;
  if (base.length <= 80) return base;
  // Shorten the stem, never the extension.
  const keep = extOf(base);
  return base.slice(0, 80 - keep.length).replace(/[.-]+$/, '') + keep;
}

function capLabel(cap: MediaCapability): string {
  return cap === 'speech' ? 'Voice' : cap[0].toUpperCase() + cap.slice(1);
}

/** Default wait caps before QA: 12 minutes for video, 4 for the rest. */
export function defaultMediaCap(cap: MediaCapability): number {
  return cap === 'video' ? 12 * 60_000 : 4 * 60_000;
}
