/** Canvas text helpers for HUD and screens: cached measurement, outlined/shadowed labels. */

export interface LabelStyle {
  size: number;
  weight?: number | string;
  family: string;
  color?: string | CanvasGradient;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  /** Dark outline width (design units); 0 = none. */
  outline?: number;
  outlineColor?: string;
  /** Offset drop shadow (cheap, no blur). */
  shadow?: number;
  shadowColor?: string;
  italic?: boolean;
}

export function fontString(size: number, weight: number | string = 700, family: string, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${Math.max(1, Math.round(size * 10) / 10)}px ${family}`;
}

const widths = new Map<string, number>();

/** Width of `str` in `font` (cached; the cache is bounded). */
export function measure(ctx: CanvasRenderingContext2D, str: string, font: string): number {
  const key = font + '\u0001' + str;
  let w = widths.get(key);
  if (w === undefined) {
    ctx.save();
    ctx.font = font;
    w = ctx.measureText(str).width;
    ctx.restore();
    if (widths.size > 800) widths.clear();
    widths.set(key, w);
  }
  return w;
}

/** Draw a label; returns its width. */
export function label(ctx: CanvasRenderingContext2D, str: string, x: number, y: number, s: LabelStyle): number {
  const font = fontString(s.size, s.weight ?? 800, s.family, s.italic);
  ctx.font = font;
  ctx.textAlign = s.align ?? 'left';
  ctx.textBaseline = s.baseline ?? 'alphabetic';
  if (s.shadow) {
    ctx.fillStyle = s.shadowColor ?? 'rgba(0,0,0,0.35)';
    ctx.fillText(str, x, y + s.shadow);
  }
  if (s.outline) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = s.outline;
    ctx.strokeStyle = s.outlineColor ?? 'rgba(10,12,24,0.55)';
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = s.color ?? '#ffffff';
  ctx.fillText(str, x, y);
  return measure(ctx, str, font);
}

export function easeOutBack(t: number): number {
  const c1 = 1.70158, c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t)) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

export function easeOutCubic(t: number): number {
  const x = 1 - Math.max(0, Math.min(1, t));
  return 1 - x * x * x;
}
