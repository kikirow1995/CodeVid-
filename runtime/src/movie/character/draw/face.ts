import type { Expression } from '../../../api';
import { luminance, mix } from '../../util/color';
import { clamp, lerp } from '../../util/validate';
import { BEAK, isBoxHead } from './head';
import { type DrawState, circle, ellipse, heartPath, roundRectPath } from './paint';

type EyeKind = 'bean' | 'wide' | 'happy' | 'heart' | 'half' | 'angry' | 'sad' | 'squint';

const HEART = '#ff4f6d';
const lumCache = new Map<string, boolean>();
function lightIris(c: string): boolean {
  let v = lumCache.get(c);
  if (v === undefined) {
    v = luminance(c) > 0.09;
    lumCache.set(c, v);
  }
  return v;
}

function eyeKinds(e: Expression): [EyeKind, EyeKind] {
  switch (e) {
    case 'happy':
      return ['happy', 'happy'];
    case 'sad':
      return ['sad', 'sad'];
    case 'angry':
      return ['angry', 'angry'];
    case 'surprised':
    case 'scared':
      return ['wide', 'wide'];
    case 'wink':
      return ['happy', 'bean'];
    case 'love':
      return ['heart', 'heart'];
    case 'sleepy':
      return ['half', 'half'];
    default:
      return ['bean', 'bean'];
  }
}

interface MouthShape {
  /** Minimum openness from the expression. */
  open: number;
  /** Smile curvature (+ smile, − frown). */
  curve: number;
  /** Width factor. */
  width: number;
  round: boolean;
  teeth: boolean;
  tongue: boolean;
}

function mouthShape(e: Expression): MouthShape {
  switch (e) {
    case 'happy':
      return { open: 0.6, curve: 1, width: 1.15, round: false, teeth: false, tongue: true };
    case 'sad':
      return { open: 0, curve: -0.75, width: 0.85, round: false, teeth: false, tongue: false };
    case 'angry':
      return { open: 0.28, curve: -0.45, width: 1.05, round: false, teeth: true, tongue: false };
    case 'surprised':
      return { open: 0.6, curve: 0, width: 0.6, round: true, teeth: false, tongue: false };
    case 'wink':
      return { open: 0.35, curve: 0.9, width: 1, round: false, teeth: false, tongue: true };
    case 'love':
      return { open: 0.45, curve: 1, width: 1, round: false, teeth: false, tongue: true };
    case 'scared':
      return { open: 0.32, curve: -0.35, width: 0.95, round: false, teeth: true, tongue: false };
    case 'sleepy':
      return { open: 0.12, curve: 0, width: 0.5, round: true, teeth: false, tongue: false };
    default:
      return { open: 0, curve: 0.5, width: 0.9, round: false, teeth: false, tongue: false };
  }
}

function blushAmount(e: Expression, style: string): number {
  const base = style === 'flat' || style === 'stick' ? 0.6 : 1;
  switch (e) {
    case 'love':
      return 0.62 * base;
    case 'happy':
    case 'wink':
      return 0.45 * base;
    case 'angry':
      return 0.32 * base;
    case 'scared':
      return 0;
    case 'sleepy':
      return 0.3 * base;
    default:
      return 0.24 * base;
  }
}

/** Draw the face in head space (origin = head centre). */
export function drawFace(ds: DrawState): void {
  const { L, F } = ds;
  if (isBoxHead(ds) && L.style !== 'stick') {
    drawLedFace(ds);
    return;
  }
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.turn;
  const nod = ds.P.headNod * 0.32 * r;
  const es = L.p.eyeScale * (L.species === 'alien' ? 1.05 : 1);
  const ey = r * L.p.eyeY + nod + F.lookY * r * 0.03;
  const lookX = F.lookX * r * 0.045;
  const nearX = ds.fx + lerp(0.38, 0.32, t) * rx + lookX;
  const farX = ds.fx - lerp(0.38, 0.24, t) * rx + lookX;
  const farS = lerp(1, 0.86, t);
  const expr = F.expression;
  const [kN, kF] = F.squint > 0.5 ? (['squint', 'squint'] as const) : eyeKinds(expr);

  // Cheeks first (under the eyes).
  const blush = blushAmount(expr, L.style);
  if (blush > 0 && L.species !== 'bird') {
    const ctx = ds.ctx;
    ctx.fillStyle = L.c.blush;
    ctx.globalAlpha = blush;
    const cy = ey + r * 0.28 * es;
    ctx.beginPath();
    ellipse(ctx, nearX + r * 0.06, cy, r * 0.13, r * 0.075);
    ctx.fill();
    ctx.beginPath();
    ellipse(ctx, farX - r * 0.05 * farS, cy, r * 0.13 * farS * lerp(1, 0.7, t), r * 0.075);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  if (L.species === 'monster' && L.traits.eyes !== 2) {
    if (L.traits.eyes === 1) eye(ds, ds.fx * 0.7 + lookX, ey - r * 0.08, es * 1.7, kN === 'happy' || kN === 'heart' ? kN : kN === 'bean' ? 'wide' : kN, true);
    else {
      eye(ds, nearX, ey, es * 0.85, kN, true);
      eye(ds, farX, ey, es * 0.85 * farS, kF, false);
      eye(ds, (nearX + farX) / 2, ey - r * 0.3, es * 0.75, kN, true);
    }
  } else if (L.species === 'alien') {
    alienEye(ds, nearX, ey, es, 1, kN);
    alienEye(ds, farX, ey, es * farS, -1, kF);
  } else {
    eye(ds, nearX, ey, es, kN, true);
    eye(ds, farX, ey, es * farS, kF, false);
  }

  if (L.species !== 'robot' && L.style !== 'stick' && L.species !== 'bird') brows(ds, nearX, farX, ey, es, farS, expr);
  nose(ds, ey);
  mouth(ds, ey);
}

function eye(ds: DrawState, x: number, y: number, s: number, kind: EyeKind, near: boolean): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const F = ds.F;
  const ink = ds.L.c.eyes;
  const dark = lightIris(ink) ? '#1f1a29' : ink;
  const rx = r * 0.133 * s;
  const ry = r * 0.186 * s;
  const stickLike = ds.L.style === 'stick' || ds.L.style === 'flat';
  const lw = Math.max(0.9, r * 0.055 * s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'happy' || kind === 'squint') {
    ctx.beginPath();
    if (kind === 'happy') {
      ctx.moveTo(x - rx * 1.05, y + ry * 0.2);
      ctx.quadraticCurveTo(x, y - ry * 0.95, x + rx * 1.05, y + ry * 0.2);
    } else {
      const d = near ? 1 : -1;
      ctx.moveTo(x - rx * d, y - ry * 0.6);
      ctx.lineTo(x + rx * 0.9 * d, y);
      ctx.lineTo(x - rx * d, y + ry * 0.6);
    }
    ctx.lineWidth = lw;
    ctx.strokeStyle = dark;
    ctx.stroke();
    return;
  }
  if (kind === 'heart') {
    const pulse = 1 + 0.08 * Math.sin(ds.t * 7);
    ctx.beginPath();
    heartPath(ctx, x, y, r * 0.12 * s * pulse);
    ctx.fillStyle = HEART;
    ctx.fill();
    ctx.beginPath();
    circle(ctx, x - r * 0.045 * s, y - r * 0.04 * s, r * 0.028 * s);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();
    return;
  }
  const blink = clamp(F.blink);
  if (kind === 'wide') {
    const wr = rx * 1.3;
    const hr = ry * 1.18 * (1 - blink * 0.9);
    ctx.beginPath();
    ellipse(ctx, x, y, wr, hr);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = Math.max(0.7, lw * 0.55);
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
    if (blink < 0.7) {
      const scared = F.expression === 'scared';
      const jitter = scared ? Math.sin(ds.t * 47) * r * 0.008 : 0;
      const pr = r * (scared ? 0.038 : 0.052) * s;
      ctx.beginPath();
      circle(ctx, x + F.lookX * wr * 0.35 + jitter, y + F.lookY * hr * 0.3, pr);
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.beginPath();
      circle(ctx, x + F.lookX * wr * 0.35 + pr * 0.45 + jitter, y - pr * 0.5, pr * 0.42);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    return;
  }

  // bean / half / angry / sad
  let h = ry * (1 - blink * 0.92);
  if (h < ry * 0.14 || (kind === 'half' && blink > 0.5)) {
    ctx.beginPath();
    ctx.moveTo(x - rx, y + ry * 0.05);
    ctx.quadraticCurveTo(x, y + ry * 0.4, x + rx, y + ry * 0.05);
    ctx.lineWidth = lw;
    ctx.strokeStyle = dark;
    ctx.stroke();
    return;
  }
  ctx.save();
  if (kind === 'half' || kind === 'angry' || kind === 'sad') {
    // lid cut: keep the part of the eye below a (possibly slanted) line
    const inner = near ? -1 : 1;
    let yIn = y - h * 2;
    let yOut = y - h * 2;
    if (kind === 'half') yIn = yOut = y - h * 0.05;
    if (kind === 'angry') {
      yIn = y - h * 0.05;
      yOut = y - h * 0.75;
    }
    if (kind === 'sad') {
      yIn = y - h * 0.8;
      yOut = y - h * 0.1;
    }
    const xa = x + inner * rx * 1.6;
    const xb = x - inner * rx * 1.6;
    ctx.beginPath();
    ctx.moveTo(xa, yIn);
    ctx.lineTo(xb, yOut);
    ctx.lineTo(xb, y + h * 2);
    ctx.lineTo(xa, y + h * 2);
    ctx.closePath();
    ctx.clip();
  }
  ctx.beginPath();
  ellipse(ctx, x, y, rx, h);
  ctx.fillStyle = lightIris(ink) ? ink : dark;
  ctx.fill();
  if (lightIris(ink)) {
    ctx.beginPath();
    ellipse(ctx, x + F.lookX * rx * 0.2, y + h * 0.1, rx * 0.55, h * 0.58);
    ctx.fillStyle = '#1f1a29';
    ctx.fill();
  }
  if (!stickLike || s > 0.8) {
    ctx.beginPath();
    circle(ctx, x + rx * 0.32, y - h * 0.36, rx * (kind === 'sad' ? 0.5 : 0.42));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    circle(ctx, x - rx * 0.3, y + h * 0.38, rx * 0.18);
    ctx.fill();
  }
  ctx.restore();
  if (kind === 'half' || kind === 'angry' || kind === 'sad') {
    // lid line
    const inner = near ? -1 : 1;
    let yIn = y - h * 0.05;
    let yOut = y - h * 0.05;
    if (kind === 'angry') yOut = y - h * 0.75;
    if (kind === 'sad') {
      yIn = y - h * 0.8;
      yOut = y - h * 0.1;
    }
    if (kind === 'half' || kind === 'angry' || kind === 'sad') {
      const k = kind === 'half' ? 1.05 : 1.15;
      ctx.beginPath();
      ctx.moveTo(x + inner * rx * k, yIn + (yOut - yIn) * ((1 - k) / 2 + 0));
      ctx.lineTo(x - inner * rx * k, yOut);
      ctx.lineWidth = Math.max(0.8, lw * 0.75);
      ctx.strokeStyle = dark;
      ctx.stroke();
    }
  }
}

function alienEye(ds: DrawState, x: number, y: number, s: number, side: number, kind: EyeKind): void {
  if (kind === 'happy' || kind === 'heart' || kind === 'squint') {
    eye(ds, x, y, s * 1.2, kind, side > 0);
    return;
  }
  const ctx = ds.ctx;
  const r = ds.hr;
  const blink = clamp(ds.F.blink);
  const h = r * 0.13 * s * (1 - blink * 0.9) * (kind === 'wide' ? 1.25 : kind === 'half' ? 0.55 : 1);
  ctx.beginPath();
  ellipse(ctx, x, y, r * 0.17 * s, h, side * (kind === 'angry' ? -0.45 : kind === 'sad' ? 0.55 : 0.32));
  ctx.fillStyle = '#16121f';
  ctx.fill();
  ctx.beginPath();
  circle(ctx, x + r * 0.05 * s, y - h * 0.35, r * 0.045 * s);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fill();
  ctx.beginPath();
  circle(ctx, x - r * 0.06 * s, y + h * 0.3, r * 0.02 * s);
  ctx.fill();
}

function brows(ds: DrawState, nx: number, fxp: number, ey: number, es: number, farS: number, e: Expression): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  let inner = 0;
  let outer = 0;
  let lift = 0;
  switch (e) {
    case 'happy':
      lift = -0.03;
      break;
    case 'sad':
      inner = -0.08;
      outer = 0.04;
      break;
    case 'angry':
      inner = 0.08;
      outer = -0.05;
      break;
    case 'surprised':
      lift = -0.1;
      break;
    case 'scared':
      inner = -0.09;
      outer = 0.02;
      lift = -0.07;
      break;
    case 'love':
      lift = -0.04;
      break;
    case 'sleepy':
      lift = 0.04;
      break;
    default:
      break;
  }
  const by = ey - r * 0.34 * es + lift * r;
  const w = r * 0.13 * es;
  const thick = Math.max(1, r * 0.06 * es);
  ctx.lineCap = 'round';
  ctx.strokeStyle = ds.L.c.brow;
  for (let i = 0; i < 2; i++) {
    const near = i === 0;
    const x = near ? nx : fxp;
    const s = near ? 1 : farS;
    const dir = near ? -1 : 1;
    let iy = inner;
    let oy = outer;
    if (e === 'wink' && near) iy = oy = 0.03;
    const x1 = x + dir * w * s;
    const x2 = x - dir * w * s;
    const y1 = by + iy * r;
    const y2 = by + oy * r;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo((x1 + x2) / 2, Math.min(y1, y2) - r * 0.035, x2, y2);
    ctx.lineWidth = thick * s;
    ctx.stroke();
  }
}

function nose(ds: DrawState, ey: number): void {
  const ctx = ds.ctx;
  const L = ds.L;
  const r = ds.hr;
  const t = ds.turn;
  const x = ds.fx + t * r * 0.1;
  const y = ey + r * 0.2;
  switch (L.species) {
    case 'human':
      if (L.style === 'stick') return;
      ctx.beginPath();
      ellipse(ctx, x + t * r * 0.04, y, r * 0.05, r * 0.035);
      ctx.fillStyle = L.c.nose;
      ctx.fill();
      return;
    case 'cat':
    case 'rabbit': {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.06, y - r * 0.02);
      ctx.lineTo(x + r * 0.06, y - r * 0.02);
      ctx.lineTo(x, y + r * 0.05);
      ctx.closePath();
      ctx.fillStyle = '#ff8fa3';
      ctx.fill();
      if (ds.ow > 0 || L.style === 'flat') {
        // whiskers
        ctx.lineWidth = Math.max(0.6, r * 0.025);
        ctx.strokeStyle = L.style === 'flat' ? 'rgba(40,30,60,0.45)' : ds.oc;
        ctx.globalAlpha = 0.7;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(x + r * 0.2, y + r * 0.08 + i * r * 0.06);
          ctx.lineTo(x + r * 0.46, y + r * 0.04 + i * r * 0.11);
          if (t < 0.7) {
            ctx.moveTo(x - r * 0.2, y + r * 0.08 + i * r * 0.06);
            ctx.lineTo(x - r * 0.46 * (1 - t * 0.5), y + r * 0.04 + i * r * 0.11);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      return;
    }
    case 'dog':
    case 'bear': {
      const mx = ds.fx * 1.15;
      ctx.beginPath();
      ellipse(ctx, mx + t * r * 0.05, r * 0.22, r * (L.species === 'dog' ? 0.11 : 0.085), r * 0.07);
      ctx.fillStyle = '#2b2026';
      ctx.fill();
      ctx.beginPath();
      circle(ctx, mx + t * r * 0.05 - r * 0.025, r * 0.2, r * 0.025);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fill();
      return;
    }
    case 'fox': {
      ctx.beginPath();
      ellipse(ctx, ds.fx + t * r * 0.08, r * 0.2, r * 0.07, r * 0.05);
      ctx.fillStyle = '#2b2026';
      ctx.fill();
      return;
    }
    default:
      return;
  }
}

function mouth(ds: DrawState, ey: number): void {
  const ctx = ds.ctx;
  const L = ds.L;
  const F = ds.F;
  const r = ds.hr;
  const t = ds.turn;
  const shape = mouthShape(F.expression);
  const open = clamp(Math.max(F.mouth, shape.open * (F.mouth > 0.05 ? 0.6 : 1), ds.P.mouth));
  if (L.species === 'bird') {
    beak(ds, ey, open);
    return;
  }
  const muzzled = L.species === 'dog' || L.species === 'bear';
  const x = (muzzled ? ds.fx * 1.15 : ds.fx) + t * r * 0.06;
  const y = muzzled ? r * 0.44 : ey + r * (L.style === 'chibi' ? 0.38 : 0.42);
  const w = r * 0.3 * shape.width * (L.species === 'monster' ? 1.5 : L.species === 'alien' ? 0.7 : 1) * lerp(1, 0.9, t);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ink = ds.ow > 0 && L.style !== 'flat' ? ds.oc : '#3a2433';

  if (open < 0.06) {
    ctx.beginPath();
    if (L.species === 'cat' || L.species === 'rabbit') {
      ctx.moveTo(x - w * 0.55, y - r * 0.02);
      ctx.quadraticCurveTo(x - w * 0.27, y + r * 0.07 * Math.max(0.3, shape.curve + 0.5), x, y - r * 0.02);
      ctx.quadraticCurveTo(x + w * 0.27, y + r * 0.07 * Math.max(0.3, shape.curve + 0.5), x + w * 0.55, y - r * 0.02);
    } else {
      ctx.moveTo(x - w / 2, y);
      ctx.quadraticCurveTo(x, y + shape.curve * r * 0.14, x + w / 2, y);
    }
    ctx.lineWidth = Math.max(0.9, r * 0.05);
    ctx.strokeStyle = ink;
    ctx.stroke();
    if (L.species === 'rabbit') teethBelow(ds, x, y + r * 0.02);
    if (L.species === 'monster') fangs(ds, x, y, w, 0);
    return;
  }

  const trace = () => {
    if (shape.round) {
      ellipse(ctx, x, y + r * 0.02, w * (0.32 + 0.25 * open), r * (0.06 + 0.12 * open));
      return;
    }
    const oh = r * 0.2 * open;
    const topC = y - shape.curve * r * 0.04;
    ctx.moveTo(x - w / 2, y);
    ctx.quadraticCurveTo(x, topC + shape.curve * r * 0.06, x + w / 2, y);
    ctx.quadraticCurveTo(x + w * 0.42, y + oh * (0.9 + shape.curve * 0.4), x, y + oh * (1.1 + shape.curve * 0.5));
    ctx.quadraticCurveTo(x - w * 0.42, y + oh * (0.9 + shape.curve * 0.4), x - w / 2, y);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.fillStyle = L.c.mouth;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  if (shape.tongue || open > 0.4) {
    ctx.beginPath();
    ellipse(ctx, x + w * 0.08, y + r * 0.2 * open * 1.05, w * 0.32, r * 0.1 * Math.max(0.5, open));
    ctx.fillStyle = L.c.tongue;
    ctx.fill();
  }
  if (shape.teeth || L.species === 'monster') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - w, y - r * 0.2, w * 2, r * 0.2 + r * 0.045);
  }
  ctx.restore();
  ctx.beginPath();
  trace();
  ctx.lineWidth = Math.max(0.8, r * 0.04);
  ctx.strokeStyle = ink;
  ctx.stroke();
  if (L.species === 'monster') fangs(ds, x, y, w, open);
}

function teethBelow(ds: DrawState, x: number, y: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  ctx.beginPath();
  roundRectPath(ctx, x - r * 0.07, y, r * 0.14, r * 0.1, r * 0.02);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, r * 0.022);
  ctx.strokeStyle = ds.oc;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + r * 0.1);
  ctx.stroke();
}

function fangs(ds: DrawState, x: number, y: number, w: number, open: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = ds.oc;
  ctx.lineWidth = Math.max(0.6, r * 0.02);
  const len = r * (0.1 + open * 0.03);
  for (let sgn = -1; sgn <= 1; sgn += 2) {
    const fx = x + sgn * w * 0.28;
    ctx.beginPath();
    ctx.moveTo(fx - r * 0.045, y - r * 0.005);
    ctx.lineTo(fx + r * 0.045, y - r * 0.005);
    ctx.lineTo(fx, y + len);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

function beak(ds: DrawState, ey: number, open: number): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const t = ds.turn;
  const x = ds.fx * 1.05;
  const y = ey + r * 0.22;
  const len = r * lerp(0.2, 0.42, t);
  const w = r * lerp(0.2, 0.15, t);
  const col = BEAK;
  const shade = mix(BEAK, '#8a3b12', 0.35);
  // lower beak
  ctx.beginPath();
  ctx.moveTo(x - w * 0.9, y);
  ctx.lineTo(x + len * 0.85, y + open * r * 0.12);
  ctx.lineTo(x - w * 0.2, y + w * 0.9 + open * r * 0.15);
  ctx.closePath();
  ctx.fillStyle = shade;
  ctx.fill();
  if (ds.ow > 0) {
    ctx.lineWidth = ds.ow * 0.8;
    ctx.strokeStyle = ds.oc;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  // upper beak
  ctx.beginPath();
  ctx.moveTo(x - w, y + w * 0.1);
  ctx.quadraticCurveTo(x - w * 0.6, y - w * 0.95, x + len * 0.2, y - w * 0.6);
  ctx.quadraticCurveTo(x + len * 0.8, y - w * 0.2, x + len, y + w * 0.1);
  ctx.quadraticCurveTo(x + len * 0.4, y + w * 0.35, x - w, y + w * 0.1);
  ctx.closePath();
  ctx.fillStyle = col;
  ctx.fill();
  if (ds.ow > 0) {
    ctx.lineWidth = ds.ow * 0.8;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
}

/** Robot / box-head face: dark visor with LED eyes and mouth. */
function drawLedFace(ds: DrawState): void {
  const ctx = ds.ctx;
  const r = ds.hr;
  const rx = ds.hrx;
  const F = ds.F;
  const t = ds.turn;
  const led = ds.L.c.led;
  const vx = ds.fx * 0.7 - rx * 0.66;
  const vw = rx * 1.32;
  const vy = -r * 0.42 + ds.P.headNod * r * 0.15;
  const vh = r * 0.86;
  ctx.beginPath();
  roundRectPath(ctx, vx, vy, vw, vh, r * 0.26);
  ctx.fillStyle = '#1d2233';
  ctx.fill();
  if (ds.ow > 0) {
    ctx.lineWidth = ds.ow * 0.8;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  // glass sheen
  ctx.beginPath();
  ctx.moveTo(vx + vw * 0.12, vy + vh * 0.18);
  ctx.lineTo(vx + vw * 0.3, vy + vh * 0.18);
  ctx.lineWidth = r * 0.045;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineCap = 'round';
  ctx.stroke();

  const cx = vx + vw / 2 + F.lookX * r * 0.05;
  const ey = vy + vh * 0.42 + F.lookY * r * 0.03;
  const dx = rx * lerp(0.3, 0.26, t);
  const kinds = F.squint > 0.5 ? (['squint', 'squint'] as const) : eyeKinds(F.expression);
  ctx.fillStyle = led;
  ctx.strokeStyle = led;
  ctx.lineWidth = r * 0.08;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const x = cx + (i === 0 ? dx : -dx * lerp(1, 0.85, t));
    const k = kinds[i];
    const s = i === 0 ? 1 : lerp(1, 0.88, t);
    const blink = clamp(F.blink);
    ctx.beginPath();
    if (k === 'happy') {
      ctx.moveTo(x - r * 0.12 * s, ey + r * 0.05);
      ctx.lineTo(x, ey - r * 0.08);
      ctx.lineTo(x + r * 0.12 * s, ey + r * 0.05);
      ctx.stroke();
    } else if (k === 'heart') {
      heartPath(ctx, x, ey, r * 0.12 * s);
      ctx.fillStyle = '#ff6b8a';
      ctx.fill();
      ctx.fillStyle = led;
    } else if (k === 'squint') {
      ctx.moveTo(x - r * 0.1, ey - r * 0.08);
      ctx.lineTo(x + r * 0.08, ey);
      ctx.lineTo(x - r * 0.1, ey + r * 0.08);
      ctx.stroke();
    } else if (k === 'wide') {
      circle(ctx, x, ey, r * 0.13 * s * (1 - blink * 0.85));
      ctx.fill();
    } else {
      const h = r * (k === 'half' ? 0.07 : 0.2) * (1 - blink * 0.85);
      const w = r * 0.13 * s;
      const tilt = k === 'angry' ? (i === 0 ? 0.35 : -0.35) : k === 'sad' ? (i === 0 ? -0.35 : 0.35) : 0;
      ctx.save();
      ctx.translate(x, ey);
      ctx.rotate(tilt);
      ctx.beginPath();
      roundRectPath(ctx, -w / 2, -h / 2, w, Math.max(r * 0.03, h), r * 0.05);
      ctx.fill();
      ctx.restore();
    }
  }
  // LED mouth
  const open = clamp(Math.max(F.mouth, ds.P.mouth, F.expression === 'happy' ? 0.3 : 0));
  const my = vy + vh * 0.78;
  const mw = rx * 0.42;
  ctx.beginPath();
  if (open > 0.06) {
    roundRectPath(ctx, cx - mw / 2, my - r * 0.04 * open - r * 0.02, mw, r * 0.04 + r * 0.1 * open, r * 0.04);
    ctx.fill();
  } else {
    const curve = mouthShape(F.expression).curve;
    ctx.moveTo(cx - mw / 2, my);
    ctx.quadraticCurveTo(cx, my + curve * r * 0.09, cx + mw / 2, my);
    ctx.lineWidth = r * 0.05;
    ctx.stroke();
  }
}
