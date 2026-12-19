/**
 * File type sniffing (magic bytes beat missing/odd browser MIME types) and media metadata
 * (dimensions, duration) read through the browser's own decoders, bounded by a timeout.
 */
import type { AssetKind } from '../types';
import { mimeFromName } from './paths';

const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/unknown']);

const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

/** MIME type from the first bytes of a file, when recognisable. */
export function sniffBytes(b: Uint8Array): string | undefined {
  if (b.length < 4) return undefined;
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(b, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(b, 0, 4) === 'RIFF' && b.length >= 12) {
    const form = ascii(b, 8, 12);
    if (form === 'WEBP') return 'image/webp';
    if (form === 'WAVE') return 'audio/wav';
    if (form === 'AVI ') return 'video/x-msvideo';
  }
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (/^(heic|heix|mif1|msf1)$/.test(brand)) return 'image/heic';
    return 'video/mp4';
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (ascii(b, 0, 3) === 'ID3') return 'audio/mpeg';
  if (ascii(b, 0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(b, 0, 4) === 'fLaC') return 'audio/flac';
  if (ascii(b, 0, 4) === 'glTF') return 'model/gltf-binary';
  if (ascii(b, 0, 4) === 'wOF2') return 'font/woff2';
  if (ascii(b, 0, 4) === 'wOFF') return 'font/woff';
  if (ascii(b, 0, 4) === 'OTTO') return 'font/otf';
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  const head = ascii(b, 0, Math.min(b.length, 256)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return undefined;
}

async function readHead(blob: Blob, n: number): Promise<Uint8Array> {
  const part = blob.slice(0, n);
  if (typeof part.arrayBuffer === 'function') return new Uint8Array(await part.arrayBuffer());
  return new Uint8Array(await new Response(part).arrayBuffer());
}

/** Best MIME type for an uploaded file: a specific browser type, else magic bytes, else the extension. */
export async function detectMime(blob: Blob, name: string): Promise<string> {
  const declared = (blob.type || '').toLowerCase();
  if (!GENERIC.has(declared)) return declared;
  try {
    const sniffed = sniffBytes(await readHead(blob, 512));
    if (sniffed) return sniffed;
  } catch {
    // Unreadable head: fall back to the name.
  }
  return mimeFromName(name) ?? 'application/octet-stream';
}

export interface MediaInfo {
  width?: number;
  height?: number;
  duration?: number;
}

const finite = (n: number) => (Number.isFinite(n) && n > 0 ? n : undefined);

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

async function imageInfo(blob: Blob): Promise<MediaInfo> {
  if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
    try {
      const bitmap = await createImageBitmap(blob);
      const info = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      return info;
    } catch {
      // Fall back to an <img> (SVG, formats createImageBitmap rejects).
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<MediaInfo>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: finite(img.naturalWidth), height: finite(img.naturalHeight) });
      img.onerror = () => resolve({});
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function avInfo(blob: Blob, kind: 'video' | 'audio'): Promise<MediaInfo> {
  const url = URL.createObjectURL(blob);
  const el = document.createElement(kind);
  try {
    return await new Promise<MediaInfo>((resolve) => {
      el.preload = 'metadata';
      el.muted = true;
      if (el instanceof HTMLVideoElement) el.playsInline = true;
      el.onloadedmetadata = () => {
        const info: MediaInfo = { duration: finite(el.duration) };
        if (el instanceof HTMLVideoElement) {
          info.width = finite(el.videoWidth);
          info.height = finite(el.videoHeight);
        }
        resolve(info);
      };
      el.onerror = () => resolve({});
      el.src = url;
    });
  } finally {
    el.removeAttribute('src');
    try {
      el.load();
    } catch {
      // detached element
    }
    URL.revokeObjectURL(url);
  }
}

/** Width/height/duration where the browser can decode the file; {} otherwise (never throws). */
export async function readMediaInfo(blob: Blob, kind: AssetKind, timeoutMs = 4000): Promise<MediaInfo> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return {};
  try {
    if (kind === 'image') return await withTimeout(imageInfo(blob), timeoutMs, {});
    if (kind === 'video' || kind === 'audio') return await withTimeout(avInfo(blob, kind), timeoutMs, {});
  } catch {
    // Metadata is optional.
  }
  return {};
}
