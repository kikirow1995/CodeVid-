/**
 * Scene camera: keyframed pan/zoom/rotation with optional shake, or a gentle default drift.
 * Camera x/y are pan offsets in design units (positive x moves the view right), zoom scales
 * about the stage centre. Backgrounds use a parallax factor so they move less than the world.
 */
import { EASES } from '../util/ease';
import { hash01, noise1 } from '../util/rng';
import { clamp } from '../util/validate';
import type { NCamera } from './spec';

export interface CamState {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Evaluate the scene camera at scene time `st` (deterministic). */
export function evalCamera(cam: NCamera, st: number, dur: number, seed: number, W: number, out: CamState): CamState {
  const u = clamp(dur > 0 ? st / dur : 0);
  if (cam === false) {
    out.x = 0;
    out.y = 0;
    out.zoom = 1;
    out.rotation = 0;
    return out;
  }
  if (cam === null) {
    // Default: slow push-in with a small seeded lateral drift — feels filmed, never distracting.
    const e = EASES.inOutSine(u);
    const dir = hash01(seed, 3) < 0.5 ? -1 : 1;
    out.zoom = 1 + 0.045 * e;
    out.x = dir * W * 0.012 * (e - 0.5);
    out.y = -W * 0.004 * (e - 0.5);
    out.rotation = 0;
    return out;
  }
  const e = cam.ease(u);
  out.x = cam.from.x + (cam.to.x - cam.from.x) * e;
  out.y = cam.from.y + (cam.to.y - cam.from.y) * e;
  out.zoom = cam.from.zoom + (cam.to.zoom - cam.from.zoom) * e;
  out.rotation = cam.from.rotation + (cam.to.rotation - cam.from.rotation) * e;
  if (cam.shake > 0) {
    out.x += noise1(seed + 11, st * 9) * cam.shake;
    out.y += noise1(seed + 23, st * 9) * cam.shake;
    out.rotation += noise1(seed + 37, st * 7) * cam.shake * 0.0007;
  }
  if (!(out.zoom > 0.05)) out.zoom = 0.05;
  return out;
}

/** Apply the camera to ctx (in design space) with a parallax factor (1 = full, 0 = none). */
export function applyCamera(ctx: CanvasRenderingContext2D, c: CamState, W: number, H: number, parallax: number): void {
  const z = 1 + (c.zoom - 1) * parallax;
  const r = c.rotation * parallax;
  if (z === 1 && r === 0 && c.x === 0 && c.y === 0) return;
  ctx.translate(W / 2, H / 2);
  if (r) ctx.rotate(r);
  ctx.scale(z, z);
  ctx.translate(-W / 2 - c.x * parallax, -H / 2 - c.y * parallax);
}

/** Axis-aligned bounds (design space) visible through the camera — what a background must cover. */
export function viewBounds(c: CamState, W: number, H: number, parallax: number, out: Bounds): Bounds {
  const z = 1 + (c.zoom - 1) * parallax;
  const r = c.rotation * parallax;
  const cos = Math.abs(Math.cos(r));
  const sin = Math.abs(Math.sin(r));
  const hw = ((W / 2) * cos + (H / 2) * sin) / z;
  const hh = ((W / 2) * sin + (H / 2) * cos) / z;
  const cx = W / 2 + c.x * parallax;
  const cy = H / 2 + c.y * parallax;
  out.x0 = cx - hw - 2;
  out.x1 = cx + hw + 2;
  out.y0 = cy - hh - 2;
  out.y1 = cy + hh + 2;
  return out;
}
