/**
 * Generated stereo impulse response for the shared reverb send: pre-delay, sparse early
 * reflections, then a dense decorrelated tail whose high frequencies die faster (air
 * absorption) — a smooth, flattering "hall plate" that never rings. Deterministic.
 */
import { sharedBuffer } from './dsp';
import { Prng } from './rng';

export interface ReverbShape {
  /** RT60 in seconds. */
  decay: number;
  preDelay: number;
  /** Tail brightness at the start / end (one-pole cutoff, Hz). */
  brightStart: number;
  brightEnd: number;
}

export const HALL: ReverbShape = { decay: 2.3, preDelay: 0.014, brightStart: 8500, brightEnd: 1400 };

export function impulseResponse(ctx: BaseAudioContext, shape: ReverbShape = HALL): AudioBuffer {
  const key = `ir:${shape.decay}:${shape.preDelay}:${shape.brightStart}:${shape.brightEnd}`;
  return sharedBuffer(ctx, key, () => {
    const sr = ctx.sampleRate;
    const length = Math.ceil(sr * (shape.decay * 1.15 + shape.preDelay));
    const buf = ctx.createBuffer(2, length, sr);
    const pre = Math.floor(shape.preDelay * sr);
    const tau = shape.decay / 6.91;
    for (let c = 0; c < 2; c++) {
      const rng = new Prng(424242 + c * 1013);
      const d = new Float32Array(length);
      // Early reflections (10–75 ms), alternating sides.
      for (let i = 0; i < 9; i++) {
        const t = 0.01 + rng.next() * 0.065;
        const idx = pre + Math.floor(t * sr);
        const sideBias = (i + c) % 2 === 0 ? 1 : 0.55;
        if (idx < length) d[idx] += (rng.next() < 0.5 ? -1 : 1) * 0.5 * sideBias * Math.exp(-t / 0.05);
      }
      // Late tail.
      let lp = 0;
      let hpPrev = 0;
      let hp = 0;
      const hpA = Math.exp((-2 * Math.PI * 140) / sr);
      for (let i = pre; i < length; i++) {
        const t = (i - pre) / sr;
        const env = Math.exp(-t / tau) * Math.min(1, t / 0.045);
        const cutoff = shape.brightEnd + (shape.brightStart - shape.brightEnd) * Math.exp(-t / (shape.decay * 0.28));
        const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
        const w = rng.next() * 2 - 1;
        lp += a * (w - lp);
        // Gentle high-pass keeps the low end clean.
        hp = hpA * (hp + lp - hpPrev);
        hpPrev = lp;
        d[i] += hp * env * 1.6;
      }
      // Fade the very end to exact silence.
      const fade = Math.floor(sr * 0.05);
      for (let i = 0; i < fade; i++) d[length - 1 - i] *= i / fade;
      buf.copyToChannel(d, c);
    }
    return buf;
  });
}
