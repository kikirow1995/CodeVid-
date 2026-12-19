/** Byte, base64 and mime helpers shared by the provider clients. */

export type Bytes = Uint8Array<ArrayBuffer>;

export function base64ToBytes(input: string): Bytes {
  const clean = input.replace(/^data:[^,]*,/, '').replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean.length % 4 === 0 ? clean : clean + '='.repeat(4 - (clean.length % 4));
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function blobToBytes(blob: Blob): Promise<Bytes> {
  return new Uint8Array(await blob.arrayBuffer());
}

export function bytesToBlob(bytes: Bytes, mime: string): Blob {
  return new Blob([bytes], { type: mime });
}

export function toDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function parseDataUrl(url: string): { mime: string; bytes: Bytes } | null {
  const match = /^data:([^,]*?),(.*)$/s.exec(url);
  if (!match) return null;
  const meta = match[1] ?? '';
  const payload = match[2] ?? '';
  const isBase64 = /;base64$/i.test(meta);
  const mime = meta.replace(/;base64$/i, '').split(';')[0] || 'application/octet-stream';
  if (isBase64) return { mime, bytes: base64ToBytes(payload) };
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(payload)) as Bytes };
}

/** Canonical mime without parameters; maps the aliases providers use. */
export function normalizeMime(mime: string | null | undefined): string | undefined {
  if (!mime) return undefined;
  const base = mime.split(';')[0]?.trim().toLowerCase();
  if (!base) return undefined;
  const aliases: Record<string, string> = {
    'audio/mp3': 'audio/mpeg',
    'audio/mpeg3': 'audio/mpeg',
    'audio/x-mp3': 'audio/mpeg',
    'audio/x-wav': 'audio/wav',
    'audio/wave': 'audio/wav',
    'audio/vnd.wave': 'audio/wav',
    'audio/x-m4a': 'audio/mp4',
    'audio/m4a': 'audio/mp4',
    'audio/x-flac': 'audio/flac',
    'audio/ogg_opus': 'audio/ogg',
    'audio/opus': 'audio/ogg',
    'image/jpg': 'image/jpeg',
    'image/pjpeg': 'image/jpeg',
    'video/x-m4v': 'video/mp4',
  };
  return aliases[base] ?? base;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = offset; i < offset + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

/** Detects the real format from magic bytes (providers sometimes send application/octet-stream). */
export function sniffMime(bytes: Uint8Array): string | undefined {
  if (bytes.length < 4) return undefined;
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0x89 && ascii(bytes, 1, 3) === 'PNG') return 'image/png';
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF') {
    const kind = ascii(bytes, 8, 4);
    if (kind === 'WEBP') return 'image/webp';
    if (kind === 'WAVE') return 'audio/wav';
  }
  if (ascii(bytes, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (/^(M4A |M4B |F4A )/.test(brand)) return 'audio/mp4';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  if (b(0) === 0x1a && b(1) === 0x45 && b(2) === 0xdf && b(3) === 0xa3) return 'video/webm';
  if (ascii(bytes, 0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(bytes, 0, 4) === 'fLaC') return 'audio/flac';
  if (ascii(bytes, 0, 3) === 'ID3') return 'audio/mpeg';
  // Frame syncs are only 11–12 bits, which raw PCM can mimic (sample -1 is FF FF): check the header fields too.
  if (b(0) === 0xff && (b(1) & 0xf6) === 0xf0 && ((b(2) >> 2) & 0x0f) < 13) return 'audio/aac';
  if (b(0) === 0xff && (b(1) & 0xe0) === 0xe0) {
    const version = (b(1) >> 3) & 3;
    const layer = (b(1) >> 1) & 3;
    const bitrate = b(2) >> 4;
    const sampleRate = (b(2) >> 2) & 3;
    if (version !== 1 && layer !== 0 && bitrate !== 0 && bitrate !== 15 && sampleRate !== 3) return 'audio/mpeg';
  }
  const head = ascii(bytes, 0, 256).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return undefined;
}

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/aac': '.aac',
  'audio/mp4': '.m4a',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

export function extensionForMime(mime: string): string | undefined {
  return EXTENSIONS[normalizeMime(mime) ?? ''];
}

const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|svg|mp3|wav|wave|ogg|oga|opus|flac|aac|m4a|mp4|m4v|webm|mov|bin)$/i;

/** Gives an asset name the extension that matches its real format ("shot.png" + video/mp4 → "shot.mp4"). */
export function fixExtension(name: string, mime: string): string {
  const ext = extensionForMime(mime);
  const trimmed = name.trim() || 'media';
  if (!ext) return trimmed;
  const current = /\.[A-Za-z0-9]{1,5}$/.exec(trimmed)?.[0];
  if (current && extensionForMime(mimeForExtension(current) ?? '') === ext) return trimmed;
  const base = MEDIA_EXT_RE.test(trimmed) ? trimmed.replace(MEDIA_EXT_RE, '') : trimmed;
  return `${base || 'media'}${ext}`;
}

function mimeForExtension(ext: string): string | undefined {
  const lower = ext.toLowerCase();
  if (lower === '.jpeg') return 'image/jpeg';
  for (const [mime, e] of Object.entries(EXTENSIONS)) if (e === lower) return mime;
  return undefined;
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
