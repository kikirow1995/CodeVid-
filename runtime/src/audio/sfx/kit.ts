/**
 * Building blocks for procedural sound effects. Every block takes the synth context (target
 * context, output node, start time, seeded rng, pitch multiplier) so the same definitions run
 * in the live AudioContext and in OfflineAudioContext exports.
 */
import {
  filter as mkFilter, gain, makeOsc, noiseSource, panner, perc, startAt, stopAt, type NoiseColor, type WaveName,
} from '../dsp';
import type { Prng } from '../rng';

export interface SynthCtx {
  ctx: BaseAudioContext;
  /** Stereo input of the voice (dry + reverb send are split downstream). */
  out: AudioNode;
  /** Direct reverb send for tails that should be wetter than the default. */
  wet: AudioNode | null;
  /** Start time in context seconds (may be slightly in the past for late starts). */
  t: number;
  rng: Prng;
  /** Frequency multiplier (1 = as designed). */
  pitch: number;
  /** Requested duration for stretchable effects (riser, drumroll…); 0 = default. */
  length: number;
}

export interface ToneOpts {
  wave?: WaveName;
  freq: number;
  /** Target frequency of an exponential glide. */
  to?: number;
  /** Glide time (default: whole decay). */
  glide?: number;
  delay?: number;
  attack?: number;
  decay: number;
  /** Seconds held at peak before the decay (sustained beeps). */
  hold?: number;
  peak?: number;
  detune?: number;
  pan?: number;
  /** Optional low-pass on the tone. */
  lp?: number;
  dest?: AudioNode;
  /** Vibrato (Hz, cents). */
  vib?: [number, number];
}

/** Oscillator with pitch glide and percussive envelope. Returns end time. */
export function tone(s: SynthCtx, o: ToneOpts): number {
  const { ctx } = s;
  const t = s.t + (o.delay ?? 0);
  const f0 = o.freq * s.pitch;
  const osc = makeOsc(ctx, o.wave ?? 'sine', f0, o.detune ?? 0);
  if (o.to !== undefined) {
    const f1 = Math.max(10, o.to * s.pitch);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + Math.max(0.005, o.glide ?? (o.attack ?? 0.002) + o.decay));
  }
  const g = gain(ctx, 0);
  let end: number;
  if (o.hold) {
    const a = Math.max(0.001, o.attack ?? 0.002);
    const pk = o.peak ?? 0.5;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(pk, t + a);
    g.gain.setValueAtTime(pk, t + a + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + o.hold + o.decay);
    g.gain.setValueAtTime(0, t + a + o.hold + o.decay + 0.001);
    end = t + a + o.hold + o.decay + 0.002;
  } else end = perc(g.gain, t, o.peak ?? 0.5, o.attack ?? 0.002, o.decay);
  let node: AudioNode = osc;
  if (o.lp) node = node.connect(mkFilter(ctx, 'lowpass', o.lp, 0.7));
  node = node.connect(g);
  if (o.pan) node = node.connect(panner(ctx, o.pan));
  node.connect(o.dest ?? s.out);
  if (o.vib) {
    const l = ctx.createOscillator();
    l.frequency.value = o.vib[0];
    const lg = gain(ctx, o.vib[1]);
    l.connect(lg).connect(osc.detune);
    startAt(l, t);
    stopAt(l, end);
  }
  startAt(osc, t);
  stopAt(osc, end + 0.01);
  return end;
}

export interface NoiseOpts {
  color?: NoiseColor;
  type?: BiquadFilterType;
  freq?: number;
  /** Filter sweep target (exponential). */
  to?: number;
  /** Sweep time (default: attack + decay). */
  sweep?: number;
  /** Multi-stage filter sweep: [seconds after start, Hz] points (exponential between). */
  freqs?: [number, number][];
  q?: number;
  delay?: number;
  attack?: number;
  /** Seconds held at peak before decaying. */
  hold?: number;
  decay: number;
  peak?: number;
  pan?: number;
  panTo?: number;
  mono?: boolean;
  dest?: AudioNode;
  /** Second filter in series (e.g. a highpass under a bandpass). */
  hp?: number;
}

/** Filtered noise burst with optional filter sweep and stereo motion. Returns end time. */
export function noise(s: SynthCtx, o: NoiseOpts): number {
  const { ctx } = s;
  const t = s.t + (o.delay ?? 0);
  const src = noiseSource(ctx, o.color ?? 'white', s.rng, o.mono);
  let node: AudioNode = src;
  const total = (o.attack ?? 0.002) + (o.hold ?? 0) + o.decay;
  if (o.type) {
    const f = mkFilter(ctx, o.type, (o.freq ?? 1000) * s.pitch, o.q ?? 0.8);
    const clampF = (v: number) => Math.max(20, Math.min(ctx.sampleRate * 0.45, v * s.pitch));
    if (o.freqs && o.freqs.length) {
      f.frequency.setValueAtTime(clampF(o.freq ?? o.freqs[0][1]), t);
      for (const [dt, hz] of o.freqs) f.frequency.exponentialRampToValueAtTime(clampF(hz), t + Math.max(0.005, dt));
    } else if (o.to !== undefined) {
      f.frequency.setValueAtTime(clampF(o.freq ?? 1000), t);
      f.frequency.exponentialRampToValueAtTime(clampF(o.to), t + Math.max(0.01, o.sweep ?? total));
    }
    node = node.connect(f);
  }
  if (o.hp) node = node.connect(mkFilter(ctx, 'highpass', o.hp * s.pitch, 0.7));
  const g = gain(ctx, 0);
  const a = Math.max(0.001, o.attack ?? 0.002);
  const peak = o.peak ?? 0.5;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  if (o.hold) g.gain.setValueAtTime(peak, t + a + o.hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + total);
  g.gain.setValueAtTime(0, t + total + 0.001);
  node = node.connect(g);
  if (o.pan !== undefined || o.panTo !== undefined) {
    const p = panner(ctx, o.pan ?? 0);
    if (o.panTo !== undefined && p instanceof StereoPannerNode) {
      p.pan.setValueAtTime(o.pan ?? 0, t);
      p.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, o.panTo)), t + total);
    }
    node = node.connect(p);
  }
  node.connect(o.dest ?? s.out);
  startAt(src, t);
  stopAt(src, t + total + 0.02);
  return t + total;
}

export interface FmOpts {
  freq: number;
  ratio: number;
  /** Modulation index at the start (in multiples of the modulator frequency). */
  index: number;
  /** Index at the end of `indexTime`. */
  indexEnd?: number;
  indexTime?: number;
  to?: number;
  glide?: number;
  delay?: number;
  attack?: number;
  decay: number;
  peak?: number;
  pan?: number;
  wave?: WaveName;
  dest?: AudioNode;
}

/** Two-operator FM voice (bells, e-piano tines, lasers). Returns end time. */
export function fm(s: SynthCtx, o: FmOpts): number {
  const { ctx } = s;
  const t = s.t + (o.delay ?? 0);
  const fc = o.freq * s.pitch;
  const car = makeOsc(ctx, o.wave ?? 'sine', fc);
  const mod = makeOsc(ctx, 'sine', fc * o.ratio);
  const mg = gain(ctx, 0);
  const idx0 = o.index * fc * o.ratio;
  const idx1 = (o.indexEnd ?? o.index * 0.1) * fc * o.ratio;
  mg.gain.setValueAtTime(idx0, t);
  mg.gain.exponentialRampToValueAtTime(Math.max(0.01, idx1), t + Math.max(0.01, o.indexTime ?? o.decay));
  if (o.to !== undefined) {
    const f1 = Math.max(10, o.to * s.pitch);
    const tt = t + Math.max(0.01, o.glide ?? o.decay);
    car.frequency.setValueAtTime(fc, t);
    car.frequency.exponentialRampToValueAtTime(f1, tt);
    mod.frequency.setValueAtTime(fc * o.ratio, t);
    mod.frequency.exponentialRampToValueAtTime(f1 * o.ratio, tt);
  }
  mod.connect(mg).connect(car.frequency);
  const g = gain(ctx, 0);
  const end = perc(g.gain, t, o.peak ?? 0.4, o.attack ?? 0.002, o.decay);
  let node: AudioNode = car.connect(g);
  if (o.pan) node = node.connect(panner(ctx, o.pan));
  node.connect(o.dest ?? s.out);
  startAt(car, t);
  startAt(mod, t);
  stopAt(car, end + 0.01);
  stopAt(mod, end + 0.01);
  return end;
}

export interface PartialOpts {
  freq: number;
  ratios: number[];
  amps: number[];
  /** Decay time per partial (s). */
  decays: number[];
  attack?: number;
  /** Per-partial attack ("bloom") — overrides attack. */
  attacks?: number[];
  peak?: number;
  delay?: number;
  pan?: number;
  dest?: AudioNode;
  /** Random detune in cents per partial (seeded). */
  spread?: number;
}

/** Additive (inharmonic) partials: bells, gongs, glass, metal. Returns end time. */
export function partials(s: SynthCtx, o: PartialOpts): number {
  const { ctx } = s;
  const t = s.t + (o.delay ?? 0);
  const sum = gain(ctx, 1);
  let node: AudioNode = sum;
  if (o.pan) node = node.connect(panner(ctx, o.pan));
  node.connect(o.dest ?? s.out);
  let end = t;
  const nyq = ctx.sampleRate * 0.45;
  for (let i = 0; i < o.ratios.length; i++) {
    const f = o.freq * s.pitch * o.ratios[i];
    if (f >= nyq) continue;
    const osc = makeOsc(ctx, 'sine', f, o.spread ? (s.rng.next() * 2 - 1) * o.spread : 0);
    const g = gain(ctx, 0);
    const e = perc(g.gain, t, (o.peak ?? 0.3) * o.amps[i], o.attacks?.[i] ?? o.attack ?? 0.002, o.decays[i]);
    osc.connect(g).connect(sum);
    startAt(osc, t);
    stopAt(osc, e + 0.01);
    end = Math.max(end, e);
  }
  return end;
}

/** Play a rendered buffer through optional filter/pan. Returns end time. */
export function sample(s: SynthCtx, buf: AudioBuffer, o: { delay?: number; peak?: number; rate?: number; pan?: number; dest?: AudioNode; lp?: number } = {}): number {
  const { ctx } = s;
  const t = s.t + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = (o.rate ?? 1) * s.pitch;
  const g = gain(ctx, o.peak ?? 0.6);
  let node: AudioNode = src;
  if (o.lp) node = node.connect(mkFilter(ctx, 'lowpass', o.lp, 0.7));
  node = node.connect(g);
  if (o.pan) node = node.connect(panner(ctx, o.pan));
  node.connect(o.dest ?? s.out);
  startAt(src, t);
  return t + buf.duration / src.playbackRate.value;
}

/** A send into the reverb for extra-wet tails (falls back to the dry output). */
export function wetOut(s: SynthCtx, level: number): AudioNode {
  const g = gain(s.ctx, level);
  g.connect(s.wet ?? s.out);
  return g;
}
