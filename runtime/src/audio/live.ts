/**
 * Live playback (interactive and realtime-record modes): the AudioContext, the mix graph, the
 * listening output (volume/mute) and recording tap, and the lookahead scheduler that turns
 * the event log into sound in step with the master clock.
 *
 * Scheduling: a ~25 ms timer (plus every frame) schedules everything that starts within
 * ~150 ms. Whenever the clock and audio stop moving together — pause/play, unlock, the end of a
 * fast-forward, a rate change, a seek, a loop restart or a stall — the engine RESYNCS: it
 * fades out what is playing, re-anchors the clock mapping and restarts long sounds (music,
 * ambience, assets, voice) at the right offset; short sounds that are already late are dropped.
 */
import type { BusName } from '../api';
import type { Kernel } from '../kernel';
import type { AudioCore, ChangeKind, CoreListener } from './core';
import { gain } from './dsp';
import { exportDucks, type DuckSpan } from './ducking';
import { applyDucks, buildMixGraph, type MixGraph } from './graph';
import type { PerfEnv, Performer } from './perform';
import { createPerformer } from './performers';
import { effectiveEnd, type Rec } from './records';
import { ClockSync, LEAD } from './sync';
import { BUSES } from './util';

/** Context seconds scheduled ahead. */
const HORIZON = 0.15;
/** Never schedule further ahead of the real clock than this (clock seconds at rate 1). */
const MAX_AHEAD = 0.25;
/** Short sounds later than this are skipped rather than played late. */
const LATE_SKIP = 0.1;
const TICK_MS = 25;

export class LiveEngine implements CoreListener {
  readonly graph: MixGraph;
  private readonly out: GainNode;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private readonly sync = new ClockSync();
  private readonly perfs = new Map<number, Performer>();
  private pending: Rec[] = [];
  private active = false;
  private horizon = 0;
  private timer: number | null = null;
  private suspendTimer: number | null = null;
  private suspendedByUs = false;
  private readonly env: PerfEnv;
  private readonly sendMirror: Record<BusName, number> = { music: 1, sfx: 1, voice: 1, ambience: 1 };
  private wantResync = false;

  constructor(
    private readonly k: Kernel,
    private readonly core: AudioCore,
    readonly ctx: AudioContext,
    listening: { volume: number; muted: boolean },
  ) {
    this.graph = buildMixGraph(ctx);
    this.out = gain(ctx, listening.muted ? 0 : listening.volume);
    this.graph.out.connect(this.out).connect(ctx.destination);
    this.env = {
      ctx,
      graph: this.graph,
      toCtx: (t) => this.sync.toCtx(t),
      rate: 1,
      live: true,
      warn: (key, msg) => core.warn(key, msg),
    };
    ctx.addEventListener('statechange', () => {
      this.wantResync = true;
    });
  }

  /** Recording tap: the full mix before the listening volume/mute (created on demand). */
  stream(): MediaStream {
    if (!this.streamDest) {
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.graph.out.connect(this.streamDest);
    }
    return this.streamDest.stream;
  }

  setListening(volume: number, muted: boolean): void {
    const p = this.out.gain;
    const now = this.ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setTargetAtTime(muted ? 0 : volume, now, 0.02);
  }

  // ───────────── activity ─────────────

  private shouldBeActive(): boolean {
    const c = this.k.clock;
    return this.ctx.state === 'running' && c.playing && !c.fastForwarding && !this.core.setupPhase && c.rate > 0;
  }

  /** Called every frame (update phase). */
  frame(): void {
    const want = this.shouldBeActive();
    if (want !== this.active) {
      if (want) this.activate();
      else this.deactivate(0.04);
      return;
    }
    if (!this.active) return;
    const c = this.k.clock;
    if (this.wantResync || Math.abs(c.rate - this.sync.rate) > 1e-6 || this.sync.observe(c.time, this.ctx.currentTime)) {
      this.resync();
      return;
    }
    this.mirrorSends();
    this.tick();
  }

  private activate(): void {
    this.active = true;
    if (this.suspendTimer !== null) {
      this.k.real.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    this.resync();
    this.startTimer();
  }

  /** Stop performing (pause, end, fast-forward, lock); suspend the context later to save power. */
  deactivate(fade: number): void {
    this.active = false;
    for (const p of this.perfs.values()) p.kill(fade);
    this.perfs.clear();
    this.pending = [];
    this.stopTimer();
    const recording = this.k.mode === 'record';
    if (!recording && this.ctx.state === 'running' && this.suspendTimer === null) {
      this.suspendTimer = this.k.real.setTimeout(() => {
        this.suspendTimer = null;
        if (!this.active && this.ctx.state === 'running' && !this.k.clock.playing) {
          this.suspendedByUs = true;
          this.ctx.suspend().catch(() => undefined);
        }
      }, 1500);
    }
  }

  /** The clock wants to play again: resume a context we suspended ourselves. */
  wake(): void {
    if (this.suspendedByUs && this.ctx.state === 'suspended') {
      this.suspendedByUs = false;
      this.ctx.resume().catch(() => undefined);
    }
  }

  private startTimer(): void {
    if (this.timer !== null) return;
    const loop = (): void => {
      this.timer = null;
      if (!this.active) return;
      try {
        this.tick();
      } catch (err) {
        this.k.reportError(err, 'runtime');
      }
      this.timer = this.k.real.setTimeout(loop, TICK_MS);
    };
    this.timer = this.k.real.setTimeout(loop, TICK_MS);
  }

  private stopTimer(): void {
    if (this.timer !== null) this.k.real.clearTimeout(this.timer);
    this.timer = null;
  }

  // ───────────── scheduling ─────────────

  /** Fade out what plays, re-anchor the clock mapping, restart long sounds at their offsets. */
  resync(): void {
    this.wantResync = false;
    for (const p of this.perfs.values()) p.kill(0.03);
    this.perfs.clear();
    this.pending = [];
    if (!this.active) return;
    const c = this.k.clock;
    const now = c.time;
    this.sync.reset(now, this.ctx.currentTime, c.rate);
    this.env.rate = this.sync.rate;
    this.horizon = now;
    for (const b of BUSES) {
      applyDucks(this.graph, b, this.ducks(), now, now + 3600, (t) => this.sync.toCtx(t));
      this.sendMirror[b] = -1;
    }
    this.mirrorSends();
    for (const r of this.core.log) {
      if (r.kind === 'speech') continue;
      const end = effectiveEnd(r);
      if (end <= now) continue;
      // Short sounds that were due a moment ago (the first frame, an unlock) still play, a
      // little late; startRec drops them once they are later than LATE_SKIP.
      if (r.from >= now - (r.long ? 1e-4 : LATE_SKIP * c.rate)) this.pending.push(r);
      else if (r.long && end - now > 0.25) this.startRec(r, now);
    }
    this.pending.sort((a, b) => a.from - b.from);
    this.tick();
  }

  private tick(): void {
    if (!this.active) return;
    const c = this.k.clock;
    const rate = this.sync.rate;
    const ctxNow = this.ctx.currentTime;
    const heard = this.sync.clockAt(ctxNow + LEAD);
    const until = Math.min(heard + HORIZON * rate, c.time + MAX_AHEAD * rate);
    if (until > this.horizon) this.horizon = until;
    while (this.pending.length && this.pending[0].from < this.horizon) {
      const r = this.pending.shift() as Rec;
      this.startRec(r, r.from);
    }
    for (const [id, p] of this.perfs) {
      p.advance(this.horizon);
      if (ctxNow > p.endCtx() + 0.25) this.perfs.delete(id);
    }
  }

  private startRec(r: Rec, from: number): void {
    if (this.perfs.has(r.id) || r.kind === 'speech') return;
    if (r.kind === 'buffer' && !r.buffer) return;
    const start = Math.max(from, r.from);
    if (effectiveEnd(r) <= start) return;
    const heard = this.sync.clockAt(this.ctx.currentTime + LEAD);
    if (!r.long && heard - Math.max(r.start, r.from) > LATE_SKIP * this.sync.rate) return;
    const p = createPerformer(this.env, r, start);
    if (!p) return;
    this.perfs.set(r.id, p);
    p.advance(this.horizon);
  }

  /** The reverb sends follow the (user-controlled) bus gains. */
  private mirrorSends(): void {
    for (const b of BUSES) {
      const v = this.graph.buses[b].gain.value;
      if (Math.abs(v - this.sendMirror[b]) > 1e-4) {
        this.sendMirror[b] = v;
        this.graph.sendVol[b].gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
      }
    }
  }

  // ───────────── CoreListener ─────────────

  added(r: Rec): void {
    if (!this.active || r.kind === 'speech') return;
    if (r.from < this.horizon) {
      this.startRec(r, Math.max(r.from, this.sync.clockAt(this.ctx.currentTime + LEAD)));
      return;
    }
    // Keep the pending queue ordered (usually appends).
    let i = this.pending.length;
    while (i > 0 && this.pending[i - 1].from > r.from) i--;
    this.pending.splice(i, 0, r);
  }

  changed(r: Rec, kind: ChangeKind, t: number): void {
    const p = this.perfs.get(r.id);
    if (!p) return;
    if (kind === 'volume') p.volumeChanged(t);
    else if (kind === 'fade') p.fadeChanged(t);
    else p.rateChanged?.(t);
  }

  decoded(r: Rec): void {
    if (!this.active || this.perfs.has(r.id)) return;
    const now = this.sync.clockAt(this.ctx.currentTime + LEAD);
    if (r.from <= now && effectiveEnd(r) > now) this.startRec(r, now);
  }

  /** Ducks to apply: while recording (realtime export) device speech is not captured, so its ducks are skipped. */
  private ducks(): readonly DuckSpan[] {
    return this.k.mode === 'record' ? exportDucks(this.core.ducks) : this.core.ducks;
  }

  ducksChanged(bus: BusName): void {
    if (!this.active) return;
    const now = this.k.clock.time;
    applyDucks(this.graph, bus, this.ducks(), now, now + 3600, (t) => this.sync.toCtx(t));
  }

  dropped(recs: readonly Rec[]): void {
    for (const r of recs) {
      const p = this.perfs.get(r.id);
      if (p) {
        p.kill(0.03);
        this.perfs.delete(r.id);
      }
    }
    if (recs.length) this.pending = this.pending.filter((r) => !recs.includes(r));
  }

  /** Clock jumped (seek/restart): rebuild from the log. */
  jumped(): void {
    this.wantResync = true;
  }
}
