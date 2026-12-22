import type { Gfx } from '../context';

/**
 * Image source resolution for CV.draw.image and sprites: project asset names (decoded lazily
 * through k.assets.imageSync — callers skip the frame until ready), data:/blob:/https: URLs
 * (CORS-clean so the canvas stays exportable), or any CanvasImageSource.
 */

const URL_RE = /^(data:|blob:|https?:\/\/)/i;

export class ImageResolver {
  private readonly urls = new Map<string, HTMLImageElement | 'loading' | 'error'>();

  constructor(private readonly gfx: Gfx) {}

  /** Decoded, drawable source or undefined (not ready / missing). */
  resolve(src: unknown): CanvasImageSource | undefined {
    if (src == null) return undefined;
    if (typeof src === 'string') return this.fromString(src);
    if (typeof src !== 'object') return undefined;
    return isReady(src as CanvasImageSource) ? (src as CanvasImageSource) : undefined;
  }

  private fromString(name: string): CanvasImageSource | undefined {
    const assets = this.gfx.k.assets;
    if (assets.has(name)) return assets.imageSync(name);
    if (URL_RE.test(name)) return this.fromUrl(name);
    // the asset registry records (and reports, once) unknown names for the host
    assets.imageSync(name);
    return undefined;
  }

  private fromUrl(url: string): CanvasImageSource | undefined {
    const hit = this.urls.get(url);
    if (hit && typeof hit === 'object') return hit;
    if (hit) return undefined;
    this.urls.set(url, 'loading');
    let img: HTMLImageElement;
    try {
      img = new Image();
    } catch {
      this.urls.set(url, 'error');
      return undefined;
    }
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous';
    const p = new Promise<void>((resolve) => {
      img.onload = () => {
        this.urls.set(url, img);
        this.gfx.k.requestRender();
        resolve();
      };
      img.onerror = () => {
        this.urls.set(url, 'error');
        this.gfx.warn('imgurl:' + url.slice(0, 80), `image URL failed to load (offline, blocked or no CORS): ${url.slice(0, 80)}`);
        resolve();
      };
    });
    img.src = url;
    this.gfx.track(p, 'image');
    return undefined;
  }
}

function isReady(src: CanvasImageSource): boolean {
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return src.complete && src.naturalWidth > 0;
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return src.readyState >= 2 && src.videoWidth > 0;
  if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) return src.width > 0 && src.height > 0;
  const s = src as { width?: unknown; height?: unknown };
  return typeof s.width === 'number' ? s.width > 0 : true;
}

/** Intrinsic size of a drawable source. */
export function naturalSize(src: CanvasImageSource): { w: number; h: number } {
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
  const s = src as { width?: unknown; height?: unknown };
  const w = typeof s.width === 'number' ? s.width : (s.width as { baseVal?: { value: number } })?.baseVal?.value ?? 0;
  const h = typeof s.height === 'number' ? s.height : (s.height as { baseVal?: { value: number } })?.baseVal?.value ?? 0;
  return { w, h };
}

/** drawImage into the box (x,y,w,h) with object-fit semantics. */
export function drawFitted(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  iw: number,
  ih: number,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: 'cover' | 'contain' | 'fill',
): void {
  if (!(iw > 0 && ih > 0 && w > 0 && h > 0)) return;
  if (fit === 'cover') {
    const s = Math.max(w / iw, h / ih);
    const sw = w / s;
    const sh = h / s;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
  } else if (fit === 'contain') {
    const s = Math.min(w / iw, h / ih);
    const dw = iw * s;
    const dh = ih * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    ctx.drawImage(img, x, y, w, h);
  }
}
