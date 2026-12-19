import { mix } from '../../util/color';
import { clamp, lerp } from '../../util/validate';
import { type DrawState, circle, ellipse, fillOutline, heartPath, starPath, strokeLimb } from './paint';

/** Tails (body space, behind everything). */
export function drawTail(ds: DrawState): void {
  const { ctx, L, R } = ds;
  const sp = L.species;
  if (L.style === 'stick' && sp !== 'cat' && sp !== 'fox') return;
  const bx = R.hip.x - R.torsoBotW * lerp(0.15, 0.42, ds.turn);
  const by = R.hip.y - 4;
  const c = L.c;
  const happy = ds.F.expression === 'happy' || ds.F.expression === 'love';
  switch (sp) {
    case 'cat': {
      const sway = Math.sin(ds.t * 1.6 + L.traits.phase) * 5 - ds.move * 4;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.bezierCurveTo(bx - 16, by + 4, bx - 22 + sway * 0.4, by - 16, bx - 15 + sway, by - 30);
      if (ds.ow > 0) strokeLimb(ctx, 4.4 + ds.ow * 2, ds.oc);
      strokeLimb(ctx, L.style === 'stick' ? 3.2 : 4.4, L.style === 'stick' ? ds.oc : c.skin);
      break;
    }
    case 'dog': {
      const wag = Math.sin(ds.t * (happy ? 15 : 5)) * (happy ? 0.45 : 0.18);
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(-0.7 + wag);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-6, -4, -9, -12);
      if (ds.ow > 0) strokeLimb(ctx, 4.6 + ds.ow * 2, ds.oc);
      strokeLimb(ctx, 4.6, c.skin);
      ctx.restore();
      break;
    }
    case 'fox': {
      const sway = Math.sin(ds.t * 1.4 + L.traits.phase) * 0.12 - ds.move * 0.15;
      ctx.save();
      ctx.translate(bx, by + 2);
      ctx.rotate(0.35 + sway);
      const trace = () => {
        ctx.moveTo(0, -2);
        ctx.bezierCurveTo(-10, -12, -30, -6, -34, 4);
        ctx.bezierCurveTo(-30, 12, -12, 12, 0, 3);
        ctx.closePath();
      };
      ctx.beginPath();
      trace();
      ctx.fillStyle = c.skin;
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      trace();
      ctx.clip();
      ctx.beginPath();
      ellipse(ctx, -33, 3, 9, 12);
      ctx.fillStyle = c.belly;
      ctx.fill();
      ctx.restore();
      if (ds.ow > 0) {
        ctx.beginPath();
        trace();
        ctx.lineWidth = ds.ow;
        ctx.strokeStyle = ds.oc;
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'rabbit':
      ctx.beginPath();
      circle(ctx, bx - 1, by + 1, 5);
      fillOutline(ds, '#ffffff');
      break;
    case 'bear':
      ctx.beginPath();
      circle(ctx, bx, by + 2, 3.6);
      fillOutline(ds, c.skin);
      break;
    case 'monster': {
      if (!L.traits.tail) break;
      const sway = Math.sin(ds.t * 2 + L.traits.phase) * 4;
      ctx.beginPath();
      ctx.moveTo(bx, by + 2);
      ctx.quadraticCurveTo(bx - 14, by + 10, bx - 20, by - 2 + sway);
      if (ds.ow > 0) strokeLimb(ctx, 2.6 + ds.ow * 2, ds.oc);
      strokeLimb(ctx, 2.6, c.skin);
      ctx.save();
      ctx.translate(bx - 20, by - 2 + sway);
      ctx.rotate(-1.1);
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(4, 3);
      ctx.lineTo(-4, 3);
      ctx.closePath();
      fillOutline(ds, c.skin);
      ctx.restore();
      break;
    }
    case 'bird': {
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.translate(bx + 2, by + 4);
        ctx.rotate(-0.55 - i * 0.32 + Math.sin(ds.t * 2 + i) * 0.04);
        ctx.beginPath();
        ellipse(ctx, -7, 0, 8, 3.2);
        fillOutline(ds, i === 1 ? c.skinShade : c.skin);
        ctx.restore();
      }
      break;
    }
    default:
      break;
  }
}

/** Expression accents in head space: tears, sweat, z's, hearts, anger mark, dizzy stars. */
export function drawExpressionFx(ds: DrawState): void {
  const { ctx, F, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const t = ds.t;
  if (ds.P.dizzy > 0.01) {
    const a0 = t * 4;
    for (let i = 0; i < 3; i++) {
      const a = a0 + (i * Math.PI * 2) / 3;
      const x = Math.cos(a) * rx * 0.75;
      const y = -r * 1.12 + Math.sin(a) * r * 0.18;
      ctx.beginPath();
      starPath(ctx, x, y, r * 0.13 * ds.P.dizzy, 5, 0.45, a);
      ctx.globalAlpha = ds.P.dizzy;
      fillOutline(ds, '#ffd84a', ds.ow * 0.6);
      ctx.globalAlpha = 1;
    }
  }
  switch (F.expression) {
    case 'sad': {
      const u = (t % 1.7) / 1.7;
      const x = ds.fx + lerp(0.36, 0.3, ds.turn) * rx + r * 0.02;
      const y = r * L.p.eyeY + r * 0.15 + u * r * 0.45;
      ctx.globalAlpha = clamp(Math.sin(Math.PI * u) * 1.4);
      drop(ds, x, y, r * 0.06);
      ctx.globalAlpha = 1;
      break;
    }
    case 'scared': {
      const slide = ((t * 0.6) % 1) * r * 0.08;
      drop(ds, -rx * 0.62, -r * 0.42 + slide, r * 0.085);
      ctx.strokeStyle = 'rgba(80,110,220,0.45)';
      ctx.lineWidth = Math.max(0.8, r * 0.04);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const x = ds.fx - rx * 0.25 + i * rx * 0.2;
        ctx.beginPath();
        ctx.moveTo(x, -r * 0.62);
        ctx.lineTo(x, -r * 0.4);
        ctx.stroke();
      }
      break;
    }
    case 'sleepy': {
      ctx.fillStyle = mix(L.c.outline, '#6b7cff', 0.5);
      // one fixed font string; each z is sized with a scale so no font strings are built per frame
      ctx.font = '700 20px system-ui, sans-serif';
      for (let i = 0; i < 3; i++) {
        const u = ((t * 0.45 + i / 3) % 1);
        const size = r * (0.2 + u * 0.25);
        ctx.globalAlpha = clamp(Math.sin(Math.PI * u) * 1.3);
        ctx.save();
        ctx.translate(rx * (0.7 + u * 0.5), -r * (0.8 + u * 0.9));
        ctx.scale(size / 20, size / 20);
        ctx.fillText('z', 0, 0);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'love': {
      for (let i = 0; i < 2; i++) {
        const u = (t * 0.5 + i * 0.5) % 1;
        ctx.globalAlpha = clamp(Math.sin(Math.PI * u) * 1.3);
        ctx.beginPath();
        heartPath(ctx, rx * (0.75 + 0.15 * i) + Math.sin(u * 6 + i) * r * 0.08, -r * (0.75 + u * 0.8), r * (0.09 + 0.04 * u));
        ctx.fillStyle = '#ff4f6d';
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'angry': {
      const pulse = 1 + 0.12 * Math.sin(t * 9);
      const x = rx * 0.55 + ds.fx * 0.3;
      const y = -r * 0.62;
      const s = r * 0.11 * pulse;
      ctx.strokeStyle = '#e8364f';
      ctx.lineWidth = Math.max(1, r * 0.05);
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const cx = x + Math.cos(a) * s;
        const cy = y + Math.sin(a) * s;
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.75, a + Math.PI * 0.75, a + Math.PI * 1.25);
        ctx.stroke();
      }
      break;
    }
    default:
      break;
  }
}

function drop(ds: DrawState, x: number, y: number, s: number): void {
  const ctx = ds.ctx;
  ctx.beginPath();
  ctx.moveTo(x, y - s * 1.6);
  ctx.quadraticCurveTo(x + s * 1.1, y - s * 0.1, x, y + s);
  ctx.quadraticCurveTo(x - s * 1.1, y - s * 0.1, x, y - s * 1.6);
  ctx.closePath();
  ctx.fillStyle = '#7cc8ff';
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, s * 0.3);
  ctx.strokeStyle = 'rgba(40,80,160,0.7)';
  ctx.stroke();
}
