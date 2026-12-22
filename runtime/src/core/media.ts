/**
 * DOM media under the engine clock.
 *  - Virtual time (headless/record/fast-forward): document animations (CSS/WAAPI) are paused and
 *    their currentTime set from engine time; <video> elements stay paused and are seeked to engine
 *    time before each rendered frame (a driver barrier, capped at ~500 ms real time). video.play()
 *    is virtualized meanwhile, so project code can keep calling it.
 *  - Interactive: playing animations and media elements pause/resume with the clock.
 *  - When the clock jumps back (a loop wrap), animations and videos replay with it.
 */
import type { RealTime } from '../kernel';

interface VideoState {
  playing: boolean;
  /** Engine seconds when (virtual) playback started. */
  e0: number;
  /** Media time at e0. */
  m0: number;
  ended: boolean;
}

interface AnimState {
  e0: number;
  base: number;
}

/** Where in the piece a video was started, so it can be replayed when the clock jumps back. */
interface VideoStart {
  /** Clock time. */
  at: number;
  /** Media time it started from. */
  media: number;
}

export interface MediaHost {
  readonly real: RealTime;
  /** Clock time (jumps back on a loop wrap). */
  time(): number;
  engineTime(): number;
  /** Virtual time active (manual stepping). */
  isVirtual(): boolean;
  /**
   * Newly seen animations/videos start at 0 (headless/record, and before the first frame) instead
   * of keeping their real-time position — required for identical frames run to run.
   */
  deterministic(): boolean;
  playing(): boolean;
  /** Call fn after this many seconds of playback. */
  after(seconds: number, fn: () => void): void;
}

const SEEK_CAP_MS = 500;
/** Media times closer than this are the same moment (no seek). */
const SAME_S = 0.05;

/**
 * An animation's real elapsed time in ms. Finished animations report a currentTime clamped at
 * their end; rewinding/re-basing needs the unclamped value (timeline time − start time).
 */
function elapsedMs(a: Animation): number {
  const ct = typeof a.currentTime === 'number' ? a.currentTime : 0;
  if (a.playState !== 'finished' || typeof a.startTime !== 'number') return ct;
  const now = a.timeline ? a.timeline.currentTime : null;
  if (typeof now !== 'number') return ct;
  return (now - a.startTime) * (a.playbackRate || 1);
}

export class MediaDriver {
  private videos = new WeakMap<HTMLVideoElement, VideoState>();
  private active = new Set<HTMLVideoElement>();
  private registered = new Set<HTMLVideoElement>();
  private anims = new WeakMap<Animation, AnimState>();
  private pausedByClock = new Set<Animation>();
  private mediaPausedByClock = new Set<HTMLMediaElement>();
  private mutedByHost = new Set<HTMLMediaElement>();
  private starts = new WeakMap<HTMLVideoElement, VideoStart>();
  /** Real-time playback, after a jump back: videos whose start lies ahead again. */
  private waiting = new Map<HTMLVideoElement, VideoStart>();
  private realPlay: (this: HTMLMediaElement) => Promise<void>;
  private realPause: (this: HTMLMediaElement) => void;

  constructor(private host: MediaHost) {
    const proto = HTMLMediaElement.prototype;
    this.realPlay = proto.play;
    this.realPause = proto.pause;
    const self = this;
    proto.play = function play(this: HTMLMediaElement): Promise<void> {
      if (!(this instanceof HTMLVideoElement)) return self.realPlay.call(this);
      self.waiting.delete(this);
      if (this.paused && !self.videos.get(this)?.playing) self.starts.set(this, { at: self.host.time(), media: this.ended ? 0 : this.currentTime });
      if (self.host.isVirtual()) {
        self.virtualPlay(this, this.currentTime);
        return Promise.resolve();
      }
      return self.realPlay.call(this);
    };
    proto.pause = function pause(this: HTMLMediaElement): void {
      if (this instanceof HTMLVideoElement) {
        self.starts.delete(this);
        self.waiting.delete(this);
        const st = self.videos.get(this);
        if (st && st.playing) {
          st.playing = false;
          self.active.delete(this);
        }
      }
      self.realPause.call(this);
    };
  }

  /** Videos created by CV.load.video (they may never enter the DOM). */
  register(v: HTMLVideoElement): void {
    this.registered.add(v);
  }

  /** Virtual playback start at media time m0 (idempotent while playing). */
  private virtualPlay(v: HTMLVideoElement, m0: number): void {
    let st = this.videos.get(v);
    if (st && st.playing) return;
    if (!st) {
      st = { playing: false, e0: 0, m0: 0, ended: false };
      this.videos.set(v, st);
    }
    st.playing = true;
    st.ended = false;
    st.e0 = this.host.engineTime();
    st.m0 = Number.isFinite(m0) ? m0 : 0;
    this.active.add(v);
    if (!this.starts.has(v)) this.starts.set(v, { at: this.host.time(), media: st.m0 });
    try {
      v.dispatchEvent(new Event('play'));
      v.dispatchEvent(new Event('playing'));
    } catch {
      /* ignore */
    }
  }

  private allVideos(): HTMLVideoElement[] {
    const list = Array.from(document.getElementsByTagName('video'));
    for (const v of this.registered) if (!list.includes(v)) list.push(v);
    return list;
  }

  /**
   * Take over media that is really playing when virtual time begins. `fromZero` (headless/record
   * start) restarts them at 0 for determinism; fast-forward keeps their current position.
   */
  beginVirtual(fromZero: boolean): void {
    for (const v of this.allVideos()) {
      if (!v.paused) {
        this.realPause.call(v);
        this.virtualPlay(v, fromZero ? 0 : v.currentTime);
      }
    }
    if (!fromZero) this.rebaseAnimations(false);
  }

  /** Leave virtual time (interactive fast-forward finished): resume real playback if playing. */
  endVirtual(): void {
    const playing = this.host.playing();
    for (const v of Array.from(this.active)) {
      const st = this.videos.get(v);
      this.active.delete(v);
      if (!st || !st.playing) continue;
      st.playing = false;
      if (playing) this.realPlay.call(v).catch(() => {});
      else this.mediaPausedByClock.add(v);
    }
    if (typeof document.getAnimations !== 'function') return;
    for (const a of document.getAnimations()) {
      this.anims.delete(a);
      if (playing) {
        try {
          a.play();
        } catch {
          /* ignore */
        }
      } else this.pausedByClock.add(a);
    }
  }

  /** Remember every animation's position against the current engine time. */
  private rebaseAnimations(zero: boolean): void {
    if (typeof document.getAnimations !== 'function') return;
    const e = this.host.engineTime();
    for (const a of document.getAnimations()) this.anims.set(a, { e0: e, base: zero ? 0 : elapsedMs(a) });
  }

  /** Driver barrier: drive animations and seek videos to the current engine time. */
  sync(): Promise<void> | void {
    if (!this.host.isVirtual()) return;
    const e = this.host.engineTime();
    if (typeof document.getAnimations === 'function') {
      const zero = this.host.deterministic();
      for (const a of document.getAnimations()) {
        let st = this.anims.get(a);
        if (!st) {
          st = { e0: e, base: zero ? 0 : elapsedMs(a) };
          this.anims.set(a, st);
        }
        try {
          if (a.playState !== 'paused') a.pause();
          a.currentTime = st.base + (e - st.e0) * 1000 * (a.playbackRate || 1);
        } catch {
          /* detached / invalid animation */
        }
      }
    }
    // Videos that autoplay or were started before virtual time began.
    for (const v of document.getElementsByTagName('video')) {
      if (!v.paused) {
        this.realPause.call(v);
        this.virtualPlay(v, this.host.deterministic() ? 0 : v.currentTime);
      }
    }
    if (!this.active.size) return;
    const seeks: Promise<void>[] = [];
    for (const v of this.active) {
      const st = this.videos.get(v);
      if (!st || !st.playing) continue;
      const dur = v.duration;
      // e0 lies ahead after a jump back to before the video's start: hold its first picture.
      let target = st.m0 + Math.max(0, e - st.e0) * (v.playbackRate || 1);
      if (Number.isFinite(dur) && dur > 0) {
        if (v.loop) target %= dur;
        else if (target >= dur) {
          target = dur;
          if (!st.ended) {
            st.ended = true;
            st.playing = false;
            this.active.delete(v);
            queueMicrotask(() => v.dispatchEvent(new Event('ended')));
          }
        }
      }
      if (Math.abs(v.currentTime - target) > 0.0005) seeks.push(this.seek(v, target));
    }
    if (!seeks.length) return;
    return new Promise<void>((resolve) => {
      const timer = this.host.real.setTimeout(resolve, SEEK_CAP_MS);
      Promise.all(seeks).then(() => {
        this.host.real.clearTimeout(timer);
        resolve();
      });
    });
  }

  private seek(v: HTMLVideoElement, t: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        v.removeEventListener('seeked', done);
        resolve();
      };
      v.addEventListener('seeked', done);
      try {
        v.currentTime = t;
      } catch {
        done();
      }
    });
  }

  /** Interactive: pause/resume running animations and playing media with the clock. */
  onPlayState(playing: boolean): void {
    if (this.host.isVirtual()) return;
    if (!playing) {
      if (typeof document.getAnimations === 'function') {
        for (const a of document.getAnimations()) {
          if (a.playState === 'running') {
            try {
              a.pause();
              this.pausedByClock.add(a);
            } catch {
              /* ignore */
            }
          }
        }
      }
      const media: HTMLMediaElement[] = [...this.allVideos(), ...Array.from(document.getElementsByTagName('audio'))];
      for (const m of media) {
        if (!m.paused) {
          this.realPause.call(m);
          this.mediaPausedByClock.add(m);
        }
      }
      return;
    }
    for (const a of this.pausedByClock) {
      try {
        a.play();
      } catch {
        /* ignore */
      }
    }
    this.pausedByClock.clear();
    for (const m of this.mediaPausedByClock) this.realPlay.call(m).catch(() => {});
    this.mediaPausedByClock.clear();
  }

  /** Host mute/unmute for DOM media (restores only what it muted). */
  setMuted(muted: boolean): void {
    if (muted) {
      const media: HTMLMediaElement[] = [...this.allVideos(), ...Array.from(document.getElementsByTagName('audio'))];
      for (const m of media) {
        if (!m.muted) {
          m.muted = true;
          this.mutedByHost.add(m);
        }
      }
    } else {
      for (const m of this.mutedByHost) m.muted = false;
      this.mutedByHost.clear();
    }
  }

  /**
   * The clock jumped back by `span` s (loop wrap): move every CSS/WAAPI animation back by the same
   * amount and replay videos from where they started, so the DOM replays with the clock.
   * Animations and videos started mid-piece land before their start and play again when the clock
   * reaches that time.
   */
  rewind(span: number): void {
    if (!(span > 0)) return;
    this.rewindVideos();
    if (typeof document.getAnimations !== 'function') return;
    const ms = span * 1000;
    const virtual = this.host.isVirtual();
    for (const a of document.getAnimations()) {
      try {
        const st = virtual ? this.anims.get(a) : undefined;
        if (st) st.base -= ms * (a.playbackRate || 1);
        else a.currentTime = elapsedMs(a) - ms * (a.playbackRate || 1);
      } catch {
        /* ignore */
      }
    }
  }

  private rewindVideos(): void {
    const t = this.host.time();
    for (const v of this.allVideos()) {
      const start = this.starts.get(v) ?? (v.autoplay && !v.paused ? { at: 0, media: 0 } : undefined);
      if (!start) continue; // never started, or stopped by the piece
      this.starts.set(v, start);
      this.waiting.delete(v);
      const early = Math.max(0, start.at - t);
      const past = Math.max(0, t - start.at) * (v.playbackRate || 1);
      if (this.host.isVirtual()) {
        this.videos.set(v, { playing: true, ended: false, e0: this.host.engineTime() + early, m0: start.media + past });
        this.active.add(v);
        continue;
      }
      const dur = v.duration;
      const media = v.loop && dur > 0 && Number.isFinite(dur) ? (start.media + past) % dur : start.media + past;
      try {
        if (Math.abs(v.currentTime - media) > SAME_S) v.currentTime = media;
      } catch {
        /* not seekable yet */
      }
      if (early > 0) {
        this.realPause.call(v);
        this.waiting.set(v, start);
        this.host.after(early, () => {
          if (this.waiting.get(v) !== start) return;
          this.waiting.delete(v);
          this.resume(v);
        });
      } else if (v.paused) this.resume(v);
    }
  }

  private resume(v: HTMLVideoElement): void {
    if (this.host.playing()) this.realPlay.call(v).catch(() => {});
    else this.mediaPausedByClock.add(v);
  }

  /** Start of the piece: animations and videos that ran while it was loading begin at t = 0. */
  alignToStart(): void {
    if (!this.host.isVirtual()) {
      for (const v of this.allVideos()) {
        if (v.paused) continue;
        const media = this.starts.get(v)?.media ?? 0;
        this.starts.set(v, { at: this.host.time(), media });
        if (Math.abs(v.currentTime - media) > SAME_S) v.currentTime = media;
      }
    }
    if (typeof document.getAnimations !== 'function') return;
    if (this.host.isVirtual()) {
      this.rebaseAnimations(true);
      return;
    }
    for (const a of document.getAnimations()) {
      try {
        a.currentTime = 0;
      } catch {
        /* ignore */
      }
    }
  }
}
