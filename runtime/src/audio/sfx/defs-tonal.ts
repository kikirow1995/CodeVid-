/**
 * Tonal, game and UI effects: FM lasers and zaps, chiptune pickups, UI blips, additive
 * inharmonic bells/chimes/gongs, magic sparkles, fanfares, percussion one-shots.
 */
import { model, prof } from '../analysis/profile';
import { filter, gain, makeOsc, startAt, stopAt } from '../dsp';
import { drumBuffer } from '../music/drums';
import { fm, noise, partials, sample, tone, type SynthCtx } from './kit';
import type { SfxDef } from './types';

/** Notes sharing one soft low-pass (tames chip/pulse brightness). */
function soft(s: SynthCtx, hz: number): AudioNode {
  const lp = filter(s.ctx, 'lowpass', hz, 0.7);
  lp.connect(s.out);
  return lp;
}

const RISSET = { ratios: [0.56, 0.92, 1.19, 1.7, 2, 2.74, 3, 3.76, 4.07], amps: [1, 0.67, 1, 1.8, 2.67, 1.67, 1.46, 1.33, 1.33], decays: [3.2, 2.4, 1.7, 1.4, 1.15, 0.95, 0.8, 0.65, 0.55] };

export const TONAL: Record<string, SfxDef> = {
  laser: {
    dur: 0.35, wet: 0.15, gain: 1.01, variation: 0.1,
    synth(s) {
      const lp = soft(s, 6500);
      fm(s, { freq: 1600, to: 180, glide: 0.27, ratio: 0.5, index: 2.2, indexEnd: 0.3, indexTime: 0.28, attack: 0.002, decay: 0.3, peak: 0.32, pan: -0.22, dest: lp });
      fm(s, { freq: 1660, to: 190, glide: 0.27, ratio: 0.5, index: 2, indexEnd: 0.3, indexTime: 0.28, attack: 0.002, decay: 0.29, peak: 0.28, pan: 0.22, dest: lp, delay: 0.004 });
    },
    model: model(0.002, 0, 0.09, 0.176, prof(900, 1.2), 0.5),
  },
  zap: {
    dur: 0.42, wet: 0.12, gain: 0.891, variation: 0.15,
    synth(s) {
      const bp = filter(s.ctx, 'bandpass', 1300, 0.9);
      bp.connect(s.out);
      tone(s, { wave: 'square', freq: 920, to: 240, glide: 0.36, attack: 0.002, decay: 0.38, peak: 0.4, vib: [48, 700], dest: bp });
      noise(s, { color: 'white', type: 'highpass', freq: 3000, attack: 0.001, decay: 0.16, peak: 0.2 });
    },
    model: model(0.002, 0, 0.12, 0.154, prof(1300, 1.1), 0.5),
  },
  coin: {
    dur: 0.6, wet: 0.12, gain: 0.841, variation: 0,
    synth(s) {
      const lp = soft(s, 7000);
      tone(s, { wave: 'pulse25', freq: 987.8, attack: 0.002, hold: 0.06, decay: 0.02, peak: 0.28, dest: lp });
      tone(s, { wave: 'pulse25', freq: 1318.5, delay: 0.075, attack: 0.002, hold: 0.04, decay: 0.42, peak: 0.28, dest: lp });
    },
    model: model(0.002, 0.08, 0.14, 0.1, prof(1300, 0.9), 0.45),
  },
  pickup: {
    dur: 0.4, wet: 0.12, gain: 1.66, variation: 0,
    synth(s) {
      const lp = soft(s, 6500);
      [1046.5, 1318.5, 1568, 2093].forEach((f, i) => tone(s, { wave: 'pulse25', freq: f, delay: i * 0.04, attack: 0.002, decay: i === 3 ? 0.25 : 0.1, peak: 0.24, dest: lp }));
    },
    model: model(0.002, 0.1, 0.08, 0.098, prof(1600, 0.9), 0.4),
  },
  powerup: {
    dur: 1, wet: 0.18, gain: 2.19, variation: 0,
    synth(s) {
      const lp = soft(s, 7000);
      for (let i = 0; i < 12; i++) {
        tone(s, { wave: 'pulse25', freq: 330 * Math.pow(2, (i * 2) / 12), delay: i * 0.05, attack: 0.002, decay: i === 11 ? 0.35 : 0.11, peak: 0.17, dest: lp, vib: i === 11 ? [7, 25] : undefined });
      }
      tone(s, { wave: 'square', freq: 220, to: 880, glide: 0.6, attack: 0.05, decay: 0.7, peak: 0.06, dest: lp });
    },
    model: model(0.02, 0.55, 0.15, 0.087, prof(900, 1.2), 0.3),
  },
  jump: {
    dur: 0.3, wet: 0.04, gain: 1.78, variation: 0.05,
    synth(s) {
      tone(s, { wave: 'pulse25', freq: 240, to: 730, glide: 0.16, attack: 0.002, decay: 0.21, peak: 0.3, lp: 3400 });
    },
    model: model(0.002, 0, 0.07, 0.195, prof(600, 1), 0.4),
  },
  blip: {
    dur: 0.12, wet: 0.05, gain: 1.06, variation: 0,
    synth(s) {
      tone(s, { wave: 'triangle', freq: 880, attack: 0.003, decay: 0.08, peak: 0.42 });
      tone(s, { freq: 1760, attack: 0.002, decay: 0.05, peak: 0.07 });
    },
    model: model(0.003, 0, 0.03, 0.231, prof(900, 0.7), 0.35),
  },
  select: {
    dur: 0.26, wet: 0.08, gain: 0.841, variation: 0,
    synth(s) {
      tone(s, { wave: 'triangle', freq: 659.3, attack: 0.003, decay: 0.08, peak: 0.36 });
      tone(s, { wave: 'triangle', freq: 987.8, delay: 0.07, attack: 0.003, decay: 0.17, peak: 0.36 });
    },
    model: model(0.003, 0.05, 0.06, 0.079, prof(900, 0.8), 0.35),
  },
  error: {
    dur: 0.5, wet: 0.08, gain: 0.412, variation: 0,
    synth(s) {
      const lp = soft(s, 1300);
      for (const det of [-8, 8]) {
        tone(s, { wave: 'pulse25', freq: 311, detune: det, attack: 0.004, hold: 0.1, decay: 0.08, peak: 0.3, dest: lp });
        tone(s, { wave: 'pulse25', freq: 233, detune: det, delay: 0.17, attack: 0.004, hold: 0.16, decay: 0.12, peak: 0.3, dest: lp });
      }
    },
    model: model(0.004, 0.3, 0.06, 0.086, prof(450, 0.9), 0.4),
  },
  success: {
    dur: 1.3, wet: 0.3, gain: 1.23, variation: 0,
    synth(s) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => fm(s, { freq: f, ratio: 2, index: 1.2, indexEnd: 0.1, indexTime: 0.5, delay: i * 0.08, attack: 0.003, decay: 1.0, peak: 0.2, pan: (i - 1.5) * 0.15 }));
    },
    model: model(0.003, 0.25, 0.35, 0.085, prof(900, 1), 0.4),
  },
  fail: {
    dur: 1.6, wet: 0.12, gain: 0.589, variation: 0,
    synth(s) {
      const lp = soft(s, 1500);
      const notes: [number, number][] = [[392, 0], [370, 0.27], [349.2, 0.54], [329.6, 0.81]];
      notes.forEach(([f, d], i) => tone(s, { wave: 'brass', freq: f, delay: d, attack: 0.03, hold: i === 3 ? 0.45 : 0.17, decay: i === 3 ? 0.25 : 0.06, peak: 0.32, dest: lp, vib: i === 3 ? [6, 40] : undefined }));
    },
    model: model(0.03, 1.2, 0.15, 0.097, prof(500, 1), 0.3),
  },
  bell: {
    dur: 3.4, wet: 0.35, gain: 0.708, variation: 0,
    synth(s) {
      partials(s, { freq: 523.25, ...RISSET, peak: 0.075, spread: 2 });
    },
    model: model(0.002, 0, 1.1, 0.065, prof(1100, 1), 0.45),
  },
  chime: {
    dur: 2.4, wet: 0.4, gain: 1.29, variation: 0.1,
    synth(s) {
      const pent = [1568, 1760, 2093, 2349.3, 2637];
      let d = 0;
      for (let i = 0; i < 3; i++) {
        partials(s, { freq: s.rng.pick(pent), ratios: [1, 2.76, 5.4], amps: [1, 0.4, 0.15], decays: [1.7, 0.7, 0.3], delay: d, peak: 0.16, pan: s.rng.next() * 1.2 - 0.6 });
        d += 0.12 + s.rng.next() * 0.2;
      }
    },
    model: model(0.002, 0.4, 0.6, 0.069, prof(2200, 0.9), 0.35),
  },
  gong: {
    dur: 5.5, wet: 0.42, gain: 0.767, variation: 0,
    synth(s) {
      partials(s, {
        freq: 98, ratios: [1, 1.52, 2.03, 2.58, 3.12, 3.55, 4.2, 4.95, 5.6, 6.4],
        amps: [1, 0.9, 0.8, 0.7, 0.62, 0.5, 0.42, 0.32, 0.25, 0.2],
        decays: [5.2, 4.6, 4.0, 3.5, 3.0, 2.6, 2.2, 1.8, 1.5, 1.2],
        attacks: [0.005, 0.03, 0.08, 0.16, 0.25, 0.35, 0.45, 0.5, 0.55, 0.6],
        peak: 0.12, spread: 9,
      });
      tone(s, { freq: 72, to: 55, glide: 0.2, attack: 0.003, decay: 0.45, peak: 0.45 });
      noise(s, { color: 'pink', type: 'lowpass', freq: 420, attack: 0.001, decay: 0.12, peak: 0.4 });
    },
    model: model(0.01, 0.3, 1.8, 0.076, prof(300, 1.3), 0.6),
  },
  magic: {
    dur: 1.8, wet: 0.55, gain: 1.64, variation: 0,
    synth(s) {
      const notes = [1046.5, 1174.7, 1318.5, 1568, 1760, 2093, 2349.3];
      notes.forEach((f, i) => fm(s, { freq: f, ratio: 3, index: 0.8, indexEnd: 0.05, indexTime: 0.3, delay: i * 0.07, attack: 0.003, decay: 0.6, peak: 0.12, pan: i % 2 ? 0.35 : -0.35 }));
      noise(s, { color: 'white', type: 'highpass', freq: 6500, attack: 0.3, decay: 0.9, peak: 0.08 });
      tone(s, { wave: 'triangle', freq: 523.25, attack: 0.2, decay: 1.2, peak: 0.06 });
      tone(s, { wave: 'triangle', freq: 784, attack: 0.25, decay: 1.1, peak: 0.05 });
    },
    model: model(0.1, 0.5, 0.4, 0.069, prof(1800, 1.3), 0.25),
  },
  sparkle: {
    dur: 1, wet: 0.45, gain: 1.95, variation: 0.1,
    synth(s) {
      const pent = [2093, 2349.3, 2637, 3136, 3520, 4186, 4698.6, 5274];
      const n = 8 + Math.floor(s.rng.next() * 5);
      for (let i = 0; i < n; i++) {
        tone(s, { freq: s.rng.pick(pent), delay: s.rng.next() * 0.6, attack: 0.002, decay: 0.08 + s.rng.next() * 0.2, peak: 0.06 + s.rng.next() * 0.07, pan: s.rng.next() * 1.6 - 0.8 });
      }
      noise(s, { color: 'white', type: 'highpass', freq: 7000, attack: 0.05, decay: 0.45, peak: 0.05 });
    },
    model: model(0.01, 0.4, 0.15, 0.041, prof(4000, 0.9), 0.2),
  },
  alarm: {
    dur: 1.25, wet: 0.1, gain: 0.575, variation: 0,
    synth(s) {
      const lp = soft(s, 2600);
      for (let i = 0; i < 4; i++) {
        for (const det of [-6, 6]) tone(s, { wave: 'square', freq: 880, detune: det, delay: i * 0.3, attack: 0.004, hold: 0.15, decay: 0.03, peak: 0.16, dest: lp });
      }
    },
    model: model(0.004, 1.0, 0.03, 0.088, prof(1300, 1), 0.4),
  },
  notification: {
    dur: 1, wet: 0.3, gain: 0.676, variation: 0,
    synth(s) {
      fm(s, { freq: 783.99, ratio: 2, index: 1.5, indexEnd: 0.1, indexTime: 0.4, attack: 0.002, decay: 0.55, peak: 0.24 });
      fm(s, { freq: 1046.5, ratio: 2, index: 1.5, indexEnd: 0.1, indexTime: 0.4, delay: 0.12, attack: 0.002, decay: 0.75, peak: 0.24 });
      tone(s, { freq: 523.25, delay: 0.12, attack: 0.005, decay: 0.6, peak: 0.06 });
    },
    model: model(0.002, 0.12, 0.25, 0.066, prof(1000, 0.9), 0.4),
  },
  hurt: {
    dur: 0.38, wet: 0.06, gain: 1.22, variation: 0.25,
    synth(s) {
      const { ctx } = s;
      const sum = gain(ctx, 1);
      sum.connect(s.out);
      const f1 = filter(ctx, 'bandpass', 700 * s.pitch, 4);
      const f2 = filter(ctx, 'bandpass', 1150 * s.pitch, 5);
      f1.connect(sum);
      f2.connect(gain(ctx, 0.7)).connect(sum);
      const src = makeOsc(ctx, 'sawtooth', 190 * s.pitch);
      src.frequency.setValueAtTime(190 * s.pitch, s.t);
      src.frequency.exponentialRampToValueAtTime(118 * s.pitch, s.t + 0.22);
      const g = gain(ctx, 0);
      g.gain.setValueAtTime(0, s.t);
      g.gain.linearRampToValueAtTime(1.2, s.t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, s.t + 0.27);
      src.connect(g);
      g.connect(f1);
      g.connect(f2);
      startAt(src, s.t);
      stopAt(src, s.t + 0.3);
      noise(s, { color: 'pink', type: 'bandpass', freq: 1000, attack: 0.005, decay: 0.1, peak: 0.12 });
      tone(s, { wave: 'pulse25', freq: 300, to: 150, attack: 0.002, decay: 0.15, peak: 0.08, lp: 2500 });
    },
    model: model(0.012, 0, 0.08, 0.144, prof(800, 1), 0.55),
  },
  death: {
    dur: 1.5, wet: 0.15, gain: 0.75, variation: 0,
    synth(s) {
      tone(s, { wave: 'pulse25', freq: 660, to: 110, glide: 1.15, attack: 0.01, decay: 1.25, peak: 0.28, lp: 3000, vib: [9, 60] });
      tone(s, { freq: 120, to: 50, glide: 0.2, attack: 0.002, decay: 0.32, peak: 0.4 });
    },
    model: model(0.01, 0.4, 0.4, 0.061, prof(400, 1.2), 0.5),
  },
  levelup: {
    dur: 1.4, wet: 0.25, gain: 1.82, variation: 0,
    synth(s) {
      const lp = soft(s, 6000);
      [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => {
        tone(s, { wave: 'pulse25', freq: f, delay: i * 0.06, attack: 0.002, decay: 0.15, peak: 0.16, dest: lp });
        tone(s, { wave: 'sawtooth', freq: f, detune: 7, delay: i * 0.06, attack: 0.002, decay: 0.12, peak: 0.05, dest: lp });
      });
      for (const f of [1046.5, 1318.5, 1568]) tone(s, { wave: 'pulse25', freq: f, delay: 0.38, attack: 0.01, decay: 0.95, peak: 0.1, dest: lp, vib: [6, 18] });
      noise(s, { color: 'white', type: 'highpass', freq: 7000, delay: 0.36, attack: 0.02, decay: 0.6, peak: 0.05 });
    },
    model: model(0.01, 0.4, 0.35, 0.074, prof(1300, 1.1), 0.4),
  },
  countdown: {
    dur: 0.35, wet: 0.12, gain: 0.822, variation: 0,
    synth(s) {
      tone(s, { freq: 880, attack: 0.003, decay: 0.26, peak: 0.42 });
      tone(s, { wave: 'triangle', freq: 1760, attack: 0.003, decay: 0.12, peak: 0.07 });
    },
    model: model(0.003, 0, 0.08, 0.172, prof(900, 0.7), 0.45),
  },
  drumroll: {
    dur: 3.6, wet: 0.25, gain: 0.495, variation: 0, stretch: true,
    synth(s) {
      const L = Math.max(0.6, s.length > 0 ? s.length : 2.4);
      const buf = drumBuffer(s.ctx, 'snareRoll', 'orchestral');
      const rate = 24;
      const n = Math.floor((L - 0.05) * rate);
      for (let i = 0; i < n; i++) {
        const p = i / Math.max(1, n - 1);
        sample(s, buf, { delay: i / rate + (s.rng.next() - 0.5) * 0.004, peak: 0.12 + 0.38 * p * p, pan: i % 2 ? 0.08 : -0.08, rate: 1 + (s.rng.next() - 0.5) * 0.03 });
      }
      sample(s, drumBuffer(s.ctx, 'crash', 'orchestral'), { delay: L, peak: 0.6 });
      sample(s, drumBuffer(s.ctx, 'taiko', 'orchestral'), { delay: L, peak: 0.5 });
    },
    model: model(2, 0.1, 0.6, 0.145, prof(2500, 1.6), 0.3),
  },
  cymbal: {
    dur: 3.4, wet: 0.2, gain: 0.891, variation: 0.05,
    synth(s) {
      sample(s, drumBuffer(s.ctx, 'crash', 'electronic'), { peak: 0.62 });
    },
    model: model(0.004, 0, 0.75, 0.117, prof(7000, 1), 0.6),
  },
};

