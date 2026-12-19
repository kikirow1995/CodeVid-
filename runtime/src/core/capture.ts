/**
 * Frame capture: the stage display canvas, else the largest visible canvas that covers a real part
 * of the viewport, else a DOM snapshot. Pixels are copied synchronously right after a render (WebGL
 * canvases without preserveDrawingBuffer are only readable in that task), then encoded async.
 */
import type { CapturedFrame } from '../bridge-protocol';
import { placeholder, snapshotDom } from './dom-capture';
import { even, isNum } from './util';

export interface CaptureOptions {
  height?: number;
  format?: string;
  quality?: number;
}

export interface CaptureResult {
  frame: CapturedFrame;
  /** Set when the frame is a fallback (DOM snapshot issue, tainted canvas…). */
  error?: string;
  blank?: boolean;
}

export interface CaptureHost {
  stageDisplay(): HTMLCanvasElement | null;
  /** Canvases that belong to the stage (excluded from "largest canvas"). */
  isStageCanvas(c: HTMLCanvasElement): boolean;
  time(): number;
}

/** A canvas must cover this share of the viewport to count as "the piece". */
const MIN_COVERAGE = 0.2;

export function findCaptureSource(host: CaptureHost): HTMLCanvasElement | null {
  const stage = host.stageDisplay();
  if (stage) return stage;
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  let best: HTMLCanvasElement | null = null;
  let bestArea = 0;
  for (const c of Array.from(document.getElementsByTagName('canvas'))) {
    if (!c.width || !c.height || host.isStageCanvas(c)) continue;
    const r = c.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const area = w * h;
    if (area <= bestArea) continue;
    const st = getComputedStyle(c);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    best = c;
    bestArea = area;
  }
  return best && bestArea >= vw * vh * MIN_COVERAGE ? best : null;
}

export function encodeCanvas(canvas: HTMLCanvasElement, format: string, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the frame could not be encoded'))), format, quality);
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Flat-color check on a ~160×90 area-averaged downscale (each channel within ±6 of the first
 * pixel). The sample is fine enough that sparse content (small sprites, dots, thin text) is not
 * averaged away — a 16×9 sample reported frames with a few small circles as blank.
 */
export function isBlank(canvas: HTMLCanvasElement): boolean {
  try {
    const w = Math.min(160, Math.max(2, canvas.width));
    const h = Math.max(2, Math.round((w * canvas.height) / Math.max(1, canvas.width)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const r = d[0];
    const g = d[1];
    const b = d[2];
    const a = d[3];
    for (let i = 4; i < d.length; i += 4) {
      if (Math.abs(d[i] - r) > 6 || Math.abs(d[i + 1] - g) > 6 || Math.abs(d[i + 2] - b) > 6 || Math.abs(d[i + 3] - a) > 6) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Copy the current frame of `src` at `height` px (aspect kept). Synchronous for canvases; the DOM
 * fallback is async. Returns the copy plus any fallback note.
 */
export function grabFrame(src: HTMLCanvasElement | null, height: number | undefined): HTMLCanvasElement | Promise<{ canvas: HTMLCanvasElement; error?: string }> {
  if (src && src.width > 0 && src.height > 0) {
    const h = even(isNum(height) && height > 0 ? Math.min(height, 4320) : Math.min(src.height, 1080));
    const w = even((h * src.width) / src.height);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return c;
  }
  const vw = window.innerWidth || 640;
  const vh = window.innerHeight || 360;
  const h = even(isNum(height) && height > 0 ? Math.min(height, 2160) : Math.min(vh, 720));
  const w = even((h * vw) / vh);
  return snapshotDom(w, h);
}

/** Encode a grabbed frame; tainted canvases become a placeholder plus an error string. */
export async function finishCapture(
  grabbed: HTMLCanvasElement | { canvas: HTMLCanvasElement; error?: string },
  t: number,
  opts: CaptureOptions,
  checkBlank: boolean,
): Promise<CaptureResult> {
  let canvas = grabbed instanceof HTMLCanvasElement ? grabbed : grabbed.canvas;
  let error = grabbed instanceof HTMLCanvasElement ? undefined : grabbed.error;
  const format = typeof opts.format === 'string' && opts.format.startsWith('image/') ? opts.format : 'image/jpeg';
  const quality = isNum(opts.quality) ? Math.min(1, Math.max(0.1, opts.quality)) : 0.85;
  let blank: boolean | undefined;
  if (checkBlank) blank = isBlank(canvas);
  let blob: Blob;
  try {
    blob = await encodeCanvas(canvas, format, quality);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    error = /secur|taint|insecure/i.test(msg) ? `the canvas is tainted by cross-origin content (${msg})` : msg;
    canvas = placeholder(canvas.width, canvas.height, 'cross-origin content blocks capture');
    blob = await encodeCanvas(canvas, format, quality);
    blank = false;
  }
  return { frame: { t, blob, width: canvas.width, height: canvas.height }, error, blank };
}
