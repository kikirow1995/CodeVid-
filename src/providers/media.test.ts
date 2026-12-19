import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, fixExtension, normalizeMime, parseDataUrl, sniffMime, utf8ByteLength } from './bytes';
import { buildOutput } from './output';
import { imageSize, mp3Duration, mp4Info, probeMedia } from './probe';
import { mp3Bytes, mp4Bytes, pngBytes } from './testing/mock-fetch';
import { parsePcmMime, parseWav, pcmToWav } from './wav';

const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));

describe('base64 and data URLs', () => {
  it('round-trips bytes, tolerating URL-safe alphabets, whitespace and missing padding', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const b64 = bytesToBase64(bytes);
    expect(base64ToBytes(b64)).toEqual(bytes);
    const urlSafe = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(base64ToBytes(`  ${urlSafe}\n`)).toEqual(bytes);
    expect(base64ToBytes(`data:application/octet-stream;base64,${b64}`)).toEqual(bytes);
  });

  it('parses base64 and percent-encoded data URLs', () => {
    expect(parseDataUrl('data:image/png;base64,AAEC')).toEqual({ mime: 'image/png', bytes: new Uint8Array([0, 1, 2]) });
    const text = parseDataUrl('data:text/plain,hi%20there');
    expect(text?.mime).toBe('text/plain');
    expect(new TextDecoder().decode(text?.bytes)).toBe('hi there');
    expect(parseDataUrl('https://example.com/x.png')).toBeNull();
  });

  it('counts UTF-8 bytes (speech annotation offsets)', () => {
    expect(utf8ByteLength('Grüße')).toBe(7);
    expect(utf8ByteLength('hello')).toBe(5);
  });
});

describe('mime handling', () => {
  it('sniffs real formats from magic bytes', () => {
    expect(sniffMime(pngBytes(4, 4))).toBe('image/png');
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(pcmToWav(new Uint8Array(4)))).toBe('audio/wav');
    expect(sniffMime(mp4Bytes(1, 2, 2))).toBe('video/mp4');
    expect(sniffMime(mp3Bytes(1))).toBe('audio/mpeg');
    // PCM silence (sample -1 = FF FF) must not pass for an MP3 or AAC frame.
    expect(sniffMime(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0, 0]))).toBeUndefined();
    expect(sniffMime(new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f]))).toBe('audio/aac');
    expect(sniffMime(new TextEncoder().encode('OggS\0\0'))).toBe('audio/ogg');
    expect(sniffMime(new Uint8Array([1, 2, 3, 4, 5]))).toBeUndefined();
  });

  it('normalises provider mime aliases', () => {
    expect(normalizeMime('audio/mp3')).toBe('audio/mpeg');
    expect(normalizeMime('audio/L16;codec=pcm;rate=24000')).toBe('audio/l16');
    expect(normalizeMime('image/jpg')).toBe('image/jpeg');
    expect(normalizeMime(undefined)).toBeUndefined();
  });

  it('fixes asset extensions to match the real format', () => {
    expect(fixExtension('hero.png', 'image/webp')).toBe('hero.webp');
    expect(fixExtension('hero.jpeg', 'image/jpeg')).toBe('hero.jpeg');
    expect(fixExtension('hero', 'image/jpeg')).toBe('hero.jpg');
    expect(fixExtension('intro.mp3', 'audio/wav')).toBe('intro.wav');
    expect(fixExtension('shot.png', 'video/mp4')).toBe('shot.mp4');
    expect(fixExtension('theme.wave', 'audio/wav')).toBe('theme.wav');
    expect(fixExtension('scene.v2', 'video/mp4')).toBe('scene.v2.mp4');
    expect(fixExtension('  ', 'audio/mpeg')).toBe('media.mp3');
  });
});

describe('PCM → WAV', () => {
  it('writes a correct 44-byte RIFF header for 24 kHz mono 16-bit PCM', () => {
    const pcm = new Uint8Array(48000).map((_, i) => i % 256); // 1 s of audio
    const wav = pcmToWav(pcm, { sampleRate: 24000, channels: 1, bitsPerSample: 16 });
    const view = new DataView(wav.buffer);
    expect(wav.length).toBe(44 + 48000);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 48000);
    expect(ascii(wav, 8, 4)).toBe('WAVE');
    expect(ascii(wav, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24000);
    expect(view.getUint32(28, true)).toBe(48000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(48000);
    expect(wav.subarray(44)).toEqual(pcm);
    expect(parseWav(wav)).toMatchObject({ sampleRate: 24000, channels: 1, bitsPerSample: 16, dataBytes: 48000, duration: 1 });
  });

  it('drops a trailing partial frame and handles stereo', () => {
    const wav = pcmToWav(new Uint8Array(4001), { sampleRate: 48000, channels: 2 });
    const view = new DataView(wav.buffer);
    expect(view.getUint32(40, true)).toBe(4000);
    expect(view.getUint32(28, true)).toBe(48000 * 4);
    expect(view.getUint16(32, true)).toBe(4);
  });

  it('reads sample rate and channels from PCM mime types', () => {
    expect(parsePcmMime('audio/L16;codec=pcm;rate=24000')).toEqual({ sampleRate: 24000, channels: undefined, bitsPerSample: 16 });
    expect(parsePcmMime('audio/pcm; rate=16000; channels=2')).toMatchObject({ sampleRate: 16000, channels: 2 });
    expect(parsePcmMime('audio/mpeg')).toBeNull();
  });
});

describe('probing dimensions and durations', () => {
  it('reads PNG, JPEG and WebP sizes', () => {
    expect(imageSize(pngBytes(2048, 1152))).toEqual({ width: 2048, height: 1152 });
    const jpeg = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 (length 4)
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x38, 0x07, 0x80, 0x03, // SOF0: 1080 x 1920
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(imageSize(jpeg)).toEqual({ width: 1920, height: 1080 });
    const vp8x = new Uint8Array(30);
    vp8x.set(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8X'));
    vp8x.set([0xff, 0x04, 0x00], 24); // width-1 = 1279
    vp8x.set([0x3f, 0x06, 0x00], 27); // height-1 = 1599
    expect(imageSize(vp8x)).toEqual({ width: 1280, height: 1600 });
  });

  it('reads MP4 duration and video size', () => {
    expect(mp4Info(mp4Bytes(8, 1920, 1080))).toEqual({ duration: 8, width: 1920, height: 1080 });
    expect(probeMedia(mp4Bytes(5.5, 1080, 1920), 'video/mp4')).toEqual({ duration: 5.5, width: 1080, height: 1920 });
  });

  it('estimates MP3 duration (CBR) and uses the Xing frame count when present', () => {
    const cbr = mp3Bytes(100);
    expect(mp3Duration(cbr)).toBeCloseTo((100 * 417 * 8) / 128000, 3);
    const vbr = mp3Bytes(10);
    const xing = 10 + 4 + 32;
    vbr.set(new TextEncoder().encode('Xing'), xing);
    new DataView(vbr.buffer).setUint32(xing + 4, 1);
    new DataView(vbr.buffer).setUint32(xing + 8, 1000);
    expect(mp3Duration(vbr)).toBeCloseTo((1000 * 1152) / 44100, 3);
  });

  it('never throws on garbage', () => {
    expect(probeMedia(new Uint8Array([1, 2, 3]), 'video/mp4')).toEqual({});
    expect(probeMedia(new Uint8Array(0), 'image/png')).toEqual({});
  });
});

describe('buildOutput', () => {
  it('trusts the bytes over the claimed mime and fills dimensions', () => {
    const out = buildOutput(pngBytes(640, 360), { provider: 'openai', model: 'm', mime: 'image/webp', meta: { a: 1, empty: '', none: undefined } });
    expect(out.mime).toBe('image/png');
    expect(out.blob.type).toBe('image/png');
    expect(out.width).toBe(640);
    expect(out.height).toBe(360);
    expect(out.meta).toEqual({ a: 1 });
  });

  it('uses provider metadata when the bytes cannot be probed and rejects empty files', () => {
    const out = buildOutput(new Uint8Array([0, 1, 2, 3]), { provider: 'fal', model: 'm', mime: 'video/webm', known: { width: 1280, height: 720, duration: 4 } });
    expect(out).toMatchObject({ mime: 'video/webm', width: 1280, height: 720, duration: 4 });
    expect(() => buildOutput(new Uint8Array(0), { provider: 'fal', model: 'm' })).toThrow(/empty file/);
  });
});
