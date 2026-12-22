/**
 * CV.asset / CV.assets / CV.load: typed loaders over the asset registry. Loads started before the
 * piece starts hold 'started', so the first frame already has them; later ones hold the next
 * stepped frame, so a check or export shows them at the moment they were asked for. Missing names
 * reject with a message listing what exists.
 */
import type { AssetInfo, LoadApi } from '../api';
import type { AssetRecord } from '../kernel';
import { loadImageUrl, type Assets } from './assets';

export interface LoadHost {
  readonly assets: Assets;
  hold(p: Promise<unknown>, label: string): void;
  /** CV.audio.ctx when the audio module is present. */
  audioContext(): BaseAudioContext | null;
  registerVideo(v: HTMLVideoElement): void;
  warn(key: string, msg: string): void;
  real: { setTimeout(fn: () => void, ms?: number): number; clearTimeout(id: number): void };
}

const URLISH = /^(data:|blob:|https?:)/i;
const VIDEO_LOAD_TIMEOUT_MS = 15000;

export function createLoaders(host: LoadHost): {
  asset: (name: string) => string | undefined;
  assets: { list(): AssetInfo[]; has(name: string): boolean };
  load: LoadApi;
} {
  const { assets } = host;
  const audioCache = new Map<AssetRecord, Promise<AudioBuffer>>();
  let decodeCtx: BaseAudioContext | null = null;

  const held = <T>(p: Promise<T>, label: string): Promise<T> => {
    host.hold(p, label);
    return p;
  };

  function need(name: string, fn: string): AssetRecord {
    if (typeof name !== 'string' || !name) throw new Error(`CV.load.${fn}(name): name must be an asset name string`);
    const rec = assets.get(name);
    if (!rec) throw new Error(`CV.load.${fn}("${name}"): no project asset with that name (${assets.available()})`);
    return rec;
  }

  function image(name: string): Promise<HTMLImageElement> {
    try {
      if (typeof name === 'string' && URLISH.test(name) && !assets.find(name)) return held(loadImageUrl(name, name.slice(0, 60)), 'image');
      const rec = need(name, 'image');
      if (rec.kind !== 'image' && !rec.mime.startsWith('image/')) throw new Error(`CV.load.image("${name}"): asset is ${rec.kind} (${rec.mime}), not an image`);
      return assets.imageElement(rec);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function video(name: string, opts?: { loop?: boolean; muted?: boolean }): Promise<HTMLVideoElement> {
    try {
      const url = typeof name === 'string' && URLISH.test(name) && !assets.find(name) ? name : need(name, 'video').url;
      const v = document.createElement('video');
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.muted = opts?.muted !== false;
      v.loop = opts?.loop !== false;
      v.preload = 'auto';
      if (/^https?:/i.test(url)) v.crossOrigin = 'anonymous';
      host.registerVideo(v);
      const p = new Promise<HTMLVideoElement>((resolve, reject) => {
        const timer = host.real.setTimeout(() => {
          cleanup();
          // Some engines never fire loadeddata for offscreen videos: hand it over anyway.
          host.warn(`video-slow:${name}`, `CV.load.video("${name}"): still loading after ${VIDEO_LOAD_TIMEOUT_MS / 1000}s`);
          resolve(v);
        }, VIDEO_LOAD_TIMEOUT_MS);
        const ok = () => {
          cleanup();
          resolve(v);
        };
        const fail = () => {
          cleanup();
          reject(new Error(`CV.load.video("${name}"): the video could not be decoded`));
        };
        const cleanup = () => {
          host.real.clearTimeout(timer);
          v.removeEventListener('loadeddata', ok);
          v.removeEventListener('error', fail);
        };
        v.addEventListener('loadeddata', ok);
        v.addEventListener('error', fail);
      });
      v.src = url;
      v.load();
      return held(p, `video ${name}`);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function audio(name: string): Promise<AudioBuffer> {
    try {
      const rec = need(name, 'audio');
      let p = audioCache.get(rec);
      if (!p) {
        p = (async () => {
          let ctx = host.audioContext();
          if (!ctx) {
            if (!decodeCtx) {
              const Offline =
                (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext })
                  .OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
              if (!Offline) throw new Error('CV.load.audio: Web Audio is not available');
              decodeCtx = new Offline(2, 1, 48000);
            }
            ctx = decodeCtx;
          }
          // decodeAudioData detaches its input: always pass a copy.
          return await ctx.decodeAudioData(rec.buffer.slice(0));
        })();
        p.catch(() => audioCache.delete(rec));
        audioCache.set(rec, p);
      }
      return held(
        p.catch((err) => {
          throw new Error(`CV.load.audio("${name}"): could not decode (${rec.mime}) — ${err instanceof Error ? err.message : String(err)}`);
        }),
        `audio ${name}`,
      );
    } catch (err) {
      return Promise.reject(err);
    }
  }

  const text = (name: string): Promise<string> => read(name, 'text');

  function read(name: string, what: 'text' | 'json'): Promise<string> {
    try {
      const rec = need(name, what);
      return held(new Response(rec.blob).text(), `text ${name}`);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  async function json<T = unknown>(name: string): Promise<T> {
    const src = await read(name, 'json');
    try {
      return JSON.parse(src) as T;
    } catch (err) {
      throw new Error(`CV.load.json("${name}"): invalid JSON — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Preload by kind; never rejects (failures are warned and recorded as missing). */
  async function all(names: string[]): Promise<void> {
    const list = Array.isArray(names) ? names : [names as unknown as string];
    const jobs = list.map(async (n) => {
      const rec = typeof n === 'string' ? assets.find(n) : undefined;
      if (!rec) {
        assets.noteMissing(n);
        return;
      }
      try {
        if (rec.kind === 'image' || rec.mime.startsWith('image/')) await assets.decoded(rec);
        else if (rec.kind === 'video') await video(rec.name);
        else if (rec.kind === 'audio') await audio(rec.name);
      } catch (err) {
        host.warn(`preload:${rec.name}`, `CV.load.all: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    await held(Promise.all(jobs).then(() => undefined), 'preload');
  }

  return {
    asset: (name: string) => {
      if (typeof name === 'string' && URLISH.test(name) && !assets.find(name)) return name;
      return assets.get(name)?.url;
    },
    assets: {
      list: () => assets.list().map((r) => ({ name: r.name, mime: r.mime, kind: r.kind, size: r.size })),
      has: (name: string) => assets.has(name),
    },
    load: { image, video, audio, json, text, all } as LoadApi,
  };
}
