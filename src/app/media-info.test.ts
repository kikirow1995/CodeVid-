import { describe, expect, it } from 'vitest';
import { detectMime, sniffBytes } from './media-info';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

describe('sniffBytes', () => {
  it.each([
    [bytes([0x89], 'PNG', [13, 10, 26, 10]), 'image/png'],
    [bytes([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    [bytes('GIF89a'), 'image/gif'],
    [bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '), 'image/webp'],
    [bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt '), 'audio/wav'],
    [bytes([0, 0, 0, 0x18], 'ftypisom'), 'video/mp4'],
    [bytes([0, 0, 0, 0x18], 'ftypM4A '), 'audio/mp4'],
    [bytes([0, 0, 0, 0x14], 'ftypqt  '), 'video/quicktime'],
    [bytes([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm'],
    [bytes('ID3', [4, 0]), 'audio/mpeg'],
    [bytes([0xff, 0xfb, 0x90, 0x00]), 'audio/mpeg'],
    [bytes([0xff, 0xf1, 0x50, 0x80]), 'audio/aac'],
    [bytes('OggS', [0]), 'audio/ogg'],
    [bytes('fLaC', [0]), 'audio/flac'],
    [bytes('  <svg xmlns="http://www.w3.org/2000/svg">'), 'image/svg+xml'],
  ])('%#: %s', (input, mime) => {
    expect(sniffBytes(input)).toBe(mime);
  });

  it('returns undefined for unknown data', () => {
    expect(sniffBytes(bytes('hello world'))).toBeUndefined();
    expect(sniffBytes(bytes('ab'))).toBeUndefined();
  });
});

describe('detectMime', () => {
  it('prefers a specific browser type, then magic bytes, then the extension', async () => {
    expect(await detectMime(new Blob(['x'], { type: 'image/webp' }), 'a.png')).toBe('image/webp');
    expect(await detectMime(new Blob([bytes([0xff, 0xd8, 0xff, 0xe0])]), 'photo.dat')).toBe('image/jpeg');
    expect(await detectMime(new Blob(['plain'], { type: 'application/octet-stream' }), 'song.mp3')).toBe('audio/mpeg');
    expect(await detectMime(new Blob(['plain']), 'mystery')).toBe('application/octet-stream');
  });
});
