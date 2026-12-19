/**
 * Synchronous audio duration from file bytes (WAV, MP3, OGG Vorbis/Opus, FLAC, MP4/M4A, AAC
 * ADTS, WebM/Matroska). Voice-line timing needs exact lengths before playback starts, and the
 * asset bytes are already in memory at boot, so reading the container header avoids waiting
 * for a full decode. Returns undefined when the format is unknown or the header is incomplete.
 */

export function audioDuration(buf: ArrayBuffer | undefined | null): number | undefined {
  if (!buf || buf.byteLength < 12) return undefined;
  const b = new Uint8Array(buf);
  try {
    let d: number | undefined;
    if (tag(b, 0, 'RIFF') && tag(b, 8, 'WAVE')) d = wav(b);
    else if (tag(b, 0, 'OggS')) d = ogg(b);
    else if (tag(b, 0, 'fLaC')) d = flac(b);
    else if (tag(b, 4, 'ftyp')) d = mp4(b);
    else if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) d = webm(b);
    else if (tag(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) d = (b[1] & 0xf6) === 0xf0 ? adts(b) ?? mp3(b) : mp3(b);
    return d !== undefined && Number.isFinite(d) && d > 0 && d < 24 * 3600 ? d : undefined;
  } catch {
    return undefined;
  }
}

function tag(b: Uint8Array, at: number, s: string): boolean {
  if (at + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}
function u16le(b: Uint8Array, i: number): number {
  return b[i] | (b[i + 1] << 8);
}
function u32le(b: Uint8Array, i: number): number {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}
function u32be(b: Uint8Array, i: number): number {
  return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

function wav(b: Uint8Array): number | undefined {
  let i = 12;
  let byteRate = 0;
  while (i + 8 <= b.length) {
    const size = u32le(b, i + 4);
    if (tag(b, i, 'fmt ')) byteRate = u32le(b, i + 16);
    else if (tag(b, i, 'data')) {
      if (!byteRate) return undefined;
      const avail = b.length - (i + 8);
      const bytes = size === 0xffffffff || size > avail ? avail : size;
      return bytes / byteRate;
    }
    i += 8 + size + (size & 1);
  }
  return undefined;
}

const MP3_BITRATES: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function mp3(b: Uint8Array): number | undefined {
  let i = 0;
  if (tag(b, 0, 'ID3') && b.length > 10) {
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    i = 10 + size + (b[5] & 0x10 ? 10 : 0);
  }
  // Find the first valid frame header.
  const limit = Math.min(b.length - 4, i + 64 * 1024);
  for (; i < limit; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (b[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (b[i + 1] >> 1) & 3; // 3 = I, 2 = II, 1 = III
    const brIdx = b[i + 2] >> 4;
    const srIdx = (b[i + 2] >> 2) & 3;
    if (ver === 1 || layer === 0 || brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const L = 4 - layer; // 1, 2, 3
    const v1 = ver === 3;
    const table = v1 ? MP3_BITRATES[`1-${L}`] : MP3_BITRATES[L === 1 ? '2-1' : '2-2'];
    const kbps = table[brIdx];
    const rate = MP3_RATES[ver][srIdx];
    const spf = L === 1 ? 384 : L === 2 ? 1152 : v1 ? 1152 : 576;
    const mono = b[i + 3] >> 6 === 3;
    // Xing / Info (VBR) header inside the first frame.
    const side = v1 ? (mono ? 17 : 32) : mono ? 9 : 17;
    const x = i + 4 + side;
    if (tag(b, x, 'Xing') || tag(b, x, 'Info')) {
      const flags = u32be(b, x + 4);
      if (flags & 1) {
        const frames = u32be(b, x + 8);
        if (frames > 0) return (frames * spf) / rate;
      }
    }
    if (tag(b, i + 36, 'VBRI')) {
      const frames = u32be(b, i + 36 + 14);
      if (frames > 0) return (frames * spf) / rate;
    }
    let end = b.length;
    if (end >= 128 && tag(b, end - 128, 'TAG')) end -= 128;
    return ((end - i) * 8) / (kbps * 1000);
  }
  return undefined;
}

function ogg(b: Uint8Array): number | undefined {
  // Identification header in the first page.
  const segs = b[26];
  const p = 27 + segs;
  let rate = 0;
  let preSkip = 0;
  if (b[p] === 1 && tag(b, p + 1, 'vorbis')) rate = u32le(b, p + 12);
  else if (tag(b, p, 'OpusHead')) {
    rate = 48000;
    preSkip = u16le(b, p + 10);
  } else if (tag(b, p, '\x7fFLAC')) {
    // Ogg FLAC: STREAMINFO follows the mapping header.
    const si = p + 13 + 4;
    rate = (b[si + 10] << 12) | (b[si + 11] << 4) | (b[si + 12] >> 4);
  }
  if (!rate) return undefined;
  // Last page's granule position.
  for (let i = b.length - 27; i >= 0; i--) {
    if (b[i] !== 0x4f || !tag(b, i, 'OggS')) continue;
    const lo = u32le(b, i + 6);
    const hi = u32le(b, i + 10);
    if (lo === 0xffffffff && hi === 0xffffffff) continue;
    const granule = hi * 4294967296 + lo;
    return (granule - preSkip) / rate;
  }
  return undefined;
}

function flac(b: Uint8Array): number | undefined {
  // First metadata block must be STREAMINFO (type 0).
  if ((b[4] & 0x7f) !== 0) return undefined;
  const s = 8;
  const rate = (b[s + 10] << 12) | (b[s + 11] << 4) | (b[s + 12] >> 4);
  const total = (b[s + 13] & 0x0f) * 4294967296 + u32be(b, s + 14);
  return rate && total ? total / rate : undefined;
}

function mp4(b: Uint8Array): number | undefined {
  const box = (start: number, end: number, type: string): [number, number] | null => {
    let i = start;
    while (i + 8 <= end) {
      let size = u32be(b, i);
      let head = 8;
      if (size === 1) {
        size = u32be(b, i + 8) * 4294967296 + u32be(b, i + 12);
        head = 16;
      } else if (size === 0) size = end - i;
      if (size < head) return null;
      if (tag(b, i + 4, type)) return [i + head, Math.min(end, i + size)];
      i += size;
    }
    return null;
  };
  const moov = box(0, b.length, 'moov');
  if (!moov) return undefined;
  const mvhd = box(moov[0], moov[1], 'mvhd');
  if (!mvhd) return undefined;
  const v = b[mvhd[0]];
  if (v === 1) {
    const scale = u32be(b, mvhd[0] + 20);
    const dur = u32be(b, mvhd[0] + 24) * 4294967296 + u32be(b, mvhd[0] + 28);
    return scale ? dur / scale : undefined;
  }
  const scale = u32be(b, mvhd[0] + 12);
  const dur = u32be(b, mvhd[0] + 16);
  return scale ? dur / scale : undefined;
}

function adts(b: Uint8Array): number | undefined {
  const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  let i = 0;
  let frames = 0;
  let rate = 0;
  while (i + 7 <= b.length) {
    if (b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) break;
    rate = RATES[(b[i + 2] >> 2) & 0x0f] || rate;
    const len = ((b[i + 3] & 0x03) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
    if (len < 7) break;
    frames += (b[i + 6] & 0x03) + 1;
    i += len;
  }
  return rate && frames ? (frames * 1024) / rate : undefined;
}

/** EBML variable-length integer: [value, length]; value -1 = unknown size. */
function vint(b: Uint8Array, i: number, keepMarker: boolean): [number, number] {
  const first = b[i];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    len++;
    mask >>= 1;
  }
  if (len > 8 || i + len > b.length) return [-1, 1];
  let v = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let k = 1; k < len; k++) {
    v = v * 256 + b[i + k];
    if (b[i + k] !== 0xff) allOnes = false;
  }
  return [!keepMarker && allOnes ? -1 : v, len];
}

function webm(b: Uint8Array): number | undefined {
  const SEGMENT = 0x18538067;
  const INFO = 0x1549a966;
  const SCALE = 0x2ad7b1;
  const DURATION = 0x4489;
  let i = 0;
  let end = b.length;
  let scale = 1e6;
  let duration: number | undefined;
  let inInfo = false;
  let infoEnd = 0;
  while (i < end) {
    const [id, idLen] = vint(b, i, true);
    const [size, sizeLen] = vint(b, i + idLen, false);
    const body = i + idLen + sizeLen;
    if (id < 0) return undefined;
    if (id === SEGMENT) {
      i = body; // descend
      if (size >= 0) end = Math.min(b.length, body + size);
      continue;
    }
    if (id === INFO) {
      inInfo = true;
      infoEnd = size >= 0 ? body + size : end;
      i = body;
      continue;
    }
    if (inInfo && id === SCALE) {
      let v = 0;
      for (let k = 0; k < size; k++) v = v * 256 + b[body + k];
      if (v > 0) scale = v;
    } else if (inInfo && id === DURATION) {
      const dv = new DataView(b.buffer, b.byteOffset + body, size);
      duration = size === 4 ? dv.getFloat32(0) : size === 8 ? dv.getFloat64(0) : undefined;
    }
    if (size < 0) return undefined;
    i = body + size;
    if (inInfo && i >= infoEnd) break;
  }
  return duration !== undefined ? (duration * scale) / 1e9 : undefined;
}
