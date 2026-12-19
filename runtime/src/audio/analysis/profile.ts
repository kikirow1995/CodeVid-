/**
 * Spectral/energy models used to ESTIMATE what is playing (analyser in headless/record and for
 * deterministic audio-reactive visuals): every sound carries an envelope and a coarse spectral
 * profile over 10 octave bands.
 */

/** Octave band centres (Hz) of the canonical 10-band profile. */
export const BAND_CENTERS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const NBANDS = BAND_CENTERS.length;

export type Profile = Float32Array;

const profCache = new Map<string, Profile>();

/** Gaussian (in octaves) energy distribution centred on `hz`, normalized to sum 1. */
export function prof(hz: number, widthOct = 1): Profile {
  const key = `${Math.round(hz)}:${widthOct}`;
  let p = profCache.get(key);
  if (!p) {
    p = new Float32Array(NBANDS);
    let sum = 0;
    for (let i = 0; i < NBANDS; i++) {
      const d = Math.log2(BAND_CENTERS[i] / Math.max(10, hz));
      p[i] = Math.exp(-(d * d) / (2 * widthOct * widthOct));
      sum += p[i];
    }
    for (let i = 0; i < NBANDS; i++) p[i] /= sum;
    profCache.set(key, p);
  }
  return p;
}

/** Weighted blend of profiles (normalized). */
export function blend(...parts: [Profile, number][]): Profile {
  const p = new Float32Array(NBANDS);
  let sum = 0;
  for (const [q, w] of parts) for (let i = 0; i < NBANDS; i++) p[i] += q[i] * w;
  for (let i = 0; i < NBANDS; i++) sum += p[i];
  if (sum > 0) for (let i = 0; i < NBANDS; i++) p[i] /= sum;
  return p;
}

/** Harmonic tone at `freq` with brightness 0–1 (how far the harmonics reach). */
export function toneProf(freq: number, bright: number): Profile {
  const key = `tone:${Math.round(freq)}:${bright.toFixed(2)}`;
  let p = profCache.get(key);
  if (!p) {
    p = new Float32Array(NBANDS);
    for (let h = 1; h <= 16; h++) {
      const f = freq * h;
      if (f > 18000) break;
      const amp = Math.pow(h, -(2.4 - 1.8 * bright));
      const pos = Math.log2(f / BAND_CENTERS[0]);
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const e = amp * amp;
      if (i0 >= 0 && i0 < NBANDS) p[i0] += e * (1 - frac);
      if (i0 + 1 >= 0 && i0 + 1 < NBANDS) p[i0 + 1] += e * frac;
    }
    let sum = 0;
    for (let i = 0; i < NBANDS; i++) sum += p[i];
    if (sum > 0) for (let i = 0; i < NBANDS; i++) p[i] /= sum;
    profCache.set(key, p);
  }
  return p;
}

/** Envelope + spectrum model of one sound. */
export interface SoundModel {
  /** Seconds to peak. */
  attack: number;
  /** Seconds held at peak. */
  hold: number;
  /** Exponential decay time constant after the hold (s). Infinity = sustained. */
  decay: number;
  /** Peak RMS amplitude (linear) at volume 1. */
  level: number;
  profile: Profile;
  /** Transient strength 0–1 (drives beat()). */
  onset: number;
}

export function model(attack: number, hold: number, decay: number, level: number, profile: Profile, onset: number): SoundModel {
  return { attack, hold, decay, level, profile, onset };
}

/** Amplitude (0–1 of peak) of a model `dt` seconds after its start. */
export function envAt(m: SoundModel, dt: number): number {
  if (dt < 0) return 0;
  if (dt < m.attack) return dt / m.attack;
  const after = dt - m.attack - m.hold;
  if (after <= 0) return 1;
  return Math.exp(-after / m.decay);
}
