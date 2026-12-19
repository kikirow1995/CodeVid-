import { lerp } from '../../util/validate';
import { isBoxHead } from './head';
import { type DrawState, celShade, circle, ellipse, fillOutline } from './paint';

const TAU = Math.PI * 2;

function hasHair(ds: DrawState): boolean {
  const L = ds.L;
  if (L.hairStyle === 'bald') return false;
  if (isBoxHead(ds) && L.style !== 'stick') return false;
  return true;
}

/** Hair that sits behind the head (long hair mass, buns, ponytails, afro volume). */
export function drawHairBack(ds: DrawState): void {
  if (!hasHair(ds)) return;
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const c = L.c;
  const t = ds.turn;
  const sway = Math.sin(ds.t * 1.9 + L.traits.phase) * 0.04 + ds.move * 0.06;
  switch (L.hairStyle) {
    case 'long': {
      const bx = -t * rx * 0.18;
      const bottom = r * 1.55;
      const trace = () => {
        ctx.moveTo(bx - rx * 1.02, -r * 0.2);
        ctx.ellipse(bx, -r * 0.08, rx * 1.1, r * 1.04, 0, Math.PI, TAU, false);
        ctx.quadraticCurveTo(bx + rx * 1.12, r * 0.8, bx + rx * 0.95 - sway * r, bottom);
        ctx.quadraticCurveTo(bx + rx * 0.5 - sway * r, bottom + r * 0.12, bx - sway * r, bottom - r * 0.04);
        ctx.quadraticCurveTo(bx - rx * 0.5 - sway * r, bottom + r * 0.12, bx - rx * 0.98 - sway * r, bottom);
        ctx.quadraticCurveTo(bx - rx * 1.14, r * 0.8, bx - rx * 1.02, -r * 0.2);
        ctx.closePath();
      };
      ctx.beginPath();
      trace();
      fillOutline(ds, c.hairShade);
      break;
    }
    case 'bun': {
      const x = -rx * lerp(0.0, 0.35, t);
      const y = -r * lerp(1.02, 0.9, t);
      ctx.beginPath();
      circle(ctx, x, y, r * 0.36);
      fillOutline(ds, c.hair);
      ctx.beginPath();
      ctx.arc(x, y, r * 0.22, Math.PI * 1.1, Math.PI * 1.6);
      ctx.lineWidth = r * 0.05;
      ctx.strokeStyle = c.hairLight;
      ctx.lineCap = 'round';
      ctx.stroke();
      break;
    }
    case 'ponytail': {
      const x0 = -rx * lerp(0.3, 0.86, t);
      const y0 = -r * lerp(0.75, 0.42, t);
      const swing = sway * 2.2 + Math.sin(ds.t * 2.6 + L.traits.phase) * 0.05;
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(0.35 + swing - t * 0.05);
      ctx.beginPath();
      ctx.moveTo(-r * 0.14, 0);
      ctx.bezierCurveTo(-r * 0.5, r * 0.35, -r * 0.45, r * 1.0, -r * 0.08, r * 1.25);
      ctx.bezierCurveTo(-r * 0.12, r * 0.9, r * 0.08, r * 0.4, r * 0.14, 0);
      ctx.closePath();
      fillOutline(ds, c.hair);
      ctx.beginPath();
      ellipse(ctx, 0, r * 0.02, r * 0.16, r * 0.08);
      fillOutline(ds, c.accessory, ds.ow * 0.7);
      ctx.restore();
      break;
    }
    case 'afro': {
      const cx = -t * rx * 0.12;
      const cy = -r * 0.22;
      const R0 = r * 1.18;
      const bump = r * 0.36;
      const n = 11;
      if (ds.ow > 0) {
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU;
          circle(ctx, cx + Math.cos(a) * R0 * 0.82, cy + Math.sin(a) * R0 * 0.78, bump + ds.ow);
        }
        circle(ctx, cx, cy, R0 * 0.85 + ds.ow);
        ctx.fillStyle = ds.oc;
        ctx.fill();
      }
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        circle(ctx, cx + Math.cos(a) * R0 * 0.82, cy + Math.sin(a) * R0 * 0.78, bump);
      }
      circle(ctx, cx, cy, R0 * 0.85);
      ctx.fillStyle = c.hair;
      ctx.fill();
      break;
    }
    case 'curly': {
      const n = 7;
      if (ds.ow > 0) {
        ctx.beginPath();
        curlRing(ctx, ds, n, r * 0.27 + ds.ow);
        ctx.fillStyle = ds.oc;
        ctx.fill();
      }
      ctx.beginPath();
      curlRing(ctx, ds, n, r * 0.27);
      ctx.fillStyle = c.hairShade;
      ctx.fill();
      break;
    }
    default:
      break;
  }
}

function curlRing(ctx: CanvasRenderingContext2D, ds: DrawState, n: number, br: number): void {
  const r = ds.hr;
  const rx = ds.hrx;
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 0.85 + (i / (n - 1)) * Math.PI * 1.3;
    circle(ctx, Math.cos(a) * rx * 0.95 - ds.turn * rx * 0.08, Math.sin(a) * r * 0.92 - r * 0.05, br);
  }
}

/** Cap + fringe drawn over the head shape. */
export function drawHairFront(ds: DrawState): void {
  const { ctx, L } = ds;
  if (!hasHair(ds)) {
    if (L.hairStyle === 'bald' && L.species === 'human' && L.style !== 'stick') {
      ctx.beginPath();
      ellipse(ctx, ds.fx * 0.3 + ds.hrx * 0.12, -ds.hr * 0.62, ds.hr * 0.18, ds.hr * 0.08, -0.3);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fill();
    }
    return;
  }
  const r = ds.hr;
  const rx = ds.hrx;
  const fx = ds.fx;
  const c = L.c;
  const style = L.hairStyle;

  if (style === 'mohawk') {
    mohawk(ds);
    return;
  }
  const pulled = style === 'bun' || style === 'ponytail';
  const spiky = style === 'spiky';
  // the afro's volume is drawn behind the head; in front it needs the same bumpy hairline as curls
  const curly = style === 'curly' || style === 'afro';
  const trace = () => {
    const a0 = Math.PI - 0.12;
    const a1 = TAU - 0.34;
    ctx.moveTo(-rx * 1.03, r * (pulled ? 0.02 : 0.22));
    if (spiky) {
      // smooth nape, then rounded spikes over the crown swept slightly back
      const s0 = a0 + 0.45;
      ctx.ellipse(0, -r * 0.04, rx * 1.05, r * 1.07, 0, a0, s0, false);
      const n = 7;
      let px = Math.cos(s0) * rx * 1.05;
      let py = -r * 0.04 + Math.sin(s0) * r * 1.07;
      for (let i = 0; i < n; i++) {
        const am = s0 + ((a1 - s0) * (i + 0.5)) / n - 0.1;
        const ae = s0 + ((a1 - s0) * (i + 1)) / n;
        // longest spikes on the crown, shorter towards the temples and the nape
        const rr = 1.12 + 0.2 * Math.sin((Math.PI * (i + 0.5)) / n);
        const tx = Math.cos(am) * rx * rr;
        const ty = -r * 0.04 + Math.sin(am) * r * rr * 1.04;
        const ex = Math.cos(ae) * rx * 1.05;
        const ey = -r * 0.04 + Math.sin(ae) * r * 1.07;
        ctx.quadraticCurveTo((px + tx) / 2 - (ty - py) * 0.1, (py + ty) / 2 + (tx - px) * 0.1, tx, ty);
        ctx.quadraticCurveTo((tx + ex) / 2, (ty + ey) / 2, ex, ey);
        px = ex;
        py = ey;
      }
    } else if (curly) {
      const n = 6;
      let pa = a0;
      for (let i = 1; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        const mid = (pa + a) / 2;
        ctx.quadraticCurveTo(Math.cos(mid) * rx * 1.28, -r * 0.03 + Math.sin(mid) * r * 1.26, Math.cos(a) * rx * 1.06, -r * 0.03 + Math.sin(a) * r * 1.05);
        pa = a;
      }
    } else {
      ctx.ellipse(0, -r * 0.03, rx * 1.07, r * (pulled ? 1.03 : 1.07), 0, a0, a1, false);
    }
    // fringe back across the forehead
    if (pulled) {
      ctx.quadraticCurveTo(fx + rx * 0.4, -r * 0.62, fx - rx * 0.15, -r * 0.62);
      ctx.quadraticCurveTo(-rx * 0.55, -r * 0.55, -rx * 0.62, -r * 0.05);
    } else if (spiky) {
      ctx.lineTo(fx + rx * 0.62, -r * 0.3);
      ctx.lineTo(fx + rx * 0.42, -r * 0.5);
      ctx.lineTo(fx + rx * 0.2, -r * 0.26);
      ctx.lineTo(fx - rx * 0.02, -r * 0.52);
      ctx.lineTo(fx - rx * 0.25, -r * 0.3);
      ctx.lineTo(fx - rx * 0.4, -r * 0.55);
      ctx.quadraticCurveTo(-rx * 0.62, -r * 0.35, -rx * 0.66, r * 0.02);
    } else {
      ctx.bezierCurveTo(fx + rx * 0.55, -r * 0.22, fx + rx * 0.22, -r * 0.3, fx - rx * 0.02, -r * 0.42);
      ctx.bezierCurveTo(fx - rx * 0.15, -r * 0.6, fx - rx * 0.42, -r * 0.48, -rx * 0.56, -r * 0.32);
      ctx.quadraticCurveTo(-rx * 0.7, -r * 0.12, -rx * 0.62, r * 0.08);
    }
    ctx.quadraticCurveTo(-rx * 0.8, r * (pulled ? 0.12 : 0.3), -rx * 1.03, r * (pulled ? 0.02 : 0.22));
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.fillStyle = c.hair;
  ctx.fill();
  celShade(ds, trace, c.hairShade, r * 0.14, -r * 0.1);
  // shine
  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(fx * 0.2 - rx * 0.05, -r * 0.08, rx * 0.78, r * 0.72, 0, Math.PI * 1.22, Math.PI * 1.55);
  ctx.lineWidth = r * 0.07;
  ctx.strokeStyle = c.hairLight;
  ctx.globalAlpha = 0.55;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();
  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  if (style === 'long') {
    // slim tapered lock over the ear, tucked under the fringe and curling along the cheek
    const x = lerp(-0.96, -0.66, ds.turn) * rx;
    const sway = Math.sin(ds.t * 1.6 + L.traits.phase) * r * 0.02 + ds.move * r * 0.04;
    ctx.beginPath();
    ctx.moveTo(x - rx * 0.05, -r * 0.3);
    ctx.quadraticCurveTo(x - rx * 0.12, r * 0.42, x - rx * 0.02 - sway, r * 0.86);
    ctx.quadraticCurveTo(x + rx * 0.08, r * 0.42, x + rx * 0.13, -r * 0.28);
    ctx.closePath();
    fillOutline(ds, c.hair);
  }
}

function mohawk(ds: DrawState): void {
  const { ctx, L } = ds;
  const r = ds.hr;
  const rx = ds.hrx;
  const c = L.c;
  // shaved sides
  ctx.save();
  ctx.beginPath();
  ellipse(ctx, 0, 0, rx, r * 0.97);
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.02, rx * 1.02, r * 1.0, 0, Math.PI - 0.1, TAU - 0.3);
  ctx.lineTo(rx * 0.6, -r * 0.35);
  ctx.quadraticCurveTo(0, -r * 0.45, -rx * 0.7, r * 0.1);
  ctx.closePath();
  ctx.fillStyle = c.hair;
  ctx.globalAlpha = 0.28;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
  // crest
  const n = 5;
  const trace = () => {
    const a0 = Math.PI * 1.08;
    const a1 = Math.PI * 1.82;
    ctx.moveTo(Math.cos(a0) * rx * 0.95, Math.sin(a0) * r * 0.95);
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const a = a0 + (a1 - a0) * u;
      const b = a0 + ((a1 - a0) * (i + 1)) / n;
      const lean = 0.25 - ds.move * 0.08;
      const len = 1.3 + 0.12 * Math.sin(Math.PI * u);
      ctx.lineTo(Math.cos(a - lean) * rx * len, Math.sin(a - lean) * r * len);
      ctx.lineTo(Math.cos(b) * rx * 0.98, Math.sin(b) * r * 0.98);
    }
    ctx.quadraticCurveTo(0, -r * 0.7, Math.cos(a0) * rx * 0.95, Math.sin(a0) * r * 0.95);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.lineJoin = 'round';
  fillOutline(ds, c.hair);
}
