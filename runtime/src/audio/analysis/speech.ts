/**
 * Deterministic speech envelope for lines spoken by the device (or not spoken at all in
 * headless/export): syllable-rate pulses that follow the text — vowels open, consonants and
 * spaces close, punctuation pauses — so lip sync looks natural and is identical everywhere.
 */
import { hashString } from '../rng';

const VOWELS = /[aeiouyáéíóúàèìòùäëïöüâêîôûåæøœ]/i;

/** 0–1 mouth/loudness envelope `lt` seconds into a line lasting `dur` seconds. */
export function speechEnvelope(text: string, lt: number, dur: number): number {
  if (lt < 0 || lt >= dur || !text) return 0;
  const n = text.length;
  const x = (lt / dur) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const ch = text[i];
  if (/[.,;:!?…—-]/.test(ch)) return 0.04;
  if (/\s/.test(ch)) return 0.12;
  const frac = x - i;
  // Open on vowels, half-open on consonants, with a smooth bump inside each character.
  const base = VOWELS.test(ch) ? 0.95 : 0.45;
  const bump = 0.55 + 0.45 * Math.sin(Math.PI * frac);
  const wobble = 0.9 + 0.1 * Math.sin(lt * 23 + (hashString(text) % 100));
  // Ease in/out at the line edges.
  const edge = Math.min(1, lt / 0.06, (dur - lt) / 0.08);
  return Math.max(0, Math.min(1, base * bump * wobble * edge));
}

/** Estimated speaking time for device speech (≈2.6 words per second at rate 1). */
export function estimateSpeechDuration(text: string, rate: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const pauses = (text.match(/[.,;:!?…]/g) ?? []).length;
  return Math.max(0.6, (words / 2.6 + pauses * 0.18) / Math.max(0.3, Math.min(3, rate || 1)));
}
