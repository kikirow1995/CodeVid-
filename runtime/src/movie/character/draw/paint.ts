import type { Face, Look, Pose, Pt, Rig } from '../types';
import { mix } from '../../util/color';

export const TAU = Math.PI * 2;

/** Everything a part painter needs for one frame (rig units, facing already applied). */
export interface DrawState {
  ctx: CanvasRenderingContext2D;
  L: Look;
  R: Rig;
  P: Pose;
  F: Face;
  /** Clock seconds (secondary motion). */
  t: number;
  /** Locomotion intensity: 0 idle, ~1 walking, ~2 running. */
  move: number;
  /** Outline width (rig units). */
  ow: number;
  oc: string;
  /** Head frame (set while painting the head): radius, x-radius and face centre offset. */
  hr: number;
  hrx: number;
  fx: number;
  turn: number;
}

/** Far-side tint: limbs on the far side of the body are pushed slightly towards the shadow tone (memoised). */
export function far(c: string, amount = 0.14): string {
  return mix(c, '#2a1f4a', amount);
}

export function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rot = 0): void {
  ctx.ellipse(x, y, Math.max(0.01, Math.abs(rx)), Math.max(0.01, Math.abs(ry)), rot, 0, TAU);
}

/** Fill the current path and stroke it with the cartoon outline. */
export function fillOutline(ds: DrawState, fill: string, ow = ds.ow): void {
  const ctx = ds.ctx;
  ctx.fillStyle = fill;
  ctx.fill();
  if (ow > 0) {
    ctx.lineWidth = ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
}

/**
 * Cel shadow: fill `shade` over the part of the shape that is NOT covered by the same shape
 * shifted toward the light (dx, dy), clipped to the shape — a crisp crescent on the shadow side.
 */
export function celShade(ds: DrawState, trace: () => void, shade: string, dx: number, dy: number): void {
  const ctx = ds.ctx;
  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  ctx.beginPath();
  ctx.rect(-400, -400, 800, 800);
  ctx.translate(dx, dy);
  trace();
  ctx.fillStyle = shade;
  ctx.fill('evenodd');
  ctx.restore();
}

/** Limb path a → b → c with a rounded joint at b. */
export function limbTrace(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, c: Pt): void {
  ctx.moveTo(a.x, a.y);
  const d1 = Math.hypot(b.x - a.x, b.y - a.y);
  const d2 = Math.hypot(c.x - b.x, c.y - b.y);
  const r = Math.min(d1, d2) * 0.5;
  if (r > 0.01) ctx.arcTo(b.x, b.y, c.x, c.y, r);
  else ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
}

export function segTrace(ctx: CanvasRenderingContext2D, a: Pt, b: Pt): void {
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
}

/** Stroke the current path as a thick rounded limb in `color`. */
export function strokeLimb(ctx: CanvasRenderingContext2D, width: number, color: string): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

export function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, Math.max(0.01, r), 0, TAU);
}

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** Small heart path centred at (x,y) with size s (width ≈ 2s). */
export function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.moveTo(x, y + s * 0.9);
  ctx.bezierCurveTo(x - s * 1.25, y + s * 0.1, x - s * 0.95, y - s * 0.95, x, y - s * 0.35);
  ctx.bezierCurveTo(x + s * 0.95, y - s * 0.95, x + s * 1.25, y + s * 0.1, x, y + s * 0.9);
  ctx.closePath();
}

export function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, points = 5, inner = 0.45, rot = -Math.PI / 2): void {
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i * Math.PI) / points;
    const rr = i % 2 === 0 ? r : r * inner;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}
