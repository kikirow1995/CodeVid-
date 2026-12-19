import { normalizeMime } from './bytes';
import { parseWav } from './wav';

/** Best-effort metadata read straight from the file bytes (no decoding, works in workers and tests). */
export interface MediaInfo {
  width?: number;
  height?: number;
  /** Seconds. */
  duration?: number;
}

export function probeMedia(bytes: Uint8Array, mime: string): MediaInfo {
  try {
    const type = normalizeMime(mime) ?? '';
    if (type.startsWith('image/')) return imageSize(bytes) ?? {};
    if (type === 'audio/wav') {
      const wav = parseWav(bytes);
      return wav ? { duration: round(wav.duration) } : {};
    }
    if (type === 'audio/mpeg') {
      const duration = mp3Duration(bytes);
      return duration ? { duration: round(duration) } : {};
    }
    if (type === 'video/mp4' || type === 'video/quicktime' || type === 'audio/mp4') return mp4Info(bytes);
  } catch {
    // Malformed or truncated files simply yield no metadata.
  }
  return {};
}

function round(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function tag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}

// ─────────────────────────── images ───────────────────────────

export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const v = view(bytes);
  if (bytes[0] === 0x89 && tag(bytes, 12) === 'IHDR') return { width: v.getUint32(16), height: v.getUint32(20) };
  if (tag(bytes, 0) === 'GIF8') return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WEBP') return webpSize(bytes, v);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes, v);
  return null;
}

function webpSize(bytes: Uint8Array, v: DataView): { width: number; height: number } | null {
  const chunk = tag(bytes, 12);
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  if (chunk === 'VP8X' && bytes.length >= 30) {
    const u24 = (o: number) => (bytes[o] ?? 0) | ((bytes[o + 1] ?? 0) << 8) | ((bytes[o + 2] ?? 0) << 16);
    return { width: 1 + u24(24), height: 1 + u24(27) };
  }
  return null;
}

function jpegSize(bytes: Uint8Array, v: DataView): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: v.getUint16(offset + 5), width: v.getUint16(offset + 7) };
    offset += 2 + v.getUint16(offset + 2);
  }
  return null;
}

// ─────────────────────────── MP4 / MOV ───────────────────────────

interface Box {
  type: string;
  body: number;
  end: number;
}

function* boxes(bytes: Uint8Array, v: DataView, start: number, end: number): Generator<Box> {
  let offset = start;
  while (offset + 8 <= end) {
    let size = v.getUint32(offset);
    const type = tag(bytes, offset + 4);
    let header = 8;
    if (size === 1 && offset + 16 <= end) {
      size = v.getUint32(offset + 8) * 2 ** 32 + v.getUint32(offset + 12);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header) return;
    const boxEnd = Math.min(offset + size, end);
    yield { type, body: offset + header, end: boxEnd };
    offset += size;
  }
}

function child(bytes: Uint8Array, v: DataView, parent: Box, type: string): Box | undefined {
  for (const box of boxes(bytes, v, parent.body, parent.end)) if (box.type === type) return box;
  return undefined;
}

export function mp4Info(bytes: Uint8Array): MediaInfo {
  const v = view(bytes);
  let moov: Box | undefined;
  for (const box of boxes(bytes, v, 0, bytes.length)) {
    if (box.type === 'moov') {
      moov = box;
      break;
    }
  }
  if (!moov) return {};
  const info: MediaInfo = {};
  const mvhd = child(bytes, v, moov, 'mvhd');
  if (mvhd) {
    const version = bytes[mvhd.body] ?? 0;
    const timescale = v.getUint32(mvhd.body + (version === 1 ? 20 : 12));
    const duration =
      version === 1 ? v.getUint32(mvhd.body + 24) * 2 ** 32 + v.getUint32(mvhd.body + 28) : v.getUint32(mvhd.body + 16);
    if (timescale > 0 && duration > 0 && duration !== 0xffffffff) info.duration = round(duration / timescale);
  }
  for (const box of boxes(bytes, v, moov.body, moov.end)) {
    if (box.type !== 'trak') continue;
    const tkhd = child(bytes, v, box, 'tkhd');
    if (!tkhd) continue;
    const version = bytes[tkhd.body] ?? 0;
    const at = tkhd.body + (version === 1 ? 88 : 76);
    if (at + 8 > tkhd.end) continue;
    const width = Math.round(v.getUint32(at) / 65536);
    const height = Math.round(v.getUint32(at + 4) / 65536);
    if (width > 0 && height > 0) {
      info.width = width;
      info.height = height;
      break;
    }
  }
  return info;
}

// ─────────────────────────── MP3 ───────────────────────────

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Duration from the Xing/Info or VBRI header when present, else a constant-bitrate estimate. */
export function mp3Duration(bytes: Uint8Array): number | undefined {
  const v = view(bytes);
  let offset = 0;
  if (tag(bytes, 0).startsWith('ID3') && bytes.length > 10) {
    const size = (((bytes[6] ?? 0) & 0x7f) << 21) | (((bytes[7] ?? 0) & 0x7f) << 14) | (((bytes[8] ?? 0) & 0x7f) << 7) | ((bytes[9] ?? 0) & 0x7f);
    offset = 10 + size + (((bytes[5] ?? 0) & 0x10) !== 0 ? 10 : 0);
  }
  const limit = Math.min(bytes.length - 4, offset + 64 * 1024);
  while (offset < limit && !(bytes[offset] === 0xff && ((bytes[offset + 1] ?? 0) & 0xe0) === 0xe0)) offset++;
  if (offset >= limit) return undefined;
  const b1 = bytes[offset + 1] ?? 0;
  const b2 = bytes[offset + 2] ?? 0;
  const b3 = bytes[offset + 3] ?? 0;
  const version = (b1 >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (b1 >> 1) & 3; // 1 = Layer III
  if (version === 1 || layer !== 1) return undefined;
  const sampleRate = MP3_RATES[version]?.[(b2 >> 2) & 3];
  const bitrate = (version === 3 ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3)[b2 >> 4];
  if (!sampleRate || !bitrate) return undefined;
  const samplesPerFrame = version === 3 ? 1152 : 576;
  const mono = b3 >> 6 === 3;
  const sideInfo = version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const xing = offset + 4 + sideInfo;
  const xingTag = tag(bytes, xing);
  if ((xingTag === 'Xing' || xingTag === 'Info') && xing + 12 <= bytes.length) {
    const flags = v.getUint32(xing + 4);
    if (flags & 1) {
      const frames = v.getUint32(xing + 8);
      if (frames > 0) return (frames * samplesPerFrame) / sampleRate;
    }
  }
  const vbri = offset + 4 + 32;
  if (tag(bytes, vbri) === 'VBRI' && vbri + 18 <= bytes.length) {
    const frames = v.getUint32(vbri + 14);
    if (frames > 0) return (frames * samplesPerFrame) / sampleRate;
  }
  let audioBytes = bytes.length - offset;
  if (bytes.length >= 128 && tag(bytes, bytes.length - 128).startsWith('TAG')) audioBytes -= 128;
  return (audioBytes * 8) / (bitrate * 1000);
}
