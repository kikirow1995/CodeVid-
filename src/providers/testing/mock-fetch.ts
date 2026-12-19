/** Test helpers: a recording fetch mock and tiny media fixtures. Imported by *.test.ts only. */
import { DEFAULT_SETTINGS } from '../../app/defaults';
import type { MediaContext } from '../../services';
import type { ProviderSettings, Settings } from '../../types';
import type { FetchLike } from '../http';

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** Parsed JSON body, the FormData, the raw string, or undefined. */
  body: unknown;
  mode?: RequestMode;
}

export type Handler = (req: RecordedRequest, index: number) => Response | Promise<Response>;

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}

/** Records every call; the handler answers (it may hang: aborting the signal rejects like real fetch). */
export function mockFetch(handler: Handler): { fetch: FetchLike; calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = [];
  const fetch: FetchLike = (input, init = {}) => {
    let body: unknown = init.body ?? undefined;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        // keep the raw string
      }
    }
    const req: RecordedRequest = {
      url: String(input),
      method: (init.method ?? 'GET').toUpperCase(),
      headers: headerRecord(init.headers),
      body,
      mode: init.mode,
    };
    const index = calls.push(req) - 1;
    const signal = init.signal ?? undefined;
    return new Promise<Response>((resolve, reject) => {
      const abort = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      Promise.resolve()
        .then(() => handler(req, index))
        .then(resolve, reject);
    });
  };
  return { fetch, calls };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export function bytesResponse(bytes: Uint8Array, type: string, status = 200): Response {
  return new Response(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), {
    status,
    headers: { 'Content-Type': type, 'Content-Length': String(bytes.length) },
  });
}

/** A never-settling response, for abort/timeout tests. */
export function hang(): Promise<Response> {
  return new Promise<Response>(() => undefined);
}

/** Fresh-install settings (the shared contract default) with the given provider settings. */
export function settingsWith(providers: Partial<ProviderSettings>): Settings {
  return { ...DEFAULT_SETTINGS, providers: { keys: {}, preferred: {}, models: {}, ...providers } };
}

export function contextWith(assets: Record<string, Blob> = {}, extra: Partial<MediaContext> = {}): MediaContext {
  return { getAsset: async (name) => assets[name], ...extra };
}

// ─────────────────────────── fixtures ───────────────────────────

/** Minimal PNG: signature + IHDR (enough for sniffing and size probing). */
export function pngBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(out.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out.set([8, 6, 0, 0, 0], 24);
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const size = 8 + payload.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let offset = 8;
  for (const p of payload) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Minimal MP4: ftyp + moov(mvhd v0, trak(tkhd v0)) with the given duration and size. */
export function mp4Bytes(seconds: number, width: number, height: number): Uint8Array<ArrayBuffer> {
  const ftyp = box('ftyp', new TextEncoder().encode('isom\0\0\0\0isomiso2'));
  const mvhdBody = new Uint8Array(100);
  const mv = new DataView(mvhdBody.buffer);
  mv.setUint32(12, 1000); // timescale
  mv.setUint32(16, Math.round(seconds * 1000)); // duration
  const tkhdBody = new Uint8Array(84);
  const tk = new DataView(tkhdBody.buffer);
  tk.setUint32(76, width * 65536);
  tk.setUint32(80, height * 65536);
  const moov = box('moov', box('mvhd', mvhdBody), box('trak', box('tkhd', tkhdBody)));
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

/** CBR MP3: `frames` MPEG-1 Layer III frames at 128 kbps / 44.1 kHz behind an ID3v2 tag. */
export function mp3Bytes(frames: number): Uint8Array<ArrayBuffer> {
  const frameSize = 417;
  const id3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
  const out = new Uint8Array(id3.length + frames * frameSize);
  out.set(id3, 0);
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, 0x90, 0x00], id3.length + i * frameSize);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
