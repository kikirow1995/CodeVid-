import { drawCape, drawHeadAccessory, drawHeadAccessoryBack, drawScarf } from './accessories';
import { drawExpressionFx, drawTail } from './extras';
import { drawFace } from './face';
import { drawHairBack, drawHairFront } from './hair';
import { drawHeadBack, drawHeadFront, drawHeadShape, isBoxHead } from './head';
import { drawArm, drawLeg, drawRobotArm, drawRobotLeg, drawStickArm, drawStickLeg, drawWing } from './limbs';
import { type DrawState, ellipse, fillOutline } from './paint';
import { drawBlobBody, drawNeck, drawRobotTorso, drawStickTorso, drawTorso } from './torso';

type Side = 'N' | 'F';

function arm(ds: DrawState, side: Side): void {
  const L = ds.L;
  if (L.style === 'stick') drawStickArm(ds, side);
  else if (L.species === 'bird') drawWing(ds, side);
  else if (L.style === 'robot' || L.species === 'robot') drawRobotArm(ds, side);
  else drawArm(ds, side);
}

function leg(ds: DrawState, side: Side): void {
  const L = ds.L;
  if (L.style === 'stick') drawStickLeg(ds, side);
  else if ((L.style === 'robot' || L.species === 'robot') && L.species !== 'bird') drawRobotLeg(ds, side);
  else drawLeg(ds, side);
}

/** Head frame + all head layers, centred on the rig head. */
function head(ds: DrawState, x: number, y: number, angle: number, r: number, rx: number, shape: boolean): void {
  const ctx = ds.ctx;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ds.hr = r;
  ds.hrx = rx;
  ds.fx = ds.turn * (isBoxHead(ds) ? 0.16 : 0.26) * rx;
  drawHeadAccessoryBack(ds);
  drawHairBack(ds);
  drawHeadBack(ds);
  if (shape) drawHeadShape(ds);
  drawHeadFront(ds);
  drawFace(ds);
  drawHairFront(ds);
  drawHeadAccessory(ds);
  drawExpressionFx(ds);
  ctx.restore();
}

/** Paint the whole figure in rig space (facing and body transform already applied). */
export function paintCharacter(ds: DrawState): void {
  const L = ds.L;
  const R = ds.R;
  const p = L.p;
  if (L.style === 'blob') {
    paintBlob(ds);
    return;
  }
  if (L.accessory === 'cape') drawCape(ds);
  drawTail(ds);
  arm(ds, 'F');
  leg(ds, 'F');
  leg(ds, 'N');
  if (L.style === 'stick') drawStickTorso(ds);
  else {
    drawNeck(ds);
    if (L.style === 'robot' || L.species === 'robot') drawRobotTorso(ds);
    else drawTorso(ds);
  }
  if (L.accessory === 'scarf') drawScarf(ds);
  head(ds, R.head.x, R.head.y, R.headAngle, p.headR, p.headR * p.headRx, true);
  arm(ds, 'N');
}

/** Blob style: one squashy body that doubles as the head; stubby feet and arms. */
function paintBlob(ds: DrawState): void {
  const { ctx, L, P, R } = ds;
  const p = L.p;
  const w = p.torsoBotW;
  const h = 74;
  const shear = P.lean * 26 + P.dx * 0.6;
  if (L.accessory === 'cape') drawCape(ds);
  drawTail(ds);
  // feet step with the leg angles
  const foot = (hip: number, knee: number, sgn: number, far: boolean) => {
    const x = sgn * w * 0.2 * (1 - ds.turn * 0.4) + Math.sin(hip) * 10;
    const lift = Math.max(0, knee - 0.15) * 4;
    ctx.beginPath();
    ellipse(ctx, x + 2, -p.footH * 0.5 - lift, p.footLen * 0.55, p.footH * 0.62);
    fillOutline(ds, far ? L.c.skinShade : L.c.skin);
  };
  // both feet tuck under the body; the near one peeks out in front
  foot(P.hipF, P.knF, -1, true);
  foot(P.hipN, P.knN, 1, false);
  const r = w * 0.42;
  const cx = shear * 0.75;
  const cy = -h + r;
  // arms attach to the blob sides
  const shY = -h * 0.42;
  R.shN.x = w * 0.47 * (1 - ds.turn * 0.06) + shear * 0.4;
  R.shN.y = shY;
  R.shF.x = -w * 0.47 * (1 - ds.turn * 0.06) + shear * 0.4;
  R.shF.y = shY;
  relimb(ds);
  arm(ds, 'F');
  // head-frame parts that sit behind the body (ears, back hair)
  ctx.save();
  ctx.translate(cx, cy);
  ds.hr = r;
  ds.hrx = r * 1.1;
  ds.fx = ds.turn * 0.26 * ds.hrx;
  drawHairBack(ds);
  drawHeadBack(ds);
  ctx.restore();
  drawBlobBody(ds, w, h, shear);
  if (L.accessory === 'scarf') {
    R.chest.x = shear * 0.4;
    R.chest.y = -h * 0.42;
    R.spine = 0;
    drawScarf(ds);
  }
  // face and head accessories without redrawing a head shape
  ctx.save();
  ctx.translate(cx, cy);
  ds.hr = r;
  ds.hrx = r * 1.1;
  ds.fx = ds.turn * 0.26 * ds.hrx;
  drawHeadFront(ds);
  drawFace(ds);
  drawHairFront(ds);
  drawHeadAccessory(ds);
  drawExpressionFx(ds);
  ctx.restore();
  arm(ds, 'N');
}

/** Recompute arm joints from the (moved) shoulders using the pose angles. */
function relimb(ds: DrawState): void {
  const { P, R, L } = ds;
  const p = L.p;
  const set = (s: { x: number; y: number }, e: { x: number; y: number }, w: { x: number; y: number }, sh: number, el: number, m: number) => {
    e.x = s.x + Math.sin(sh) * m * p.upperArm;
    e.y = s.y + Math.cos(sh) * p.upperArm;
    w.x = e.x + Math.sin(sh + el) * m * p.foreArm;
    w.y = e.y + Math.cos(sh + el) * p.foreArm;
  };
  set(R.shN, R.elN, R.wrN, P.shN, P.elN, 1);
  set(R.shF, R.elF, R.wrF, P.shF, P.elF, R.mF);
}
