/**
 * Frame/attachment images for agents and the UI: re-encode to small JPEGs (createImageBitmap +
 * canvas) for vision input, QA screenshots and thumbnails. Degrades gracefully where canvas or
 * createImageBitmap are unavailable (tests, old browsers): small images pass through as-is,
 * anything else is skipped.
 */
import type { AgentImage } from '../services';

const PASS_THROUGH: AgentImage['mime'][] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export interface ImageOptions {
  /** Longest side in px. */
  maxSize?: number;
  quality?: number;
  /** Largest original accepted without re-encoding. */
  maxPassThroughBytes?: number;
}

export async function blobToAgentImage(blob: Blob, opts: ImageOptions = {}): Promise<AgentImage | null> {
  const encoded = await encodeJpeg(blob, opts.maxSize ?? 768, opts.quality ?? 0.78);
  const source = encoded ?? passThrough(blob, opts.maxPassThroughBytes ?? 600 * 1024);
  if (!source) return null;
  try {
    return { mime: (source.type || 'image/jpeg') as AgentImage['mime'], base64: await blobToBase64(source) };
  } catch {
    return null;
  }
}

export async function blobToDataUrl(blob: Blob, opts: ImageOptions = {}): Promise<string | null> {
  const img = await blobToAgentImage(blob, opts);
  return img ? `data:${img.mime};base64,${img.base64}` : null;
}

export function dataUrlToAgentImage(dataUrl: string): AgentImage | null {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl);
  return m ? { mime: m[1] as AgentImage['mime'], base64: m[2] } : null;
}

function passThrough(blob: Blob, maxBytes: number): Blob | null {
  return PASS_THROUGH.includes(blob.type as AgentImage['mime']) && blob.size > 0 && blob.size <= maxBytes ? blob : null;
}

interface Surface {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  toBlob(type: string, quality: number): Promise<Blob | null>;
}

function makeSurface(w: number, h: number): Surface | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d');
      if (ctx) return { ctx, toBlob: (type, quality) => c.convertToBlob({ type, quality }) };
    }
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx && typeof c.toBlob === 'function') return { ctx, toBlob: (type, quality) => new Promise((res) => c.toBlob((b) => res(b), type, quality)) };
    }
  } catch {
    /* no canvas */
  }
  return null;
}

async function decode(blob: Blob): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

/** Downscale + JPEG. null when the platform can't decode or encode. */
export async function encodeJpeg(blob: Blob, maxSize: number, quality: number): Promise<Blob | null> {
  const bmp = await decode(blob);
  if (!bmp) return null;
  try {
    const scale = Math.min(1, maxSize / Math.max(1, bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const surface = makeSurface(w, h);
    if (!surface) return null;
    surface.ctx.fillStyle = '#000';
    surface.ctx.fillRect(0, 0, w, h);
    surface.ctx.drawImage(bmp, 0, 0, w, h);
    const out = await surface.toBlob('image/jpeg', quality);
    return out && out.size > 0 ? out : null;
  } catch {
    return null;
  } finally {
    bmp.close?.();
  }
}

/**
 * Visual interest of a frame (luminance spread + colourfulness) for picking a thumbnail.
 * 0 ≈ blank. null when it can't be measured here.
 */
export async function frameInterest(blob: Blob): Promise<number | null> {
  const bmp = await decode(blob);
  if (!bmp) return null;
  try {
    const w = 48;
    const h = 27;
    const surface = makeSurface(w, h);
    if (!surface) return null;
    surface.ctx.drawImage(bmp, 0, 0, w, h);
    const data = surface.ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let sumSq = 0;
    let chroma = 0;
    const px = w * h;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += l;
      sumSq += l * l;
      chroma += Math.max(r, g, b) - Math.min(r, g, b);
    }
    const mean = sum / px;
    const sd = Math.sqrt(Math.max(0, sumSq / px - mean * mean));
    // Very dark or very bright frames read poorly as thumbnails.
    const exposure = 1 - Math.abs(mean - 120) / 160;
    return sd * 0.7 + (chroma / px) * 0.3 + Math.max(0, exposure) * 10;
  } catch {
    return null;
  } finally {
    bmp.close?.();
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x2000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  return btoa(binary);
}
