/** Metadata registry for sprite sheets produced by CV.sprites.make (keyed by canvas). */

export interface SheetMeta {
  kind: string;
  frameWidth: number;
  frameHeight: number;
  frames: number;
  animations: Record<string, number[]>;
  fps: Record<string, number>;
  /** Opaque bounds across all frames, in sheet pixels (aligns the art with entity bodies). */
  box: { x: number; y: number; w: number; h: number };
  /** Pixel-art: draw without smoothing. */
  pixelated: boolean;
}

/** Shape returned by CV.sprites.make (plus extras), also accepted as an entity sprite. */
export interface SheetDescriptor {
  canvas: HTMLCanvasElement;
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, number[]>;
  fps?: Record<string, number>;
  box?: { x: number; y: number; w: number; h: number };
}

export class SheetRegistry {
  private readonly metas = new WeakMap<object, SheetMeta>();
  private readonly tints = new WeakMap<object, Map<string, HTMLCanvasElement>>();

  set(canvas: HTMLCanvasElement, meta: SheetMeta): void {
    this.metas.set(canvas, meta);
  }

  get(src: unknown): SheetMeta | undefined {
    return src && typeof src === 'object' ? this.metas.get(src) : undefined;
  }

  /** Solid-color silhouette of an image (hit flashes), cached per color. */
  silhouette(img: CanvasImageSource, w: number, h: number, color: string): HTMLCanvasElement | null {
    if (!w || !h || typeof document === 'undefined') return null;
    let byColor = this.tints.get(img as object);
    if (!byColor) this.tints.set(img as object, (byColor = new Map()));
    let c = byColor.get(color);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = Math.ceil(w);
    c.height = Math.ceil(h);
    const g = c.getContext('2d');
    if (!g) return null;
    try {
      g.drawImage(img, 0, 0, w, h);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, w, h);
    } catch {
      return null;
    }
    if (byColor.size > 6) byColor.clear();
    byColor.set(color, c);
    return c;
  }
}

/** Natural size of any CanvasImageSource (0 when not ready). */
export function sourceSize(img: CanvasImageSource): { w: number; h: number } {
  const anyImg = img as unknown as Record<string, number>;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return { w: img.naturalWidth, h: img.naturalHeight };
  if (typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement) return { w: img.videoWidth, h: img.videoHeight };
  const w = Number(anyImg.width) || 0, h = Number(anyImg.height) || 0;
  return { w, h };
}

export function isDescriptor(v: unknown): v is SheetDescriptor {
  return !!v && typeof v === 'object' && 'canvas' in (v as object) && typeof (v as SheetDescriptor).frameWidth === 'number';
}
