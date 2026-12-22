/**
 * One-shots: sound effects and tones, synthesized whole when they start.
 *
 * A long one that is joined part-way (after a seek, a pause or the first tap that unlocks sound)
 * cannot be synthesized in the past: its envelopes would start over, and a new AudioContext, whose
 * time begins at 0, refuses times before it. It is rendered offline instead and played from the
 * right place.
 */
import { filter, gain, startAt, stopAt } from './dsp';
import { RecChain, type PerfEnv, type Performer } from './perform';
import { effectiveEnd, type SfxRec, type ToneRec } from './records';
import { sfxDuration, synthSfx } from './sfx';

type OneShotRec = SfxRec | ToneRec;

/** A long sound this many context seconds late is joined part-way; any other just starts now. */
const JOIN_LATE = 0.1;

export class OneShot implements Performer {
  private readonly chain: RecChain;
  private readonly end: number;
  private killedAt = Infinity;

  constructor(private readonly env: PerfEnv, readonly rec: OneShotRec, from: number) {
    this.chain = new RecChain(env, rec, from);
    const now = env.ctx.currentTime;
    const when = env.toCtx(rec.start);
    if (rec.long && now - when > JOIN_LATE) {
      this.end = when + lengthOf(rec, env.rate);
      this.join();
    } else this.end = synth(env.ctx, this.chain.dry, this.chain.wet, Math.max(when, now), rec, env.rate);
  }

  private join(): void {
    const { env, rec, chain } = this;
    rendering(rec, env.ctx.sampleRate, env.rate).then(
      (buffer) => {
        if (this.killedAt !== Infinity) return;
        const { ctx } = env;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const split = ctx.createChannelSplitter(4);
        src.connect(split);
        [chain.dry, chain.wet].forEach((out, i) => {
          const pair = ctx.createChannelMerger(2);
          split.connect(pair, i * 2, 0);
          split.connect(pair, i * 2 + 1, 1);
          pair.connect(out);
        });
        startAt(src, env.toCtx(rec.start));
      },
      (err: unknown) => env.warn('join', `could not resume a ${rec.kind} sound part-way (${String(err)})`),
    );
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

/** Context seconds from the start of a one-shot until it is silent. */
function lengthOf(rec: OneShotRec, rate: number): number {
  return (rec.kind === 'sfx' ? sfxDuration(rec.p) : rec.dur / rate) + 0.05;
}

/** Synthesize a one-shot at context time `when`; returns when it is silent. */
function synth(ctx: BaseAudioContext, dry: AudioNode, wet: AudioNode, when: number, rec: OneShotRec, rate: number): number {
  if (rec.kind === 'sfx') synthSfx(ctx, dry, wet, when, rec.p);
  else playTone(ctx, dry, wet, when, rec, rate);
  return when + lengthOf(rec, rate);
}

const renderings = new WeakMap<OneShotRec, { key: string; buffer: Promise<AudioBuffer> }>();

/** The whole sound as four channels: its dry output, then its reverb send. */
function rendering(rec: OneShotRec, sampleRate: number, rate: number): Promise<AudioBuffer> {
  const key = `${sampleRate}/${rate}`;
  const hit = renderings.get(rec);
  if (hit?.key === key) return hit.buffer;
  const ctx = new OfflineAudioContext(4, Math.ceil(lengthOf(rec, rate) * sampleRate), sampleRate);
  const join = ctx.createChannelMerger(4);
  join.connect(ctx.destination);
  const pair = (first: number): GainNode => {
    const out = gain(ctx);
    out.channelCount = 2;
    out.channelCountMode = 'explicit';
    const split = ctx.createChannelSplitter(2);
    out.connect(split);
    split.connect(join, 0, first);
    split.connect(join, 1, first + 1);
    return out;
  };
  synth(ctx, pair(0), pair(2), 0, rec, rate);
  const buffer = ctx.startRendering();
  renderings.set(rec, { key, buffer });
  return buffer;
}

function playTone(ctx: BaseAudioContext, dry: AudioNode, wet: AudioNode, when: number, r: ToneRec, rate: number): void {
  const o = ctx.createOscillator();
  o.type = r.wave;
  o.frequency.value = Math.max(10, Math.min(ctx.sampleRate / 2 - 10, r.freq));
  const g = gain(ctx, 0);
  const dur = r.dur / rate;
  const a = Math.min(Math.max(0.002, r.attack / rate), dur * 0.5);
  const rel = Math.max(0.005, r.release / rate);
  const peak = 0.4;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + a);
  g.gain.setValueAtTime(peak, when + Math.max(a, dur - rel));
  g.gain.linearRampToValueAtTime(0, when + dur);
  // Tame the upper harmonics of square/saw so plain tones are not harsh.
  let node: AudioNode = o;
  if (r.wave === 'square' || r.wave === 'sawtooth') node = node.connect(filter(ctx, 'lowpass', 6000, 0.5));
  node.connect(g).connect(dry);
  g.connect(gain(ctx, 0.12)).connect(wet);
  startAt(o, when);
  stopAt(o, when + dur + 0.02);
}
