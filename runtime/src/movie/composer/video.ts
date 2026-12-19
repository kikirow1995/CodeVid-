/**
 * Video clips for backgrounds and video elements. Media time always follows the movie clock:
 * in interactive previews the element plays and is nudged back when it drifts; in headless /
 * record (virtual time) it stays paused and is seeked exactly before each rendered frame via a
 * driver barrier, so exports are frame-accurate.
 */
import type { LoadApi } from '../../api';
import type { Kernel } from '../../kernel';
import { clamp, type Warn } from '../util/validate';

export class VideoClip {
  el: HTMLVideoElement | null = null;
  private state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';

  constructor(
    private readonly k: Kernel,
    readonly asset: string,
    readonly loop: boolean,
    readonly volume: number,
    private readonly warn: Warn,
  ) {}

  /** Start loading (once). Holds the piece's start until the clip can be drawn. */
  load(): void {
    if (this.state !== 'idle') return;
    this.state = 'loading';
    const k = this.k;
    const load = (k.cv as { load?: LoadApi }).load;
    let p: Promise<HTMLVideoElement>;
    if (load && typeof load.video === 'function') {
      p = load.video(this.asset, { loop: this.loop, muted: true });
    } else {
      const rec = k.assets.get(this.asset);
      if (!rec) {
        this.state = 'failed';
        this.warn(`video-missing-${this.asset}`, `CV.movie: video asset "${this.asset}" not found.`);
        return;
      }
      p = new Promise((resolve, reject) => {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.onloadeddata = () => resolve(v);
        v.onerror = () => reject(new Error(`could not load video "${this.asset}"`));
        v.src = rec.url;
      });
    }
    const ready = p.then(
      (v) => {
        v.muted = !(this.volume > 0 && k.mode === 'interactive');
        v.volume = clamp(this.volume);
        v.loop = this.loop;
        v.playsInline = true;
        try {
          v.pause();
        } catch {
          /* ignore */
        }
        this.el = v;
        this.state = 'ready';
      },
      (err) => {
        this.state = 'failed';
        this.warn(`video-fail-${this.asset}`, `CV.movie: video "${this.asset}" failed to load (${err instanceof Error ? err.message : String(err)}).`);
      },
    );
    k.hold(ready, `movie video ${this.asset}`);
  }

  get failed(): boolean {
    return this.state === 'failed';
  }

  /** Media time for clip-local time u (seconds since the clip became visible). */
  mediaTime(u: number): number {
    const d = this.el ? this.el.duration : NaN;
    const x = Math.max(0, u);
    if (!(d > 0) || !Number.isFinite(d)) return x;
    return this.loop ? x % d : Math.min(x, Math.max(0, d - 0.05));
  }

  /** Interactive playback: run while active and playing, stay within a quarter second of the clock. */
  syncLive(u: number, active: boolean, playing: boolean): void {
    const v = this.el;
    if (!v) return;
    if (!active || !playing) {
      if (!v.paused) v.pause();
      if (!active) return;
    }
    const target = this.mediaTime(u);
    if (Math.abs(v.currentTime - target) > (playing ? 0.3 : 0.04)) {
      try {
        v.currentTime = target;
      } catch {
        /* not seekable yet */
      }
    }
    if (playing && v.paused) v.play().catch(() => undefined);
  }

  /** Virtual time: seek exactly and wait for the frame (bounded so a stuck decoder cannot hang export). */
  seekExact(u: number): Promise<void> | void {
    const v = this.el;
    if (!v) return;
    if (!v.paused) v.pause();
    const target = this.mediaTime(u);
    if (Math.abs(v.currentTime - target) < 0.002 && v.readyState >= 2) return;
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        v.removeEventListener('seeked', finish);
        resolve();
      };
      v.addEventListener('seeked', finish);
      this.k.real.setTimeout(finish, 1500);
      try {
        v.currentTime = target;
      } catch {
        finish();
      }
    });
  }

  /** Drawable frame, or null while nothing is decoded. */
  frame(): HTMLVideoElement | null {
    const v = this.el;
    return v && v.readyState >= 2 && v.videoWidth > 0 ? v : null;
  }

  destroy(): void {
    const v = this.el;
    this.el = null;
    if (v) {
      try {
        v.pause();
      } catch {
        /* ignore */
      }
    }
  }
}
