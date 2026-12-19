import type { Bytes } from './bytes';

export interface PcmFormat {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

/** Wraps raw little-endian PCM (e.g. Gemini's audio/L16 at 24 kHz) in a 44-byte RIFF/WAVE header. */
export function pcmToWav(pcm: Uint8Array, format: Partial<PcmFormat> = {}): Bytes {
  const sampleRate = format.sampleRate ?? 24000;
  const channels = format.channels ?? 1;
  const bitsPerSample = format.bitsPerSample ?? 16;
  const blockAlign = channels * (bitsPerSample / 8);
  // Drop a trailing partial frame so players don't choke on it.
  const dataLength = pcm.length - (pcm.length % blockAlign);
  const out = new Uint8Array(44 + dataLength);
  const view = new DataView(out.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true); // byte rate
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataLength, true);
  out.set(pcm.subarray(0, dataLength), 44);
  return out;
}

export interface WavInfo extends PcmFormat {
  dataBytes: number;
  duration: number;
}

/** Reads the fmt/data chunks of a WAV file (any chunk order, odd-size padding respected). */
export function parseWav(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o] ?? 0, bytes[o + 1] ?? 0, bytes[o + 2] ?? 0, bytes[o + 3] ?? 0);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let offset = 12;
  let format: PcmFormat | null = null;
  let byteRate = 0;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    let size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      format = {
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
      byteRate = view.getUint32(body + 8, true);
    } else if (id === 'data' && format) {
      // Streaming encoders write 0 or 0xFFFFFFFF when the length was unknown.
      if (size === 0 || size === 0xffffffff || body + size > bytes.length) size = bytes.length - body;
      const rate = byteRate || format.sampleRate * format.channels * (format.bitsPerSample / 8);
      return { ...format, dataBytes: size, duration: rate > 0 ? size / rate : 0 };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/** Sample rate and channels from a PCM mime such as "audio/L16;codec=pcm;rate=24000". */
export function parsePcmMime(mime: string | undefined): Partial<PcmFormat> | null {
  if (!mime) return null;
  const lower = mime.toLowerCase();
  const base = lower.split(';')[0]?.trim() ?? '';
  if (!/^audio\/(l16|pcm|x-pcm|raw|s16le|lpcm)$/.test(base) && !/codec=pcm/.test(lower)) return null;
  const param = (name: string) => {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*"?(\\d+)`).exec(lower);
    return m ? Number(m[1]) : undefined;
  };
  return { sampleRate: param('rate'), channels: param('channels'), bitsPerSample: 16 };
}
