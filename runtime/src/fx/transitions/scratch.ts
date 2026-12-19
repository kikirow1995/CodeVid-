/** Reusable offscreen 2D canvases for transition painting (resized on demand, never per frame). */

export interface Buf {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

export class Scratch {
  private readonly bufs: (Buf | null)[] = [];

  /** Buffer `slot` sized exactly w×h (contents undefined — callers overwrite with 'copy'). */
  get(slot: number, w: number, h: number): Buf | null {
    let b = this.bufs[slot];
    if (!b) {
      if (typeof document === 'undefined') return null;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      b = { canvas, ctx };
      this.bufs[slot] = b;
    }
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (b.canvas.width !== w || b.canvas.height !== h) {
      b.canvas.width = w;
      b.canvas.height = h;
    }
    b.ctx.setTransform(1, 0, 0, 1, 0, 0);
    b.ctx.globalAlpha = 1;
    b.ctx.globalCompositeOperation = 'source-over';
    b.ctx.imageSmoothingEnabled = true;
    return b;
  }
}

export interface Size {
  w: number;
  h: number;
}

function setIf(out: Size, a: unknown, b: unknown): boolean {
  if (typeof a !== 'number' || typeof b !== 'number' || !(a > 0) || !(b > 0)) return false;
  out.w = a;
  out.h = b;
  return true;
}

/** Intrinsic size of any CanvasImageSource, written into `out` (falls back to fw×fh; allocation-free). */
export function sourceSize(img: CanvasImageSource, fw: number, fh: number, out: Size): Size {
  const any = img as unknown as Record<string, unknown>;
  if (
    setIf(out, any.videoWidth, any.videoHeight) ||
    setIf(out, any.naturalWidth, any.naturalHeight) ||
    setIf(out, any.displayWidth, any.displayHeight) ||
    setIf(out, any.width, any.height)
  )
    return out;
  out.w = fw;
  out.h = fh;
  return out;
}
