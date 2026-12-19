import type { Pt } from '../types';
import { type DrawState, circle, ellipse, far, fillOutline, limbTrace, segTrace, strokeLimb } from './paint';

type Side = 'N' | 'F';

const handPt: Pt = { x: 0, y: 0 };

function armJoints(ds: DrawState, side: Side): { s: Pt; e: Pt; w: Pt } {
  const R = ds.R;
  return side === 'N' ? { s: R.shN, e: R.elN, w: R.wrN } : { s: R.shF, e: R.elF, w: R.wrF };
}

function legJoints(ds: DrawState, side: Side): { h: Pt; k: Pt; a: Pt; foot: number; m: number } {
  const R = ds.R;
  return side === 'N'
    ? { h: R.hpN, k: R.knN, a: R.anN, foot: R.footN, m: R.mN }
    : { h: R.hpF, k: R.knF, a: R.anF, foot: R.footF, m: R.mF };
}

/** Hand centre: a little past the wrist along the forearm. */
function handCenter(ds: DrawState, e: Pt, w: Pt): Pt {
  const dx = w.x - e.x;
  const dy = w.y - e.y;
  const d = Math.hypot(dx, dy) || 1;
  const k = ds.L.p.handR * 0.45;
  handPt.x = w.x + (dx / d) * k;
  handPt.y = w.y + (dy / d) * k;
  return handPt;
}

function isAnimal(ds: DrawState): boolean {
  return !ds.L.traits.clothed;
}

/** Cartoon/chibi/flat arm: rounded limb (sleeve + skin) with a mitten hand, merged outline. */
export function drawArm(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { s, e, w } = armJoints(ds, side);
  const p = L.p;
  const c = L.c;
  const fr = side === 'F';
  const tint = (col: string) => (fr ? far(col) : col);
  // Blob bodies are one skin-coloured shape, so their stubby arms are bare too.
  const animal = isAnimal(ds) || L.style === 'blob';
  const sleeve = tint(animal ? c.skin : c.top);
  const fore = tint(animal ? c.skin : L.traits.sleeves === 'long' ? c.top : c.skin);
  const handCol = tint(animal ? c.skinLight : c.skin);
  const h = handCenter(ds, e, w);
  const hr = p.handR;
  const point = side === 'N' ? ds.P.handN : ds.P.handF;

  // Outline pass (merged silhouette).
  if (ds.ow > 0) {
    ctx.beginPath();
    limbTrace(ctx, s, e, w);
    strokeLimb(ctx, p.armW + ds.ow * 2, ds.oc);
    // hand and finger are filled separately: their windings differ, so one combined fill would leave a hole
    ctx.fillStyle = ds.oc;
    ctx.beginPath();
    circle(ctx, h.x, h.y, hr + ds.ow);
    ctx.fill();
    if (point > 0.5) {
      ctx.beginPath();
      fingerTrace(ctx, e, h, hr, ds.ow);
      ctx.fill();
    }
  }
  // Fill pass.
  ctx.beginPath();
  limbTrace(ctx, s, e, w);
  strokeLimb(ctx, p.armW, fore);
  if (sleeve !== fore) {
    ctx.beginPath();
    segTrace(ctx, s, e);
    strokeLimb(ctx, p.armW * 1.08, sleeve);
  }
  ctx.fillStyle = handCol;
  ctx.beginPath();
  circle(ctx, h.x, h.y, hr);
  ctx.fill();
  if (point > 0.5) {
    ctx.beginPath();
    fingerTrace(ctx, e, h, hr, 0);
    ctx.fill();
  }
  if (ds.ow <= 0 && L.style === 'flat') {
    // Flat style: a faint shade band instead of an outline keeps limbs readable.
    ctx.beginPath();
    circle(ctx, h.x - hr * 0.25, h.y + hr * 0.2, hr * 0.55);
    ctx.fillStyle = fr ? far(c.skinShade) : c.skinShade;
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function fingerTrace(ctx: CanvasRenderingContext2D, e: Pt, h: Pt, hr: number, grow: number): void {
  const dx = h.x - e.x;
  const dy = h.y - e.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const len = hr * 1.7;
  const fw = hr * 0.42 + grow;
  const bx = h.x + ux * hr * 0.4;
  const by = h.y + uy * hr * 0.4;
  const tx = h.x + ux * len;
  const ty = h.y + uy * len;
  ctx.moveTo(bx - uy * fw, by + ux * fw);
  ctx.lineTo(tx - uy * fw, ty + ux * fw);
  ctx.arc(tx, ty, fw, Math.atan2(ux, -uy), Math.atan2(ux, -uy) + Math.PI, true);
  ctx.lineTo(bx + uy * fw, by - ux * fw);
  ctx.closePath();
}

/** Leg with pants/shorts/fur and a shoe or paw. */
export function drawLeg(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { h, k, a, foot, m } = legJoints(ds, side);
  const p = L.p;
  const c = L.c;
  const fr = side === 'F';
  const tint = (col: string) => (fr ? far(col) : col);
  const animal = isAnimal(ds);
  const lw = L.traits.legwear;
  const thighCol = tint(animal || lw === 'skirt' ? c.skin : c.bottom);
  const shinCol = tint(animal || lw === 'skirt' || lw === 'shorts' ? c.skin : c.bottom);
  const shoeCol = tint(animal ? c.skinLight : c.shoes);
  const bird = L.species === 'bird' && L.style !== 'blob';

  if (ds.ow > 0) {
    ctx.beginPath();
    limbTrace(ctx, h, k, a);
    strokeLimb(ctx, (bird ? p.legW * 0.9 : p.legW) + ds.ow * 2, ds.oc);
    footPath(ds, a, foot, m, ds.ow, bird);
    ctx.fillStyle = ds.oc;
    ctx.fill();
    if (bird) {
      ctx.lineWidth = 1.5 + ds.ow * 2;
      ctx.strokeStyle = ds.oc;
      ctx.stroke();
    }
  }
  if (bird) {
    const legCol = tint('#f5a23a');
    ctx.beginPath();
    limbTrace(ctx, h, k, a);
    strokeLimb(ctx, p.legW * 0.9, legCol);
    footPath(ds, a, foot, m, 0, true);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = legCol;
    ctx.stroke();
    return;
  }
  ctx.beginPath();
  limbTrace(ctx, h, k, a);
  strokeLimb(ctx, p.legW, shinCol);
  if (thighCol !== shinCol) {
    ctx.beginPath();
    segTrace(ctx, h, k);
    strokeLimb(ctx, p.legW * 1.06, thighCol);
  }
  footPath(ds, a, foot, m, 0, false);
  ctx.fillStyle = shoeCol;
  ctx.fill();
  if (!animal) {
    // sole stripe
    ctx.save();
    footPath(ds, a, foot, m, 0, false);
    ctx.clip();
    ctx.fillStyle = tint(c.shoesShade);
    const fl = p.footLen;
    ctx.translate(a.x, a.y);
    ctx.rotate(foot * Math.sign(m || 1));
    ctx.fillRect(-fl, p.ankle - p.footH * 0.28, fl * 2.5, p.footH);
    ctx.restore();
  }
}

/** Shoe/paw outline path at the ankle (`grow` expands it for the outline pass). */
function footPath(ds: DrawState, a: Pt, angle: number, m: number, grow: number, bird: boolean): void {
  const ctx = ds.ctx;
  const p = ds.L.p;
  const dir = m >= 0 ? 1 : -1;
  const lenK = 0.55 + 0.45 * Math.abs(m);
  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.scale(dir, 1);
  ctx.rotate(angle);
  ctx.beginPath();
  if (bird) {
    const L = p.footLen * 0.8 * lenK;
    const y = p.ankle;
    ctx.moveTo(0, y - 1);
    ctx.lineTo(L * 0.75, y);
    ctx.moveTo(0, y - 1);
    ctx.lineTo(L * 0.45, y + 0.4);
    ctx.moveTo(0, y - 1);
    ctx.lineTo(-L * 0.35, y);
    ctx.restore();
    return;
  }
  const L = p.footLen * lenK + grow * 2;
  const H = p.footH + grow * 2;
  const sole = p.ankle + grow;
  const heel = -L * 0.3;
  const toe = L * 0.7;
  const top = sole - H;
  ctx.moveTo(heel + H * 0.35, sole);
  ctx.lineTo(toe - H * 0.45, sole);
  ctx.quadraticCurveTo(toe, sole, toe, sole - H * 0.5);
  ctx.quadraticCurveTo(toe, top, toe - H * 0.95, top);
  ctx.lineTo(heel + H * 0.4, top);
  ctx.quadraticCurveTo(heel, top, heel, sole - H * 0.45);
  ctx.quadraticCurveTo(heel, sole, heel + H * 0.35, sole);
  ctx.closePath();
  ctx.restore();
}

/** Bird wing in place of an arm: a feathered leaf from shoulder to hand. */
export function drawWing(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { s, e, w } = armJoints(ds, side);
  const fr = side === 'F';
  const col = fr ? far(L.c.skin) : L.c.skin;
  const shade = fr ? far(L.c.skinShade) : L.c.skinShade;
  const h = handCenter(ds, e, w);
  const tx = h.x + (h.x - e.x) * 0.25;
  const ty = h.y + (h.y - e.y) * 0.25;
  const dx = tx - s.x;
  const dy = ty - s.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const wd = L.p.armW * 1.05;
  const trace = () => {
    ctx.moveTo(s.x + nx * wd * 0.6, s.y + ny * wd * 0.6);
    ctx.quadraticCurveTo(e.x + nx * wd * 1.1, e.y + ny * wd * 1.1, tx, ty);
    // trailing edge with feather scallops
    const steps = 3;
    let px = tx;
    let py = ty;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const bx = tx + (s.x - tx) * u - nx * wd * 0.75 * Math.sin(Math.PI * u);
      const by = ty + (s.y - ty) * u - ny * wd * 0.75 * Math.sin(Math.PI * u);
      const cx = (px + bx) / 2 - nx * wd * 0.35;
      const cy = (py + by) / 2 - ny * wd * 0.35;
      ctx.quadraticCurveTo(cx, cy, bx, by);
      px = bx;
      py = by;
    }
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.lineJoin = 'round';
  fillOutline(ds, col);
  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(s.x - nx * wd * 2, s.y - ny * wd * 2);
  ctx.lineTo(tx - nx * wd * 2, ty - ny * wd * 2);
  ctx.lineTo(tx - nx * wd * 0.05, ty - ny * wd * 0.05);
  ctx.lineTo(s.x - nx * wd * 0.05, s.y - ny * wd * 0.05);
  ctx.closePath();
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.restore();
}

/** Robot limbs: metal segments with joint discs. */
export function drawRobotArm(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { s, e, w } = armJoints(ds, side);
  const fr = side === 'F';
  const metal = fr ? far(L.c.metal) : L.c.metal;
  const joint = fr ? far(L.c.metalShade) : L.c.metalShade;
  const p = L.p;
  const h = handCenter(ds, e, w);
  if (ds.ow > 0) {
    ctx.beginPath();
    limbTrace(ctx, s, e, w);
    ctx.lineCap = 'butt';
    strokeLimb(ctx, p.armW + ds.ow * 2, ds.oc);
    ctx.beginPath();
    circle(ctx, h.x, h.y, p.handR + ds.ow);
    ctx.fillStyle = ds.oc;
    ctx.fill();
  }
  ctx.beginPath();
  segTrace(ctx, s, e);
  strokeLimb(ctx, p.armW, metal);
  ctx.beginPath();
  segTrace(ctx, e, w);
  strokeLimb(ctx, p.armW * 0.92, metal);
  // joints
  ctx.beginPath();
  circle(ctx, s.x, s.y, p.armW * 0.54);
  fillOutline(ds, joint, ds.ow * 0.55);
  ctx.beginPath();
  circle(ctx, e.x, e.y, p.armW * 0.46);
  fillOutline(ds, joint, ds.ow * 0.55);
  // claw hand
  ctx.beginPath();
  circle(ctx, h.x, h.y, p.handR);
  fillOutline(ds, fr ? far(L.c.metalShade) : L.c.metalShade, 0);
  ctx.beginPath();
  circle(ctx, h.x - p.handR * 0.25, h.y - p.handR * 0.25, p.handR * 0.45);
  ctx.fillStyle = fr ? far(L.c.metalLight) : L.c.metalLight;
  ctx.fill();
}

export function drawRobotLeg(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { h, k, a, foot, m } = legJoints(ds, side);
  const fr = side === 'F';
  const metal = fr ? far(L.c.metal) : L.c.metal;
  const p = L.p;
  if (ds.ow > 0) {
    ctx.beginPath();
    limbTrace(ctx, h, k, a);
    strokeLimb(ctx, p.legW + ds.ow * 2, ds.oc);
    footPath(ds, a, foot, m, ds.ow, false);
    ctx.fillStyle = ds.oc;
    ctx.fill();
  }
  ctx.beginPath();
  limbTrace(ctx, h, k, a);
  strokeLimb(ctx, p.legW, metal);
  ctx.beginPath();
  circle(ctx, k.x, k.y, p.legW * 0.48);
  fillOutline(ds, fr ? far(L.c.metalShade) : L.c.metalShade, ds.ow * 0.55);
  footPath(ds, a, foot, m, 0, false);
  ctx.fillStyle = fr ? far(L.c.top) : L.c.top;
  ctx.fill();
}

/** Stick figure limbs: single ink strokes. */
export function drawStickArm(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { s, e, w } = armJoints(ds, side);
  ctx.beginPath();
  limbTrace(ctx, s, e, w);
  strokeLimb(ctx, L.p.armW, side === 'F' ? far(ds.oc, 0.0) : ds.oc);
  const h = handCenter(ds, e, w);
  ctx.beginPath();
  circle(ctx, h.x, h.y, L.p.handR);
  ctx.fillStyle = ds.oc;
  ctx.fill();
}

export function drawStickLeg(ds: DrawState, side: Side): void {
  const { ctx, L } = ds;
  const { h, k, a, m } = legJoints(ds, side);
  ctx.beginPath();
  limbTrace(ctx, h, k, a);
  const dir = m >= 0 ? 1 : -1;
  ctx.lineTo(a.x + dir * L.p.footLen * (0.5 + 0.5 * Math.abs(m)), a.y + L.p.ankle);
  strokeLimb(ctx, L.p.legW, ds.oc);
}

/** Soft contact shadow under the feet (drawn before the body, unaffected by body rotation). */
/** Soft contact shadow; shrinks and fades while airborne. `cx` shifts it under a body lying on the floor. */
export function drawGroundShadow(ctx: CanvasRenderingContext2D, width: number, air: number, cx: number): void {
  const k = 1 / (1 + air * 0.025);
  const a = ctx.globalAlpha;
  ctx.beginPath();
  ellipse(ctx, cx, 0.5, width * k, width * 0.16 * k);
  ctx.globalAlpha = a * 0.2 * k;
  ctx.fillStyle = '#140e28';
  ctx.fill();
  ctx.globalAlpha = a;
}
