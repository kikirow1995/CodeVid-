/**
 * Music performer: plays a MusicRec's composed notes through a per-track graph
 *
 *   note voices → instrument bus [insert] → level ─┬→ (pump) → track dry → [lofi] → record dry
 *                                                ├→ reverb level → track wet → record wet
 *                                                └→ tempo ping-pong delay → wet (+ a little dry)
 *
 * Notes are scheduled in lookahead windows (live) or chunks (offline) from the same composer,
 * so the export matches the preview note for note. Started late (unlock, resume, fast-forward
 * end), it re-strikes notes that are still sounding so pads and chords do not drop out.
 */
import { filter, gain, satCurve, shaper, startAt, stopAt, rendered } from '../dsp';
import type { PerfEnv, Performer } from '../perform';
import { RecChain } from '../perform';
import { effectiveEnd, type MusicRec } from '../records';
import { Prng, hash32 } from '../rng';
import { midiToFreq } from '../util';
import type { NoteEvent } from './compose';
import { stemGain } from './genres';
import { instrument, type InsertKind, type InstDef } from './instruments';
import type { Plan } from './plan';

interface InstBus {
  input: GainNode;
  wetIn: GainNode;
}

/** Seconds a note may still be sounding after its gate (for re-striking on late starts). */
const RESTRIKE_MIN = 0.35;
/**
 * Notes due at most this long before the performer starts are played at once (slightly late)
 * instead of being dropped: a live start usually lands a frame or two after the downbeat.
 */
const LATE_GRACE = 0.1;

export class MusicPerformer implements Performer {
  private readonly chain: RecChain;
  private readonly plan: Plan;
  private readonly buses = new Map<string, InstBus>();
  private readonly trackDry: GainNode;
  private readonly trackWet: GainNode;
  private readonly pump: GainNode | null;
  private readonly delayIn: GainNode | null;
  private readonly lfos: AudioScheduledSourceNode[] = [];
  private cursor: number;
  /** Clock time the performer started at; earlier notes inside LATE_GRACE play from here. */
  private readonly startFrom: number;
  private killedAt = Infinity;
  private readonly scratch: NoteEvent[] = [];
  private pumpBeat: number;

  constructor(private readonly env: PerfEnv, readonly rec: MusicRec, from: number) {
    const { ctx } = env;
    this.plan = rec.plan();
    const spec = this.plan.spec;
    this.chain = new RecChain(env, rec, from);
    this.trackDry = gain(ctx, 1);
    this.trackWet = gain(ctx, 1);
    this.trackWet.connect(this.chain.wet);
    let dryOut: AudioNode = this.trackDry;
    if (spec.lofi) dryOut = this.lofi(dryOut, from);
    dryOut.connect(this.chain.dry);
    this.pump = spec.pump ? gain(ctx, 1) : null;
    if (this.pump) this.pump.connect(this.trackDry);
    this.delayIn = spec.delay ? this.pingPong() : null;
    this.startFrom = from;
    this.cursor = Math.max(rec.start, from - LATE_GRACE);
    this.pumpBeat = Math.ceil((from - this.plan.req.start) / this.plan.beatDur - 1e-9);
    this.restrike(from);
  }

  // ───────────── graph ─────────────

  private bus(id: string, def: InstDef): InstBus {
    let b = this.buses.get(id);
    if (b) return b;
    const { ctx } = this.env;
    const spec = this.plan.spec;
    const input = gain(ctx, 1);
    const head = this.insert(input, def.insert ?? 'none');
    const lv = def.level * stemGain(spec, def.group);
    const level = gain(ctx, lv);
    head.connect(level);
    const toPump = this.pump && (def.group === 'chords' || def.group === 'bass');
    level.connect(toPump && this.pump ? this.pump : this.trackDry);
    const wetIn = gain(ctx, def.wet * spec.reverb * lv);
    head.connect(wetIn).connect(this.trackWet);
    if (this.delayIn && def.delay) head.connect(gain(ctx, 0.3 * lv)).connect(this.delayIn);
    b = { input, wetIn };
    this.buses.set(id, b);
    return b;
  }

  /** Per-instrument insert chains (distortion + cabinet, organ tremolo, e-piano autopan). */
  private insert(input: AudioNode, kind: InsertKind): AudioNode {
    const { ctx } = this.env;
    switch (kind) {
      case 'guitar':
        return input
          .connect(filter(ctx, 'highpass', 110, 0.7))
          .connect(shaper(ctx, satCurve(7, 0.12), '2x'))
          .connect(filter(ctx, 'lowpass', 4300, 0.9))
          .connect(filter(ctx, 'peaking', 1600, 1, 3))
          .connect(gain(ctx, 0.15));
      case 'leadGuitar':
        return input
          .connect(filter(ctx, 'highpass', 180, 0.7))
          .connect(shaper(ctx, satCurve(10, 0.15), '2x'))
          .connect(filter(ctx, 'lowpass', 5200, 0.8))
          .connect(filter(ctx, 'peaking', 2200, 1.2, 4))
          .connect(gain(ctx, 0.11));
      case 'braam':
        return input
          .connect(shaper(ctx, satCurve(2.6), '2x'))
          .connect(filter(ctx, 'lowshelf', 120, 0.7, 4))
          .connect(gain(ctx, 0.28));
      case 'organ': {
        const trem = gain(ctx, 0.85);
        this.lfo(trem.gain, 6.2, 0.15);
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        input.connect(trem);
        if (!pan) return trem;
        this.lfo(pan.pan, 0.9, 0.35);
        return trem.connect(pan);
      }
      case 'epiano': {
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (!pan) return input;
        this.lfo(pan.pan, 3.4, 0.3);
        return input.connect(pan);
      }
      default:
        return input;
    }
  }

  private lfo(param: AudioParam, rate: number, depth: number): void {
    const { ctx } = this.env;
    const o = ctx.createOscillator();
    o.frequency.value = rate / this.env.rate;
    o.connect(gain(ctx, depth)).connect(param);
    startAt(o, this.env.live ? ctx.currentTime : this.env.toCtx(this.rec.start));
    const end = effectiveEnd(this.rec);
    if (end !== Infinity) stopAt(o, this.env.toCtx(end) + 0.5);
    this.lfos.push(o);
  }

  /** Tempo-synced (dotted-eighth) ping-pong delay with darkening repeats. */
  private pingPong(): GainNode {
    const { ctx } = this.env;
    const time = Math.min(1.9, (this.plan.beatDur * 0.75) / this.env.rate);
    const input = gain(ctx, 1);
    const left = ctx.createDelay(2);
    const right = ctx.createDelay(2);
    left.delayTime.value = time;
    right.delayTime.value = time;
    left.channelCount = 1;
    left.channelCountMode = 'explicit';
    const fb = gain(ctx, 0.36);
    const dark = filter(ctx, 'lowpass', 2800, 0.6);
    input.connect(left);
    left.connect(right).connect(dark).connect(fb).connect(left);
    const merger = ctx.createChannelMerger(2);
    left.connect(merger, 0, 0);
    right.connect(merger, 0, 1);
    const out = gain(ctx, 0.9);
    merger.connect(out);
    out.connect(this.trackWet);
    out.connect(gain(ctx, 0.35)).connect(this.trackDry);
    return input;
  }

  /** Lo-fi colour: band-limited, gently saturated, with seamless vinyl crackle and hiss. */
  private lofi(input: AudioNode, from: number): AudioNode {
    const { ctx } = this.env;
    const out = input
      .connect(filter(ctx, 'highpass', 70, 0.6))
      .connect(filter(ctx, 'lowpass', 3400, 0.55))
      .connect(shaper(ctx, satCurve(1.6, 0.05), 'none'))
      .connect(gain(ctx, 0.85));
    const crackle = ctx.createBufferSource();
    crackle.buffer = crackleBuffer(ctx);
    crackle.loop = true;
    crackle.connect(gain(ctx, 0.5)).connect(this.chain.dry);
    const when = this.env.toCtx(from);
    startAt(crackle, when, ((from - this.rec.start) % 7) + 0.0001);
    const end = effectiveEnd(this.rec);
    if (end !== Infinity) stopAt(crackle, this.env.toCtx(end));
    this.lfos.push(crackle);
    return out;
  }

  // ───────────── notes ─────────────

  private play(n: NoteEvent, from: number): void {
    const def = instrument(n.inst);
    if (!def) {
      this.env.warn('inst:' + n.inst, `music: unknown instrument "${n.inst}" skipped`);
      return;
    }
    const b = this.bus(n.inst, def);
    const start = Math.max(n.t, from);
    const rate = this.env.rate;
    def.play({
      ctx: this.env.ctx,
      dest: b.input,
      wet: b.wetIn,
      when: this.env.toCtx(start),
      dur: Math.max(0.02, (n.t + n.dur - start) / rate),
      freq: midiToFreq(n.midi),
      vel: n.vel,
      pan: n.pan,
      rng: new Prng(hash32(this.rec.id ^ 0x5eed, Math.round(n.t * 1000), n.midi, n.inst.length)),
      kit: this.plan.spec.kit,
      x: (n.x ?? n.dur) / rate,
    });
  }

  /** Late start: re-strike sustained notes that began before `from` and are still sounding. */
  private restrike(from: number): void {
    if (from <= this.rec.start + LATE_GRACE) return;
    const composer = this.rec.composer();
    const bar = composer.barAt(from);
    for (let b = Math.max(0, bar - 2); b <= bar; b++) {
      for (const n of composer.notes(b)) {
        // Notes inside the grace window are played by advance(); older ones only if still sounding.
        if (n.t >= from - LATE_GRACE || n.t + n.dur - from < RESTRIKE_MIN) continue;
        const def = instrument(n.inst);
        if (!def || def.group === 'drums' || def.group === 'fx') continue;
        this.play(n, from);
      }
    }
  }

  advance(until: number): void {
    const end = Math.min(effectiveEnd(this.rec), until);
    if (end <= this.cursor || this.killedAt !== Infinity) return;
    const composer = this.rec.composer();
    const from = this.cursor;
    this.scratch.length = 0;
    composer.notesIn(from, end, this.scratch);
    for (const n of this.scratch) {
      if (n.t >= this.rec.stopT) continue;
      this.play(n, Math.max(n.t, this.startFrom));
    }
    if (this.pump) this.schedulePump(end);
    this.cursor = end;
  }

  /** Sidechain-style pumping: duck pads/bass on every beat where the kick plays. */
  private schedulePump(until: number): void {
    const pump = this.pump;
    if (!pump) return;
    const plan = this.plan;
    const composer = this.rec.composer();
    for (;;) {
      const t = plan.req.start + this.pumpBeat * plan.beatDur;
      if (t >= until) break;
      this.pumpBeat++;
      if (t < this.cursor - 1e-6) continue;
      const level = composer.levelOf(composer.barAt(t));
      const depth = level >= 0.5 ? 0.55 : level >= 0.3 ? 0.25 : 0;
      if (depth <= 0) continue;
      const c = this.env.toCtx(t);
      const beat = plan.beatDur / this.env.rate;
      const p = pump.gain;
      p.setValueAtTime(1, Math.max(0, c - 0.006));
      p.linearRampToValueAtTime(1 - depth, c + 0.004);
      p.linearRampToValueAtTime(1, c + beat * 0.55);
    }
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
    for (const o of this.lfos) stopAt(o, this.killedAt + 0.05);
  }

  endCtx(): number {
    const end = effectiveEnd(this.rec);
    const natural = end === Infinity ? Infinity : this.env.toCtx(end) + 3;
    return Math.min(natural, this.killedAt + 0.1);
  }
}

/** 7 s of seamless vinyl crackle + hiss (deterministic). */
function crackleBuffer(ctx: BaseAudioContext): AudioBuffer {
  return rendered(ctx, 'lofi-crackle', 7, 2, (ch, sr) => {
    const rng = new Prng(7331);
    const n = ch[0].length;
    for (let c = 0; c < 2; c++) {
      const d = ch[c];
      let lp = 0;
      for (let i = 0; i < n; i++) {
        lp += 0.08 * ((rng.next() * 2 - 1) - lp);
        d[i] = lp * 0.02;
      }
    }
    // Clicks: sparse, power-law amplitudes, a little stereo spread.
    let t = 0;
    while (t < n) {
      t += Math.floor(rng.exp(0.11) * sr) + 1;
      if (t >= n - 64) break;
      const amp = 0.04 + 0.4 * Math.pow(rng.next(), 4);
      const side = rng.next();
      const len = 8 + Math.floor(rng.next() * 40);
      for (let k = 0; k < len && t + k < n; k++) {
        const v = amp * (rng.next() * 2 - 1) * Math.exp(-k / (len * 0.3));
        ch[0][t + k] += v * (1 - side * 0.5);
        ch[1][t + k] += v * (0.5 + side * 0.5);
      }
    }
  });
}
