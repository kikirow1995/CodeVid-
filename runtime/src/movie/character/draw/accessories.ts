import { lerp } from '../../util/validate';
import { type DrawState, celShade, circle, ellipse, fillOutline, roundRectPath, starPath } from './paint';

const TAU = Math.PI * 2;
const GOLD = '#ffcf3f';
const GOLD_SHADE = '#e09a1f';

/** Accessories worn on the head (head space, drawn after the hair). */
export function drawHeadAccessory(ds: DrawState): void {
  switch (ds.L.accessory) {
    case 'hat':
      hat(ds);
      break;
    case 'cap':
      cap(ds);
      break;
    case 'crown':
      crown(ds);
      break;
    case 'bow':
      bow(ds);
      break;
    case 'glasses':
      glasses(ds);
      break;
    case 'headphones':
      headphones(ds, false);
      break;
    default:
      break;
  }
}

/** Parts of head accessories that sit behind the head (far headphone cup). */
export function drawHeadAccessoryBack(ds: DrawState): void {
  if (ds.L.accessory === 'headphones') headphones(ds, true);
}

function hat(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const col = L.c.accessory;
  ctx.save();
  ctx.translate(ds.fx * 0.12, -r * 0.66);
  ctx.rotate(-0.06);
  const brimRx = rx * 1.42;
  const brimRy = r * 0.17;
  ctx.beginPath();
  ellipse(ctx, 0, 0, brimRx, brimRy);
  fillOutline(ds, L.c.accessoryShade);
  const crownTrace = () => {
    ctx.moveTo(-rx * 0.78, 0);
    ctx.bezierCurveTo(-rx * 0.82, -r * 0.45, -rx * 0.62, -r * 0.72, 0, -r * 0.66);
    ctx.bezierCurveTo(rx * 0.62, -r * 0.72, rx * 0.82, -r * 0.45, rx * 0.78, 0);
    ctx.quadraticCurveTo(0, r * 0.1, -rx * 0.78, 0);
    ctx.closePath();
  };
  ctx.beginPath();
  crownTrace();
  ctx.fillStyle = col;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  crownTrace();
  ctx.clip();
  ctx.fillStyle = L.c.top === col ? L.c.bottom : '#2b2235';
  ctx.fillRect(-rx, -r * 0.2, rx * 2, r * 0.16);
  ctx.restore();
  celShade(ds, crownTrace, L.c.accessoryShade, r * 0.14, -r * 0.05);
  if (ds.ow > 0) {
    ctx.beginPath();
    crownTrace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  // front half of the brim over the crown base
  ctx.beginPath();
  ctx.ellipse(0, 0, brimRx, brimRy, 0, 0, Math.PI);
  ctx.quadraticCurveTo(0, brimRy * 0.25, brimRx, 0);
  ctx.closePath();
  fillOutline(ds, col);
  ctx.restore();
}

function cap(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.turn;
  const col = L.c.accessory;
  const domeTrace = () => {
    ctx.ellipse(0, -r * 0.22, rx * 1.06, r * 0.84, 0, Math.PI, TAU);
    ctx.quadraticCurveTo(0, -r * 0.12, -rx * 1.06, -r * 0.22);
    ctx.closePath();
  };
  ctx.beginPath();
  domeTrace();
  ctx.fillStyle = col;
  ctx.fill();
  celShade(ds, domeTrace, L.c.accessoryShade, r * 0.14, -r * 0.08);
  ctx.save();
  ctx.beginPath();
  domeTrace();
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath();
  ellipse(ctx, ds.fx * 0.5, -r * 0.62, rx * 0.25, r * 0.5);
  ctx.fill();
  ctx.restore();
  if (ds.ow > 0) {
    ctx.beginPath();
    domeTrace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  ctx.beginPath();
  circle(ctx, ds.fx * 0.2, -r * 1.05, r * 0.07);
  fillOutline(ds, L.c.accessoryShade);
  // bill
  const bx = lerp(ds.fx, rx * 0.85, t);
  const bw = lerp(rx * 0.72, r * 0.62, t);
  ctx.beginPath();
  ellipse(ctx, bx, -r * 0.24, bw, r * lerp(0.17, 0.1, t), t * 0.12);
  fillOutline(ds, L.c.accessoryShade);
}

function crown(ds: DrawState): void {
  const { ctx } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  ctx.save();
  ctx.translate(ds.fx * 0.15, -r * 0.78);
  ctx.rotate(0.05);
  const w = rx * 0.62;
  const h = r * 0.46;
  const trace = () => {
    ctx.moveTo(-w, 0);
    ctx.lineTo(-w * 1.08, -h);
    ctx.lineTo(-w * 0.52, -h * 0.5);
    ctx.lineTo(0, -h * 1.15);
    ctx.lineTo(w * 0.52, -h * 0.5);
    ctx.lineTo(w * 1.08, -h);
    ctx.lineTo(w, 0);
    ctx.quadraticCurveTo(0, h * 0.18, -w, 0);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.lineJoin = 'round';
  ctx.fillStyle = GOLD;
  ctx.fill();
  celShade(ds, trace, GOLD_SHADE, r * 0.1, -r * 0.04);
  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  const gems = ['#ff4f6d', '#4f9dff', '#ff4f6d'];
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    circle(ctx, (i - 1) * w * 0.55, -h * 0.22, r * 0.06);
    ctx.fillStyle = gems[i];
    ctx.fill();
  }
  for (const [x, y] of TIP_POS) {
    ctx.beginPath();
    circle(ctx, x * w, y * h, r * 0.045);
    ctx.fillStyle = '#fff3b0';
    ctx.fill();
  }
  ctx.restore();
}
const TIP_POS: readonly (readonly [number, number])[] = [[-1.08, -1], [0, -1.15], [1.08, -1]];

function bow(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const col = L.c.accessory;
  ctx.save();
  ctx.translate(ds.fx * 0.4 + rx * lerp(0.42, 0.22, ds.turn), -r * 0.86);
  ctx.rotate(0.3);
  const loop = (sgn: number) => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(sgn * r * 0.2, -r * 0.3, sgn * r * 0.48, -r * 0.18, sgn * r * 0.42, 0);
    ctx.bezierCurveTo(sgn * r * 0.48, r * 0.18, sgn * r * 0.2, r * 0.3, 0, 0);
    ctx.closePath();
    fillOutline(ds, col);
  };
  loop(-1);
  loop(1);
  ctx.beginPath();
  ellipse(ctx, 0, 0, r * 0.09, r * 0.1);
  fillOutline(ds, L.c.accessoryShade);
  ctx.restore();
}

function glasses(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.turn;
  const es = L.p.eyeScale;
  const ey = r * L.p.eyeY + ds.P.headNod * 0.32 * r;
  const nearX = ds.fx + lerp(0.36, 0.3, t) * rx;
  const farX = ds.fx - lerp(0.36, 0.22, t) * rx;
  const farS = lerp(1, 0.82, t);
  const lr = r * 0.2 * es;
  ctx.lineWidth = Math.max(1, r * 0.055);
  ctx.strokeStyle = L.c.accessory;
  ctx.fillStyle = 'rgba(190,225,255,0.22)';
  ctx.beginPath();
  ellipse(ctx, nearX, ey, lr, lr * 0.9);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ellipse(ctx, farX, ey, lr * farS * lerp(1, 0.8, t), lr * 0.9 * farS);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(nearX - lr, ey - lr * 0.1);
  ctx.quadraticCurveTo((nearX + farX) / 2, ey - lr * 0.45, farX + lr * farS * lerp(1, 0.8, t), ey - lr * 0.1);
  // arm toward the ear
  ctx.moveTo(farX - lr * farS * lerp(1, 0.8, t), ey - lr * 0.2);
  ctx.lineTo(lerp(-0.98, -0.5, t) * rx, ey + r * 0.02);
  ctx.stroke();
  // lens shine
  ctx.beginPath();
  ctx.moveTo(nearX + lr * 0.2, ey - lr * 0.55);
  ctx.lineTo(nearX + lr * 0.55, ey - lr * 0.15);
  ctx.lineWidth = Math.max(0.8, r * 0.04);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.stroke();
}

function headphones(ds: DrawState, back: boolean): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.turn;
  const col = L.c.accessory;
  const accent = L.c.top;
  const cup = (x: number, s: number) => {
    ctx.beginPath();
    roundRectPath(ctx, x - r * 0.16 * s, -r * 0.2, r * 0.32 * s, r * 0.46, r * 0.12);
    fillOutline(ds, col);
    ctx.beginPath();
    roundRectPath(ctx, x - r * 0.08 * s, -r * 0.12, r * 0.16 * s, r * 0.3, r * 0.07);
    ctx.fillStyle = accent;
    ctx.fill();
  };
  if (back) {
    if (t < 0.5) return;
    cup(lerp(1.02, 0.78, t) * rx, 0.8);
    return;
  }
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.02, rx * 1.08, r * 1.1, 0, Math.PI * 1.02, Math.PI * 1.98);
  ctx.lineCap = 'round';
  if (ds.ow > 0) {
    ctx.lineWidth = r * 0.13 + ds.ow * 2;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  ctx.lineWidth = r * 0.13;
  ctx.strokeStyle = col;
  ctx.stroke();
  cup(lerp(-1.02, -0.55, t) * rx, 1);
  if (t < 0.5) cup(1.02 * rx, 1);
}

/** Scarf around the neck with a fluttering tail (body space, after the torso). */
export function drawScarf(ds: DrawState): void {
  const { ctx, L, R } = ds;
  const col = L.c.accessory;
  const shade = L.c.accessoryShade;
  const tw = R.torsoTopW;
  const flutter = Math.sin(ds.t * 6.5 + L.traits.phase) * (0.1 + ds.move * 0.12);
  const fly = 0.15 + ds.move * 0.45;
  ctx.save();
  ctx.translate(R.chest.x, R.chest.y);
  ctx.rotate(R.spine);
  // tail
  ctx.save();
  ctx.translate(-tw * 0.15 * ds.turn, 3);
  ctx.rotate(fly + flutter);
  ctx.beginPath();
  ctx.moveTo(-2.4, 0);
  ctx.quadraticCurveTo(-3.5 + flutter * 10, 9, -2.5, 17);
  ctx.lineTo(3, 17);
  ctx.quadraticCurveTo(2 + flutter * 10, 9, 2.4, 0);
  ctx.closePath();
  fillOutline(ds, shade);
  ctx.restore();
  // wrap
  ctx.beginPath();
  roundRectPath(ctx, -tw * 0.42, -2.2, tw * 0.84, 6.2, 3);
  fillOutline(ds, col);
  ctx.beginPath();
  ctx.moveTo(-tw * 0.3, 1);
  ctx.lineTo(tw * 0.3, 1);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = shade;
  ctx.stroke();
  ctx.restore();
}

/** Cape behind the body (body space, drawn first). */
export function drawCape(ds: DrawState): void {
  const { ctx, L, R } = ds;
  const col = L.c.accessory;
  const tw = R.torsoTopW;
  const len = R.torsoLen + L.p.thigh * 0.95;
  const width = lerp(tw * 1.35, tw * 1.0, ds.turn);
  const fly = 0.06 + ds.move * 0.42 + Math.max(0, -ds.P.air) * 0;
  const wave = ds.t * (5 + ds.move * 3) + L.traits.phase;
  ctx.save();
  ctx.translate(R.chest.x - tw * 0.18 * ds.turn, R.chest.y + 1);
  ctx.rotate(R.spine * 0.5 - fly);
  const trace = () => {
    ctx.moveTo(-width * 0.38, 0);
    ctx.lineTo(width * 0.38, 0);
    ctx.quadraticCurveTo(width * 0.62, len * 0.5, width * 0.6 + Math.sin(wave) * 2, len);
    const n = 4;
    for (let i = 1; i <= n; i++) {
      const x = width * 0.6 - (width * 1.2 * i) / n;
      const y = len + Math.sin(wave + i * 1.4) * (1.6 + ds.move * 1.6);
      ctx.quadraticCurveTo(x + (width * 1.2) / n / 2, y + 2.5, x, y);
    }
    ctx.quadraticCurveTo(-width * 0.62, len * 0.5, -width * 0.38, 0);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.fillStyle = col;
  ctx.fill();
  celShade(ds, trace, L.c.accessoryShade, width * 0.35, 0);
  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

/** Small decorative helper used by crown tips etc. */
export function sparkle(ds: DrawState, x: number, y: number, s: number, alpha: number): void {
  const ctx = ds.ctx;
  ctx.beginPath();
  starPath(ctx, x, y, s, 4, 0.35, 0);
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.globalAlpha = a;
}
