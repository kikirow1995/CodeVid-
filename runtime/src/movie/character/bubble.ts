import { EASES } from '../util/ease';
import { clamp } from '../util/validate';
import { roundRectPath } from './draw/paint';

export interface Bubble {
  text: string;
  start: number;
  end: number;
  lines: string[] | null;
  width: number;
  font: string;
}

const FONT_SIZE = 30;
const LINE_H = 1.25;
const PAD_X = 22;
const PAD_Y = 16;
const MAX_W = 440;
const FONT = `600 ${FONT_SIZE}px Inter, "Helvetica Neue", Arial, sans-serif`;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): { lines: string[]; width: number } {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let width = 0;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    const tw = ctx.measureText(test).width;
    if (tw > maxW && line) {
      lines.push(line);
      width = Math.max(width, ctx.measureText(line).width);
      line = w;
    } else line = test;
  }
  if (line) {
    lines.push(line);
    width = Math.max(width, ctx.measureText(line).width);
  }
  if (lines.length > 4) {
    lines.length = 4;
    lines[3] = lines[3].replace(/\s*\S*$/, '') + '…';
  }
  return { lines, width: Math.min(maxW, width) };
}

export function makeBubble(text: string, start: number, end: number): Bubble {
  return { text: text.trim(), start, end, lines: null, width: 0, font: FONT };
}

/**
 * Draw a speech bubble whose tail points at (0, tipY) in the current (unmirrored) space.
 * `side` shifts the bubble toward the facing direction. Fades/pops in and out.
 */
export function drawBubble(ctx: CanvasRenderingContext2D, b: Bubble, t: number, tipY: number, side: 1 | -1, inv: number): void {
  const fadeIn = clamp((t - b.start + 0.05) / 0.2);
  const fadeOut = clamp((b.end + 0.45 - t) / 0.3);
  const a = Math.min(fadeIn, fadeOut);
  if (a <= 0 || !b.text) return;
  ctx.save();
  ctx.font = b.font;
  if (!b.lines) {
    const w = wrap(ctx, b.text, MAX_W);
    b.lines = w.lines;
    b.width = w.width;
  }
  const lines = b.lines;
  const bw = b.width + PAD_X * 2;
  const bh = lines.length * FONT_SIZE * LINE_H + PAD_Y * 2 - FONT_SIZE * (LINE_H - 1);
  const pop = fadeIn < 1 ? 0.82 + 0.18 * EASES.outBack(fadeIn) : 1;
  ctx.translate(0, tipY);
  ctx.scale(inv * pop, inv * pop);
  const offX = side * Math.min(bw * 0.28, 90);
  const x = offX - bw / 2;
  const y = -bh - 26;
  ctx.globalAlpha *= a;
  // soft drop shadow
  ctx.beginPath();
  roundRectPath(ctx, x + 3, y + 6, bw, bh, 22);
  ctx.fillStyle = 'rgba(20,14,40,0.18)';
  ctx.fill();
  const trace = () => {
    const tailX = offX - side * Math.min(bw * 0.18, 40);
    roundRectPath(ctx, x, y, bw, bh, 22);
    ctx.moveTo(tailX - 14, y + bh - 1);
    ctx.quadraticCurveTo(tailX - 4, y + bh + 14, -side * 4, -6);
    ctx.quadraticCurveTo(tailX + 8, y + bh + 6, tailX + 14, y + bh - 1);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#2b2235';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = '#1f1a2b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], offX, y + PAD_Y + i * FONT_SIZE * LINE_H);
  }
  ctx.restore();
}
