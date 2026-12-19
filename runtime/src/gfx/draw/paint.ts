import type { ShapeStyle } from '../../api';
import { matrixScale, num } from '../util/num';

/**
 * Paints the current path (or a Path2D) with a ShapeStyle. Shadows and glows are specified in
 * design units: canvas shadows ignore the transform, so they are scaled by the current matrix.
 * Callers wrap this in save()/restore(); paint() itself only sets state it then uses.
 */

const FALLBACK_FILL = '#ffffff';

export type PaintKind = 'closed' | 'open';

/** Whether a style asks for a fill / a stroke (with defaults for style-less calls). */
export function wantsFill(style: ShapeStyle | undefined, kind: PaintKind): boolean {
  if (!style) return kind === 'closed';
  if (style.fill != null) return true;
  return kind === 'closed' && style.stroke == null;
}

export function wantsStroke(style: ShapeStyle | undefined, kind: PaintKind): boolean {
  if (!style) return kind === 'open';
  if (style.stroke != null) return true;
  return kind === 'open' && style.fill == null;
}

/** Current transform scale (design units → device px), for shadow sizes. */
export function ctxScale(ctx: CanvasRenderingContext2D): number {
  try {
    return matrixScale(ctx.getTransform());
  } catch {
    return 1;
  }
}

function setFill(ctx: CanvasRenderingContext2D, v: unknown): void {
  ctx.fillStyle = FALLBACK_FILL;
  if (v != null) ctx.fillStyle = v as string;
}

function setStroke(ctx: CanvasRenderingContext2D, v: unknown): void {
  ctx.strokeStyle = FALLBACK_FILL;
  if (v != null) ctx.strokeStyle = v as string;
}

export function setShadow(ctx: CanvasRenderingContext2D, color: unknown, blur: number, x: number, y: number, scale: number): void {
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  if (typeof color === 'string') ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(0, blur * scale);
  ctx.shadowOffsetX = x * scale;
  ctx.shadowOffsetY = y * scale;
}

export function clearShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

/** Apply alpha/blend/line settings of a style to ctx (inside the caller's save/restore). */
export function applyBaseStyle(ctx: CanvasRenderingContext2D, style: ShapeStyle | undefined, kind: PaintKind): void {
  if (!style) {
    if (kind === 'open') {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
    }
    return;
  }
  const a = style.alpha;
  if (typeof a === 'number' && a < 1) ctx.globalAlpha *= a > 0 ? a : 0;
  if (style.blend) ctx.globalCompositeOperation = style.blend;
  ctx.lineWidth = Math.max(0, num(style.lineWidth, 4));
  ctx.lineCap = style.lineCap || 'round';
  ctx.lineJoin = style.lineJoin || 'round';
  const dash = style.dash;
  if (Array.isArray(dash) && dash.length && dash.every((d) => typeof d === 'number' && d >= 0 && Number.isFinite(d))) {
    ctx.setLineDash(dash);
  }
}

function fillStroke(ctx: CanvasRenderingContext2D, path: Path2D | null, fill: boolean, stroke: boolean, evenOdd: boolean): void {
  if (fill) {
    if (path) ctx.fill(path, evenOdd ? 'evenodd' : 'nonzero');
    else ctx.fill(evenOdd ? 'evenodd' : 'nonzero');
  }
  if (stroke && ctx.lineWidth > 0) {
    if (path) ctx.stroke(path);
    else ctx.stroke();
  }
}

/**
 * Fill/stroke the current path (path=null) or `path` with shadow/glow passes. Expects
 * applyBaseStyle() to have run. fillAlpha/strokeAlpha let trimmed shapes cross-fade.
 */
export function paintPath(
  ctx: CanvasRenderingContext2D,
  style: ShapeStyle | undefined,
  kind: PaintKind,
  path: Path2D | null,
  opts?: { fill?: boolean; stroke?: boolean; strokeColor?: unknown; evenOdd?: boolean },
): void {
  const fill = opts?.fill ?? wantsFill(style, kind);
  const stroke = opts?.stroke ?? wantsStroke(style, kind);
  if (!fill && !stroke) return;
  if (fill) setFill(ctx, style?.fill);
  if (stroke) setStroke(ctx, opts?.strokeColor ?? style?.stroke);
  const evenOdd = !!opts?.evenOdd;
  const shadow = style?.shadow;
  const glow = style?.glow;
  if (!shadow && !glow) {
    fillStroke(ctx, path, fill, stroke, evenOdd);
    return;
  }
  const s = ctxScale(ctx);
  if (shadow) {
    setShadow(ctx, shadow.color, num(shadow.blur, 12), num(shadow.x, 0), num(shadow.y, 0), s);
    fillStroke(ctx, path, fill, stroke, evenOdd);
  }
  if (glow) {
    setShadow(ctx, glow.color, num(glow.blur, 24), 0, 0, s);
    fillStroke(ctx, path, fill, stroke, evenOdd);
    fillStroke(ctx, path, fill, stroke, evenOdd);
  }
  clearShadow(ctx);
}
