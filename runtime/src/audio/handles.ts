/**
 * Handles returned to project code: Sound (assets, ambience) and MusicTrack. Every getter
 * reads the event log on the master clock, so handles behave identically in every mode.
 */
import type { MusicTrack, Off, Sound } from '../api';
import type { AudioEngine, FrameClient } from './engine';
import { barInfo } from './music/plan';
import {
  effectiveEnd, pushPoint, rateAt, stepAt, volumeAt, type BufferRec, type MusicRec, type Rec,
} from './records';
import { clamp, num } from './util';

export class SoundHandle implements Sound {
  readonly ended: Promise<void>;

  constructor(
    private readonly engine: AudioEngine,
    private readonly rec: Rec,
    private readonly defaultFade: number,
  ) {
    this.ended = engine.core.watch(rec);
  }

  get playing(): boolean {
    const t = this.engine.core.now();
    const r = this.rec;
    if (r.kind === 'buffer' && r.failed) return false;
    return t >= r.from && t < effectiveEnd(r);
  }

  get duration(): number {
    const r = this.rec;
    switch (r.kind) {
      case 'buffer': {
        if (r.length !== Infinity) return r.length;
        if (r.loop) return Infinity;
        if (!r.buffer) return 0;
        return Math.max(0, r.buffer.duration - Math.min(r.offset, r.buffer.duration)) / Math.max(0.01, r.rate);
      }
      case 'ambience':
        return Infinity;
      default: {
        const end = effectiveEnd(r);
        return end === Infinity ? Infinity : end - r.start;
      }
    }
  }

  get volume(): number {
    return volumeAt(this.rec, this.engine.core.now());
  }

  set volume(v: number) {
    const x = clamp(num(v, NaN), 0, 4);
    if (!Number.isFinite(x)) {
      this.engine.warn('vol-nan', 'sound.volume must be a number 0–1 (ignored)');
      return;
    }
    this.engine.core.setVolume(this.rec, x);
  }

  get rate(): number {
    const r = this.rec;
    return r.kind === 'buffer' ? rateAt(r, this.engine.core.now()) : 1;
  }

  set rate(v: number) {
    const r = this.rec;
    if (r.kind !== 'buffer') {
      this.engine.warn('rate-kind', 'sound.rate only applies to played assets (ignored)');
      return;
    }
    const x = clamp(num(v, NaN), 0.0625, 8);
    if (!Number.isFinite(x)) return;
    const t = Math.max(this.engine.core.now(), r.start);
    pushPoint((r as BufferRec).ratePts, rateAt(r, t), t, x);
    this.engine.core.rateChanged(r, t);
  }

  stop(fade?: number): void {
    this.engine.core.stop(this.rec, clamp(num(fade, this.defaultFade), 0, 30));
  }
}

/** A Sound that never plays (invalid input) — keeps project code running. */
export function silentSound(): Sound {
  return {
    playing: false,
    duration: 0,
    volume: 0,
    rate: 1,
    stop: () => undefined,
    ended: Promise.resolve(),
  };
}

type Listener = (n: number) => void;

export class MusicTrackHandle implements MusicTrack, FrameClient {
  private readonly beatFns: Listener[] = [];
  private readonly barFns: Listener[] = [];
  private lastBeat = -1;
  private lastBar = -1;
  private detach: (() => void) | null = null;

  constructor(
    private readonly engine: AudioEngine,
    readonly rec: MusicRec,
  ) {}

  private plan() {
    return this.rec.plan();
  }

  get bpm(): number {
    return this.plan().req.bpm;
  }

  get key(): string {
    return this.plan().keyLabel;
  }

  get beat(): number {
    const p = this.plan();
    return Math.max(0, (this.engine.core.now() - p.req.start) / p.beatDur);
  }

  get section(): string {
    const t = this.engine.core.now();
    const p = this.plan();
    if (t < p.req.start) return '';
    if (t >= effectiveEnd(this.rec)) return 'end';
    const bar = Math.floor((t - p.req.start) / p.barDur + 1e-9);
    const info = barInfo(p, bar);
    if (!info || info.isFinal) return 'end';
    return info.section.name;
  }

  get intensity(): number {
    return stepAt(this.rec.intensity, this.rec.intPts, this.engine.core.now());
  }

  set intensity(v: number) {
    const x = clamp(num(v, NaN), 0, 1);
    if (!Number.isFinite(x)) {
      this.engine.warn('int-nan', 'music.intensity must be a number 0–1 (ignored)');
      return;
    }
    const t = this.engine.core.now();
    pushPoint(this.rec.intPts, this.intensity, t, x);
  }

  get volume(): number {
    return volumeAt(this.rec, this.engine.core.now());
  }

  set volume(v: number) {
    const x = clamp(num(v, NaN), 0, 4);
    if (!Number.isFinite(x)) {
      this.engine.warn('mvol-nan', 'music.volume must be a number 0–1 (ignored)');
      return;
    }
    this.engine.core.setVolume(this.rec, x);
  }

  beatTime(n: number): number {
    const p = this.plan();
    return p.req.start + num(n, 0) * p.beatDur;
  }

  barTime(n: number): number {
    const p = this.plan();
    return p.req.start + num(n, 0) * p.barDur;
  }

  onBeat(fn: (beat: number) => void): Off {
    return this.listen(this.beatFns, fn);
  }

  onBar(fn: (bar: number) => void): Off {
    return this.listen(this.barFns, fn);
  }

  private listen(list: Listener[], fn: Listener): Off {
    if (typeof fn !== 'function') {
      this.engine.warn('music-cb', 'music.onBeat/onBar expects a function (ignored)');
      return () => undefined;
    }
    list.push(fn);
    if (!this.detach) this.detach = this.engine.addClient(this);
    return () => {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  }

  stop(fade?: number): void {
    this.engine.core.stop(this.rec, clamp(num(fade, 1), 0, 30));
  }

  /** Fire beat/bar callbacks for every boundary crossed since the last frame (deterministic). */
  frame(t: number): void {
    if (!this.beatFns.length && !this.barFns.length) return;
    const p = this.plan();
    if (t < p.req.start || t < this.rec.from) return;
    const end = Math.min(effectiveEnd(this.rec), p.end);
    if (t >= end) return;
    const beat = Math.floor((t - p.req.start) / p.beatDur + 1e-6);
    const bar = Math.floor((t - p.req.start) / p.barDur + 1e-6);
    if (beat > this.lastBeat) {
      const from = Math.max(this.lastBeat + 1, beat - 63);
      this.lastBeat = beat;
      for (let b = from; b <= beat; b++) for (const fn of [...this.beatFns]) this.call(fn, b);
    }
    if (bar > this.lastBar) {
      const from = Math.max(this.lastBar + 1, bar - 15);
      this.lastBar = bar;
      for (let b = from; b <= bar; b++) for (const fn of [...this.barFns]) this.call(fn, b);
    }
  }

  private call(fn: Listener, n: number): void {
    try {
      fn(n);
    } catch (err) {
      this.engine.k.reportError(err, 'runtime');
    }
  }

  reset(): void {
    this.lastBeat = -1;
    this.lastBar = -1;
  }
}
