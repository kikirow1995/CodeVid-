import { describe, expect, it } from 'vitest';
import {
  MAX_ENCODE_SIDE,
  containerMime,
  containerOfMime,
  defaultAudioBitrate,
  defaultVideoBitrate,
  evenRound,
  outputSize,
} from './shared';

describe('even dimensions', () => {
  it('rounds to even numbers, never below 2', () => {
    expect(evenRound(607.5)).toBe(608);
    expect(evenRound(721)).toBe(722);
    expect(evenRound(0)).toBe(2);
    expect(evenRound(Number.NaN)).toBe(2);
  });

  it('derives the width from the aspect', () => {
    expect(outputSize(1080, 16 / 9)).toEqual({ width: 1920, height: 1080 });
    expect(outputSize(720, 16 / 9)).toEqual({ width: 1280, height: 720 });
    expect(outputSize(1080, 9 / 16)).toEqual({ width: 608, height: 1080 });
    expect(outputSize(1920, 9 / 16)).toEqual({ width: 1080, height: 1920 });
    expect(outputSize(1080, 4 / 5)).toEqual({ width: 864, height: 1080 });
  });

  it('caps the long side and survives bad input', () => {
    const s = outputSize(2160, 21 / 9);
    expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(MAX_ENCODE_SIDE);
    expect(s.width % 2).toBe(0);
    expect(s.height % 2).toBe(0);
    expect(outputSize(Number.NaN, Number.NaN)).toEqual({ width: 1920, height: 1080 });
  });
});

describe('bitrates', () => {
  it('is about 8 Mbps for H.264 1080p30', () => {
    expect(defaultVideoBitrate(1920, 1080, 30, 'avc')).toBe(8_000_000);
  });

  it('scales with pixels and frame rate, per codec', () => {
    const p720 = defaultVideoBitrate(1280, 720, 30, 'avc');
    expect(p720).toBeGreaterThan(3_500_000);
    expect(p720).toBeLessThan(5_000_000);
    expect(defaultVideoBitrate(1920, 1080, 60, 'avc')).toBeGreaterThan(13_000_000);
    expect(defaultVideoBitrate(1920, 1080, 30, 'vp9')).toBeLessThan(8_000_000);
    expect(defaultVideoBitrate(16, 16, 1, 'avc')).toBe(800_000);
    expect(defaultVideoBitrate(7680, 4320, 120, 'avc')).toBe(60_000_000);
  });

  it('uses common audio bitrates', () => {
    expect(defaultAudioBitrate('aac')).toBe(160_000);
    expect(defaultAudioBitrate('opus')).toBe(128_000);
  });
});

describe('mime helpers', () => {
  it('maps containers and mimes both ways', () => {
    expect(containerMime('mp4')).toBe('video/mp4');
    expect(containerMime('webm')).toBe('video/webm');
    expect(containerOfMime('video/mp4;codecs=avc1')).toBe('mp4');
    expect(containerOfMime('video/x-matroska')).toBe('webm');
    expect(containerOfMime('video/quicktime')).toBe('mov');
    expect(containerMime('mov')).toBe('video/quicktime');
    expect(containerOfMime('image/png')).toBeNull();
  });
});
