import { mix } from '../../util/color';
import { hash01 } from '../../util/rng';
import { lerp } from '../../util/validate';
import { type DrawState, celShade, circle, ellipse, fillOutline, roundRectPath, strokeLimb } from './paint';

const BONE = '#f3e6c8';
const INNER_EAR = '#ffb3c1';
const BEAK = '#ffa53a';

export function isBoxHead(ds: DrawState): boolean {
  return ds.L.style === 'robot' || ds.L.species === 'robot';
}

/** Head silhouette path in head space. */
export function headTrace(ds: DrawState): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const rx = ds.hrx;
  if (isBoxHead(ds) && ds.L.style !== 'stick') {
    roundRectPath(ctx, -rx, -r * 0.9, rx * 2, r * 1.8, r * 0.42);
    return;
  }
  if (ds.L.species === 'alien') {
    ctx.moveTo(0, r * 0.95);
    ctx.bezierCurveTo(rx * 0.55, r * 0.95, rx * 1.06, r * 0.28, rx * 1.07, -r * 0.15);
    ctx.bezierCurveTo(rx * 1.08, -r * 0.82, rx * 0.62, -r * 1.08, 0, -r * 1.08);
    ctx.bezierCurveTo(-rx * 0.62, -r * 1.08, -rx * 1.08, -r * 0.82, -rx * 1.07, -r * 0.15);
    ctx.bezierCurveTo(-rx * 1.06, r * 0.28, -rx * 0.55, r * 0.95, 0, r * 0.95);
    ctx.closePath();
    return;
  }
  if (ds.L.species === 'cat' || ds.L.species === 'bear' || ds.L.species === 'monster') {
    // slightly wider cheeks
    ctx.moveTo(0, r * 0.96);
    ctx.bezierCurveTo(rx * 0.72, r * 0.96, rx * 1.04, r * 0.5, rx * 1.02, -r * 0.05);
    ctx.bezierCurveTo(rx, -r * 0.62, rx * 0.58, -r * 0.98, 0, -r * 0.98);
    ctx.bezierCurveTo(-rx * 0.58, -r * 0.98, -rx, -r * 0.62, -rx * 1.02, -r * 0.05);
    ctx.bezierCurveTo(-rx * 1.04, r * 0.5, -rx * 0.72, r * 0.96, 0, r * 0.96);
    ctx.closePath();
    return;
  }
  ellipse(ctx, 0, 0, rx, r * 0.97);
}

/** Pointed ear (cat/fox): base at (x,y), rotated by ang. */
function pointedEar(ds: DrawState, x: number, y: number, ang: number, h: number, w: number, fur: string, tip: string | null): void {
  const ctx = ds.ctx;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const trace = () => {
    ctx.moveTo(-w / 2, h * 0.15);
    ctx.quadraticCurveTo(-w * 0.42, -h * 0.55, -w * 0.06, -h * 0.98);
    ctx.quadraticCurveTo(0, -h * 1.04, w * 0.06, -h * 0.98);
    ctx.quadraticCurveTo(w * 0.42, -h * 0.55, w / 2, h * 0.15);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.fillStyle = fur;
  ctx.fill();
  if (tip) {
    ctx.save();
    ctx.beginPath();
    trace();
    ctx.clip();
    ctx.fillStyle = tip;
    ctx.fillRect(-w, -h * 1.2, w * 2, h * 0.45);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.moveTo(-w * 0.26, h * 0.05);
  ctx.quadraticCurveTo(-w * 0.2, -h * 0.45, 0, -h * 0.72);
  ctx.quadraticCurveTo(w * 0.2, -h * 0.45, w * 0.26, h * 0.05);
  ctx.closePath();
  ctx.fillStyle = mix(INNER_EAR, fur, 0.25);
  ctx.fill();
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

/** Ear pair placement: front view → symmetric, three-quarter → near ear forward, far ear back. */
function earPos(ds: DrawState, spreadFront: number, yFront: number, angFront: number): { nx: number; ny: number; na: number; fx: number; fy: number; fa: number } {
  const t = ds.turn;
  const rx = ds.hrx;
  const r = ds.hr;
  return {
    nx: lerp(spreadFront, spreadFront * 0.45, t) * rx + ds.fx * 0.35,
    ny: lerp(yFront, yFront - 0.12, t) * r,
    na: lerp(angFront, angFront * 0.3, t),
    fx: lerp(-spreadFront, -spreadFront * 1.05, t) * rx,
    fy: lerp(yFront, yFront + 0.04, t) * r,
    fa: lerp(-angFront, -angFront * 1.25, t),
  };
}

/** Parts behind the head: ears, horns, antennae. */
export function drawHeadBack(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const c = L.c;
  const twitch = ds.t * 0.37 + L.traits.phase;
  const twitchA = Math.pow(Math.max(0, Math.sin(twitch * 2.3)), 30) * 0.18;
  switch (L.species) {
    case 'cat': {
      const e = earPos(ds, 0.56, -0.6, 0.32);
      pointedEar(ds, e.fx, e.fy, e.fa, r * 0.62, r * 0.56, c.skin, null);
      pointedEar(ds, e.nx, e.ny, e.na + twitchA, r * 0.62, r * 0.56, c.skin, null);
      break;
    }
    case 'fox': {
      const e = earPos(ds, 0.55, -0.58, 0.3);
      const tip = mix(c.skin, '#3a2420', 0.7);
      pointedEar(ds, e.fx, e.fy, e.fa, r * 0.82, r * 0.62, c.skin, tip);
      pointedEar(ds, e.nx, e.ny, e.na + twitchA, r * 0.82, r * 0.62, c.skin, tip);
      break;
    }
    case 'bear': {
      const e = earPos(ds, 0.66, -0.66, 0);
      roundEar(ds, e.fx, e.fy);
      roundEar(ds, e.nx, e.ny);
      break;
    }
    case 'dog': {
      // far ear peeks out behind the head once it turns away
      if (ds.turn >= 0.4) dogEar(ds, lerp(0.8, 0.62, ds.turn) * rx, 1, 0.12);
      break;
    }
    case 'rabbit': {
      const sway = Math.sin(ds.t * 1.7 + L.traits.phase) * 0.05 + ds.move * 0.08;
      const e = earPos(ds, 0.3, -1.25, 0.12);
      rabbitEar(ds, e.fx, e.fy + r * 0.1, e.fa - sway, false);
      rabbitEar(ds, e.nx, e.ny + r * 0.1, e.na - sway * 1.3, L.traits.flopEar);
      break;
    }
    case 'monster': {
      if (L.traits.horns) {
        const e = earPos(ds, 0.44, -0.8, 0.38);
        horn(ds, e.fx, e.fy, e.fa - 0.12, -1);
        horn(ds, e.nx, e.ny, e.na + 0.12, 1);
      } else {
        const e = earPos(ds, 0.62, -0.5, 0.6);
        pointedEar(ds, e.fx, e.fy, e.fa - 0.3, r * 0.42, r * 0.36, c.skin, null);
        pointedEar(ds, e.nx, e.ny, e.na + 0.3, r * 0.42, r * 0.36, c.skin, null);
      }
      break;
    }
    case 'alien': {
      const bob = Math.sin(ds.t * 2.4 + L.traits.phase) * 0.06 + ds.move * 0.05;
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        const bx = sgn * 0.3 * rx + ds.fx * 0.3;
        const tx = sgn * 0.5 * rx + ds.fx * 0.2 - bob * r;
        const ty = -1.48 * r;
        ctx.beginPath();
        ctx.moveTo(bx, -0.85 * r);
        ctx.quadraticCurveTo(bx + sgn * 0.05 * r, -1.25 * r, tx, ty);
        if (ds.ow > 0) strokeLimb(ctx, r * 0.07 + ds.ow * 2, ds.oc);
        strokeLimb(ctx, r * 0.07, c.skinShade);
        ctx.beginPath();
        circle(ctx, tx, ty, r * 0.11);
        fillOutline(ds, c.led === '#5ef2ff' ? '#c6ff5e' : c.led);
        ctx.beginPath();
        circle(ctx, tx - r * 0.03, ty - r * 0.035, r * 0.035);
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.fill();
      }
      break;
    }
    case 'robot': {
      if (L.style === 'stick') break;
      const blink = 0.5 + 0.5 * Math.sin(ds.t * 4 + L.traits.phase);
      ctx.beginPath();
      ctx.moveTo(0, -0.88 * r);
      ctx.lineTo(0, -1.32 * r);
      if (ds.ow > 0) strokeLimb(ctx, r * 0.07 + ds.ow * 2, ds.oc);
      strokeLimb(ctx, r * 0.07, c.metalShade);
      ctx.beginPath();
      circle(ctx, 0, -1.36 * r, r * 0.11);
      fillOutline(ds, mix('#ff5a5a', '#ffd0d0', blink * 0.5));
      break;
    }
    default:
      break;
  }
}

function rabbitEar(ds: DrawState, x: number, y: number, ang: number, flop: boolean): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const c = ds.L.c;
  ctx.save();
  ctx.translate(x, y + r * 0.45);
  ctx.rotate(ang);
  const len = r * 0.68;
  const w = r * 0.17;
  const drawPart = (h: number, inner: boolean) => {
    ctx.beginPath();
    ellipse(ctx, 0, -h, w, h);
    fillOutline(ds, c.skin);
    if (inner) {
      ctx.beginPath();
      ellipse(ctx, 0, -h * 1.02, w * 0.5, h * 0.76);
      ctx.fillStyle = mix(INNER_EAR, c.skin, 0.2);
      ctx.fill();
    }
  };
  if (flop) {
    drawPart(len * 0.55, true);
    ctx.translate(0, -len * 1.0);
    ctx.rotate(-2.1);
    ctx.translate(0, len * 0.05);
    drawPart(len * 0.5, false);
  } else {
    drawPart(len, true);
  }
  ctx.restore();
}

function horn(ds: DrawState, x: number, y: number, ang: number, sgn: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(-r * 0.19, r * 0.05);
  ctx.quadraticCurveTo(-r * 0.18, -r * 0.58, sgn * r * 0.3, -r * 0.95);
  ctx.quadraticCurveTo(r * 0.03, -r * 0.44, r * 0.19, r * 0.05);
  ctx.closePath();
  fillOutline(ds, BONE);
  ctx.beginPath();
  ctx.moveTo(-r * 0.17, -r * 0.24);
  ctx.quadraticCurveTo(0, -r * 0.15, r * 0.16, -r * 0.26);
  ctx.lineWidth = Math.max(0.8, r * 0.035);
  ctx.strokeStyle = '#d9c49b';
  ctx.stroke();
  ctx.restore();
}

/** Base head: silhouette fill, cel shade, outline. */
export function drawHeadShape(ds: DrawState): void {
  const { ctx, L } = ds;
  const box = isBoxHead(ds) && L.style !== 'stick';
  const base = box ? L.c.metal : L.c.skin;
  const shade = box ? L.c.metalShade : L.c.skinShade;
  const trace = () => headTrace(ds);
  ctx.beginPath();
  trace();
  ctx.fillStyle = base;
  ctx.fill();
  if (L.species === 'monster' && L.traits.spots) {
    ctx.save();
    ctx.beginPath();
    trace();
    ctx.clip();
    ctx.fillStyle = mix(L.c.skin, '#ffffff', 0.28);
    for (let i = 0; i < 4; i++) {
      const a = hash01(L.seed, i * 3) * Math.PI * 2;
      const d = 0.55 + hash01(L.seed, i * 3 + 1) * 0.35;
      const sr = (0.09 + hash01(L.seed, i * 3 + 2) * 0.08) * ds.hr;
      if (Math.sin(a) > 0.1 && Math.abs(Math.cos(a)) < 0.6) continue;
      ctx.beginPath();
      circle(ctx, Math.cos(a) * d * ds.hrx - ds.fx * 0.2, Math.sin(a) * d * ds.hr, sr);
      ctx.fill();
    }
    ctx.restore();
  }
  if (L.style !== 'stick') celShade(ds, trace, shade, ds.hr * 0.16, -ds.hr * 0.12);
  const ow = L.style === 'stick' ? Math.max(ds.ow, L.p.armW * 0.65) : ds.ow;
  if (ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
}

/** Parts in front of the head shape (before the face): human ears, dog ears, muzzles, fox mask, bird tuft. */
export function drawHeadFront(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.turn;
  const c = L.c;
  switch (L.species) {
    case 'human': {
      if (isBoxHead(ds)) break;
      const ex = lerp(-0.98, -0.56, t) * rx;
      const ey = r * 0.12;
      const ear = (x: number, d: number) => {
        ctx.beginPath();
        ellipse(ctx, x, ey, r * 0.13, r * 0.18);
        fillOutline(ds, c.skin);
        ctx.beginPath();
        ctx.arc(x + d * r * 0.02, ey, r * 0.07, -1.2, 1.2);
        ctx.lineWidth = Math.max(0.8, r * 0.035);
        ctx.strokeStyle = c.skinShade;
        ctx.lineCap = 'round';
        ctx.stroke();
      };
      ear(ex, -1);
      if (t < 0.35) ear(-ex, 1);
      break;
    }
    case 'dog': {
      dogEar(ds, lerp(-0.8, -0.66, t) * rx, -1, lerp(0.3, 0.42, t));
      if (t < 0.4) dogEar(ds, 0.8 * rx, 1, 0.3);
      muzzle(ds, 0.32, 0.23, 0.36);
      break;
    }
    case 'bear':
      muzzle(ds, 0.29, 0.21, 0.34);
      break;
    case 'fox': {
      ctx.save();
      ctx.beginPath();
      headTrace(ds);
      ctx.clip();
      ctx.beginPath();
      const fx = ds.fx;
      ctx.moveTo(-rx * 1.1, r * 0.08);
      ctx.quadraticCurveTo(fx - rx * 0.35, r * 0.05, fx, r * 0.2);
      ctx.quadraticCurveTo(fx + rx * 0.35, r * 0.05, rx * 1.1, r * 0.08);
      ctx.lineTo(rx * 1.2, r * 1.2);
      ctx.lineTo(-rx * 1.2, r * 1.2);
      ctx.closePath();
      ctx.fillStyle = c.belly;
      ctx.fill();
      ctx.restore();
      // cheek tufts
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        if (sgn > 0 && t > 0.8) continue;
        const bx = sgn * rx * (sgn > 0 ? lerp(0.98, 1.02, t) : lerp(0.98, 0.9, t));
        ctx.beginPath();
        ctx.moveTo(bx, r * 0.05);
        ctx.lineTo(bx + sgn * r * 0.26, r * 0.32);
        ctx.lineTo(bx - sgn * r * 0.02, r * 0.5);
        ctx.closePath();
        fillOutline(ds, c.belly);
      }
      break;
    }
    case 'bird': {
      const tuft = Math.sin(ds.t * 3 + L.traits.phase) * 0.08;
      for (let i = -1; i <= 1; i++) {
        ctx.save();
        ctx.translate(ds.fx * 0.2 + i * r * 0.1, -r * 0.9);
        ctx.rotate(i * 0.38 + tuft - 0.15);
        ctx.beginPath();
        ellipse(ctx, 0, -r * 0.18, r * 0.07, r * 0.2);
        fillOutline(ds, c.skinShade);
        ctx.restore();
      }
      break;
    }
    case 'robot': {
      if (L.style === 'stick') break;
      // ear bolts
      for (let sgn = -1; sgn <= 1; sgn += 2) {
        if (sgn > 0 && t > 0.6) continue;
        const x = sgn > 0 ? rx : lerp(-rx, -rx * 0.92, t);
        ctx.beginPath();
        roundRectPath(ctx, x - r * 0.08, -r * 0.2, r * 0.16, r * 0.4, r * 0.06);
        fillOutline(ds, c.metalShade);
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Floppy dog ear hanging from the upper side of the head. sgn -1 = left/back side, +1 = right side;
 * `flare` swings the tip outward so the ear breaks the head silhouette and reads as an ear.
 */
export function dogEar(ds: DrawState, x: number, sgn: number, flare: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const L = ds.L;
  const swing = Math.sin(ds.t * 2.1 + L.traits.phase) * 0.05 + ds.move * 0.12;
  ctx.save();
  ctx.translate(x, -r * 0.64);
  ctx.rotate(-sgn * (flare + swing));
  ctx.beginPath();
  ctx.moveTo(-r * 0.15, 0);
  ctx.bezierCurveTo(-r * 0.36, r * 0.3, -r * 0.32, r * 0.92, -r * 0.02, r * 0.98);
  ctx.bezierCurveTo(r * 0.27, r * 1.02, r * 0.32, r * 0.32, r * 0.15, 0);
  ctx.closePath();
  fillOutline(ds, mix(L.c.skin, '#3b2a22', 0.38));
  ctx.restore();
}

/** Round bear ear with a lighter inner disc. */
function roundEar(ds: DrawState, x: number, y: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  ctx.beginPath();
  circle(ctx, x, y, r * 0.29);
  fillOutline(ds, ds.L.c.skin);
  ctx.beginPath();
  circle(ctx, x + r * 0.02, y + r * 0.03, r * 0.15);
  ctx.fillStyle = mix(ds.L.c.belly, INNER_EAR, 0.2);
  ctx.fill();
}

function muzzle(ds: DrawState, w: number, h: number, y: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const x = ds.fx * 1.15;
  ctx.beginPath();
  ellipse(ctx, x, r * y, r * w, r * h);
  ctx.fillStyle = ds.L.c.belly;
  ctx.fill();
  if (ds.ow > 0) {
    ctx.lineWidth = ds.ow * 0.6;
    ctx.strokeStyle = ds.oc;
    ctx.globalAlpha = 0.35;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

export { BEAK };
