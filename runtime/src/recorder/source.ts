/**
 * What to record and at which size: the CV stage (rendered at the export height, so it is
 * pixel-exact at any resolution) or, for pieces that draw on their own <canvas>, the largest
 * visible canvas (scaled to the export height).
 */
import type { Kernel, StageInternal } from '../kernel';
import { evenRound, outputSize } from '../export/shared';

export interface CaptureTarget {
  /** The stage when the piece draws through it, else null (raw canvas piece). */
  readonly stage: StageInternal | null;
  /** Output size in px (even). */
  readonly width: number;
  readonly height: number;
  /** Color painted behind a transparent raw canvas (what the page shows behind it), or null. */
  readonly backdrop: string | null;
  /** The canvas to read now. Re-resolved per frame: enabling FX swaps the stage display canvas. */
  canvas(): HTMLCanvasElement | null;
}

export interface TargetOptions {
  /** Record mode: re-render the stage at exactly the output size (pixel-exact, no scaling). */
  renderAtOutput: boolean;
  /** Output height; null = the live canvas height (capped at 1080). */
  outputHeight: number | null;
}

function isTransparent(color: string): boolean {
  const c = color.replace(/\s+/g, '').toLowerCase();
  return !c || c === 'transparent' || /^rgba\(.*,0(\.0+)?\)$/.test(c);
}

function isBlack(color: string): boolean {
  const c = color.replace(/\s+/g, '').toLowerCase();
  return c === 'rgb(0,0,0)' || c === 'rgba(0,0,0,1)' || c === '#000' || c === '#000000' || c === 'black';
}

/** First opaque background color behind `el` (its own, then its ancestors'); null = black. */
function backdropOf(el: Element): string | null {
  try {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor;
      if (bg && !isTransparent(bg)) return isBlack(bg) ? null : bg;
    }
  } catch {
    // detached or exotic element: assume black
  }
  return null;
}

/** Returns null for DOM-only pieces (no canvas at all). */
export function prepareTarget(k: Kernel, opts: TargetOptions): CaptureTarget | null {
  const stage = k.currentStage;
  const canvas = (): HTMLCanvasElement | null => k.captureSource();
  const live = stage ? stage.display : canvas();
  if (!live) return null;
  const aspect = stage ? stage.aspect : live.width > 0 && live.height > 0 ? live.width / live.height : 16 / 9;
  const height = opts.outputHeight ?? Math.min(1080, evenRound(live.height || 1080));
  // Same rounding as the stage (even width from height × aspect, long side capped), so the
  // re-rendered buffer matches the encoder size and frames go in without a scaling copy.
  const size = outputSize(height, aspect);
  if (stage && opts.renderAtOutput && stage.bufferHeight !== size.height) stage.setRenderHeight(size.height);
  return {
    stage,
    width: size.width,
    height: size.height,
    backdrop: stage ? null : backdropOf(live),
    canvas,
  };
}

/**
 * Draws the current capture canvas into a fixed-size canvas (stretching within 1% aspect,
 * letterboxing otherwise). Used where a stable canvas is needed: MediaRecorder keeps recording
 * the canvas it was given, while FX can swap the stage display canvas mid-piece.
 */
export class MirrorCanvas {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly target: CaptureTarget,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = target.width;
    this.canvas.height = target.height;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    this.ctx.fillStyle = target.backdrop ?? '#000';
    this.ctx.fillRect(0, 0, target.width, target.height);
  }

  /** Copy the live picture; returns false when there is nothing to copy. */
  paint(): boolean {
    const src = this.target.canvas();
    if (!src || src === this.canvas || !src.width || !src.height) return false;
    const { ctx } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = this.target.backdrop ?? '#000';
    ctx.fillRect(0, 0, W, H);
    const sa = src.width / src.height;
    const da = W / H;
    if (Math.abs(sa / da - 1) <= 0.01) {
      ctx.drawImage(src, 0, 0, W, H);
    } else {
      const dw = sa > da ? W : H * sa;
      const dh = sa > da ? W / sa : H;
      ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    ctx.restore();
    return true;
  }

  dispose(): void {
    this.canvas.width = this.canvas.height = 0;
  }
}

export const DOM_ONLY_MESSAGE =
  'Nothing to record: this piece does not draw on a canvas (DOM-only). ' +
  'Draw with CV.stage() / CV.draw (or render into a <canvas>) to export it as video.';
