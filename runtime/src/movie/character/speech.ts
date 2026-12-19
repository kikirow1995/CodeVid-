import { hash01, hashString, noise1 } from '../util/rng';
import { clamp, smoothstep } from '../util/validate';

/**
 * Estimated spoken length (s) when the real duration is unknown (device speech, no voice module).
 * Same formula as the audio module, so scene timing matches the voice line timing.
 */
export function estimateSpeech(text: string, rate = 1): number {
  const clean = text.trim();
  const words = clean ? clean.split(/\s+/).length : 0;
  const pauses = (clean.match(/[.,;:!?\u2026]/g) || []).length;
  const r = rate > 0.3 && rate < 3 ? rate : 1;
  return Math.max(0.6, (words / 2.6 + pauses * 0.18) / r);
}

/**
 * Procedural mouth openness `u` seconds into a line of `dur` seconds: syllable-rate flaps with
 * word gaps and a soft envelope. Deterministic for a given text.
 */
export function talkMouth(u: number, dur: number, text: string): number {
  if (u < 0 || u > dur) return 0;
  const seed = hashString(text) & 0xffff;
  const env = smoothstep(0, 0.07, u) * smoothstep(dur, dur - 0.12, u);
  const syl = 0.5 + 0.5 * Math.sin(Math.PI * 2 * 4.4 * u + 1.4 * Math.sin(Math.PI * 2 * 0.85 * u + seed));
  // short dips that read as word boundaries (~2.6 words/s)
  const wordPhase = (u * 2.6 + hash01(seed, 1)) % 1;
  const gap = wordPhase > 0.86 ? 0.25 : 1;
  const accent = 0.75 + 0.25 * noise1(seed, u * 3);
  return clamp(env * gap * (0.12 + 0.88 * syl) * accent);
}

/** Map a voice loudness level (0–1) to mouth openness with a little gain and a floor gate. */
export function levelToMouth(level: number): number {
  if (!(level > 0.02)) return 0;
  return clamp((level - 0.02) * 2.4);
}
