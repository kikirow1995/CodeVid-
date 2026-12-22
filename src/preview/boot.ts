/**
 * CVBoot construction (runtime/src/bridge-protocol.ts). The boot holds only project data and
 * playback preferences — never settings or keys. Asset bytes are fresh ArrayBuffers per load
 * because they are transferred to the frame (which detaches them on this side).
 */
import {
  BRIDGE_VERSION,
  type BootAsset,
  type BootMode,
  type CVBoot,
  type HeadlessOptions,
  type RecordBootOptions,
} from '../../runtime/src/bridge-protocol';
import type { AssetStore, PreviewProject } from '../services';
import type { AssetMeta, RecordOptions } from '../types';
import { throwIfAborted } from './errors';
import { seedFromId } from './seed';

export interface BootParams {
  mode: BootMode;
  muted: boolean;
  volume: number;
  autoplay: boolean;
  paused?: boolean;
  startAt?: number;
  debug?: boolean;
  libs?: string[];
  assets: BootAsset[];
  headless?: HeadlessOptions;
  record?: RecordBootOptions;
  /** Overrides for tests. */
  channel?: string;
  epoch?: number;
  device?: CVBoot['device'];
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

/** Random id per load: frame messages must echo it. */
export function newChannel(): string {
  const bytes = new Uint8Array(12);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let s = 'cv';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function deviceInfo(): NonNullable<CVBoot['device']> {
  const media = (q: string) => {
    try {
      return typeof matchMedia === 'function' && matchMedia(q).matches;
    } catch {
      return false;
    }
  };
  const ratio = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return { touch: media('(pointer: coarse)'), reducedMotion: media('(prefers-reduced-motion: reduce)'), pixelRatio: ratio };
}

export function createBoot(project: PreviewProject, p: BootParams): CVBoot {
  const boot: CVBoot = {
    v: BRIDGE_VERSION,
    channel: p.channel ?? newChannel(),
    mode: p.mode,
    aspect: project.aspect,
    seed: project.seed ?? seedFromId(project.id),
    muted: p.muted,
    volume: clamp01(p.volume),
    autoplay: p.autoplay,
    assets: p.assets,
    epoch: p.epoch ?? Date.now(),
    device: p.device ?? deviceInfo(),
  };
  if (p.paused) boot.paused = true;
  if (p.startAt !== undefined && Number.isFinite(p.startAt) && p.startAt > 0) boot.startAt = p.startAt;
  if (project.style) boot.style = project.style;
  if (project.durationSec !== undefined && Number.isFinite(project.durationSec) && project.durationSec > 0) boot.durationHint = project.durationSec;
  if (project.title) boot.title = project.title;
  if (p.debug) boot.debug = true;
  if (p.libs?.length) boot.libs = [...p.libs];
  if (p.headless) boot.headless = p.headless;
  if (p.record) boot.record = p.record;
  return boot;
}

/** Buffers to transfer with host:load (each at most once). */
export function transferList(boot: CVBoot): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const a of boot.assets) if (a.buffer instanceof ArrayBuffer && a.buffer.byteLength > 0 && !out.includes(a.buffer)) out.push(a.buffer);
  return out;
}

/** Bridge-protocol defaults made explicit, so host and frame agree on the time budget. */
export const HEADLESS_DEFAULTS = {
  captureHeight: 360,
  format: 'image/jpeg',
  quality: 0.8,
  fps: 30,
  simulateInput: true,
  timeoutMs: 25000,
} as const satisfies HeadlessOptions;

export function headlessBootOptions(opts: HeadlessOptions = {}): HeadlessOptions & { timeoutMs: number } {
  const out: HeadlessOptions & { timeoutMs: number } = { ...HEADLESS_DEFAULTS };
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (positive(opts.duration)) out.duration = opts.duration;
  if (Array.isArray(opts.captureTimes)) {
    const times = opts.captureTimes.filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0);
    if (times.length) out.captureTimes = times;
  }
  if (positive(opts.captureHeight)) out.captureHeight = Math.round(opts.captureHeight);
  if (opts.format === 'image/jpeg' || opts.format === 'image/png' || opts.format === 'image/webp') out.format = opts.format;
  if (typeof opts.quality === 'number' && opts.quality >= 0 && opts.quality <= 1) out.quality = opts.quality;
  if (positive(opts.fps)) out.fps = opts.fps;
  if (typeof opts.simulateInput === 'boolean') out.simulateInput = opts.simulateInput;
  if (positive(opts.timeoutMs)) out.timeoutMs = opts.timeoutMs;
  return out;
}

/**
 * boot.record for an export. `duration` stays unset unless requested: the runtime then uses
 * the piece's CV.duration, else boot.durationHint (the project's duration), else 10 s.
 */
export function recordBootOptions(
  opts: RecordOptions & { container?: 'auto' | 'mp4' | 'webm' },
  method: 'realtime' | 'smooth',
): RecordBootOptions {
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const out: RecordBootOptions = {
    method,
    fps: positive(opts.fps) ? opts.fps : 30,
    height: positive(opts.height) ? Math.round(opts.height) : 1080,
    includeAudio: opts.includeAudio !== false,
    container: opts.container === 'mp4' || opts.container === 'webm' ? opts.container : 'auto',
  };
  if (positive(opts.duration)) out.duration = opts.duration;
  return out;
}

// ───────────────────────────── Assets ─────────────────────────────

export interface AssetBlob {
  meta: Pick<AssetMeta, 'name' | 'mime' | 'kind'>;
  blob: Blob;
}

/** Project files a piece can load by name (CV.load.json('level.json'), CV.draw.image('logo.svg')). */
const DATA_FILES: Record<string, Pick<AssetMeta, 'mime' | 'kind'>> = {
  '.json': { mime: 'application/json', kind: 'other' },
  '.txt': { mime: 'text/plain', kind: 'other' },
  '.glsl': { mime: 'text/plain', kind: 'other' },
  '.svg': { mime: 'image/svg+xml', kind: 'image' },
};

/** The project's data files, handed to the piece like assets. Notes (.md) stay in the project. */
export function dataFileBlobs(files: PreviewProject['files']): AssetBlob[] {
  const out: AssetBlob[] = [];
  for (const name of Object.keys(files).sort()) {
    const type = DATA_FILES[/\.[^./]+$/.exec(name)?.[0].toLowerCase() ?? ''];
    if (type) out.push({ meta: { name, ...type }, blob: new Blob([files[name].content], { type: type.mime }) });
  }
  return out;
}

/**
 * Reads READY asset blobs through the AssetStore, remembering them per project so reloads and
 * repeated checks do not hit IndexedDB again (a few recent projects are kept).
 */
export class AssetBlobCache {
  private readonly projects = new Map<string, Map<string, Blob>>();

  constructor(
    private readonly store: AssetStore,
    private readonly maxProjects = 3,
  ) {}

  async read(project: PreviewProject, signal?: AbortSignal): Promise<{ blobs: AssetBlob[]; failed: string[] }> {
    let cache = this.projects.get(project.id);
    if (cache) this.projects.delete(project.id);
    else cache = new Map();
    this.projects.set(project.id, cache);
    while (this.projects.size > this.maxProjects) this.projects.delete(this.projects.keys().next().value as string);

    const ready = project.assets.filter((a) => a.status === 'ready');
    const live = new Set(ready.map((a) => a.id));
    for (const id of [...cache.keys()]) if (!live.has(id)) cache.delete(id);

    const found = await Promise.all(
      ready.map(async (meta): Promise<AssetBlob | null> => {
        const hit = cache.get(meta.id);
        if (hit && (!meta.size || hit.size === meta.size)) return { meta, blob: hit };
        try {
          const blob = await this.store.getBlob(project.id, meta.id);
          if (!blob) return null;
          cache.set(meta.id, blob);
          return { meta, blob };
        } catch {
          return null;
        }
      }),
    );
    throwIfAborted(signal);
    const blobs: AssetBlob[] = [];
    const failed: string[] = [];
    found.forEach((f, i) => (f ? blobs.push(f) : failed.push(ready[i].name)));
    return { blobs, failed };
  }

  forget(projectId: string, assetId: string): void {
    this.projects.get(projectId)?.delete(assetId);
  }
}

/** Fresh ArrayBuffers for one load. Unreadable blobs are skipped and named in `failed`. */
export async function toBootAssets(blobs: readonly AssetBlob[]): Promise<{ assets: BootAsset[]; failed: string[] }> {
  const failed: string[] = [];
  const read = await Promise.all(
    blobs.map(async ({ meta, blob }): Promise<BootAsset | null> => {
      try {
        const buffer = await blob.arrayBuffer();
        return { name: meta.name, mime: meta.mime || blob.type || 'application/octet-stream', kind: meta.kind, size: buffer.byteLength, buffer };
      } catch {
        failed.push(meta.name);
        return null;
      }
    }),
  );
  return { assets: read.filter((a): a is BootAsset => a !== null), failed };
}
