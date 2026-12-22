import { describe, expect, it } from 'vitest';
import { VOICE_LUFS, loudness, voiceTrim } from './loudness';

function sine(sampleRate: number, seconds: number, db: number, freq = 1000): Float32Array {
  const peak = Math.pow(10, db / 20);
  return Float32Array.from({ length: Math.round(sampleRate * seconds) }, (_, i) => peak * Math.sin((2 * Math.PI * freq * i) / sampleRate));
}

function buffer(channels: Float32Array[], sampleRate = 48000): AudioBuffer {
  return { numberOfChannels: channels.length, length: channels[0].length, sampleRate, getChannelData: (c: number) => channels[c] } as unknown as AudioBuffer;
}

describe('loudness', () => {
  it.each([48000, 44100, 24000])('measures the reference tone at %i Hz', (sr) => {
    // EBU Tech 3341, case 1: a stereo 1 kHz sine with peaks at −23 dBFS reads −23 LUFS.
    const tone = sine(sr, 3, -23);
    expect(loudness([tone, tone], sr)).toBeCloseTo(-23, 0);
    expect(Math.abs(loudness([tone, tone], sr) + 23)).toBeLessThan(0.15);
  });

  it('counts a mono file as it is heard, from both speakers', () => {
    const tone = sine(48000, 2, -20);
    expect(loudness([tone], 48000)).toBeCloseTo(loudness([tone, tone], 48000), 5);
  });

  it('ignores the pauses in a line', () => {
    const tone = sine(48000, 2, -20);
    const line = new Float32Array(48000 * 6);
    line.set(tone, 48000 * 3);
    expect(Math.abs(loudness([line], 48000) - loudness([tone], 48000))).toBeLessThan(1);
  });

  it('copes with silence and very short sounds', () => {
    expect(loudness([new Float32Array(48000)], 48000)).toBe(-Infinity);
    expect(loudness([], 48000)).toBe(-Infinity);
    expect(Number.isFinite(loudness([sine(48000, 0.05, -10)], 48000))).toBe(true);
  });
});

describe('voiceTrim', () => {
  it('brings quiet and loud files to the same level', () => {
    for (const db of [-30, -24, -12]) {
      const tone = sine(48000, 2, db);
      const trim = voiceTrim(buffer([tone]));
      expect(Math.abs(loudness([tone.map((v) => v * trim)], 48000) - VOICE_LUFS)).toBeLessThan(0.2);
    }
  });

  it('does not blow up noise or silence', () => {
    expect(voiceTrim(buffer([sine(48000, 2, -60)]))).toBeCloseTo(Math.pow(10, 15 / 20));
    expect(voiceTrim(buffer([new Float32Array(4800)]))).toBe(1);
  });
});
