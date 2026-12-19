/**
 * Performers turn records into sound in a given context (the live AudioContext or an
 * OfflineAudioContext) from a given clock time onwards. Every record gets an output chain
 *
 *   dry in → volume → fade → [pan] → bus           wet in → volume → fade → reverb send
 *
 * whose automation is derived from the record's timelines, so live playback and offline
 * export shape sound identically. Long records (music, ambience, assets) can be (re)started at
 * any clock time — that is how resyncs after unlock/pause/fast-forward work.
 */
import { filter, gain, panner, startAt, stopAt } from './dsp';
import type { MixGraph } from './graph';
import {
  breakpoints, effectiveEnd, fadeAt, rateAt, sourcePos, volumeAt,
  type BufferRec, type Rec, type SfxRec, type ToneRec,
} from './records';
import { synthSfx } from './sfx';

/** Where and how a performer renders. */
export interface PerfEnv {
  ctx: BaseAudioContext;
  graph: MixGraph;
  /** Clock seconds → context seconds. */
  toCtx(t: number): number;
  /** Clock playback rate (context seconds = clock seconds / rate). */
  rate: number;
  live: boolean;
  /** Report a problem once (key-deduplicated). */
  warn(key: string, message: string): void;
}

export interface Performer {
  readonly rec: Rec;
  /** Schedule material that starts before clock time `until` (lookahead). */
  advance(until: number): void;
  /** Re-apply the volume timeline from clock time t (after a live change). */
  volumeChanged(t: number): void;
  /** Re-apply the fade timeline from clock time t (after a stop request). */
  fadeChanged(t: number): void;
  /** Buffer playback-rate change (assets/voice). */
  rateChanged?(t: number): void;
  /** Silence now with a short fade (context seconds) and release everything. */
  kill(fade: number): void;
  /** Context time after which the performer is silent and can be dropped. */
  endCtx(): number;
}

/** Output chain of one record. */
export class RecChain {
  readonly dry: GainNode;
  readonly wet: GainNode;
  private readonly vols: GainNode[];
  private readonly fades: GainNode[];
  private dead = false;

  constructor(
    private readonly env: PerfEnv,
    private readonly rec: Rec,
    from: number,
    pan = 0,
  ) {
    const { ctx, graph } = env;
    this.dry = gain(ctx, 1);
    this.wet = gain(ctx, 1);
    const vol = gain(ctx, volumeAt(rec, from));
    const volW = gain(ctx, volumeAt(rec, from));
    const fade = gain(ctx, 0);
    const fadeW = gain(ctx, 0);
    this.vols = [vol, volW];
    this.fades = [fade, fadeW];
    // Joining a sound part-way (resume, unlock, late decode): a short entry fade avoids a click.
    const t0 = env.live ? Math.max(ctx.currentTime, env.toCtx(from)) : env.toCtx(from);
    const late = from > rec.start + 0.005 || (env.live && env.toCtx(from) < ctx.currentTime - 0.005);
    let dIn: AudioNode = this.dry;
    let wIn: AudioNode = this.wet;
    if (late) {
      const entry = gain(ctx, 0);
      entry.gain.setValueAtTime(0, t0);
      entry.gain.linearRampToValueAtTime(1, t0 + 0.03);
      const entryW = gain(ctx, 0);
      entryW.gain.setValueAtTime(0, t0);
      entryW.gain.linearRampToValueAtTime(1, t0 + 0.03);
      dIn = dIn.connect(entry);
      wIn = wIn.connect(entryW);
    }
    let d: AudioNode = dIn.connect(vol).connect(fade);
    if (pan) d = d.connect(panner(ctx, pan));
    d.connect(graph.buses[rec.bus]);
    wIn.connect(volW).connect(fadeW).connect(graph.send[rec.bus]);
    this.applyVolume(from);
    this.applyFade(from);
  }

  private schedule(params: AudioParam[], which: 'fade' | 'volume', from: number): void {
    if (this.dead) return;
    const end = effectiveEnd(this.rec);
    const to = Math.max(from + 0.01, end === Infinity ? from + 1 : end + 0.01);
    const pts = breakpoints(this.rec, which, from, to);
    const t0 = this.env.live ? Math.max(this.env.ctx.currentTime, this.env.toCtx(from)) : this.env.toCtx(from);
    for (const p of params) {
      p.cancelScheduledValues(t0);
      p.setValueAtTime(pts[0].v, t0);
      for (let i = 1; i < pts.length; i++) {
        const at = this.env.toCtx(pts[i].t);
        if (at > t0) p.linearRampToValueAtTime(pts[i].v, at);
      }
    }
  }

  applyVolume(from: number): void {
    this.schedule(this.vols.map((g) => g.gain), 'volume', from);
  }

  applyFade(from: number): void {
    this.schedule(this.fades.map((g) => g.gain), 'fade', from);
  }

  /** Immediate fade to silence (live resync/pause/stop-all). */
  kill(fade: number): void {
    if (this.dead) return;
    this.dead = true;
    const now = this.env.ctx.currentTime;
    for (const g of this.fades) {
      const p = g.gain;
      p.cancelScheduledValues(now);
      p.setValueAtTime(p.value, now);
      p.linearRampToValueAtTime(0, now + Math.max(0.005, fade));
    }
  }

  get killed(): boolean {
    return this.dead;
  }
}

// ───────────────────────────── one-shots ─────────────────────────────

/** Short one-shot (sfx/tone): synthesized at its start; nothing to advance. */
class OneShot implements Performer {
  private readonly chain: RecChain;
  private end: number;
  private killedAt = Infinity;

  constructor(private readonly env: PerfEnv, readonly rec: SfxRec | ToneRec, from: number) {
    this.chain = new RecChain(env, rec, from);
    // The synth always starts at the record's start; when joining late, sources skip ahead and
    // envelopes are evaluated where they would be by now.
    const when = env.toCtx(rec.start);
    if (rec.kind === 'sfx') {
      this.end = synthSfx(env.ctx, this.chain.dry, this.chain.wet, when, rec.p).end;
    } else {
      this.end = playTone(env, this.chain, rec, when);
    }
  }

  advance(): void {
    /* everything was scheduled at creation */
  }

  volumeChanged(t: number): void {
    this.chain.applyVolume(t);
  }

  fadeChanged(t: number): void {
    this.chain.applyFade(t);
  }

  kill(fade: number): void {
    this.chain.kill(fade);
    this.killedAt = this.env.ctx.currentTime + fade;
  }

  endCtx(): number {
    return Math.min(this.end, this.killedAt, this.env.toCtx(effectiveEnd(this.rec)) + 0.05);
  }
}

function playTone(env: PerfEnv, chain: RecChain, r: ToneRec, when: number): number {
  const { ctx } = env;
  const o = ctx.createOscillator();
  o.type = r.wave;
  o.frequency.value = Math.max(10, Math.min(ctx.sampleRate / 2 - 10, r.freq));
  const g = gain(ctx, 0);
  const dur = r.dur / env.rate;
  const a = Math.min(Math.max(0.002, r.attack / env.rate), dur * 0.5);
  const rel = Math.max(0.005, r.release / env.rate);
  const peak = 0.4;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + a);
  g.gain.setValueAtTime(peak, when + Math.max(a, dur - rel));
  g.gain.linearRampToValueAtTime(0, when + dur);
  // Tame the upper harmonics of square/saw so plain tones are not harsh.
  let node: AudioNode = o;
  if (r.wave === 'square' || r.wave === 'sawtooth') node = node.connect(filter(ctx, 'lowpass', 6000, 0.5));
  node.connect(g).connect(chain.dry);
  g.connect(gain(ctx, 0.12)).connect(chain.wet);
  startAt(o, when);
  stopAt(o, when + dur + 0.02);
  return when + dur + 0.05;
}

// ───────────────────────────── buffers (assets, voice lines) ─────────────────────────────

class BufferPlayer implements Performer {
  private readonly chain: RecChain;
  private src: AudioBufferSourceNode | null = null;
  private killedAt = Infinity;
  private readonly startedFrom: number;

  constructor(private readonly env: PerfEnv, readonly rec: BufferRec, from: number) {
    this.startedFrom = from;
    this.chain = new RecChain(env, rec, from, rec.pan);
    const buf = rec.buffer;
    if (!buf) return;
    const { ctx } = env;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = rec.loop;
    if (rec.loop) {
      src.loopStart = 0;
      src.loopEnd = buf.duration;
    }
    src.playbackRate.value = rateAt(rec, from) * env.rate;
    let pos = sourcePos(rec, from);
    if (rec.loop && buf.duration > 0) pos %= buf.duration;
    if (!rec.loop && pos >= buf.duration) return;
    src.connect(this.chain.dry);
    // Voice lines and music assets get a touch of the shared room.
    src.connect(gain(ctx, rec.bus === 'voice' ? 0.06 : rec.bus === 'music' ? 0.08 : 0.12)).connect(this.chain.wet);
    const when = env.toCtx(from);
    const late = env.live ? Math.max(0, ctx.currentTime - when) : 0;
    src.start(Math.max(when, env.live ? ctx.currentTime : 0), Math.max(0, pos + late * src.playbackRate.value));
    const end = effectiveEnd(rec);
    if (end !== Infinity) stopAt(src, env.toCtx(end) + 0.02);
    this.src = src;
    for (const p of rec.ratePts) if (p.t > from) src.playbackRate.setValueAtTime(Math.max(0.01, p.v) * env.rate, env.toCtx(p.t));
  }

  advance(): void {
    /* one source covers the whole record */
  }

  volumeChanged(t: number): void {
    this.chain.applyVolume(t);
  }

  fadeChanged(t: number): void {
    this.chain.applyFade(t);
    const end = effectiveEnd(this.rec);
    if (this.src && end !== Infinity) stopAt(this.src, this.env.toCtx(end) + 0.02);
  }

  rateChanged(t: number): void {
    if (!this.src) return;
    const at = Math.max(this.env.ctx.currentTime, this.env.toCtx(t));
    this.src.playbackRate.setValueAtTime(rateAt(this.rec, t) * this.env.rate, at);
    const end = effectiveEnd(this.rec);
    if (end !== Infinity) stopAt(this.src, this.env.toCtx(end) + 0.02);
  }

  kill(fade: number): void {
    this.chain.kill(fade);
    const at = this.env.ctx.currentTime + fade + 0.01;
    if (this.src) stopAt(this.src, at);
    this.killedAt = at;
  }

  endCtx(): number {
    if (!this.rec.buffer) return this.env.toCtx(this.startedFrom);
    return Math.min(this.killedAt, this.env.toCtx(effectiveEnd(this.rec)) + 0.05);
  }
}

// ───────────────────────────── factory ─────────────────────────────

export type PerformerFactory = (env: PerfEnv, rec: Rec, from: number) => Performer | null;

/** Performers for the kinds handled here; music/ambience are registered by their modules. */
export function basicPerformer(env: PerfEnv, rec: Rec, from: number): Performer | null {
  switch (rec.kind) {
    case 'sfx':
    case 'tone':
      return new OneShot(env, rec, from);
    case 'buffer':
      return rec.buffer ? new BufferPlayer(env, rec, from) : null;
    default:
      return null;
  }
}

/** Gain a record contributes at clock time t (volume × fade), for estimates. */
export function recGainAt(rec: Rec, t: number): number {
  return volumeAt(rec, t) * fadeAt(rec, t);
}
