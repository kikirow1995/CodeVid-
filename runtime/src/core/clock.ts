/**
 * The master clock (CV.clock). Playhead `time` loops/clamps at the declared duration; `engineTime`
 * is monotonic (drives virtual rAF/performance.now/Date). Constant-dt stepping is computed as
 * anchor + n·dt so long headless/record runs land exactly on frame times (no drift).
 */
import type { ClockEvent } from '../api';
import type { KernelClock, Mode } from '../kernel';
import { isNum } from './util';

export interface ClockHost {
  readonly mode: Mode;
  readonly standalone: boolean;
  /** The first frame has been shown. */
  isStarted(): boolean;
  emit(ev: ClockEvent): void;
  isManual(): boolean;
  advanceTo(t: number): Promise<void>;
  requestReload(startAt: number, paused: boolean): void;
  /** Standalone page: replay by reloading it. False when that would only loop. */
  reloadPage(): boolean;
  /** Interactive play/pause side effects (DOM media, cv:time). */
  onPlayState(playing: boolean): void;
  /** After a seek settled (forward FF finished or best-effort jump). */
  onSeekDone(): void;
  /** Clock jumped back by `span` seconds (loop wrap or best-effort seek): re-arm pinned timers/timelines, rewind DOM animations. */
  onRewind(span: number): void;
  onEnded(): void;
  onDurationChange(): void;
  warn(key: string, msg: string): void;
}

const EPS = 1e-9;
const MAX_RATE = 16;
const MAX_DURATION = 3 * 3600;

/**
 * Exposed times are snapped to a 1 ns grid. Two routes to the same nominal frame time (222·(1/30)
 * from 0 vs 3.5 + 117·(1/30) after a start-at fast-forward) differ in the last float bits; snapping
 * makes them the same number, so thresholds (scene ends, timers, spawns) fire on the same frame and
 * a seek-by-reload renders exactly what a run from 0 renders. The unsnapped values are kept for
 * the step anchors so re-anchoring every frame (variable dt, ended clock) cannot accumulate
 * rounding drift.
 */
const snap = (t: number): number => Math.round(t * 1e9) / 1e9;

export class ClockImpl implements KernelClock {
  private _time = 0;
  private _dt = 0;
  private _frame = 0;
  private _playing = false;
  private _rate = 1;
  private _duration: number | undefined;
  private _loop: boolean | undefined;
  private _engine = 0;
  /** Unsnapped time / engine time (anchor sources; see snap). */
  private timeRaw = 0;
  private engineRaw = 0;
  private _ff = false;
  private _ended = false;
  private everPlayed = false;
  private prePause = false;
  // exact constant-dt stepping
  private anchorTime = 0;
  private anchorEngine = 0;
  private stepDt = -1;
  private stepN = 0;

  constructor(private host: ClockHost) {}

  get time(): number {
    return this._time;
  }
  get dt(): number {
    return this._dt;
  }
  get frame(): number {
    return this._frame;
  }
  get playing(): boolean {
    return this._playing;
  }
  get duration(): number | undefined {
    return this._duration;
  }
  get engineTime(): number {
    return this._engine;
  }
  get fastForwarding(): boolean {
    return this._ff;
  }
  get virtual(): boolean {
    return this.host.isManual();
  }
  get ended(): boolean {
    return this._ended;
  }
  /** The piece called pause() before it ever played (e.g. waiting for a tap): don't autoplay. */
  get startPaused(): boolean {
    return this.prePause;
  }

  get rate(): number {
    return this._rate;
  }
  set rate(v: number) {
    if (!isNum(v) || v < 0) {
      this.host.warn('clock-rate', `CV.clock.rate must be a number ≥ 0 (got ${String(v)})`);
      return;
    }
    this._rate = Math.min(MAX_RATE, v);
  }

  get loop(): boolean {
    if (this._loop !== undefined) return this._loop;
    return this.host.mode === 'interactive' && this._duration !== undefined;
  }
  set loop(v: boolean) {
    this._loop = !!v;
  }

  setDuration(seconds: number | undefined): void {
    if (seconds === undefined || seconds === null || seconds === Infinity) {
      this._duration = undefined;
    } else if (!isNum(seconds) || seconds <= 0) {
      this.host.warn('duration', `CV.duration(seconds): expected a positive number of seconds (got ${String(seconds)}) — ignored`);
      return;
    } else {
      this._duration = Math.min(seconds, MAX_DURATION);
      if (this._time > this._duration) {
        this._time = this.timeRaw = this._duration;
        this.reanchor();
      }
    }
    this._ended = false;
    this.host.onDurationChange();
  }

  play(): void {
    this.prePause = false;
    if (this._playing) return;
    const d = this._duration;
    if (this._ended && d !== undefined && !this.loop && this._time >= d - EPS) {
      // Play at the end of a non-looping piece = play again from the top.
      this.restart();
      return;
    }
    this._playing = true;
    this.everPlayed = true;
    this.host.onPlayState(true);
    this.host.emit('play');
  }

  pause(): void {
    if (!this._playing) {
      if (!this.everPlayed) this.prePause = true;
      return;
    }
    this._playing = false;
    this.host.onPlayState(false);
    this.host.emit('pause');
  }

  toggle(): void {
    if (this._playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    if (!isNum(t)) {
      this.host.warn('seek', `CV.clock.seek(t): t must be a number (got ${String(t)})`);
      return;
    }
    let target = Math.max(0, t);
    const d = this._duration;
    if (d !== undefined) target = Math.min(target, this.loop ? Math.max(0, d - 1e-6) : d);
    if (Math.abs(target - this._time) < 1e-6) {
      this.host.onSeekDone();
      return;
    }
    if (target > this._time) {
      this.host
        .advanceTo(target)
        .then(() => {
          this.host.emit('seek');
          this.host.onSeekDone();
        })
        .catch(() => {});
      return;
    }
    // Backward: a fresh document replays deterministically to t (seek-by-reload).
    if (this.host.isManual() || this.host.standalone || !this.host.isStarted()) this.jumpBack(target);
    else this.host.requestReload(target, !this._playing);
  }

  restart(): void {
    if (!this.host.isStarted()) {
      // A fresh document would only come back here and ask again, for ever.
      this.host.warn('restart-early', 'CV.clock.restart() was called before the piece had started — it is already at the beginning');
      if (this._time > 0) this.jumpBack(0);
      return;
    }
    if (this.host.standalone && this.host.reloadPage()) return;
    if (this.host.isManual() || this.host.standalone) this.jumpBack(0);
    else this.host.requestReload(0, false);
  }

  /** Back to t in this document (as good as it gets without a reload). */
  private jumpBack(t: number): void {
    this.jumpTo(t);
    this.host.emit('seek');
    this.host.onSeekDone();
  }

  // ───────────── internal (driver) ─────────────

  /** Best-effort backward jump without reload (headless/record/standalone). */
  jumpTo(t: number): void {
    const span = this._time - t;
    this.timeRaw = t;
    this._time = snap(t);
    this._ended = false;
    this.reanchor();
    if (span > 0) this.host.onRewind(span);
  }

  setFastForwarding(on: boolean): void {
    this._ff = on;
  }

  /** Mark a frame that does not advance time. */
  hold(): void {
    this._dt = 0;
  }

  /** Pipeline step 1: advance by dt (playing or not); loop wrap emits 'restart', the end emits 'end'. */
  advance(dt: number): void {
    if (!(dt > 0)) {
      this._dt = 0;
      return;
    }
    this._dt = dt;
    if (dt === this.stepDt) {
      this.stepN++;
    } else {
      this.anchorTime = this.timeRaw;
      this.anchorEngine = this.engineRaw;
      this.stepDt = dt;
      this.stepN = 1;
    }
    this.engineRaw = this.anchorEngine + this.stepN * dt;
    this.timeRaw = this.anchorTime + this.stepN * dt;
    this._engine = snap(this.engineRaw);
    this._time = snap(this.timeRaw);
    this._frame++;
    const d = this._duration;
    if (d === undefined || this._time < d - EPS) return;
    if (this.loop) {
      const before = this._time;
      this.timeRaw = d > 0 ? this.timeRaw - d * Math.floor((this._time + EPS) / d) : 0;
      if (this.timeRaw < 0) this.timeRaw = 0;
      this._time = snap(this.timeRaw);
      this.reanchor();
      this.host.onRewind(before - this._time);
      this.host.emit('restart');
    } else {
      this._time = this.timeRaw = d;
      this.reanchor();
      if (!this._ended) {
        this._ended = true;
        const wasPlaying = this._playing;
        this._playing = false;
        if (wasPlaying) this.host.onPlayState(false);
        this.host.emit('end');
        this.host.onEnded();
      }
    }
  }

  private reanchor(): void {
    this.anchorTime = this.timeRaw;
    this.anchorEngine = this.engineRaw;
    this.stepN = 0;
  }
}
