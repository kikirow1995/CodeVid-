import { type DrawState, celShade, circle, ellipse, fillOutline, roundRectPath, strokeLimb } from './paint';

/** Neck stub between chest and head (hidden by the head for chibi/blob). */
export function drawNeck(ds: DrawState): void {
  const { ctx, L, R } = ds;
  if (L.p.neck <= 0) return;
  const w = L.p.headR * (L.style === 'robot' || L.species === 'robot' ? 0.32 : 0.36);
  const col = L.style === 'robot' || L.species === 'robot' ? L.c.metalShade : L.c.skinShade;
  ctx.beginPath();
  ctx.moveTo(R.chest.x, R.chest.y + 2);
  ctx.lineTo(R.head.x, R.head.y);
  if (ds.ow > 0) strokeLimb(ctx, w + ds.ow * 2, ds.oc);
  strokeLimb(ctx, w, col);
}

/** Torso outline in torso space (hip at origin, spine up = -y). */
function torsoTrace(ds: DrawState, geometric: boolean): void {
  const ctx = ds.ctx;
  const R = ds.R;
  const L = R.torsoLen;
  const tw = R.torsoTopW;
  const bw = R.torsoBotW;
  const turn = ds.turn;
  const r = Math.min(tw * 0.34, L * 0.3);
  const bulge = geometric ? 0 : 1.6 * turn;
  const bot = geometric ? 1.5 : bw * 0.16;
  ctx.moveTo(-bw / 2, 0);
  ctx.quadraticCurveTo(0, bot * 2, bw / 2, 0);
  if (geometric) ctx.lineTo(tw / 2, -L + r);
  else ctx.bezierCurveTo(bw / 2 + bulge, -L * 0.35, tw / 2 + bulge * 0.6, -L * 0.72, tw / 2, -L + r);
  ctx.quadraticCurveTo(tw / 2, -L, tw / 2 - r, -L);
  ctx.lineTo(-tw / 2 + r, -L);
  ctx.quadraticCurveTo(-tw / 2, -L, -tw / 2, -L + r);
  if (geometric) ctx.lineTo(-bw / 2, 0);
  else ctx.bezierCurveTo(-tw / 2 - 0.4, -L * 0.7, -bw / 2 - 0.3, -L * 0.3, -bw / 2, 0);
  ctx.closePath();
}

/** Cartoon / chibi / flat torso: shirt (or fur + belly), pants band, cel shade, collar. */
export function drawTorso(ds: DrawState): void {
  const { ctx, L, R } = ds;
  const c = L.c;
  const geometric = L.style === 'flat';
  const clothed = L.traits.clothed;
  const body = clothed ? c.top : c.skin;
  const shade = clothed ? c.topShade : c.skinShade;
  const len = R.torsoLen;
  const bw = R.torsoBotW;
  const trace = () => torsoTrace(ds, geometric);

  ctx.save();
  ctx.translate(R.hip.x, R.hip.y);
  ctx.rotate(R.spine);

  if (clothed && L.traits.legwear === 'skirt') {
    // flared skirt below the waist
    ctx.beginPath();
    ctx.moveTo(-bw * 0.48, -len * 0.3);
    ctx.lineTo(bw * 0.48, -len * 0.3);
    ctx.quadraticCurveTo(bw * 0.6, len * 0.05, bw * 0.68, len * 0.36);
    ctx.quadraticCurveTo(0, len * 0.46, -bw * 0.68, len * 0.36);
    ctx.quadraticCurveTo(-bw * 0.6, len * 0.05, -bw * 0.48, -len * 0.3);
    ctx.closePath();
    fillOutline(ds, c.bottom);
  }

  ctx.beginPath();
  trace();
  ctx.fillStyle = body;
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  if (clothed && L.traits.legwear !== 'skirt') {
    ctx.fillStyle = c.bottom;
    ctx.fillRect(-bw, -len * 0.24, bw * 2, len);
    ctx.fillStyle = c.bottomShade;
    ctx.fillRect(-bw, -len * 0.24, bw * 2, 1.2);
  } else if (clothed) {
    ctx.fillStyle = c.bottom;
    ctx.fillRect(-bw, -len * 0.27, bw * 2, len * 0.06);
  }
  if (!clothed && L.style !== 'robot') {
    ctx.beginPath();
    ellipse(ctx, bw * 0.14 * ds.turn, -len * 0.4, bw * 0.33, len * 0.36);
    ctx.fillStyle = c.belly;
    ctx.fill();
  }
  ctx.restore();

  celShade(ds, trace, shade, 3.2, -2.2);

  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  if (clothed) {
    // collar / neckline
    const tw = R.torsoTopW;
    ctx.beginPath();
    ctx.moveTo(-tw * 0.2 + ds.turn * 2, -len + 0.4);
    ctx.quadraticCurveTo(ds.turn * 2.4, -len + 4.2, tw * 0.2 + ds.turn * 2, -len + 0.4);
    ctx.lineWidth = Math.max(0.9, ds.ow * 0.7);
    ctx.strokeStyle = c.topShade;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

/** Robot torso: rounded box with a glowing chest light. */
export function drawRobotTorso(ds: DrawState): void {
  const { ctx, L, R } = ds;
  const len = R.torsoLen;
  const tw = R.torsoTopW;
  const bw = R.torsoBotW;
  ctx.save();
  ctx.translate(R.hip.x, R.hip.y);
  ctx.rotate(R.spine);
  // waist joint
  ctx.beginPath();
  roundRectPath(ctx, -bw * 0.32, -len * 0.18, bw * 0.64, len * 0.24, 2);
  fillOutline(ds, L.c.metalShade);
  const trace = () => roundRectPath(ctx, -tw / 2, -len, tw, len * 0.86, tw * 0.22);
  ctx.beginPath();
  trace();
  ctx.fillStyle = L.c.metal;
  ctx.fill();
  celShade(ds, trace, L.c.metalShade, 3, -2);
  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.stroke();
  }
  // chest panel + light
  ctx.beginPath();
  roundRectPath(ctx, -tw * 0.3 + ds.turn * 1.5, -len * 0.8, tw * 0.6, len * 0.42, 3);
  fillOutline(ds, L.c.top, ds.ow * 0.6);
  const pulse = 0.6 + 0.4 * Math.sin(ds.t * 3.1);
  ctx.beginPath();
  circle(ctx, ds.turn * 1.5, -len * 0.59, tw * 0.1);
  ctx.fillStyle = L.c.led;
  ctx.globalAlpha = 0.5 + 0.5 * pulse;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}

/** Stick figure spine. */
export function drawStickTorso(ds: DrawState): void {
  const { ctx, L, R } = ds;
  ctx.beginPath();
  ctx.moveTo(R.hip.x, R.hip.y);
  ctx.lineTo(R.head.x, R.head.y);
  strokeLimb(ctx, L.p.armW * 1.1, ds.oc);
}

/**
 * Blob body: one squashy gumdrop. Returns nothing; the head frame for the face is placed in
 * its upper half by the caller (see blobHead in index).
 */
export function drawBlobBody(ds: DrawState, w: number, h: number, shear: number): void {
  const { ctx, L } = ds;
  const wob = ds.P.wobble;
  const t = ds.t;
  const s1 = Math.sin(t * 5.1) * wob;
  const s2 = Math.sin(t * 4.3 + 1.2) * wob;
  const trace = () => {
    const bw = w / 2;
    ctx.moveTo(-bw, 0);
    ctx.bezierCurveTo(-bw - 1.5 + s1, -h * 0.45, -bw * 0.85 + shear * 0.5 + s2, -h * 1.02, shear, -h);
    ctx.bezierCurveTo(bw * 0.85 + shear * 0.5 - s2, -h * 1.02, bw + 1.5 - s1, -h * 0.45, bw, 0);
    ctx.quadraticCurveTo(0, 3.5, -bw, 0);
    ctx.closePath();
  };
  ctx.beginPath();
  trace();
  ctx.fillStyle = L.c.skin;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  trace();
  ctx.clip();
  ctx.beginPath();
  ellipse(ctx, shear * 0.3 + ds.turn * w * 0.08, -h * 0.24, w * 0.3, h * 0.2);
  ctx.fillStyle = L.c.belly;
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
  celShade(ds, trace, L.c.skinShade, 4, -3);
  // glossy highlight
  ctx.beginPath();
  ellipse(ctx, shear * 0.8 + w * 0.16, -h * 0.82, w * 0.09, h * 0.05, -0.5);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fill();
  if (ds.ow > 0) {
    ctx.beginPath();
    trace();
    ctx.lineWidth = ds.ow;
    ctx.strokeStyle = ds.oc;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}
