/**
 * Project assets: a Blob + blob: URL per boot asset, tolerant name lookup (exact → case-insensitive
 * → basename → basename without extension), missing names recorded once, and synchronous decoded
 * image access for per-frame drawing (decode starts on first request; the start of the piece, or
 * the stepped frame that asked, waits for it).
 */
import type { BootAsset } from '../bridge-protocol';
import type { AssetRecord, AssetRegistry } from '../kernel';
import { basename, stem } from './util';

export interface AssetHost {
  /** Delays the start of the piece, or (once it runs) the next stepped frame. */
  hold(p: Promise<unknown>, label: string): void;
  warn(key: string, msg: string): void;
  /** A decode finished: a paused preview shows it with one more frame. */
  requestRender(): void;
}

type Kind = AssetRecord['kind'];

function kindOf(mime: string, declared: unknown): Kind {
  if (declared === 'image' || declared === 'video' || declared === 'audio' || declared === 'other') return declared;
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'other';
}

/** "./a/B.png" → "a/B.png"; decodes %20 etc. */
function normalizeName(name: string): string {
  let n = name.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  try {
    n = decodeURIComponent(n);
  } catch {
    /* keep as-is */
  }
  return n;
}

interface ImageEntry {
  ready: CanvasImageSource | null;
  failed: boolean;
  promise: Promise<CanvasImageSource>;
}

export class Assets implements AssetRegistry {
  readonly missing = new Set<string>();
  private records: AssetRecord[] = [];
  private exact = new Map<string, AssetRecord>();
  private lower = new Map<string, AssetRecord>();
  private base = new Map<string, AssetRecord>();
  private stems = new Map<string, AssetRecord>();
  private byUrl = new Map<string, AssetRecord>();
  private bitmaps = new Map<AssetRecord, ImageEntry>();
  private elements = new Map<AssetRecord, Promise<HTMLImageElement>>();

  constructor(
    boot: BootAsset[] | undefined,
    private host: AssetHost,
  ) {
    for (const a of Array.isArray(boot) ? boot : []) {
      if (!a || typeof a.name !== 'string' || !(a.buffer instanceof ArrayBuffer)) continue;
      const mime = typeof a.mime === 'string' && a.mime ? a.mime : 'application/octet-stream';
      let blob: Blob;
      let url: string;
      try {
        blob = new Blob([a.buffer], { type: mime });
        url = URL.createObjectURL(blob);
      } catch {
        continue;
      }
      const rec: AssetRecord = { name: a.name, mime, kind: kindOf(mime, a.kind), size: a.buffer.byteLength, url, blob, buffer: a.buffer };
      this.records.push(rec);
      const n = normalizeName(a.name);
      const l = n.toLowerCase();
      if (!this.exact.has(a.name)) this.exact.set(a.name, rec);
      if (!this.exact.has(n)) this.exact.set(n, rec);
      if (!this.lower.has(l)) this.lower.set(l, rec);
      if (!this.base.has(basename(l))) this.base.set(basename(l), rec);
      if (!this.stems.has(stem(l))) this.stems.set(stem(l), rec);
      this.byUrl.set(url, rec);
    }
  }

  /** Lookup without recording misses. */
  find(name: string): AssetRecord | undefined {
    if (typeof name !== 'string' || !name) return undefined;
    const hit = this.exact.get(name) ?? this.byUrl.get(name);
    if (hit) return hit;
    const n = normalizeName(name);
    const l = n.toLowerCase();
    return this.exact.get(n) ?? this.lower.get(l) ?? this.base.get(basename(l)) ?? this.stems.get(stem(l));
  }

  get(name: string): AssetRecord | undefined {
    const rec = this.find(name);
    if (!rec) this.noteMissing(name);
    return rec;
  }

  has(name: string): boolean {
    return !!this.find(name);
  }

  list(): AssetRecord[] {
    return this.records.slice();
  }

  /** Human-readable list for error messages. */
  available(): string {
    if (!this.records.length) return 'this project has no assets';
    const names = this.records.slice(0, 12).map((r) => r.name);
    return `available: ${names.join(', ')}${this.records.length > 12 ? ', …' : ''}`;
  }

  noteMissing(name: unknown): void {
    const key = String(name);
    if (this.missing.has(key)) return;
    this.missing.add(key);
    this.host.warn(`asset-missing:${key}`, `CodeVid: no project asset named "${key}" (${this.available()})`);
  }

  imageSync(name: string): CanvasImageSource | undefined {
    const rec = this.get(name);
    if (!rec) return undefined;
    if (rec.kind !== 'image' && !rec.mime.startsWith('image/')) {
      this.host.warn(`asset-not-image:${rec.name}`, `CodeVid: asset "${rec.name}" is ${rec.kind}, not an image`);
      return undefined;
    }
    let e = this.bitmaps.get(rec);
    if (!e) e = this.startDecode(rec);
    return e.ready ?? undefined;
  }

  /** Decoded drawable (ImageBitmap when possible, else a decoded <img>). */
  decoded(rec: AssetRecord): Promise<CanvasImageSource> {
    return (this.bitmaps.get(rec) ?? this.startDecode(rec)).promise;
  }

  /** Decoded HTMLImageElement (CV.load.image). */
  imageElement(rec: AssetRecord): Promise<HTMLImageElement> {
    let p = this.elements.get(rec);
    if (!p) {
      p = loadImageUrl(rec.url, rec.name);
      this.elements.set(rec, p);
      p.catch(() => this.elements.delete(rec));
      this.host.hold(p, `image ${rec.name}`);
    }
    return p;
  }

  private startDecode(rec: AssetRecord): ImageEntry {
    const entry: ImageEntry = { ready: null, failed: false, promise: Promise.resolve(null as unknown as CanvasImageSource) };
    entry.promise = (async (): Promise<CanvasImageSource> => {
      if (typeof createImageBitmap === 'function' && !rec.mime.includes('svg')) {
        try {
          return await createImageBitmap(rec.blob);
        } catch {
          /* fall back to <img> */
        }
      }
      return this.imageElement(rec);
    })();
    entry.promise.then(
      (img) => {
        entry.ready = img;
        this.host.requestRender();
      },
      () => {
        entry.failed = true;
        this.host.warn(`asset-decode:${rec.name}`, `CodeVid: could not decode image "${rec.name}" (${rec.mime})`);
      },
    );
    this.bitmaps.set(rec, entry);
    this.host.hold(entry.promise, `image ${rec.name}`);
    return entry;
  }
}

/** Load + decode an image URL (blob:, data:, or a CDN URL allowed by the preview CSP). */
export function loadImageUrl(url: string, label: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let settled = false;
    const ok = () => {
      if (settled) return;
      settled = true;
      resolve(img);
    };
    img.onload = () => {
      if (typeof img.decode === 'function') img.decode().then(ok, ok);
      else ok();
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      reject(new Error(`CV.load.image: could not load image "${label}"`));
    };
    img.src = url;
  });
}
