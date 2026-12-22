import type { TextStyle } from '../../api';
import { matrixScale, num } from '../util/num';
import { blockTop, lineBaseline, lineLeft, type TextEngine, type TextLayout } from './text-layout';

/**
 * Paints laid-out text. Letter spacing uses ctx.letterSpacing where supported, else per-glyph
 * placement. Glows are drawn as pure shadows (text drawn far off-canvas, shadow offset back), so
 * translucent text with a glow is not double-composited.
 */

export const NATIVE_LETTER_SPACING =
  typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;

/** User-space distance for shadow-only passes. */
export const SHADOW_OFF = 20000;

export interface TextPaint {
  fill: string | CanvasGradient | CanvasPattern | null;
  stroke: { color: string; width: number } | null;
  shadow: { color: string; blur: number; x: number; y: number } | null;
  glow: { color: string; blur: number } | null;
}

export function resolvePaint(style: TextStyle | undefined, defColor: string): TextPaint {
  const s = style || {};
  const fill = (s.color as TextPaint['fill']) ?? defColor;
  const st = s.stroke;
  const sh = s.shadow;
  const gl = s.glow;
  return {
    fill: fill === 'transparent' || fill === 'none' ? null : fill,
    stroke: st && typeof st === 'object' && num(st.width, 0) > 0 ? { color: String(st.color ?? '#000'), width: num(st.width, 0) } : null,
    shadow: sh && typeof sh === 'object' ? { color: String(sh.color ?? 'rgba(0,0,0,0.5)'), blur: num(sh.blur, 12), x: num(sh.x, 0), y: num(sh.y, 4) } : null,
    glow: gl && typeof gl === 'object' ? { color: String(gl.color ?? '#fff'), blur: num(gl.blur, 24) } : null,
  };
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number): void {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
}

/**
 * Draw every line (or glyph) of a layout once. `mode` picks fill/stroke; `dx` shifts in user
 * space (shadow-only passes).
 */
function drawLines(
  ctx: CanvasRenderingContext2D,
  engine: TextEngine,
  l: TextLayout,
  x: number,
  top: number,
  align: CanvasTextAlign | undefined,
  mode: 'fill' | 'stroke',
  dx: number,
): void {
  const perGlyph = l.spacing !== 0 && !NATIVE_LETTER_SPACING;
  const g = perGlyph ? engine.glyphs(l) : null;
  for (let i = 0; i < l.lines.length; i++) {
    const line = l.lines[i];
    if (!line) continue;
    const lx = lineLeft(l.widths[i], x, align) + dx;
    const by = lineBaseline(l, top, i);
    if (g) {
      for (let j = g.lineStart[i]; j < g.lineEnd[i]; j++) {
        if (g.space[j]) continue;
        if (mode === 'fill') ctx.fillText(g.chars[j], lx + g.x[j], by);
        else ctx.strokeText(g.chars[j], lx + g.x[j], by);
      }
    } else if (mode === 'fill') ctx.fillText(line, lx, by);
    else ctx.strokeText(line, lx, by);
  }
}

/** Paint a text block anchored at (x,y). Leaves ctx state as it found it. */
export function drawTextBlock(
  ctx: CanvasRenderingContext2D,
  engine: TextEngine,
  l: TextLayout,
  x: number,
  y: number,
  align: CanvasTextAlign | undefined,
  baseline: CanvasTextBaseline | undefined,
  paint: TextPaint,
  alpha = 1,
): void {
  if (!l.lines.length || !(alpha > 0)) return;
  ctx.save();
  try {
    if (alpha < 1) ctx.globalAlpha *= alpha;
    ctx.font = l.font;
    ctx.direction = l.direction;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (l.spacing && NATIVE_LETTER_SPACING) setLetterSpacing(ctx, l.spacing);
    const top = blockTop(l, y, baseline);
    const needsMatrix = !!(paint.glow || paint.shadow);
    const m = needsMatrix ? ctx.getTransform() : null;
    const s = m ? matrixScale(m) : 1;
    if (paint.glow && m) {
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#ffffff';
      ctx.shadowColor = paint.glow.color;
      ctx.shadowBlur = paint.glow.blur * s;
      ctx.shadowOffsetX = m.a * SHADOW_OFF;
      ctx.shadowOffsetY = m.b * SHADOW_OFF;
      drawLines(ctx, engine, l, x, top, align, 'fill', -SHADOW_OFF);
      ctx.shadowBlur = paint.glow.blur * s * 0.45;
      drawLines(ctx, engine, l, x, top, align, 'fill', -SHADOW_OFF);
    }
    if (paint.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowColor = paint.shadow.color;
      ctx.shadowBlur = paint.shadow.blur * s;
      ctx.shadowOffsetX = paint.shadow.x * s;
      ctx.shadowOffsetY = paint.shadow.y * s;
    } else if (paint.glow) {
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    if (paint.stroke) {
      ctx.strokeStyle = '#000000';
      ctx.strokeStyle = paint.stroke.color;
      ctx.lineWidth = paint.stroke.width * 2;
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      drawLines(ctx, engine, l, x, top, align, 'stroke', 0);
      if (paint.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0)';
        ctx.shadowBlur = 0;
      }
    }
    if (paint.fill) {
      ctx.fillStyle = '#ffffff';
      ctx.fillStyle = paint.fill as string;
      drawLines(ctx, engine, l, x, top, align, 'fill', 0);
    }
  } finally {
    ctx.restore();
  }
}
