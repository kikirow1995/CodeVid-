/**
 * Synthesized instruments for the composer's note events. Every voice is built from Web Audio
 * nodes against any BaseAudioContext, so live playback and offline export share this code.
 *
 * Families: subtractive presets (pads, strings, brass, basses, leads, plucks, chip), a
 * dual-wavetable piano with hammer noise, FM e-piano and bells, organ/clav/sax/upright models,
 * distorted guitars and braams (through per-instrument insert chains built by the track),
 * timpani, rendered drum one-shots and FX that reuse the sound-effect synths.
 */
import { blend, model, prof, toneProf, type SoundModel } from '../analysis/profile';
import { adsr, filter, gain, makeOsc, noiseSource, panner, perc, startAt, stopAt, type WaveName } from '../dsp';
import { Prng } from '../rng';
import { SFX } from '../sfx';
import { drumBuffer, drumDuration, isDrum, type DrumKind } from './drums';
import type { KitName } from './genres';

/** Everything a voice needs to play one note. Times are context seconds. */
export interface NoteCtx {
  ctx: BaseAudioContext;
  /** Instrument bus input (inserts, level, sends and pumping are downstream). */
  dest: AudioNode;
  /** Extra-wet input (straight into the reverb send), for FX tails. */
  wet: AudioNode;
  when: number;
  /** Gate length (context seconds). */
  dur: number;
  freq: number;
  vel: number;
  pan: number;
  rng: Prng;
  kit: KitName;
  /** Instrument-specific extra in context seconds (FX lengths). */
  x: number;
}

export type InsertKind = 'none' | 'guitar' | 'leadGuitar' | 'braam' | 'organ' | 'epiano';
export type InstGroup = 'drums' | 'bass' | 'chords' | 'lead' | 'fx';

export interface InstDef {
  /** Linear mix level of the instrument bus. */
  level: number;
  /** Reverb send (scaled by the genre's reverb amount). */
  wet: number;
  group: InstGroup;
  /** Feeds the tempo delay when the genre uses one. */
  delay?: boolean;
  insert?: InsertKind;
  /** Plays a note; returns the context time at which it is silent. */
  play(n: NoteCtx): number;
  /** Analyser estimate for one note (dur in clock seconds). */
  model(freq: number, vel: number, dur: number): SoundModel;
}

// ───────────────────────────── subtractive voice ─────────────────────────────

interface OscSpec {
  wave: WaveName;
  detune?: number;
  /** Octave offset. */
  oct?: number;
  level?: number;
  pan?: number;
}

interface SubPreset {
  oscs: OscSpec[];
  filter?: {
    type?: BiquadFilterType;
    /** Cutoff at middle C before key tracking (Hz). */
    base: number;
    /** Envelope peak as a multiple of the cutoff (0 = static). */
    env?: number;
    /** Time constant of the envelope decay (s). */
    decay?: number;
    /** Key tracking 0–1. */
    keytrack?: number;
    q?: number;
    /** Extra cutoff multiplier at full velocity. */
    vel?: number;
    /** Seconds for the cutoff to swell from 30% (brass/braam "bloom"). */
    swell?: number;
  };
  amp: { a: number; d: number; s: number; r: number };
  peak: number;
  vib?: { rate: number; cents: number; delay: number };
  /** Pitch scoop: semitones below, seconds. */
  scoop?: [number, number];
  /** Cap on the gate (plucks ring out on their own). */
  maxGate?: number;
  /** Velocity → level curve exponent. */
  velCurve?: number;
}

function velGain(vel: number, curve = 1.4): number {
  return Math.pow(Math.max(0.05, Math.min(1, vel)), curve);
}

function subVoice(p: SubPreset): (n: NoteCtx) => number {
  return (n) => {
    const { ctx } = n;
    const t = n.when;
    const gate = p.maxGate ? Math.min(n.dur, p.maxGate) : n.dur;
    const amp = gain(ctx, 0);
    const end = adsr(amp.gain, t, gate, p.peak * velGain(n.vel, p.velCurve), p.amp.a, p.amp.d, p.amp.s, p.amp.r);
    let input: AudioNode = amp;
    if (p.filter) {
      const f = p.filter;
      const kt = Math.pow(n.freq / 261.6, f.keytrack ?? 0.5);
      const cutoff = Math.min(16000, f.base * kt * (1 + (f.vel ?? 0.5) * n.vel));
      const lp = filter(ctx, f.type ?? 'lowpass', cutoff, f.q ?? 0.8);
      if (f.env) {
        const peakF = Math.min(18000, cutoff * (1 + f.env));
        lp.frequency.setValueAtTime(peakF, t);
        lp.frequency.setTargetAtTime(cutoff, t + 0.002, f.decay ?? 0.2);
      } else if (f.swell) {
        lp.frequency.setValueAtTime(cutoff * 0.3, t);
        lp.frequency.exponentialRampToValueAtTime(cutoff, t + f.swell);
      }
      lp.connect(amp);
      input = lp;
    }
    let out: AudioNode = amp;
    if (n.pan) out = out.connect(panner(ctx, n.pan));
    out.connect(n.dest);
    let vib: OscillatorNode | null = null;
    let vibGain: GainNode | null = null;
    if (p.vib) {
      vib = ctx.createOscillator();
      vib.frequency.value = p.vib.rate * (0.95 + n.rng.next() * 0.1);
      vibGain = gain(ctx, 0);
      vibGain.gain.setValueAtTime(0, t);
      vibGain.gain.linearRampToValueAtTime(0, t + p.vib.delay);
      vibGain.gain.linearRampToValueAtTime(p.vib.cents, t + p.vib.delay + 0.35);
      vib.connect(vibGain);
      startAt(vib, t);
      stopAt(vib, end + 0.05);
    }
    for (const o of p.oscs) {
      const f = n.freq * Math.pow(2, o.oct ?? 0);
      const osc = makeOsc(ctx, o.wave, f, (o.detune ?? 0) + (n.rng.next() - 0.5) * 4);
      if (p.scoop) {
        osc.frequency.setValueAtTime(f * Math.pow(2, -p.scoop[0] / 12), t);
        osc.frequency.exponentialRampToValueAtTime(f, t + p.scoop[1]);
      }
      if (vibGain) vibGain.connect(osc.detune);
      let node: AudioNode = osc;
      if ((o.level ?? 1) !== 1) node = node.connect(gain(ctx, o.level ?? 1));
      if (o.pan) node = node.connect(panner(ctx, o.pan));
      node.connect(input);
      startAt(osc, t);
      stopAt(osc, end + 0.05);
    }
    return end;
  };
}

// ───────────────────────────── specialised voices ─────────────────────────────

function pianoVoice(bright: number, level: number): (n: NoteCtx) => number {
  return (n) => {
    const { ctx } = n;
    const t = n.when;
    const midi = 12 * Math.log2(n.freq / 440) + 69;
    const ring = Math.max(0.7, Math.min(5, 4.2 - (midi - 48) * 0.07));
    const v = Math.max(0.05, Math.min(1, n.vel));
    const peak = level * Math.pow(v, 1.3);
    const amp = gain(ctx, 0);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.003);
    amp.gain.setTargetAtTime(peak * 0.42, t + 0.003, 0.09);
    amp.gain.setTargetAtTime(0, t + 0.2, ring / 4.5);
    const off = t + Math.max(0.08, n.dur);
    amp.gain.setTargetAtTime(0, off, 0.07);
    const end = off + 0.5;
    const lp = filter(ctx, 'lowpass', Math.min(15000, 1200 + v * 5200 * bright + n.freq * 2), 0.5);
    lp.frequency.setTargetAtTime(Math.min(9000, 900 + n.freq * 3), t + 0.05, 0.6);
    lp.connect(amp);
    let out: AudioNode = amp;
    if (n.pan) out = out.connect(panner(ctx, n.pan));
    out.connect(n.dest);
    const soft = makeOsc(ctx, 'pianoSoft', n.freq, -1.2);
    const hard = makeOsc(ctx, 'pianoBright', n.freq, 1.2);
    soft.connect(gain(ctx, 1 - 0.55 * v)).connect(lp);
    hard.connect(gain(ctx, (0.25 + 0.75 * v) * (0.5 + 0.5 * bright))).connect(lp);
    for (const o of [soft, hard]) {
      startAt(o, t);
      stopAt(o, end);
    }
    // Hammer: a tiny band-passed noise tick, louder when struck hard.
    const h = noiseSource(ctx, 'white', n.rng, true);
    const hg = gain(ctx, 0);
    perc(hg.gain, t, 0.05 * v * level, 0.001, 0.018);
    h.connect(filter(ctx, 'bandpass', Math.min(9000, 2200 + n.freq), 1.2)).connect(hg).connect(out === amp ? n.dest : out);
    startAt(h, t);
    stopAt(h, t + 0.05);
    return end;
  };
}

/** Rhodes-style FM e-piano: sine carrier, ratio-1 modulator (bark) and a high tine ping. */
function epianoVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const v = Math.max(0.05, Math.min(1, n.vel));
  const car = makeOsc(ctx, 'sine', n.freq);
  const mod = makeOsc(ctx, 'sine', n.freq);
  const mg = gain(ctx, 0);
  mg.gain.setValueAtTime(n.freq * (0.6 + 1.8 * v), t);
  mg.gain.setTargetAtTime(n.freq * 0.25, t + 0.002, 0.35);
  mod.connect(mg).connect(car.frequency);
  const tine = makeOsc(ctx, 'sine', n.freq * 14);
  const tg = gain(ctx, 0);
  tg.gain.setValueAtTime(n.freq * 2.2 * v, t);
  tg.gain.setTargetAtTime(0, t + 0.001, 0.025);
  tine.connect(tg).connect(car.frequency);
  const amp = gain(ctx, 0);
  const peak = 0.34 * Math.pow(v, 1.2);
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(peak, t + 0.002);
  amp.gain.setTargetAtTime(peak * 0.55, t + 0.002, 0.25);
  amp.gain.setTargetAtTime(0, t + 0.4, 1.4);
  const off = t + Math.max(0.1, n.dur);
  amp.gain.setTargetAtTime(0, off, 0.09);
  const end = off + 0.6;
  let out: AudioNode = car.connect(amp);
  if (n.pan) out = out.connect(panner(ctx, n.pan));
  out.connect(n.dest);
  for (const o of [car, mod, tine]) {
    startAt(o, t);
    stopAt(o, end);
  }
  return end;
}

function bellVoice(ratio: number, decay: number, level: number): (n: NoteCtx) => number {
  return (n) => {
    const { ctx } = n;
    const t = n.when;
    const v = Math.max(0.05, Math.min(1, n.vel));
    const car = makeOsc(ctx, 'sine', n.freq);
    const mod = makeOsc(ctx, 'sine', n.freq * ratio);
    const mg = gain(ctx, 0);
    mg.gain.setValueAtTime(n.freq * ratio * (0.8 + 1.6 * v), t);
    mg.gain.setTargetAtTime(n.freq * ratio * 0.05, t + 0.002, decay * 0.25);
    mod.connect(mg).connect(car.frequency);
    const amp = gain(ctx, 0);
    const end = perc(amp.gain, t, level * Math.pow(v, 1.2), 0.002, decay);
    let out: AudioNode = car.connect(amp);
    if (n.pan) out = out.connect(panner(ctx, n.pan));
    out.connect(n.dest);
    for (const o of [car, mod]) {
      startAt(o, t);
      stopAt(o, end + 0.02);
    }
    return end;
  };
}

function organVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const amp = gain(ctx, 0);
  const end = adsr(amp.gain, t, n.dur, 0.2 * velGain(n.vel, 0.6), 0.008, 0.05, 1, 0.06);
  if (n.pan) amp.connect(panner(ctx, n.pan)).connect(n.dest);
  else amp.connect(n.dest);
  const o = makeOsc(ctx, 'organ', n.freq, (n.rng.next() - 0.5) * 3);
  o.connect(amp);
  // Percussion: a short 3rd-harmonic blip at the key click.
  const perc3 = makeOsc(ctx, 'sine', n.freq * 3);
  const pg = gain(ctx, 0);
  perc(pg.gain, t, 0.07 * n.vel, 0.002, 0.18);
  perc3.connect(pg).connect(amp);
  for (const s of [o, perc3]) {
    startAt(s, t);
    stopAt(s, end + 0.02);
  }
  return end;
}

/** Clavinet: bright pulse through an envelope band-pass ("auto-wah"). */
function clavVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const bp = filter(ctx, 'bandpass', 2600, 2.4);
  bp.frequency.setValueAtTime(Math.min(8000, 2800 + n.freq * 2), t);
  bp.frequency.setTargetAtTime(Math.max(500, n.freq * 2.2), t + 0.002, 0.06);
  const amp = gain(ctx, 0);
  const gate = Math.min(n.dur, 0.35);
  const end = adsr(amp.gain, t, gate, 0.45 * velGain(n.vel), 0.002, 0.2, 0.35, 0.05);
  const o = makeOsc(ctx, 'clav', n.freq);
  const lo = makeOsc(ctx, 'pulse25', n.freq, 4);
  o.connect(bp);
  lo.connect(gain(ctx, 0.35)).connect(bp);
  bp.connect(amp);
  (n.pan ? amp.connect(panner(ctx, n.pan)) : amp).connect(n.dest);
  for (const s of [o, lo]) {
    startAt(s, t);
    stopAt(s, end + 0.02);
  }
  return end;
}

/** Tenor-sax-like reed: nasal wavetable, formant peak, breath noise, scoop and late vibrato. */
function saxVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const v = Math.max(0.05, Math.min(1, n.vel));
  const amp = gain(ctx, 0);
  const end = adsr(amp.gain, t, n.dur, 0.3 * Math.pow(v, 1.1), 0.035, 0.2, 0.82, 0.09);
  const lp = filter(ctx, 'lowpass', 1400 + 2600 * v, 0.7);
  lp.frequency.setValueAtTime(900, t);
  lp.frequency.setTargetAtTime(1400 + 2600 * v, t, 0.04);
  const formant = filter(ctx, 'peaking', 1250, 1.6, 7);
  lp.connect(formant).connect(amp);
  (n.pan ? amp.connect(panner(ctx, n.pan)) : amp).connect(n.dest);
  const vib = ctx.createOscillator();
  vib.frequency.value = 5.2;
  const vg = gain(ctx, 0);
  vg.gain.setValueAtTime(0, t);
  vg.gain.linearRampToValueAtTime(0, t + Math.min(0.3, n.dur * 0.5));
  vg.gain.linearRampToValueAtTime(18, t + Math.min(0.3, n.dur * 0.5) + 0.3);
  vib.connect(vg);
  for (const det of [-4, 4]) {
    const o = makeOsc(ctx, 'reed', n.freq, det);
    o.frequency.setValueAtTime(n.freq * Math.pow(2, -0.8 / 12), t);
    o.frequency.exponentialRampToValueAtTime(n.freq, t + 0.06);
    vg.connect(o.detune);
    o.connect(gain(ctx, 0.5)).connect(lp);
    startAt(o, t);
    stopAt(o, end + 0.02);
  }
  startAt(vib, t);
  stopAt(vib, end + 0.02);
  const br = noiseSource(ctx, 'pink', n.rng, true);
  const bg = gain(ctx, 0);
  bg.gain.setValueAtTime(0, t);
  bg.gain.linearRampToValueAtTime(0.06 * v, t + 0.02);
  bg.gain.setTargetAtTime(0.012 * v, t + 0.02, 0.06);
  bg.gain.setTargetAtTime(0, t + Math.max(0.05, n.dur), 0.03);
  br.connect(filter(ctx, 'bandpass', 2200, 1.1)).connect(bg).connect(amp);
  startAt(br, t);
  stopAt(br, end + 0.02);
  return end;
}

/** Upright bass: round fundamental, plucked transient, slight pitch drop, natural decay. */
function uprightVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const v = Math.max(0.05, Math.min(1, n.vel));
  const amp = gain(ctx, 0);
  amp.gain.setValueAtTime(0, t);
  amp.gain.linearRampToValueAtTime(0.5 * Math.pow(v, 1.1), t + 0.006);
  amp.gain.setTargetAtTime(0.22 * v, t + 0.006, 0.12);
  amp.gain.setTargetAtTime(0, t + 0.15, 0.6);
  const off = t + Math.max(0.1, n.dur);
  amp.gain.setTargetAtTime(0, off, 0.05);
  const end = off + 0.3;
  const lp = filter(ctx, 'lowpass', 900, 0.8);
  lp.frequency.setValueAtTime(1600 + 1200 * v, t);
  lp.frequency.setTargetAtTime(520, t + 0.003, 0.08);
  lp.connect(amp);
  amp.connect(n.dest);
  const f = n.freq;
  const a = makeOsc(ctx, 'triangle', f);
  const b = makeOsc(ctx, 'warm', f, 3);
  for (const o of [a, b]) {
    o.frequency.setValueAtTime(f * 1.012, t);
    o.frequency.setTargetAtTime(f, t, 0.03);
  }
  a.connect(lp);
  b.connect(gain(ctx, 0.45)).connect(lp);
  const click = noiseSource(ctx, 'pink', n.rng, true);
  const cg = gain(ctx, 0);
  perc(cg.gain, t, 0.12 * v, 0.001, 0.02);
  click.connect(filter(ctx, 'bandpass', 1100, 1)).connect(cg).connect(amp);
  for (const s of [a, b]) {
    startAt(s, t);
    stopAt(s, end + 0.02);
  }
  startAt(click, t);
  stopAt(click, t + 0.06);
  return end;
}

/** Timpani: inharmonic membrane partials with a small pitch drop and a felt thump. */
function timpaniVoice(n: NoteCtx): number {
  const { ctx } = n;
  const t = n.when;
  const v = Math.max(0.05, Math.min(1, n.vel));
  const ratios = [1, 1.504, 1.742, 2.0, 2.245];
  const amps = [1, 0.5, 0.32, 0.25, 0.18];
  const decays = [2.4, 1.5, 1.1, 0.8, 0.6];
  let end = t;
  const sum = gain(ctx, 0.36 * Math.pow(v, 1.2));
  sum.connect(n.dest);
  ratios.forEach((r, i) => {
    const o = makeOsc(ctx, 'sine', n.freq * r);
    o.frequency.setValueAtTime(n.freq * r * 1.035, t);
    o.frequency.setTargetAtTime(n.freq * r, t, 0.08);
    const g = gain(ctx, 0);
    const e = perc(g.gain, t, amps[i], 0.004, decays[i]);
    o.connect(g).connect(sum);
    startAt(o, t);
    stopAt(o, e + 0.02);
    end = Math.max(end, e);
  });
  const th = noiseSource(ctx, 'brown', n.rng, true);
  const tg = gain(ctx, 0);
  perc(tg.gain, t, 0.9, 0.002, 0.06);
  th.connect(filter(ctx, 'lowpass', 500, 0.7)).connect(tg).connect(sum);
  startAt(th, t);
  stopAt(th, t + 0.12);
  return end;
}

/** Drum one-shot from the rendered kit. */
function drumVoice(kind: DrumKind): (n: NoteCtx) => number {
  return (n) => {
    const { ctx } = n;
    const buf = drumBuffer(ctx, kind, n.kit);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Tiny seeded pitch drift so repeated hits are not machine-gun identical.
    src.playbackRate.value = kind === 'kick' || kind === 'chipKick' ? 1 : 1 + (n.rng.next() - 0.5) * 0.02;
    const g = gain(ctx, Math.pow(Math.max(0.05, Math.min(1, n.vel)), 1.2));
    let node: AudioNode = src.connect(g);
    if (n.pan) node = node.connect(panner(ctx, n.pan));
    node.connect(n.dest);
    startAt(src, n.when);
    return n.when + buf.duration / src.playbackRate.value;
  };
}

/** FX that reuse the sound-effect synths (riser fits its length, impacts ring out). */
function sfxVoice(name: 'riser' | 'impact' | 'boom'): (n: NoteCtx) => number {
  return (n) => {
    const def = SFX[name];
    if (!def) return n.when;
    const g = gain(n.ctx, def.gain * n.vel);
    g.connect(n.dest);
    const length = name === 'riser' ? Math.max(0.5, n.x || n.dur) : 0;
    def.synth({ ctx: n.ctx, out: g, wet: n.wet, t: n.when, rng: n.rng, pitch: 1, length });
    return n.when + (name === 'riser' ? length + 0.2 : def.dur);
  };
}

/** Reversed crash that ends exactly at the note's end (lands on the downbeat). */
function reverseCymbalVoice(n: NoteCtx): number {
  const { ctx } = n;
  const buf = drumBuffer(ctx, 'reverseCrash', n.kit);
  const len = Math.max(0.2, Math.min(buf.duration, n.x || n.dur));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = gain(ctx, n.vel);
  src.connect(g).connect(n.dest);
  (src as AudioBufferSourceNode & { _offset?: number })._offset = buf.duration - len;
  startAt(src, n.when);
  return n.when + len;
}

// ───────────────────────────── the instrument table ─────────────────────────────

const PAD: SubPreset = {
  oscs: [{ wave: 'sawtooth', detune: -11, pan: -0.3, level: 0.5 }, { wave: 'sawtooth', detune: 11, pan: 0.3, level: 0.5 }, { wave: 'triangle', oct: -1, level: 0.45 }],
  filter: { base: 1300, keytrack: 0.3, q: 0.9, swell: 0.9, vel: 0.4 },
  amp: { a: 0.45, d: 0.6, s: 0.85, r: 0.9 },
  peak: 0.16,
};
const STRINGS: SubPreset = {
  oscs: [{ wave: 'sawtooth', detune: -9, pan: -0.35 }, { wave: 'sawtooth', detune: 0 }, { wave: 'sawtooth', detune: 9, pan: 0.35 }],
  filter: { base: 2300, keytrack: 0.45, q: 0.6, vel: 0.6 },
  amp: { a: 0.28, d: 0.4, s: 0.9, r: 0.65 },
  peak: 0.085,
  vib: { rate: 5.2, cents: 9, delay: 0.3 },
};

const INST: Record<string, InstDef> = {
  pad: { level: 1.445, wet: 0.45, group: 'chords', play: subVoice(PAD), model: tonal(0.45, 0.9, 0.0616, 0.35, 0.05) },
  warmPad: {
    level: 0.653, wet: 0.4, group: 'chords',
    play: subVoice({ ...PAD, oscs: [{ wave: 'warm', detune: -8, pan: -0.25 }, { wave: 'warm', detune: 8, pan: 0.25 }, { wave: 'triangle', oct: -1, level: 0.5 }], filter: { base: 950, keytrack: 0.3, q: 1, swell: 1.2, vel: 0.4 } }),
    model: tonal(0.5, 0.9, 0.1336, 0.25, 0.04),
  },
  airPad: {
    level: 0.784, wet: 0.6, group: 'chords',
    play: subVoice({ ...PAD, oscs: [{ wave: 'triangle', detune: -6, pan: -0.4 }, { wave: 'triangle', detune: 6, pan: 0.4 }, { wave: 'sawtooth', oct: 1, level: 0.18, detune: 3 }], filter: { base: 2600, keytrack: 0.2, q: 0.5, swell: 1.6 }, amp: { a: 0.9, d: 1, s: 0.9, r: 1.6 } }),
    model: tonal(0.9, 1.6, 0.0969, 0.3, 0.02),
  },
  strings: { level: 1.288, wet: 0.45, group: 'chords', play: subVoice(STRINGS), model: tonal(0.28, 0.65, 0.0649, 0.5, 0.06) },
  lowStrings: {
    level: 1.152, wet: 0.3, group: 'bass',
    play: subVoice({ ...STRINGS, filter: { base: 1300, keytrack: 0.4, q: 0.7, vel: 0.7 }, amp: { a: 0.035, d: 0.25, s: 0.8, r: 0.18 }, peak: 0.13, vib: undefined }),
    model: tonal(0.03, 0.18, 0.1024, 0.35, 0.3),
  },
  stringOstinato: {
    level: 1.595, wet: 0.35, group: 'chords',
    play: subVoice({ ...STRINGS, amp: { a: 0.012, d: 0.12, s: 0.35, r: 0.09 }, maxGate: 0.2, peak: 0.12, vib: undefined, filter: { base: 2600, env: 0.6, decay: 0.08, keytrack: 0.4, q: 0.6 } }),
    model: tonal(0.012, 0.12, 0.0456, 0.55, 0.4),
  },
  pizz: {
    level: 1.109, wet: 0.4, group: 'chords',
    play: subVoice({ oscs: [{ wave: 'sawtooth', level: 0.6 }, { wave: 'triangle' }], filter: { base: 450, env: 6, decay: 0.05, keytrack: 0.7, q: 1 }, amp: { a: 0.002, d: 0.18, s: 0, r: 0.12 }, peak: 0.3, maxGate: 0.25 }),
    model: tonal(0.002, 0.15, 0.0794, 0.45, 0.6),
  },
  brass: {
    level: 0.972, wet: 0.35, group: 'chords',
    play: subVoice({ oscs: [{ wave: 'brass', detune: -5 }, { wave: 'brass', detune: 5 }, { wave: 'sawtooth', oct: -1, level: 0.3 }], filter: { base: 1500, keytrack: 0.5, q: 0.7, swell: 0.14, vel: 1.2 }, amp: { a: 0.06, d: 0.3, s: 0.85, r: 0.25 }, peak: 0.12, vib: { rate: 5, cents: 7, delay: 0.35 } }),
    model: tonal(0.06, 0.25, 0.111, 0.55, 0.15),
  },
  brassLead: {
    level: 0.715, wet: 0.3, group: 'lead',
    play: subVoice({ oscs: [{ wave: 'brass', detune: -4 }, { wave: 'brass', detune: 4 }], filter: { base: 2000, keytrack: 0.5, q: 0.8, swell: 0.08, vel: 1.2 }, amp: { a: 0.03, d: 0.2, s: 0.8, r: 0.12 }, peak: 0.2, vib: { rate: 5.5, cents: 10, delay: 0.25 }, scoop: [0.6, 0.05] }),
    model: tonal(0.03, 0.12, 0.1756, 0.6, 0.2),
  },
  synthBass: {
    level: 0.767, wet: 0.04, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'sawtooth' }, { wave: 'square', oct: -1, level: 0.55 }], filter: { base: 380, env: 3.5, decay: 0.12, keytrack: 0.6, q: 3.2, vel: 0.6 }, amp: { a: 0.003, d: 0.25, s: 0.75, r: 0.07 }, peak: 0.3 }),
    model: tonal(0.003, 0.07, 0.2235, 0.3, 0.5),
  },
  softBass: {
    level: 0.351, wet: 0.05, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'triangle' }, { wave: 'sine', level: 0.6 }, { wave: 'warm', level: 0.25 }], filter: { base: 700, keytrack: 0.4, q: 0.7 }, amp: { a: 0.006, d: 0.35, s: 0.7, r: 0.1 }, peak: 0.42 }),
    model: tonal(0.006, 0.1, 0.4649, 0.15, 0.35),
  },
  subBass: {
    level: 0.292, wet: 0.02, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'sine' }, { wave: 'warm', level: 0.3 }], amp: { a: 0.008, d: 0.3, s: 0.92, r: 0.12 }, peak: 0.48 }),
    model: tonal(0.008, 0.12, 0.516, 0.08, 0.3),
  },
  pickBass: {
    level: 0.776, wet: 0.03, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'sawtooth', level: 0.7 }, { wave: 'square', level: 0.4, detune: 5 }, { wave: 'sine', oct: -1, level: 0.5 }], filter: { base: 650, env: 2.2, decay: 0.09, keytrack: 0.5, q: 1.4, vel: 0.6 }, amp: { a: 0.002, d: 0.3, s: 0.75, r: 0.06 }, peak: 0.3 }),
    model: tonal(0.002, 0.06, 0.213, 0.35, 0.55),
  },
  funkBass: {
    level: 1.189, wet: 0.03, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'sawtooth', level: 0.6 }, { wave: 'pulse25', level: 0.5 }, { wave: 'sine', oct: -1, level: 0.6 }], filter: { base: 520, env: 5, decay: 0.07, keytrack: 0.5, q: 4.5, vel: 0.8 }, amp: { a: 0.002, d: 0.16, s: 0.55, r: 0.05 }, peak: 0.34 }),
    model: tonal(0.002, 0.05, 0.1571, 0.4, 0.65),
  },
  upright: { level: 0.462, wet: 0.1, group: 'bass', play: uprightVoice, model: tonal(0.006, 0.12, 0.2732, 0.2, 0.55) },
  lead: {
    level: 1.297, wet: 0.25, group: 'lead', delay: true,
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -7 }, { wave: 'sawtooth', detune: 7 }, { wave: 'square', oct: -1, level: 0.35 }], filter: { base: 2400, env: 1.2, decay: 0.15, keytrack: 0.4, q: 1.4, vel: 0.5 }, amp: { a: 0.008, d: 0.2, s: 0.75, r: 0.12 }, peak: 0.13, vib: { rate: 5.6, cents: 12, delay: 0.18 } }),
    model: tonal(0.008, 0.12, 0.1005, 0.6, 0.25),
  },
  pluck: {
    level: 1.547, wet: 0.3, group: 'chords', delay: true,
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -8 }, { wave: 'sawtooth', detune: 8 }], filter: { base: 380, env: 9, decay: 0.08, keytrack: 0.8, q: 2, vel: 0.5 }, amp: { a: 0.002, d: 0.22, s: 0, r: 0.15 }, peak: 0.16, maxGate: 0.3 }),
    model: tonal(0.002, 0.15, 0.0525, 0.5, 0.55),
  },
  arpSynth: {
    level: 1.162, wet: 0.25, group: 'chords', delay: true,
    play: subVoice({ oscs: [{ wave: 'square', detune: -5 }, { wave: 'sawtooth', detune: 5, level: 0.6 }], filter: { base: 700, env: 5, decay: 0.1, keytrack: 0.6, q: 2.5 }, amp: { a: 0.002, d: 0.16, s: 0.25, r: 0.1 }, peak: 0.14, maxGate: 0.35 }),
    model: tonal(0.002, 0.1, 0.0633, 0.5, 0.5),
  },
  chipPulse: {
    level: 0.996, wet: 0.05, group: 'lead',
    play: subVoice({ oscs: [{ wave: 'pulse25' }], filter: { base: 7000, keytrack: 0, q: 0.5 }, amp: { a: 0.002, d: 0.1, s: 0.75, r: 0.03 }, peak: 0.2, vib: { rate: 6, cents: 18, delay: 0.22 }, velCurve: 0.8 }),
    model: tonal(0.002, 0.03, 0.1192, 0.8, 0.45),
  },
  chipPulse2: {
    level: 1.186, wet: 0.05, group: 'chords',
    play: subVoice({ oscs: [{ wave: 'pulse12' }], filter: { base: 6500, keytrack: 0, q: 0.5 }, amp: { a: 0.002, d: 0.08, s: 0.6, r: 0.02 }, peak: 0.2, velCurve: 0.8 }),
    model: tonal(0.002, 0.02, 0.0643, 0.85, 0.45),
  },
  chipTri: {
    level: 0.403, wet: 0.02, group: 'bass',
    play: subVoice({ oscs: [{ wave: 'triangle' }], amp: { a: 0.002, d: 0.05, s: 0.9, r: 0.02 }, peak: 0.5, velCurve: 0.5 }),
    model: tonal(0.002, 0.02, 0.4266, 0.2, 0.4),
  },
  piano: { level: 0.741, wet: 0.3, group: 'chords', play: pianoVoice(0.6, 0.3), model: tonal(0.003, 0.4, 0.1318, 0.45, 0.5, 1.6) },
  pianoArp: { level: 0.596, wet: 0.35, group: 'chords', play: pianoVoice(0.45, 0.28), model: tonal(0.003, 0.4, 0.1232, 0.4, 0.45, 1.4) },
  housePiano: {
    level: 0.723, wet: 0.22, group: 'chords', delay: true,
    play: (n) => {
      const end = pianoVoice(1, 0.26)(n);
      subVoice({ oscs: [{ wave: 'organ', level: 0.5 }], filter: { base: 3000, keytrack: 0.3, q: 0.5 }, amp: { a: 0.003, d: 0.25, s: 0.3, r: 0.1 }, peak: 0.07 })(n);
      return end;
    },
    model: tonal(0.003, 0.2, 0.1785, 0.65, 0.6, 0.8),
  },
  epiano: { level: 0.589, wet: 0.28, group: 'chords', insert: 'epiano', play: epianoVoice, model: tonal(0.002, 0.5, 0.2252, 0.3, 0.45, 1.4) },
  bell: { level: 0.804, wet: 0.45, group: 'lead', delay: true, play: bellVoice(3.5, 1.6, 0.22), model: tonal(0.002, 0, 0.1072, 0.75, 0.5, 0.8) },
  bellArp: { level: 0.697, wet: 0.55, group: 'chords', delay: true, play: bellVoice(3.5, 1.0, 0.2), model: tonal(0.002, 0, 0.0992, 0.75, 0.45, 0.5) },
  organ: { level: 0.616, wet: 0.2, group: 'chords', insert: 'organ', play: organVoice, model: tonal(0.008, 0.06, 0.1626, 0.5, 0.1) },
  clav: { level: 2.016, wet: 0.12, group: 'chords', play: clavVoice, model: tonal(0.002, 0.05, 0.0378, 0.75, 0.6) },
  guitar: {
    level: 0.785, wet: 0.18, group: 'chords', insert: 'guitar',
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -6 }, { wave: 'square', detune: 6, level: 0.6 }], filter: { base: 2200, env: 0.8, decay: 0.2, keytrack: 0.2, q: 0.8 }, amp: { a: 0.004, d: 0.5, s: 0.8, r: 0.12 }, peak: 0.16, velCurve: 0.8 }),
    model: tonal(0.004, 0.12, 0.1416, 0.8, 0.45),
  },
  guitarMute: {
    level: 1.397, wet: 0.1, group: 'chords', insert: 'guitar',
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -6 }, { wave: 'square', detune: 6, level: 0.6 }], filter: { base: 700, env: 1.2, decay: 0.04, keytrack: 0.2, q: 1.2 }, amp: { a: 0.002, d: 0.09, s: 0.2, r: 0.05 }, peak: 0.2, maxGate: 0.16, velCurve: 0.8 }),
    model: tonal(0.002, 0.05, 0.0854, 0.6, 0.7),
  },
  leadGuitar: {
    level: 0.989, wet: 0.28, group: 'lead', insert: 'leadGuitar',
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -3 }, { wave: 'sawtooth', detune: 3 }], filter: { base: 2600, keytrack: 0.3, q: 1 }, amp: { a: 0.005, d: 0.4, s: 0.85, r: 0.12 }, peak: 0.14, vib: { rate: 5.6, cents: 22, delay: 0.22 }, scoop: [0.5, 0.04], velCurve: 0.7 }),
    model: tonal(0.005, 0.12, 0.1295, 0.8, 0.35),
  },
  braam: {
    level: 0.954, wet: 0.4, group: 'chords', insert: 'braam',
    play: subVoice({ oscs: [{ wave: 'sawtooth', detune: -10, pan: -0.3 }, { wave: 'sawtooth', detune: 0 }, { wave: 'sawtooth', detune: 10, pan: 0.3 }, { wave: 'square', oct: -1, level: 0.6 }], filter: { base: 900, keytrack: 0.2, q: 1.6, swell: 0.7, vel: 1 }, amp: { a: 0.07, d: 0.8, s: 0.7, r: 1.2 }, peak: 0.14 }),
    model: tonal(0.07, 1.2, 0.1146, 0.5, 0.5),
  },
  sax: { level: 0.602, wet: 0.25, group: 'lead', play: saxVoice, model: tonal(0.035, 0.09, 0.2241, 0.55, 0.25) },
  timpani: { level: 0.832, wet: 0.35, group: 'drums', play: timpaniVoice, model: (f, v) => model(0.004, 0, 0.9, 0.1392 * v, prof(Math.max(60, f), 1), 0.8) },
  riser: { level: 0.8, wet: 0.4, group: 'fx', play: sfxVoice('riser'), model: (_f, v, d) => model(Math.max(0.3, d * 0.95), 0, 0.05, 0.22 * v, prof(2500, 1.6), 0.1) },
  impact: { level: 0.9, wet: 0.35, group: 'fx', play: sfxVoice('impact'), model: (_f, v) => model(0.002, 0, 0.6, 0.35 * v, blend([prof(60, 1), 0.6], [prof(2500, 1.5), 0.4]), 1) },
  boomFx: { level: 0.9, wet: 0.3, group: 'fx', play: sfxVoice('boom'), model: (_f, v) => model(0.003, 0, 0.9, 0.35 * v, prof(55, 0.9), 1) },
  reverseCymbal: { level: 0.55, wet: 0.3, group: 'fx', play: reverseCymbalVoice, model: (_f, v, d) => model(Math.max(0.2, d), 0, 0.02, 0.2 * v, prof(7000, 1.1), 0.1) },
};

/** Drum kit mix levels (buffers are normalized to peak 1). */
const DRUM_LEVEL: Record<DrumKind, number> = {
  kick: 0.345, snare: 0.338, clap: 0.47, hat: 0.146, openhat: 0.176, hatPedal: 0.128, ride: 0.14, crash: 0.277,
  tomHi: 0.273, tomMid: 0.289, tomLo: 0.319, shaker: 0.13, rim: 0.185, brush: 0.2, taiko: 0.388, chipKick: 0.327,
  chipSnare: 0.293, chipHat: 0.12, tick: 0.18, snareRoll: 0.3, reverseCrash: 0.3,
};

/** Analyser model level per drum (RMS at the hit, measured with the audio lab's `estimate` command). */
const DRUM_MODEL_LEVEL: Record<DrumKind, number> = {
  kick: 1.475, snare: 0.453, clap: 0.215, hat: 0.296, openhat: 0.173, hatPedal: 0.296, ride: 0.212, crash: 0.171, tomHi: 1.013, tomMid: 1.013, tomLo: 1.013, shaker: 0.267, rim: 0.577, brush: 0.453, taiko: 0.966, chipKick: 1.08, chipSnare: 0.52, chipHat: 0.296, tick: 0.577, snareRoll: 0.453, reverseCrash: 0.171,
};

/** How percussive each drum reads to beat detection (0–1): kicks and snares lead, cymbals follow. */
const DRUM_TRANSIENT: Partial<Record<DrumKind, number>> = {
  kick: 1, taiko: 1, chipKick: 1, snare: 0.85, clap: 0.8, chipSnare: 0.8, tomHi: 0.75, tomMid: 0.75, tomLo: 0.75, rim: 0.6,
  crash: 0.5, tick: 0.5, brush: 0.4, snareRoll: 0.4, hatPedal: 0.3, shaker: 0.3, reverseCrash: 0.1,
};

const DRUM_PROFILE: Partial<Record<DrumKind, [number, number, number]>> = {
  // [centre Hz, width oct, decay s]
  kick: [65, 0.8, 0.12], chipKick: [80, 0.9, 0.08], taiko: [70, 1, 0.3], tomLo: [110, 0.9, 0.2], tomMid: [160, 0.9, 0.16],
  tomHi: [220, 0.9, 0.13], snare: [1800, 1.8, 0.09], snareRoll: [2200, 1.6, 0.07], chipSnare: [2500, 1.5, 0.05],
  clap: [1600, 1.3, 0.08], hat: [9000, 0.7, 0.03], hatPedal: [8000, 0.7, 0.03], chipHat: [7000, 0.8, 0.02],
  openhat: [9000, 0.8, 0.15], ride: [6500, 1, 0.5], crash: [6500, 1.1, 0.7], shaker: [8000, 0.8, 0.04],
  rim: [2000, 1, 0.03], brush: [5000, 1.3, 0.1], tick: [2500, 1, 0.02],
};

function tonal(attack: number, release: number, level: number, bright: number, onset: number, decay = Infinity): (f: number, v: number, d: number) => SoundModel {
  return (f, v, d) => {
    const m = model(attack, Math.max(0, d - attack), decay === Infinity ? release / 2.5 : Math.min(decay, release + d), level * Math.pow(Math.max(0.05, v), 1.2) * 0.7, toneProf(f, bright), onset);
    if (decay !== Infinity) {
      // Struck instruments decay through the gate.
      m.hold = 0;
      m.decay = decay;
    }
    return m;
  };
}

const drumDefs = new Map<string, InstDef>();

/** Look up an instrument (drum kinds resolve to rendered one-shots). */
export function instrument(id: string): InstDef | null {
  const hit = INST[id];
  if (hit) return hit;
  if (isDrum(id)) {
    let d = drumDefs.get(id);
    if (!d) {
      const prof3 = DRUM_PROFILE[id] ?? [2000, 1.5, 0.1];
      const kind = id;
      d = {
        level: DRUM_LEVEL[kind] ?? 0.3,
        wet: kind === 'kick' || kind === 'chipKick' ? 0.04 : kind === 'crash' || kind === 'ride' ? 0.2 : 0.12,
        group: 'drums',
        play: drumVoice(kind),
        model: (_f, v) => model(0.002, 0, prof3[2], (DRUM_MODEL_LEVEL[kind] ?? 0.4) * Math.pow(v, 1.2), prof(prof3[0], prof3[1]), DRUM_TRANSIENT[kind] ?? 0.35),
      };
      drumDefs.set(id, d);
    }
    return d;
  }
  return null;
}

/** Seconds a drum hit lasts for a kit (cleanup/analysis). */
export function drumLengthOf(id: string, kit: KitName): number {
  return isDrum(id) ? drumDuration(id, kit) : 0;
}

export const INSTRUMENT_IDS: readonly string[] = Object.keys(INST);
