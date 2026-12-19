/**
 * The 16 procedural ambience beds. Each bed is a few continuous layers (long seamless noise
 * loops through filters, drones) whose level and colour drift slowly with deterministic value
 * noise, plus event layers (droplets, birds, crickets, cars, crackles, drips…) generated per
 * time block from the bed's seed. Nothing repeats audibly and everything is a pure function of
 * (seed, clock time), so live playback, late starts and offline export agree.
 */
import type { AmbienceName } from '../../api';
import { blend, prof, type Profile } from '../analysis/profile';
import type { NoiseColor, WaveName } from '../dsp';
import { noise, partials, tone, type SynthCtx } from '../sfx/kit';
import { SFX } from '../sfx';

export interface NoiseLayer {
  kind: 'noise';
  color: NoiseColor;
  /** Filter chain: [type, Hz, Q, gain dB]. */
  filters: [BiquadFilterType, number, number?, number?][];
  level: number;
  /** Level drift: [depth 0–1, speed (cycles/s)]. */
  mod?: [number, number];
  /** Cutoff drift of the first filter: [depth (octaves), speed]. */
  fmod?: [number, number];
  /** Automation resolution (s); syllable-rate murmur needs finer steps. */
  res?: number;
  /** Playback rate (decorrelates layers that share a loop). */
  rate?: number;
  pan?: number;
}

export interface DroneLayer {
  kind: 'drone';
  wave: WaveName;
  freqs: number[];
  /** Detune spread (cents) between the paired oscillators of each frequency. */
  spread: number;
  filters: [BiquadFilterType, number, number?, number?][];
  level: number;
  mod?: [number, number];
  fmod?: [number, number];
}

export type BedLayer = NoiseLayer | DroneLayer;

export interface EventLayer {
  /** Mean events per second. */
  rate: number;
  /** Regular events (waves, cricket chirps): period jitter fraction instead of Poisson timing. */
  periodic?: number;
  /** Cluster size range: each event may bring a few followers 30–180 ms later. */
  burst?: [number, number];
  /** Scale the rate with bed layer 0's drift (gusts bring more drops). */
  follow?: boolean;
  /** Seconds an event can last. */
  len: number;
  play(s: SynthCtx, i: number): void;
}

export interface AmbienceDef {
  /** Overall trim. */
  level: number;
  /** Reverb send. */
  wet: number;
  beds: BedLayer[];
  events: EventLayer[];
  /** Spectral estimate (analyser). */
  profile: Profile;
  /** Estimated RMS at volume 1 (analyser). */
  rms: number;
}

// ───────────────────────────── event voices ─────────────────────────────

const rnd = (s: SynthCtx, a: number, b: number) => a + (b - a) * s.rng.next();
const side = (s: SynthCtx, w = 0.8) => (s.rng.next() * 2 - 1) * w;

function droplet(s: SynthCtx, heavy: boolean): void {
  const f = heavy ? rnd(s, 900, 2000) : rnd(s, 2200, 5200);
  const pan = side(s);
  tone(s, { freq: f, to: f * rnd(s, 0.55, 0.8), glide: 0.02, attack: 0.0008, decay: heavy ? rnd(s, 0.03, 0.06) : rnd(s, 0.008, 0.025), peak: heavy ? rnd(s, 0.06, 0.16) : rnd(s, 0.02, 0.07), pan });
  if (heavy || s.rng.chance(0.4)) noise(s, { color: 'white', type: 'bandpass', freq: rnd(s, 2500, 6000), q: 1.5, attack: 0.0005, decay: 0.006, peak: heavy ? 0.12 : 0.05, pan });
}

function bird(s: SynthCtx, species: number): void {
  const pan = side(s, 0.9);
  const base = rnd(s, 2200, 4200);
  switch (species % 5) {
    case 0: { // whistled phrase
      const n = s.rng.int(2, 4);
      let d = 0;
      for (let i = 0; i < n; i++) {
        const f = base * rnd(s, 0.85, 1.2);
        tone(s, { freq: f, to: f * rnd(s, 1.05, 1.35), delay: d, attack: 0.01, decay: rnd(s, 0.06, 0.14), peak: 0.06, pan });
        d += rnd(s, 0.1, 0.2);
      }
      break;
    }
    case 1: { // trill
      const n = s.rng.int(7, 14);
      const f = base * 1.15;
      const gap = rnd(s, 0.035, 0.055);
      for (let i = 0; i < n; i++) tone(s, { freq: f * (1 + 0.04 * Math.sin(i)), to: f * 0.85, delay: i * gap, attack: 0.003, decay: 0.025, peak: 0.045, pan });
      break;
    }
    case 2: { // chirps
      const n = s.rng.int(2, 3);
      for (let i = 0; i < n; i++) tone(s, { freq: base, to: base * 1.9, glide: 0.04, delay: i * rnd(s, 0.08, 0.12), attack: 0.003, decay: 0.05, peak: 0.05, pan });
      break;
    }
    case 3: // warble
      tone(s, { freq: base * 0.9, attack: 0.03, decay: rnd(s, 0.3, 0.5), peak: 0.04, vib: [rnd(s, 18, 30), 250], pan });
      break;
    default: { // two-note call, lower
      const f = rnd(s, 600, 900);
      tone(s, { freq: f, attack: 0.02, decay: 0.2, peak: 0.05, pan });
      tone(s, { freq: f * 0.8, delay: 0.3, attack: 0.02, decay: 0.25, peak: 0.05, pan });
    }
  }
}

function cricket(pitch: number, pan: number): (s: SynthCtx) => void {
  return (s) => {
    const pulses = s.rng.int(3, 4);
    for (let i = 0; i < pulses; i++) tone(s, { freq: pitch * rnd(s, 0.995, 1.005), delay: i * 0.03, attack: 0.003, decay: 0.014, peak: 0.035, pan });
  };
}

function crackle(s: SynthCtx, pop: boolean): void {
  const pan = side(s, 0.6);
  if (pop) {
    noise(s, { color: 'white', type: 'bandpass', freq: rnd(s, 800, 2000), q: 0.8, attack: 0.0005, decay: rnd(s, 0.01, 0.03), peak: rnd(s, 0.15, 0.35), pan });
    tone(s, { freq: rnd(s, 90, 160), to: 60, attack: 0.001, decay: 0.05, peak: 0.12, pan });
  } else {
    noise(s, { color: 'white', type: 'highpass', freq: rnd(s, 1500, 5000), attack: 0.0003, decay: rnd(s, 0.002, 0.008), peak: 0.04 + 0.25 * Math.pow(s.rng.next(), 3), pan });
  }
}

function bubble(s: SynthCtx, big: boolean): void {
  const f = big ? rnd(s, 250, 500) : rnd(s, 500, 1100);
  tone(s, { freq: f, to: f * rnd(s, 1.6, 2.4), glide: big ? 0.06 : 0.035, attack: 0.003, decay: big ? 0.07 : 0.04, peak: big ? 0.08 : 0.04, pan: side(s, 0.7) });
}

function carPass(s: SynthCtx): void {
  const L = rnd(s, 3, 5.5);
  const d = s.rng.chance(0.5) ? 1 : -1;
  noise(s, { color: 'pink', type: 'bandpass', freq: 380, freqs: [[L * 0.5, 900], [L, 420]], q: 0.8, attack: L * 0.5, decay: L * 0.5, peak: rnd(s, 0.18, 0.32), pan: -0.8 * d, panTo: 0.8 * d });
  noise(s, { color: 'white', type: 'bandpass', freq: 2200, q: 0.7, attack: L * 0.5, decay: L * 0.45, peak: 0.05, pan: -0.8 * d, panTo: 0.8 * d });
  const f = rnd(s, 60, 95);
  tone(s, { wave: 'sawtooth', freq: f * 1.06, to: f * 0.94, glide: L, attack: L * 0.5, decay: L * 0.5, peak: 0.05, lp: 320, pan: -0.6 * d });
}

function drip(s: SynthCtx): void {
  const f = rnd(s, 1200, 2800);
  const pan = side(s, 0.7);
  tone(s, { freq: f, to: f * 0.62, glide: 0.06, attack: 0.001, decay: rnd(s, 0.06, 0.12), peak: rnd(s, 0.08, 0.16), pan, dest: s.wet ?? undefined });
  tone(s, { freq: f, to: f * 0.62, glide: 0.06, attack: 0.001, decay: 0.05, peak: 0.06, pan });
}

function clink(s: SynthCtx): void {
  const f = rnd(s, 2200, 4200);
  partials(s, { freq: f, ratios: [1, 2.32, 4.1, 5.8], amps: [1, 0.6, 0.3, 0.15], decays: [rnd(s, 0.15, 0.4), 0.12, 0.08, 0.05], peak: rnd(s, 0.025, 0.05), pan: side(s, 0.7), spread: 6 });
}

function distantThunder(s: SynthCtx): void {
  const L = rnd(s, 3.5, 7);
  noise(s, { color: 'brown', type: 'lowpass', freq: rnd(s, 140, 260), attack: rnd(s, 0.4, 1.2), hold: L * 0.15, decay: L * 0.75, peak: rnd(s, 0.5, 0.9), pan: side(s, 0.5) });
  const rolls = s.rng.int(2, 4);
  for (let i = 0; i < rolls; i++) noise(s, { color: 'brown', type: 'lowpass', freq: rnd(s, 200, 420), delay: rnd(s, 0.3, L * 0.6), attack: 0.15, decay: rnd(s, 0.8, 1.8), peak: rnd(s, 0.25, 0.5), pan: side(s, 0.6) });
}

function wave(s: SynthCtx): void {
  const L = rnd(s, 5.5, 8);
  const pan = side(s, 0.35);
  noise(s, { color: 'brown', type: 'lowpass', freq: 220, freqs: [[L * 0.38, 1700], [L * 0.55, 900], [L, 300]], q: 0.6, attack: L * 0.38, hold: L * 0.06, decay: L * 0.56, peak: rnd(s, 0.5, 0.8), pan });
  noise(s, { color: 'pink', type: 'highpass', freq: 1800, delay: L * 0.3, attack: L * 0.12, decay: L * 0.5, peak: rnd(s, 0.08, 0.16), pan: -pan });
}

// ───────────────────────────── beds ─────────────────────────────

const RAIN_BEDS: BedLayer[] = [
  { kind: 'noise', color: 'pink', filters: [['highpass', 450, 0.5], ['lowpass', 7500, 0.5]], level: 0.55, mod: [0.25, 0.07] },
  { kind: 'noise', color: 'white', filters: [['bandpass', 2600, 0.45]], level: 0.16, mod: [0.3, 0.11], rate: 0.93 },
  { kind: 'noise', color: 'brown', filters: [['lowpass', 220, 0.6]], level: 0.22, mod: [0.2, 0.05] },
];

const MURMUR: BedLayer[] = [
  { kind: 'noise', color: 'pink', filters: [['bandpass', 450, 3], ['lowpass', 2500, 0.5]], level: 0.32, mod: [0.75, 3.1], res: 0.06, pan: -0.45 },
  { kind: 'noise', color: 'pink', filters: [['bandpass', 1050, 3.5], ['lowpass', 3000, 0.5]], level: 0.26, mod: [0.75, 3.7], res: 0.06, pan: 0.4, rate: 0.97 },
  { kind: 'noise', color: 'pink', filters: [['bandpass', 1800, 4], ['lowpass', 3500, 0.5]], level: 0.16, mod: [0.8, 4.3], res: 0.06, pan: 0.05, rate: 1.03 },
  { kind: 'noise', color: 'pink', filters: [['bandpass', 650, 2.5]], level: 0.22, mod: [0.7, 2.6], res: 0.06, pan: 0.7, rate: 0.95 },
  { kind: 'noise', color: 'brown', filters: [['lowpass', 300, 0.6]], level: 0.18, mod: [0.2, 0.1] },
];

const BIRDS: EventLayer = { rate: 0.5, len: 1.2, play: (s, i) => bird(s, Math.floor(s.rng.next() * 5) + i) };

export const AMBIENCE: Record<AmbienceName, AmbienceDef> = {
  rain: {
    level: 0.412, wet: 0.12, beds: RAIN_BEDS,
    events: [
      { rate: 14, follow: true, len: 0.08, play: (s) => droplet(s, false) },
      { rate: 1.6, follow: true, len: 0.1, play: (s) => droplet(s, true) },
    ],
    profile: blend([prof(2500, 1.6), 0.7], [prof(150, 1), 0.3]), rms: 0.0347,
  },
  storm: {
    level: 0.347, wet: 0.15,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['highpass', 350, 0.5], ['lowpass', 8000, 0.5]], level: 0.75, mod: [0.35, 0.09] },
      { kind: 'noise', color: 'white', filters: [['bandpass', 2400, 0.45]], level: 0.22, mod: [0.4, 0.13], rate: 0.93 },
      { kind: 'noise', color: 'brown', filters: [['bandpass', 380, 0.8]], level: 0.5, mod: [0.65, 0.08], fmod: [1, 0.07], rate: 1.04 },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 160, 0.6]], level: 0.35, mod: [0.3, 0.04] },
    ],
    events: [
      { rate: 20, follow: true, len: 0.08, play: (s) => droplet(s, false) },
      { rate: 3, follow: true, len: 0.1, play: (s) => droplet(s, true) },
      { rate: 1 / 11, len: 8, play: distantThunder },
      { rate: 1 / 34, len: 5, play: (s) => SFX.thunder?.synth({ ...s, out: scaled(s, 0.55) }) },
    ],
    profile: blend([prof(2000, 1.8), 0.6], [prof(120, 1), 0.4]), rms: 0.0513,
  },
  wind: {
    level: 0.617, wet: 0.1,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['bandpass', 480, 0.7]], level: 0.75, mod: [0.75, 0.11], fmod: [1.3, 0.09] },
      { kind: 'noise', color: 'white', filters: [['bandpass', 1300, 9]], level: 0.07, mod: [0.85, 0.13], fmod: [0.8, 0.1], rate: 0.96, pan: 0.3 },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 170, 0.6]], level: 0.35, mod: [0.5, 0.08] },
    ],
    events: [],
    profile: blend([prof(500, 1.2), 0.7], [prof(120, 1), 0.3]), rms: 0.0427,
  },
  ocean: {
    level: 0.582, wet: 0.14,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 320, 0.6]], level: 0.4, mod: [0.3, 0.06] },
      { kind: 'noise', color: 'pink', filters: [['highpass', 1600, 0.5]], level: 0.06, mod: [0.4, 0.09] },
    ],
    events: [{ rate: 1 / 7.5, periodic: 0.22, len: 9, play: wave }],
    profile: blend([prof(300, 1.5), 0.7], [prof(3000, 1.2), 0.3]), rms: 0.0531,
  },
  forest: {
    level: 1.135, wet: 0.25,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['bandpass', 2200, 0.5]], level: 0.16, mod: [0.65, 0.16] },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 220, 0.6]], level: 0.18, mod: [0.3, 0.06] },
    ],
    events: [
      { ...BIRDS, rate: 0.45 },
      { rate: 1 / 45, len: 1.2, play: (s) => { for (let i = 0; i < 14; i++) noise(s, { color: 'white', type: 'bandpass', freq: 1300, q: 3, delay: i * 0.055, attack: 0.0005, decay: 0.02, peak: 0.12 * (1 - i / 16), pan: 0.5 }); } },
    ],
    profile: blend([prof(2500, 1.3), 0.6], [prof(200, 1), 0.4]), rms: 0.0372,
  },
  night: {
    level: 1.462, wet: 0.22,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['lowpass', 1100, 0.5]], level: 0.07, mod: [0.4, 0.07] },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 150, 0.6]], level: 0.14, mod: [0.3, 0.05] },
    ],
    events: [
      { rate: 1.7, periodic: 0.08, len: 0.2, play: cricket(4650, -0.5) },
      { rate: 1.25, periodic: 0.1, len: 0.2, play: cricket(4320, 0.45) },
      { rate: 0.9, periodic: 0.12, len: 0.2, play: cricket(5050, 0.1) },
      { rate: 1 / 26, len: 1.4, play: (s) => { const f = rnd(s, 360, 420); tone(s, { freq: f, attack: 0.04, decay: 0.32, peak: 0.07, vib: [5, 12], pan: -0.6 }); tone(s, { freq: f * 0.96, delay: 0.55, attack: 0.04, decay: 0.45, peak: 0.07, vib: [5, 12], pan: -0.6 }); } },
    ],
    profile: blend([prof(4600, 0.5), 0.5], [prof(200, 1.2), 0.5]), rms: 0.0343,
  },
  city: {
    level: 0.562, wet: 0.12,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 260, 0.6]], level: 0.45, mod: [0.25, 0.05] },
      { kind: 'noise', color: 'pink', filters: [['bandpass', 900, 0.6]], level: 0.12, mod: [0.35, 0.08], rate: 0.97 },
      { kind: 'drone', wave: 'sine', freqs: [60, 120], spread: 4, filters: [['lowpass', 300, 0.5]], level: 0.04 },
    ],
    events: [
      { rate: 0.28, len: 6, play: carPass },
      { rate: 1 / 40, len: 1, play: (s) => { const f = rnd(s, 380, 460); for (const r of [1, 1.26]) tone(s, { wave: 'square', freq: f * r, attack: 0.01, hold: rnd(s, 0.15, 0.4), decay: 0.05, peak: 0.025, lp: 1800, pan: side(s, 0.8) }); } },
    ],
    profile: blend([prof(180, 1.2), 0.6], [prof(900, 1.2), 0.4]), rms: 0.0473,
  },
  fire: {
    level: 0.556, wet: 0.1,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 320, 0.7]], level: 0.5, mod: [0.45, 0.25] },
      { kind: 'noise', color: 'pink', filters: [['bandpass', 1800, 0.6]], level: 0.06, mod: [0.5, 0.3], rate: 0.95 },
    ],
    events: [
      { rate: 9, burst: [1, 4], follow: true, len: 0.05, play: (s) => crackle(s, false) },
      { rate: 0.5, len: 0.12, play: (s) => crackle(s, true) },
    ],
    profile: blend([prof(220, 1.2), 0.6], [prof(3000, 1.4), 0.4]), rms: 0.0457,
  },
  space: {
    level: 0.603, wet: 0.45,
    beds: [
      { kind: 'drone', wave: 'triangle', freqs: [55, 82.41, 110], spread: 7, filters: [['lowpass', 380, 0.9]], level: 0.12, mod: [0.4, 0.04], fmod: [1, 0.03] },
      { kind: 'noise', color: 'pink', filters: [['bandpass', 2400, 6]], level: 0.12, mod: [0.6, 0.05], fmod: [1.2, 0.04] },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 95, 0.6]], level: 0.3, mod: [0.3, 0.03] },
    ],
    events: [{ rate: 0.14, len: 3.5, play: (s) => tone(s, { freq: rnd(s, 1400, 3400), attack: 0.4, decay: 2.6, peak: 0.025, pan: side(s), dest: s.wet ?? undefined }) }],
    profile: blend([prof(80, 1), 0.6], [prof(2400, 0.8), 0.4]), rms: 0.0495,
  },
  cave: {
    level: 0.724, wet: 0.6,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 180, 0.6]], level: 0.3, mod: [0.3, 0.04] },
      { kind: 'noise', color: 'pink', filters: [['bandpass', 600, 1]], level: 0.04, mod: [0.6, 0.06] },
    ],
    events: [{ rate: 0.7, len: 0.4, play: drip }],
    profile: blend([prof(150, 1), 0.6], [prof(1800, 1), 0.4]), rms: 0.0339,
  },
  underwater: {
    level: 0.495, wet: 0.35,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 380, 0.8]], level: 0.55, mod: [0.35, 0.07], fmod: [0.6, 0.05] },
      { kind: 'noise', color: 'pink', filters: [['lowpass', 900, 0.6]], level: 0.06, mod: [0.5, 0.09] },
    ],
    events: [
      { rate: 1.2, burst: [2, 6], len: 0.15, play: (s) => bubble(s, false) },
      { rate: 0.25, len: 0.2, play: (s) => bubble(s, true) },
    ],
    profile: blend([prof(200, 1.2), 0.8], [prof(700, 1), 0.2]), rms: 0.0457,
  },
  crowd: {
    level: 1.109, wet: 0.25, beds: MURMUR,
    events: [{ rate: 1 / 9, len: 1.2, play: (s) => { const n = s.rng.int(4, 7); for (let i = 0; i < n; i++) noise(s, { color: 'pink', type: 'bandpass', freq: rnd(s, 700, 1100), q: 4, delay: i * 0.13, attack: 0.02, decay: 0.08, peak: 0.08, pan: side(s, 0.7) }); } }],
    profile: blend([prof(800, 1.1), 0.8], [prof(200, 1), 0.2]), rms: 0.0447,
  },
  cafe: {
    level: 1.413, wet: 0.22,
    beds: MURMUR.map((l) => (l.kind === 'noise' ? { ...l, level: l.level * 0.7 } : l)),
    events: [
      { rate: 0.45, burst: [1, 2], len: 0.5, play: clink },
      { rate: 0.3, len: 0.05, play: (s) => noise(s, { color: 'white', type: 'bandpass', freq: rnd(s, 2500, 4000), q: 2, attack: 0.0005, decay: 0.012, peak: 0.06, pan: side(s) }) },
      { rate: 1 / 35, len: 3.5, play: (s) => noise(s, { color: 'white', type: 'highpass', freq: 3000, attack: 0.4, hold: rnd(s, 0.8, 1.8), decay: 0.6, peak: 0.03, pan: 0.6 }) },
    ],
    profile: blend([prof(800, 1.1), 0.7], [prof(3500, 1), 0.3]), rms: 0.0398,
  },
  river: {
    level: 0.646, wet: 0.12,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['bandpass', 950, 0.7]], level: 0.4, mod: [0.3, 1.4], res: 0.1 },
      { kind: 'noise', color: 'white', filters: [['highpass', 3500, 0.6]], level: 0.07, mod: [0.4, 2.1], res: 0.1, rate: 0.96 },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 240, 0.6]], level: 0.3, mod: [0.25, 0.1] },
    ],
    events: [{ rate: 7, burst: [1, 3], len: 0.08, play: (s) => bubble(s, false) }],
    profile: blend([prof(1000, 1.4), 0.7], [prof(200, 1), 0.3]), rms: 0.0407,
  },
  birds: {
    level: 2.213, wet: 0.22,
    beds: [
      { kind: 'noise', color: 'pink', filters: [['highpass', 1500, 0.5]], level: 0.04, mod: [0.5, 0.1] },
      { kind: 'noise', color: 'brown', filters: [['lowpass', 200, 0.6]], level: 0.08, mod: [0.3, 0.05] },
    ],
    events: [{ ...BIRDS, rate: 1.5 }, { ...BIRDS, rate: 0.35 }],
    profile: blend([prof(3500, 0.8), 0.8], [prof(200, 1), 0.2]), rms: 0.0324,
  },
  'room-tone': {
    level: 0.495, wet: 0.05,
    beds: [
      { kind: 'noise', color: 'brown', filters: [['lowpass', 140, 0.6]], level: 0.22, mod: [0.15, 0.03] },
      { kind: 'noise', color: 'pink', filters: [['lowpass', 1500, 0.5]], level: 0.03, mod: [0.2, 0.05] },
      { kind: 'noise', color: 'pink', filters: [['bandpass', 120, 2]], level: 0.08 },
    ],
    events: [],
    profile: blend([prof(120, 1), 0.8], [prof(800, 1.2), 0.2]), rms: 0.0178,
  },
};

/** A synth output scaled by `k` (for reusing loud one-shots inside a bed). */
function scaled(s: SynthCtx, k: number): AudioNode {
  const g = s.ctx.createGain();
  g.gain.value = k;
  g.connect(s.out);
  return g;
}

export const AMBIENCE_NAMES = Object.keys(AMBIENCE) as AmbienceName[];
