/**
 * Decoded-audio cache for project assets. Decodes the asset bytes the kernel already holds
 * (falling back to CV.load.audio), once per name; failures are reported once and resolve to
 * null so playback code can degrade gracefully.
 */
import type { Kernel } from '../kernel';
import type { WarnFn } from './util';

export class AssetCache {
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private readonly decoded = new Map<string, AudioBuffer>();
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    private readonly k: Kernel,
    private readonly ctx: () => BaseAudioContext,
    private readonly warn: WarnFn,
  ) {}

  /** Decoded buffer if ready. */
  get(name: string): AudioBuffer | undefined {
    return this.decoded.get(name);
  }

  load(name: string): Promise<AudioBuffer | null> {
    let p = this.loading.get(name);
    if (p) return p;
    p = this.decode(name).then(
      (buf) => {
        if (buf) this.decoded.set(name, buf);
        return buf;
      },
      (err: unknown) => {
        this.warn('decode:' + name, `${err instanceof Error ? err.message : String(err)} — the sound is skipped`);
        return null;
      },
    );
    this.loading.set(name, p);
    const tracked = p.finally(() => this.inflight.delete(tracked));
    this.inflight.add(tracked);
    return p;
  }

  /** Resolves when every decode started so far has settled. */
  async settled(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  private async decode(name: string): Promise<AudioBuffer | null> {
    // Prefer the core loader: one decode (and one cache) shared with CV.load.audio.
    const load = (this.k.cv as { load?: { audio?: (n: string) => Promise<AudioBuffer> } }).load;
    if (load && typeof load.audio === 'function') return load.audio(name);
    const rec = this.k.assets.get(name);
    if (rec && rec.buffer && rec.buffer.byteLength > 0) {
      if (rec.kind !== 'audio' && rec.kind !== 'video' && !/audio|video|ogg|mpeg|wav|mp4|webm|aac|flac/.test(rec.mime)) {
        this.warn('kind:' + name, `asset "${name}" is not audio (${rec.mime}) — trying to decode anyway`);
      }
      return decodeBytes(this.ctx(), rec.buffer.slice(0));
    }
    this.warn('missing:' + name, `audio asset "${name}" not found — upload it or generate it; playing silence`);
    return null;
  }
}

/** decodeAudioData with the callback form (older Safari lacks the promise form). */
export function decodeBytes(ctx: BaseAudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const r = ctx.decodeAudioData(bytes, resolve, (e) => reject(e ?? new Error('decode failed')));
      if (r && typeof (r as Promise<AudioBuffer>).then === 'function') (r as Promise<AudioBuffer>).then(resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}
