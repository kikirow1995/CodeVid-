/**
 * Motion, impact and foley effects: whooshes with stereo motion, layered impacts (sub thump +
 * transient + tail), explosions, thunder, water, glass, mechanical sounds.
 */
import { blend, model, prof } from '../analysis/profile';
import { filter, gain, makeOsc, panner, satCurve, shaper, startAt, stopAt } from '../dsp';
import { drumBuffer } from '../music/drums';
import { noise, partials, sample, tone, type SynthCtx } from './kit';
import type { SfxDef } from './types';

const dir = (s: SynthCtx) => (s.rng.next() < 0.5 ? -1 : 1);

/** Shaped noise swell sweeping a band-pass, panned across the field. */
function swell(s: SynthCtx, o: { f: [number, number][]; q: number; attack: number; decay: number; peak: number; pan: number; color?: 'white' | 'pink' | 'brown'; hp?: number }): void {
  const d = dir(s);
  noise(s, {
    color: o.color ?? 'pink', type: 'bandpass', freq: o.f[0][1], freqs: o.f.slice(1), q: o.q,
    attack: o.attack, decay: o.decay, peak: o.peak, pan: -o.pan * d, panTo: o.pan * d, hp: o.hp,
  });
}

export const FOLEY: Record<string, SfxDef> = {
  whoosh: {
    dur: 0.8, wet: 0.16, gain: 1.45, variation: 0.2,
    synth(s) {
      swell(s, { f: [[0, 240], [0.4, 2300], [0.78, 650]], q: 1.3, attack: 0.38, decay: 0.4, peak: 0.75, pan: 0.65 });
      noise(s, { color: 'white', type: 'highpass', freq: 3500, attack: 0.34, decay: 0.3, peak: 0.12, pan: 0 });
      noise(s, { color: 'brown', type: 'lowpass', freq: 320, attack: 0.3, decay: 0.35, peak: 0.35 });
    },
    model: model(0.38, 0, 0.16, 0.102, prof(1100, 1.3), 0.2),
  },
  swoosh: {
    dur: 0.5, wet: 0.14, gain: 2.09, variation: 0.2,
    synth(s) {
      swell(s, { f: [[0, 600], [0.22, 4400], [0.48, 1600]], q: 1.7, attack: 0.2, decay: 0.27, peak: 0.7, pan: 0.55 });
      noise(s, { color: 'white', type: 'highpass', freq: 5500, attack: 0.18, decay: 0.2, peak: 0.12 });
    },
    model: model(0.2, 0, 0.1, 0.086, prof(2500, 1.2), 0.25),
  },
  swish: {
    dur: 0.3, wet: 0.1, gain: 2.43, variation: 0.25,
    synth(s) {
      swell(s, { f: [[0, 2200], [0.1, 7500], [0.28, 3500]], q: 2, attack: 0.09, decay: 0.19, peak: 0.55, pan: 0.35, color: 'white' });
    },
    model: model(0.09, 0, 0.06, 0.091, prof(5000, 1), 0.2),
  },
  'wind-gust': {
    dur: 2.6, wet: 0.2, gain: 1, variation: 0.25, stretch: true,
    synth(s) {
      const L = s.length > 0 ? s.length : 2.6;
      const d = dir(s);
      noise(s, { color: 'pink', type: 'bandpass', freq: 260, freqs: [[L * 0.45, 1050], [L, 380]], q: 0.9, attack: L * 0.42, hold: L * 0.1, decay: L * 0.48, peak: 0.8, pan: -0.5 * d, panTo: 0.5 * d });
      noise(s, { color: 'white', type: 'bandpass', freq: 850, freqs: [[L * 0.5, 1450], [L, 900]], q: 7, attack: L * 0.45, decay: L * 0.5, peak: 0.12, pan: 0.3 * d });
      noise(s, { color: 'brown', type: 'lowpass', freq: 220, attack: L * 0.4, decay: L * 0.55, peak: 0.4 });
    },
    model: model(1.1, 0.2, 0.5, 0.083, prof(450, 1.2), 0.05),
  },
  riser: {
    dur: 2, wet: 0.35, gain: 1.76, variation: 0, stretch: true,
    synth(s) {
      const L = s.length > 0 ? s.length : 2;
      const { ctx } = s;
      noise(s, { color: 'white', type: 'bandpass', freq: 280, to: 7500, sweep: L, q: 2.2, attack: L * 0.94, decay: 0.08, peak: 0.55 });
      noise(s, { color: 'pink', type: 'highpass', freq: 200, to: 4000, sweep: L, attack: L * 0.95, decay: 0.06, peak: 0.25 });
      // Detuned saw pair glissing two octaves, opening filter.
      const lp = filter(ctx, 'lowpass', 400, 1.2);
      lp.frequency.setValueAtTime(400, s.t);
      lp.frequency.exponentialRampToValueAtTime(6500, s.t + L);
      const g = gain(ctx, 0);
      g.gain.setValueAtTime(0, s.t);
      g.gain.linearRampToValueAtTime(0.16, s.t + L * 0.95);
      g.gain.linearRampToValueAtTime(0, s.t + L + 0.05);
      lp.connect(g).connect(s.out);
      for (const det of [-12, 12]) {
        const o = makeOsc(ctx, 'sawtooth', 220 * s.pitch, det);
        o.frequency.setValueAtTime(220 * s.pitch, s.t);
        o.frequency.exponentialRampToValueAtTime(880 * s.pitch, s.t + L);
        const p = panner(ctx, det < 0 ? -0.4 : 0.4);
        o.connect(p).connect(lp);
        startAt(o, s.t);
        stopAt(o, s.t + L + 0.1);
      }
    },
    model: model(1.9, 0, 0.05, 0.149, prof(2500, 1.6), 0.1),
  },
  drop: {
    dur: 1.6, wet: 0.3, gain: 0.398, variation: 0,
    synth(s) {
      const { ctx } = s;
      const sat = shaper(ctx, satCurve(2.2), '2x');
      sat.connect(gain(ctx, 0.9)).connect(s.out);
      tone(s, { freq: 95, to: 28, glide: 1.3, attack: 0.004, decay: 1.45, peak: 0.85, dest: sat });
      noise(s, { color: 'pink', type: 'bandpass', freq: 3200, to: 180, sweep: 0.7, q: 1.2, attack: 0.01, decay: 0.75, peak: 0.25 });
    },
    model: model(0.01, 0, 0.45, 0.194, prof(60, 0.9), 0.6),
  },
  impact: {
    dur: 1.8, wet: 0.4, gain: 0.339, variation: 0.1,
    synth(s) {
      const { ctx } = s;
      const sat = shaper(ctx, satCurve(1.8), '2x');
      sat.connect(s.out);
      tone(s, { freq: 72, to: 38, glide: 0.35, attack: 0.002, decay: 1.0, peak: 0.95, dest: sat });
      noise(s, { color: 'white', type: 'highpass', freq: 1800, attack: 0.001, decay: 0.07, peak: 0.5 });
      noise(s, { color: 'pink', type: 'bandpass', freq: 650, q: 1.4, attack: 0.001, decay: 0.14, peak: 0.55 });
      noise(s, { color: 'brown', type: 'lowpass', freq: 900, to: 160, sweep: 0.35, attack: 0.002, decay: 0.55, peak: 0.6 });
      sample(s, drumBuffer(ctx, 'crash', 'electronic'), { peak: 0.12, rate: 0.75 });
    },
    model: model(0.002, 0, 0.3, 0.179, blend([prof(55, 0.8), 0.7], [prof(1500, 1.6), 0.3]), 1),
  },
  hit: {
    dur: 0.5, wet: 0.12, gain: 0.733, variation: 0.2,
    synth(s) {
      tone(s, { freq: 155, to: 55, glide: 0.12, attack: 0.001, decay: 0.28, peak: 0.85 });
      noise(s, { color: 'white', type: 'bandpass', freq: 1700, q: 1, attack: 0.001, decay: 0.075, peak: 0.55 });
      tone(s, { freq: 2600, attack: 0.0005, decay: 0.008, peak: 0.25 });
    },
    model: model(0.001, 0, 0.08, 0.306, blend([prof(90, 0.8), 0.6], [prof(1700, 1), 0.4]), 0.9),
  },
  punch: {
    dur: 0.45, wet: 0.1, gain: 0.569, variation: 0.25,
    synth(s) {
      noise(s, { color: 'pink', type: 'bandpass', freq: 900, to: 1700, q: 1.2, attack: 0.05, decay: 0.03, peak: 0.18 });
      tone(s, { freq: 115, to: 48, glide: 0.11, delay: 0.06, attack: 0.001, decay: 0.22, peak: 0.95 });
      noise(s, { color: 'white', type: 'bandpass', freq: 1250, q: 1.2, delay: 0.06, attack: 0.001, decay: 0.055, peak: 0.6 });
      noise(s, { color: 'brown', type: 'lowpass', freq: 420, delay: 0.06, attack: 0.001, decay: 0.11, peak: 0.45 });
    },
    model: model(0.06, 0, 0.07, 0.17, blend([prof(80, 0.8), 0.6], [prof(1200, 1), 0.4]), 0.9),
  },
  explosion: {
    dur: 3.4, wet: 0.35, gain: 0.313, variation: 0.15,
    synth(s) {
      const { ctx } = s;
      const sat = shaper(ctx, satCurve(2.4), '2x');
      sat.connect(s.out);
      noise(s, { color: 'white', type: 'highpass', freq: 900, attack: 0.001, decay: 0.14, peak: 0.6 });
      tone(s, { freq: 58, to: 30, glide: 0.9, attack: 0.002, decay: 2.1, peak: 0.9, dest: sat });
      noise(s, { color: 'brown', type: 'lowpass', freq: 2600, to: 140, sweep: 2.6, attack: 0.008, hold: 0.15, decay: 2.9, peak: 1.0 });
      noise(s, { color: 'pink', type: 'lowpass', freq: 5000, to: 600, sweep: 0.8, attack: 0.004, decay: 0.9, peak: 0.45 });
      const n = 14 + Math.floor(s.rng.next() * 8);
      for (let i = 0; i < n; i++) {
        noise(s, {
          color: 'white', type: 'bandpass', freq: 1500 + s.rng.next() * 3500, q: 1.5,
          delay: 0.1 + s.rng.exp(0.45), attack: 0.001, decay: 0.015 + s.rng.next() * 0.05,
          peak: 0.1 + s.rng.next() * 0.2, pan: s.rng.next() * 1.6 - 0.8,
        });
      }
    },
    model: model(0.005, 0.1, 0.7, 0.164, blend([prof(60, 1), 0.65], [prof(1200, 1.8), 0.35]), 1),
  },
  boom: {
    dur: 2.6, wet: 0.42, gain: 0.339, variation: 0.1,
    synth(s) {
      const { ctx } = s;
      const sat = shaper(ctx, satCurve(2), '2x');
      sat.connect(s.out);
      tone(s, { freq: 50, to: 29, glide: 1.1, attack: 0.003, decay: 2.3, peak: 1, dest: sat });
      tone(s, { freq: 100, to: 58, glide: 0.6, attack: 0.003, decay: 0.8, peak: 0.3, dest: sat });
      noise(s, { color: 'brown', type: 'lowpass', freq: 200, attack: 0.005, decay: 1.7, peak: 0.55 });
      noise(s, { color: 'pink', type: 'lowpass', freq: 1400, attack: 0.001, decay: 0.09, peak: 0.45 });
    },
    model: model(0.004, 0, 0.6, 0.208, prof(50, 0.8), 0.95),
  },
  thunder: {
    dur: 5, wet: 0.5, gain: 0.631, variation: 0.3,
    synth(s) {
      const near = s.rng.next() < 0.6;
      if (near) {
        noise(s, { color: 'white', type: 'highpass', freq: 700, delay: s.rng.next() * 0.08, attack: 0.003, decay: 0.35, peak: 0.55 });
        noise(s, { color: 'white', type: 'bandpass', freq: 2400, q: 0.8, delay: 0.04, attack: 0.002, decay: 0.2, peak: 0.3 });
      }
      noise(s, { color: 'brown', type: 'lowpass', freq: 900, to: 110, sweep: 3.2, attack: near ? 0.02 : 0.4, hold: 0.3, decay: 3.6, peak: 0.8 });
      const rolls = 6 + Math.floor(s.rng.next() * 5);
      for (let i = 0; i < rolls; i++) {
        noise(s, {
          color: 'brown', type: 'lowpass', freq: 280 + s.rng.next() * 420, q: 0.7,
          delay: 0.15 + s.rng.next() * 2.6, attack: 0.08 + s.rng.next() * 0.35, decay: 0.6 + s.rng.next() * 1.3,
          peak: 0.35 + s.rng.next() * 0.45, pan: s.rng.next() * 1.4 - 0.7,
        });
      }
    },
    model: model(0.05, 0.4, 1.1, 0.127, prof(90, 1.2), 0.7),
  },
  splash: {
    dur: 1.2, wet: 0.25, gain: 1.3, variation: 0.25,
    synth(s) {
      noise(s, { color: 'white', type: 'bandpass', freq: 1900, to: 850, sweep: 0.5, q: 0.7, attack: 0.008, decay: 0.5, peak: 0.6 });
      noise(s, { color: 'white', type: 'highpass', freq: 3200, attack: 0.004, decay: 0.28, peak: 0.28 });
      tone(s, { freq: 190, to: 90, glide: 0.1, attack: 0.002, decay: 0.13, peak: 0.3 });
      const n = 7 + Math.floor(s.rng.next() * 5);
      for (let i = 0; i < n; i++) {
        const f = 380 + s.rng.next() * 900;
        tone(s, { freq: f, to: f * (1.6 + s.rng.next() * 0.6), glide: 0.05, delay: 0.08 + s.rng.next() * 0.65, attack: 0.002, decay: 0.05 + s.rng.next() * 0.04, peak: 0.08 + s.rng.next() * 0.1, pan: s.rng.next() * 1.4 - 0.7 });
      }
    },
    model: model(0.008, 0, 0.18, 0.103, prof(1500, 1.4), 0.6),
  },
  glass: {
    dur: 1.5, wet: 0.35, gain: 1.62, variation: 0.2,
    synth(s) {
      noise(s, { color: 'white', type: 'highpass', freq: 2600, attack: 0.001, decay: 0.06, peak: 0.6 });
      noise(s, { color: 'white', type: 'highpass', freq: 6200, attack: 0.01, decay: 0.7, peak: 0.07 });
      const n = 16 + Math.floor(s.rng.next() * 8);
      for (let i = 0; i < n; i++) {
        const f = 2300 + s.rng.next() * 5200;
        partials(s, {
          freq: f, ratios: [1, 2.71], amps: [1, 0.35], decays: [0.08 + s.rng.next() * 0.3, 0.06],
          delay: Math.min(0.9, s.rng.exp(0.16)), peak: 0.05 + s.rng.next() * 0.09, pan: s.rng.next() * 1.6 - 0.8,
        });
      }
    },
    model: model(0.001, 0, 0.18, 0.146, prof(5000, 1), 0.85),
  },
  door: {
    dur: 1.3, wet: 0.2, gain: 0.631, variation: 0.15,
    synth(s) {
      const { ctx } = s;
      // Creak: a slow stick-slip saw through a resonant band.
      const o = makeOsc(ctx, 'sawtooth', 85 * s.pitch);
      o.frequency.setValueAtTime(85 * s.pitch, s.t);
      o.frequency.linearRampToValueAtTime(62 * s.pitch, s.t + 0.25);
      o.frequency.linearRampToValueAtTime(96 * s.pitch, s.t + 0.48);
      const bp = filter(ctx, 'bandpass', 1150, 7);
      const g = gain(ctx, 0);
      g.gain.setValueAtTime(0, s.t);
      g.gain.linearRampToValueAtTime(0.22, s.t + 0.18);
      g.gain.linearRampToValueAtTime(0.12, s.t + 0.4);
      g.gain.linearRampToValueAtTime(0, s.t + 0.52);
      o.connect(bp).connect(g).connect(s.out);
      startAt(o, s.t);
      stopAt(o, s.t + 0.55);
      // Close: thud, wood knock and latch.
      tone(s, { freq: 92, to: 58, glide: 0.12, delay: 0.55, attack: 0.001, decay: 0.28, peak: 0.85 });
      noise(s, { color: 'pink', type: 'lowpass', freq: 520, delay: 0.55, attack: 0.001, decay: 0.16, peak: 0.55 });
      noise(s, { color: 'white', type: 'bandpass', freq: 320, q: 4, delay: 0.55, attack: 0.001, decay: 0.11, peak: 0.45 });
      noise(s, { color: 'white', type: 'bandpass', freq: 3600, q: 2, delay: 0.585, attack: 0.0005, decay: 0.018, peak: 0.32 });
      tone(s, { freq: 2200, delay: 0.585, attack: 0.0005, decay: 0.025, peak: 0.08 });
    },
    model: model(0.55, 0, 0.12, 0.103, blend([prof(100, 0.9), 0.6], [prof(1100, 1), 0.4]), 0.7),
  },
  engine: {
    dur: 2.4, wet: 0.1, gain: 0.432, variation: 0.15,
    synth(s) {
      const { ctx } = s;
      const t = s.t;
      const lp = filter(ctx, 'lowpass', 420, 2);
      lp.frequency.setValueAtTime(420, t);
      lp.frequency.exponentialRampToValueAtTime(950, t + 1.2);
      lp.frequency.exponentialRampToValueAtTime(700, t + 2.2);
      const sat = shaper(ctx, satCurve(2.5, 0.15), '2x');
      const amp = gain(ctx, 0);
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(0.5, t + 0.12);
      amp.gain.setValueAtTime(0.5, t + 1.9);
      amp.gain.linearRampToValueAtTime(0, t + 2.35);
      // Cylinder firing: amplitude flutter following the revs.
      const flutter = gain(ctx, 0.7);
      const fl = ctx.createOscillator();
      fl.type = 'square';
      fl.frequency.setValueAtTime(22, t);
      fl.frequency.exponentialRampToValueAtTime(40, t + 1.2);
      fl.frequency.exponentialRampToValueAtTime(32, t + 2.2);
      const flg = gain(ctx, 0.25);
      fl.connect(flg).connect(flutter.gain);
      lp.connect(sat).connect(flutter).connect(amp).connect(s.out);
      for (const [ratio, lvl] of [[1, 0.6], [1.5, 0.3], [0.5, 0.5]] as const) {
        const o = makeOsc(ctx, 'sawtooth', 45 * ratio * s.pitch, ratio === 1.5 ? 9 : 0);
        o.frequency.setValueAtTime(45 * ratio * s.pitch, t);
        o.frequency.exponentialRampToValueAtTime(82 * ratio * s.pitch, t + 1.2);
        o.frequency.exponentialRampToValueAtTime(64 * ratio * s.pitch, t + 2.2);
        const og = gain(ctx, lvl);
        o.connect(og).connect(lp);
        startAt(o, t);
        stopAt(o, t + 2.4);
      }
      startAt(fl, t);
      stopAt(fl, t + 2.4);
      noise(s, { color: 'pink', type: 'lowpass', freq: 650, attack: 0.1, hold: 1.8, decay: 0.4, peak: 0.12 });
    },
    model: model(0.12, 1.8, 0.2, 0.095, prof(160, 1.1), 0.1),
  },
  step: {
    dur: 0.2, wet: 0.06, gain: 1.3, variation: 0.4,
    synth(s) {
      const f = 450 + s.rng.next() * 380;
      noise(s, { color: 'pink', type: 'bandpass', freq: f, q: 1.2, attack: 0.003, decay: 0.075, peak: 0.55 });
      tone(s, { freq: 82, to: 50, glide: 0.05, attack: 0.001, decay: 0.065, peak: 0.35 });
      noise(s, { color: 'white', type: 'highpass', freq: 3200, delay: 0.008, attack: 0.001, decay: 0.03, peak: 0.12 });
    },
    model: model(0.003, 0, 0.03, 0.271, prof(500, 1.2), 0.45),
  },
  land: {
    dur: 0.35, wet: 0.08, gain: 0.676, variation: 0.25,
    synth(s) {
      tone(s, { freq: 125, to: 46, glide: 0.1, attack: 0.001, decay: 0.21, peak: 0.85 });
      noise(s, { color: 'pink', type: 'lowpass', freq: 620, attack: 0.001, decay: 0.13, peak: 0.45 });
      noise(s, { color: 'white', type: 'highpass', freq: 2600, delay: 0.01, attack: 0.002, decay: 0.09, peak: 0.1 });
    },
    model: model(0.001, 0, 0.07, 0.279, prof(110, 1), 0.75),
  },
  sword: {
    dur: 1, wet: 0.25, gain: 1.66, variation: 0.2,
    synth(s) {
      const d = dir(s);
      noise(s, { color: 'white', type: 'bandpass', freq: 1500, to: 6200, sweep: 0.2, q: 1.5, attack: 0.07, decay: 0.18, peak: 0.42, pan: -0.4 * d, panTo: 0.4 * d });
      partials(s, {
        freq: 1750, ratios: [1, 1.53, 2.14, 2.79, 3.61], amps: [1, 0.6, 0.5, 0.32, 0.2],
        decays: [0.75, 0.5, 0.38, 0.28, 0.2], delay: 0.06, peak: 0.11, spread: 6,
      });
      noise(s, { color: 'white', type: 'highpass', freq: 5200, delay: 0.05, attack: 0.002, decay: 0.28, peak: 0.16 });
    },
    model: model(0.07, 0, 0.2, 0.094, prof(3500, 1.1), 0.5),
  },
  shield: {
    dur: 0.9, wet: 0.25, gain: 0.813, variation: 0.15,
    synth(s) {
      partials(s, {
        freq: 410, ratios: [1, 1.47, 2.09, 2.56, 3.17, 4.12], amps: [1, 0.8, 0.62, 0.5, 0.36, 0.25],
        decays: [0.6, 0.48, 0.42, 0.32, 0.26, 0.2], peak: 0.15, spread: 5,
      });
      noise(s, { color: 'white', type: 'bandpass', freq: 2500, q: 0.8, attack: 0.001, decay: 0.065, peak: 0.6 });
      tone(s, { freq: 145, to: 72, glide: 0.08, attack: 0.001, decay: 0.16, peak: 0.5 });
    },
    model: model(0.001, 0, 0.18, 0.126, blend([prof(700, 1.2), 0.6], [prof(2500, 1), 0.4]), 0.85),
  },
  heartbeat: {
    dur: 1, wet: 0.05, gain: 0.661, variation: 0.05,
    synth(s) {
      const lp = filter(s.ctx, 'lowpass', 220, 0.7);
      lp.connect(s.out);
      tone(s, { freq: 66, to: 44, glide: 0.1, attack: 0.004, decay: 0.2, peak: 1, dest: lp });
      noise(s, { color: 'brown', type: 'lowpass', freq: 160, attack: 0.003, decay: 0.07, peak: 0.4, dest: lp });
      tone(s, { freq: 76, to: 50, glide: 0.08, delay: 0.28, attack: 0.004, decay: 0.16, peak: 0.7, dest: lp });
    },
    model: model(0.004, 0, 0.09, 0.321, prof(60, 0.7), 0.7),
  },
  camera: {
    dur: 0.35, wet: 0.08, gain: 1.66, variation: 0.1,
    synth(s) {
      noise(s, { color: 'white', type: 'bandpass', freq: 3100, q: 1.5, attack: 0.0005, decay: 0.02, peak: 0.6 });
      tone(s, { freq: 1250, attack: 0.0005, decay: 0.015, peak: 0.18 });
      noise(s, { color: 'pink', type: 'bandpass', freq: 1500, q: 1, delay: 0.018, attack: 0.002, decay: 0.05, peak: 0.25 });
      noise(s, { color: 'white', type: 'bandpass', freq: 2400, q: 1.5, delay: 0.09, attack: 0.0005, decay: 0.025, peak: 0.5 });
      tone(s, { freq: 310, to: 200, delay: 0.09, attack: 0.001, decay: 0.035, peak: 0.22 });
    },
    model: model(0.001, 0, 0.04, 0.132, prof(2500, 1.2), 0.6),
  },
  typing: {
    dur: 1, wet: 0.05, gain: 3.05, variation: 0.2, stretch: true,
    synth(s) {
      const L = s.length > 0 ? s.length : 1;
      let t = 0;
      let i = 0;
      while (t < L - 0.05 && i < 200) {
        const space = i > 0 && i % 6 === 5;
        const f = space ? 900 : 1700 + s.rng.next() * 1600;
        const pan = (s.rng.next() * 2 - 1) * 0.18;
        noise(s, { color: 'white', type: 'bandpass', freq: f, q: 2, delay: t, attack: 0.0005, decay: space ? 0.04 : 0.018, peak: 0.32 + s.rng.next() * 0.18, pan });
        tone(s, { freq: 180 + s.rng.next() * 90, delay: t, attack: 0.0005, decay: 0.02, peak: 0.12, pan });
        t += 0.06 + s.rng.next() * 0.1 + (s.rng.next() < 0.08 ? 0.15 : 0);
        i++;
      }
    },
    model: model(0.01, 0.8, 0.05, 0.028, prof(2200, 1.2), 0.3),
  },
  click: {
    dur: 0.06, wet: 0.03, gain: 1.78, variation: 0.05,
    synth(s) {
      noise(s, { color: 'white', type: 'bandpass', freq: 3000, q: 1.4, attack: 0.0005, decay: 0.012, peak: 0.5 });
      tone(s, { freq: 1800, to: 1200, attack: 0.0005, decay: 0.02, peak: 0.16 });
    },
    model: model(0.001, 0, 0.012, 0.1, prof(2500, 1), 0.4),
  },
  tick: {
    dur: 0.12, wet: 0.08, gain: 0.624, variation: 0.02,
    synth(s) {
      sample(s, drumBuffer(s.ctx, 'tick', 'electronic'), { peak: 0.55 });
    },
    model: model(0.001, 0, 0.015, 0.251, prof(2200, 0.9), 0.4),
  },
  pop: {
    dur: 0.15, wet: 0.06, gain: 0.785, variation: 0.15,
    synth(s) {
      tone(s, { freq: 300, to: 1100, glide: 0.03, attack: 0.001, decay: 0.07, peak: 0.65, lp: 4500 });
      noise(s, { color: 'white', type: 'bandpass', freq: 2000, attack: 0.0005, decay: 0.012, peak: 0.2 });
    },
    model: model(0.001, 0, 0.03, 0.307, prof(800, 0.9), 0.5),
  },
  bubble: {
    dur: 0.35, wet: 0.15, gain: 0.912, variation: 0.2,
    synth(s) {
      tone(s, { freq: 350, to: 950, glide: 0.06, attack: 0.002, decay: 0.09, peak: 0.5 });
      tone(s, { freq: 500, to: 1300, glide: 0.05, delay: 0.11, attack: 0.002, decay: 0.075, peak: 0.34, pan: 0.2 });
    },
    model: model(0.002, 0, 0.05, 0.192, prof(800, 0.9), 0.35),
  },
};
