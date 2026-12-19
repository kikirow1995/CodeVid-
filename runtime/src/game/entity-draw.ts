/**
 * Entity rendering: sprite sheets (auto-animated from movement state), project draw callbacks,
 * or polished default looks chosen from the entity's tag/role (player with eyes, angry enemies,
 * spinning coins, glowing bullets, flags, gems, blocks …). Local space: (0,0) = body center.
 */
import type { EntityImpl } from './entity';
import { isDescriptor, sourceSize, type SheetMeta } from './sprites/sheet';
import { adjust, withAlpha } from './util/color';

export interface DrawCache {
  key: string;
  a: CanvasGradient | null;
  b: CanvasGradient | null;
}

type Look = 'player' | 'enemy' | 'coin' | 'bullet' | 'goal' | 'gem' | 'star' | 'heart' | 'spike' | 'ship' | 'car' | 'block' | 'plain';

const TAU = Math.PI * 2;

export function lookOf(e: EntityImpl): Look {
  if (e.phys.bullet) return 'bullet';
  const tag = e.tag.toLowerCase();
  if (e.controller === 'ship') return 'ship';
  if (e.controller === 'car') return 'car';
  if (tag.includes('player') || tag.includes('hero')) return 'player';
  if (tag.includes('enemy') || tag.includes('monster') || tag.includes('slime') || tag.includes('baddie')) return 'enemy';
  if (tag.includes('coin')) return 'coin';
  if (tag.includes('goal') || tag.includes('flag') || tag.includes('exit') || tag.includes('finish')) return 'goal';
  if (tag.includes('gem') || tag.includes('diamond') || tag.includes('crystal')) return 'gem';
  if (tag.includes('star')) return 'star';
  if (tag.includes('heart') || tag.includes('life')) return 'heart';
  if (tag.includes('spike') || tag.includes('hazard') || tag.includes('trap')) return 'spike';
  if (e.static) return 'block';
  return 'plain';
}

/** Rounded-rect path (ctx.roundRect is missing on iOS 15). */
export function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function drawEntity(e: EntityImpl, ctx: CanvasRenderingContext2D, t: number): void {
  const host = e.host;
  const time = host.time;
  ctx.save();
  try {
    if (time < e.invulnUntil && Math.floor(t * 16) % 2 === 0) ctx.globalAlpha *= 0.35;
    const side = host.gravity > 0;
    const halfW = e.shape === 'circle' ? e.r : e.w / 2;
    const halfH = e.shape === 'circle' ? e.r : e.h / 2;
    const look = e.userDraw ? 'plain' : lookOf(e);
    if (!e.static && !e.sensor && look !== 'bullet' && !e.userDraw && (side ? e.phys.onGround : true)) {
      ctx.save();
      if (e.rotation) ctx.rotate(-e.rotation);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      if (side) ctx.ellipse(0, halfH, halfW * 0.92, Math.max(3, halfW * 0.2), 0, 0, TAU);
      else ctx.ellipse(halfW * 0.12, halfH * 0.62, halfW * 0.95, Math.max(3, halfH * 0.42), 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    const age = time - e.sqT;
    if (age >= 0 && age < 0.7 && (e.sqX || e.sqY)) {
      const f = Math.exp(-age * 8) * Math.cos(age * 24);
      const pivot = side && !e.static ? halfH : 0;
      ctx.translate(0, pivot);
      ctx.scale(Math.max(0.2, 1 + e.sqX * f), Math.max(0.2, 1 + e.sqY * f));
      ctx.translate(0, -pivot);
    }
    if (e.userDraw) {
      host.mod.call('entity draw', e.userDraw, ctx, e);
    } else if (e.sprite === undefined || e.sprite === null || !drawSprite(e, ctx, t, halfW, halfH, side)) {
      drawDefault(e, ctx, t, look, halfW, halfH);
    }
  } finally {
    ctx.restore();
  }
}

// ───────────────────────────── sprites ─────────────────────────────

const IDLE_ORDER = ['idle', 'fly', 'float', 'spin', 'swim', 'shine', 'beat', 'wave', 'bubble', 'twinkle', 'drive', 'walk', 'run', 'move'];
const MOVE_ORDER = ['run', 'walk', 'move', 'fly', 'swim', 'drive', 'idle'];

function pick(anims: Record<string, number[]>, names: readonly string[]): string | undefined {
  for (const n of names) if (anims[n] && anims[n]!.length) return n;
  return undefined;
}

function autoAnim(e: EntityImpl, meta: SheetMeta, side: boolean): string {
  const a = meta.animations;
  if (e.anim && a[e.anim]) return e.anim;
  const time = e.host.time;
  if (time < e.hurtUntil && a.hurt) return 'hurt';
  if (e.thrusting && a.thrust) return 'thrust';
  if (side && !e.static && e.gravityScale > 0 && !e.phys.onGround) {
    if (e.vy < -40 && a.jump) return 'jump';
    if (e.vy >= -40 && (a.fall || a.jump)) return a.fall ? 'fall' : 'jump';
  }
  const moving = side ? Math.abs(e.vx) > 30 : Math.hypot(e.vx, e.vy) > 30;
  if (moving) return pick(a, MOVE_ORDER) ?? Object.keys(a)[0] ?? 'idle';
  return pick(a, IDLE_ORDER) ?? Object.keys(a)[0] ?? 'idle';
}

function drawSprite(e: EntityImpl, ctx: CanvasRenderingContext2D, t: number, halfW: number, halfH: number, side: boolean): boolean {
  const host = e.host;
  const s = e.sprite;
  let img: CanvasImageSource | undefined;
  let meta: SheetMeta | undefined;
  if (typeof s === 'string') {
    img = host.mod.k.assets.imageSync(s);
    if (!img) {
      if (!host.mod.k.assets.has(s)) host.mod.warn('sprite-missing:' + s, `sprite asset '${s}' not found — drawing a default shape (use CV.sprites.make('hero') for instant pixel art)`);
      return false;
    }
  } else if (isDescriptor(s)) {
    img = s.canvas;
    meta = host.sheets.get(s.canvas) ?? {
      kind: 'custom', frameWidth: s.frameWidth, frameHeight: s.frameHeight || s.canvas.height,
      frames: Math.max(1, Math.floor(s.canvas.width / Math.max(1, s.frameWidth))), animations: s.animations ?? {},
      fps: s.fps ?? {}, box: s.box ?? { x: 0, y: 0, w: s.frameWidth, h: s.frameHeight || s.canvas.height }, pixelated: false,
    };
  } else if (typeof s === 'object') {
    img = s as CanvasImageSource;
    meta = host.sheets.get(img);
  }
  if (!img) return false;
  const size = sourceSize(img);
  if (!size.w || !size.h) return false;
  const fw = meta?.frameWidth ?? size.w, fh = meta?.frameHeight ?? size.h;
  let frame = 0;
  if (meta) {
    const name = autoAnim(e, meta, side);
    const frames = meta.animations[name] ?? [0];
    const fps = meta.fps[name] ?? 8;
    frame = frames.length > 1 ? frames[Math.floor((t + e.id * 0.137) * fps) % frames.length]! : frames[0] ?? 0;
  }
  const maxFrames = Math.max(1, Math.floor(size.w / fw));
  frame = Math.max(0, Math.min(maxFrames - 1, frame | 0));
  const box = meta?.box ?? { x: 0, y: 0, w: fw, h: fh };
  const scale = Math.min((halfW * 2) / box.w, (halfH * 2) / box.h) * (e.spriteScale > 0 ? e.spriteScale : 1);
  const dx = -(box.x + box.w / 2) * scale;
  const anchorBottom = side && !e.static && e.gravityScale !== 0;
  const dy = anchorBottom ? halfH - (box.y + box.h) * scale : -(box.y + box.h / 2) * scale;
  ctx.imageSmoothingEnabled = !(meta?.pixelated || host.pixelArt);
  if (e.facing === -1) ctx.scale(-1, 1);
  ctx.drawImage(img, frame * fw, 0, fw, fh, dx, dy, fw * scale, fh * scale);
  if (host.time < e.flashUntil) {
    const sil = host.sheets.silhouette(img, size.w, size.h, e.flashColor);
    if (sil) {
      ctx.globalAlpha *= 0.85;
      ctx.drawImage(sil, frame * fw, 0, fw, fh, dx, dy, fw * scale, fh * scale);
    }
  }
  return true;
}

// ───────────────────────────── default looks ─────────────────────────────

function vgrad(ctx: CanvasRenderingContext2D, e: EntityImpl, key: string, y0: number, y1: number, stops: [number, string][]): CanvasGradient {
  const c = e.cache;
  if (c.key !== key || !c.a) {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    for (const [o, col] of stops) g.addColorStop(o, col);
    c.key = key;
    c.a = g;
    c.b = null;
  }
  return c.a;
}

function rgrad(ctx: CanvasRenderingContext2D, e: EntityImpl, key: string, r: number, stops: [number, string][]): CanvasGradient {
  const c = e.cache;
  if (c.key !== key || !c.a) {
    const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.05);
    for (const [o, col] of stops) g.addColorStop(o, col);
    c.key = key;
    c.a = g;
    c.b = null;
  }
  return c.a;
}

function bodyPath(ctx: CanvasRenderingContext2D, e: EntityImpl, hw: number, hh: number, roundness: number): void {
  if (e.shape === 'circle') {
    ctx.beginPath();
    ctx.arc(0, 0, e.r, 0, TAU);
  } else rrect(ctx, -hw, -hh, hw * 2, hh * 2, Math.min(hw, hh) * 2 * roundness);
}

function flashOver(ctx: CanvasRenderingContext2D, e: EntityImpl, hw: number, hh: number, roundness: number): void {
  if (e.host.time >= e.flashUntil) return;
  ctx.save();
  ctx.globalAlpha *= 0.8;
  ctx.fillStyle = e.flashColor;
  bodyPath(ctx, e, hw, hh, roundness);
  ctx.fill();
  ctx.restore();
}

function drawDefault(e: EntityImpl, ctx: CanvasRenderingContext2D, t: number, look: Look, hw: number, hh: number): void {
  const col = e.color;
  const minD = Math.min(hw, hh) * 2;
  const line = Math.max(1.5, minD * 0.055);
  switch (look) {
    case 'player':
    case 'enemy':
    case 'plain': {
      const round = look === 'plain' ? 0.24 : 0.34;
      let bob = 0;
      if (look === 'enemy' && Math.abs(e.vx) + Math.abs(e.vy) > 20) bob = Math.sin(t * 14 + e.id) * 0.04;
      if (bob) ctx.scale(1 + bob, 1 - bob);
      ctx.fillStyle = e.shape === 'circle'
        ? rgrad(ctx, e, `r|${look}|${e.r}|${col}`, e.r, [[0, adjust(col, 0.16)], [0.6, col], [1, adjust(col, -0.14)]])
        : vgrad(ctx, e, `v|${look}|${hw}|${hh}|${col}`, -hh, hh, [[0, adjust(col, 0.13)], [0.55, col], [1, adjust(col, -0.13)]]);
      bodyPath(ctx, e, hw, hh, round);
      ctx.fill();
      ctx.lineWidth = line;
      ctx.strokeStyle = adjust(col, -0.36, 0.05);
      ctx.stroke();
      // Soft top-left sheen.
      ctx.save();
      ctx.globalAlpha *= 0.35;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = line * 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (e.shape === 'circle') ctx.arc(0, 0, e.r * 0.72, Math.PI * 1.1, Math.PI * 1.45);
      else {
        ctx.moveTo(-hw * 0.62, -hh + line * 1.8);
        ctx.lineTo(-hw * 0.15, -hh + line * 1.8);
      }
      ctx.stroke();
      ctx.restore();
      if (look !== 'plain') drawFace(ctx, e, t, hw, hh, look === 'enemy');
      flashOver(ctx, e, hw, hh, round);
      break;
    }
    case 'block': {
      ctx.fillStyle = vgrad(ctx, e, `b|${hw}|${hh}|${col}`, -hh, hh, [[0, adjust(col, 0.1)], [0.5, col], [1, adjust(col, -0.12)]]);
      rrect(ctx, -hw, -hh, hw * 2, hh * 2, Math.min(minD * 0.16, 14));
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, Math.min(4, minD * 0.05));
      ctx.strokeStyle = adjust(col, -0.3);
      ctx.stroke();
      ctx.fillStyle = withAlpha(adjust(col, 0.28), 0.9);
      const band = Math.min(10, hh * 0.3);
      rrect(ctx, -hw + line, -hh + line * 0.6, hw * 2 - line * 2, band, band / 2);
      ctx.fill();
      flashOver(ctx, e, hw, hh, 0.08);
      break;
    }
    case 'coin': {
      const r = e.shape === 'circle' ? e.r : Math.min(hw, hh);
      const sx = Math.max(0.16, Math.abs(Math.cos(t * 3.1 + e.id * 0.7)));
      ctx.scale(sx, 1);
      ctx.fillStyle = vgrad(ctx, e, `c|${r}|${col}`, -r, r, [[0, adjust(col, 0.2)], [0.5, col], [1, adjust(col, -0.18, 0, -8)]]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.12);
      ctx.strokeStyle = adjust(col, -0.3, 0, -10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, 0, TAU);
      ctx.lineWidth = Math.max(1, r * 0.1);
      ctx.strokeStyle = adjust(col, -0.12, 0, -6);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(-r * 0.18, -r * 0.45, r * 0.16, r * 0.62);
      flashOver(ctx, e, r, r, 0.5);
      break;
    }
    case 'bullet': {
      const ang = Math.atan2(e.vy, e.vx);
      const len = Math.max(hw, hh) * 2.4, thick = Math.max(3, Math.min(hw, hh) * 1.5);
      ctx.rotate(ang - e.rotation);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = withAlpha(col, 0.35);
      rrect(ctx, -len * 0.75, -thick, len * 1.1, thick * 2, thick);
      ctx.fill();
      ctx.fillStyle = col;
      rrect(ctx, -len * 0.5, -thick * 0.55, len * 0.85, thick * 1.1, thick * 0.55);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      rrect(ctx, -len * 0.2, -thick * 0.28, len * 0.5, thick * 0.56, thick * 0.28);
      ctx.fill();
      break;
    }
    case 'goal': {
      const h = hh * 2, poleX = -hw * 0.45;
      ctx.fillStyle = '#cfd6e6';
      rrect(ctx, poleX - h * 0.03, -hh, h * 0.06, h, h * 0.03);
      ctx.fill();
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      ctx.arc(poleX, -hh, h * 0.06, 0, TAU);
      ctx.fill();
      const fw = Math.max(hw * 1.4, h * 0.42), fh = h * 0.34;
      ctx.beginPath();
      ctx.moveTo(poleX, -hh + h * 0.06);
      const segs = 8;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        ctx.lineTo(poleX + u * fw, -hh + h * 0.06 + Math.sin(t * 6 - u * 4) * fh * 0.12 * u);
      }
      for (let i = segs; i >= 0; i--) {
        const u = i / segs;
        ctx.lineTo(poleX + u * fw, -hh + h * 0.06 + fh + Math.sin(t * 6 - u * 4) * fh * 0.12 * u);
      }
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, h * 0.02);
      ctx.strokeStyle = adjust(col, -0.3);
      ctx.stroke();
      break;
    }
    case 'gem': {
      const r = Math.min(hw, hh) * (1 + Math.sin(t * 3 + e.id) * 0.04);
      const pts: [number, number][] = [[-r * 0.9, -r * 0.25], [-r * 0.45, -r * 0.8], [r * 0.45, -r * 0.8], [r * 0.9, -r * 0.25], [0, r]];
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.fillStyle = adjust(col, 0.18);
      ctx.beginPath();
      ctx.moveTo(-r * 0.9, -r * 0.25); ctx.lineTo(-r * 0.45, -r * 0.8); ctx.lineTo(r * 0.45, -r * 0.8); ctx.lineTo(r * 0.9, -r * 0.25);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = adjust(col, -0.15);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.25); ctx.lineTo(r * 0.9, -r * 0.25); ctx.lineTo(0, r);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.strokeStyle = adjust(col, -0.35);
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(-r * 0.5, -r * 0.62, r * 0.22, r * 0.14);
      break;
    }
    case 'star':
    case 'heart': {
      const r = Math.min(hw, hh) * (1 + Math.sin(t * 4 + e.id) * 0.06);
      ctx.beginPath();
      if (look === 'star') {
        ctx.rotate(Math.sin(t * 1.5 + e.id) * 0.15);
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.46 : r;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
      } else {
        ctx.moveTo(0, r * 0.85);
        ctx.bezierCurveTo(-r * 1.25, -r * 0.05, -r * 0.6, -r * 0.95, 0, -r * 0.38);
        ctx.bezierCurveTo(r * 0.6, -r * 0.95, r * 1.25, -r * 0.05, 0, r * 0.85);
      }
      ctx.fillStyle = vgrad(ctx, e, `s|${look}|${r | 0}|${col}`, -r, r, [[0, adjust(col, 0.18)], [1, adjust(col, -0.12)]]);
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.1);
      ctx.strokeStyle = adjust(col, -0.32);
      ctx.stroke();
      break;
    }
    case 'spike': {
      const n = Math.max(1, Math.round((hw * 2) / Math.max(8, hh * 1.2)));
      const sw = (hw * 2) / n;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        ctx.moveTo(-hw + i * sw, hh);
        ctx.lineTo(-hw + i * sw + sw / 2, -hh);
        ctx.lineTo(-hw + (i + 1) * sw, hh);
      }
      ctx.closePath();
      ctx.fillStyle = vgrad(ctx, e, `k|${hw}|${hh}|${col}`, -hh, hh, [[0, '#ffffff'], [0.35, col], [1, adjust(col, -0.3)]]);
      ctx.fill();
      ctx.lineWidth = Math.max(1, hh * 0.08);
      ctx.strokeStyle = adjust(col, -0.45);
      ctx.stroke();
      break;
    }
    case 'ship': {
      const L = Math.max(hw, hh) * 1.15, W = Math.min(hw, hh) * 1.0;
      if (e.thrusting) {
        const fl = L * (0.7 + 0.25 * Math.sin(t * 60) + 0.15 * Math.sin(t * 37));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,140,40,0.85)';
        ctx.beginPath();
        ctx.moveTo(-L * 0.55, -W * 0.32);
        ctx.lineTo(-L * 0.55 - fl, 0);
        ctx.lineTo(-L * 0.55, W * 0.32);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,240,180,0.95)';
        ctx.beginPath();
        ctx.moveTo(-L * 0.55, -W * 0.16);
        ctx.lineTo(-L * 0.55 - fl * 0.55, 0);
        ctx.lineTo(-L * 0.55, W * 0.16);
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.moveTo(L, 0);
      ctx.lineTo(-L * 0.6, -W);
      ctx.lineTo(-L * 0.35, 0);
      ctx.lineTo(-L * 0.6, W);
      ctx.closePath();
      ctx.fillStyle = vgrad(ctx, e, `p|${L | 0}|${col}`, -W, W, [[0, adjust(col, 0.18)], [0.5, col], [1, adjust(col, -0.18)]]);
      ctx.fill();
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1.5, W * 0.1);
      ctx.strokeStyle = adjust(col, -0.38);
      ctx.stroke();
      ctx.fillStyle = '#bff4ff';
      ctx.beginPath();
      ctx.ellipse(L * 0.18, 0, L * 0.2, W * 0.2, 0, 0, TAU);
      ctx.fill();
      flashOverPath(ctx, e, () => {
        ctx.beginPath();
        ctx.moveTo(L, 0); ctx.lineTo(-L * 0.6, -W); ctx.lineTo(-L * 0.35, 0); ctx.lineTo(-L * 0.6, W);
        ctx.closePath();
      });
      break;
    }
    case 'car': {
      const L = hw, W = hh;
      ctx.fillStyle = '#16161d';
      for (const [x, y] of [[-L * 0.62, -W], [L * 0.45, -W], [-L * 0.62, W], [L * 0.45, W]] as const) {
        rrect(ctx, x - L * 0.17, y - W * 0.22, L * 0.34, W * 0.44, W * 0.12);
        ctx.fill();
      }
      ctx.fillStyle = vgrad(ctx, e, `car|${L | 0}|${col}`, -W, W, [[0, adjust(col, 0.15)], [0.5, col], [1, adjust(col, -0.15)]]);
      rrect(ctx, -L, -W * 0.86, L * 2, W * 1.72, W * 0.5);
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, W * 0.1);
      ctx.strokeStyle = adjust(col, -0.38);
      ctx.stroke();
      ctx.fillStyle = 'rgba(190,230,255,0.9)';
      rrect(ctx, L * 0.05, -W * 0.6, L * 0.42, W * 1.2, W * 0.25);
      ctx.fill();
      ctx.fillStyle = 'rgba(190,230,255,0.6)';
      rrect(ctx, -L * 0.72, -W * 0.52, L * 0.26, W * 1.04, W * 0.2);
      ctx.fill();
      ctx.fillStyle = '#fff6c8';
      ctx.fillRect(L * 0.86, -W * 0.7, L * 0.12, W * 0.3);
      ctx.fillRect(L * 0.86, W * 0.4, L * 0.12, W * 0.3);
      break;
    }
  }
}

function flashOverPath(ctx: CanvasRenderingContext2D, e: EntityImpl, path: () => void): void {
  if (e.host.time >= e.flashUntil) return;
  ctx.save();
  ctx.globalAlpha *= 0.8;
  ctx.fillStyle = e.flashColor;
  path();
  ctx.fill();
  ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, e: EntityImpl, t: number, hw: number, hh: number, angry: boolean): void {
  const w = hw * 2, h = hh * 2;
  const f = e.facing;
  const ey = -hh + h * (e.shape === 'circle' ? 0.4 : 0.36);
  const rx = Math.max(2, w * 0.12), ry = Math.max(2.4, Math.min(h * 0.14, rx * 1.35));
  const gap = w * 0.2;
  const cx = f * w * 0.07;
  const blink = (t + e.id * 1.37) % 3.7 < 0.11;
  const lookX = f * rx * 0.3 + Math.max(-1, Math.min(1, e.vx / 1400)) * rx * 0.25;
  const lookY = Math.max(-1, Math.min(1, e.vy / 1600)) * ry * 0.35;
  for (const s of [-1, 1]) {
    const x = cx + s * gap;
    if (blink) {
      ctx.strokeStyle = '#1d1b2e';
      ctx.lineWidth = Math.max(1.5, ry * 0.35);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - rx * 0.8, ey);
      ctx.lineTo(x + rx * 0.8, ey);
      ctx.stroke();
      continue;
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(x, ey, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#1d1b2e';
    ctx.beginPath();
    ctx.ellipse(x + lookX, ey + lookY, rx * 0.56, ry * 0.6, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + lookX - rx * 0.2, ey + lookY - ry * 0.25, Math.max(0.8, rx * 0.2), 0, TAU);
    ctx.fill();
  }
  if (angry) {
    ctx.strokeStyle = adjust(e.color, -0.5);
    ctx.lineWidth = Math.max(1.5, ry * 0.42);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const s of [-1, 1]) {
      const x = cx + s * gap;
      ctx.moveTo(x - s * rx * 1.05, ey - ry * 1.45);
      ctx.lineTo(x + s * rx * 0.75, ey - ry * 0.95);
    }
    ctx.stroke();
    // Little fangs.
    ctx.fillStyle = '#ffffff';
    const my = ey + ry * 2.1;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * rx * 0.9 - rx * 0.3, my);
      ctx.lineTo(cx + s * rx * 0.9 + rx * 0.3, my);
      ctx.lineTo(cx + s * rx * 0.9, my + ry * 0.7);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = 'rgba(255,120,150,0.35)';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + s * gap * 1.55, ey + ry * 1.5, rx * 0.65, ry * 0.4, 0, 0, TAU);
      ctx.fill();
    }
  }
}
