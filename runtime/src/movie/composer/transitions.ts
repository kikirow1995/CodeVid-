/**
 * Built-in scene transitions, used when the fx module's transition service is unavailable.
 * Draws progress p∈[0,1] from `from` to `to` (both buffer-sized) with an identity transform.
 */
import type { TransitionName } from '../../api';
import { EASES } from '../util/ease';
import { hash01 } from '../util/rng';
import { clamp } from '../util/validate';

type Src = CanvasImageSource;

export function drawTransition(ctx: CanvasRenderingContext2D, name: TransitionName, p: number, from: Src, to: Src, w: number, h: number): void {
  const e = EASES.inOutCubic(clamp(p));
  ctx.save();
  switch (name) {
    case 'cut':
      ctx.drawImage(p < 0.5 ? from : to, 0, 0, w, h);
      break;
    case 'fade':
    case 'fadeWhite':
    case 'flash': {
      // Dip through a colour: out over the first half, in over the second.
      const color = name === 'fade' ? '#000000' : '#ffffff';
      const half = name === 'flash' ? 0.35 : 0.5;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      if (p < half) {
        ctx.globalAlpha = 1 - EASES.inOutSine(p / half);
        ctx.drawImage(from, 0, 0, w, h);
      } else {
        ctx.globalAlpha = EASES.inOutSine((p - half) / (1 - half));
        ctx.drawImage(to, 0, 0, w, h);
      }
      break;
    }
    case 'wipeLeft':
    case 'wipeRight':
    case 'wipeUp':
    case 'wipeDown': {
      ctx.drawImage(from, 0, 0, w, h);
      ctx.beginPath();
      if (name === 'wipeLeft') ctx.rect(w * (1 - e), 0, w * e, h);
      else if (name === 'wipeRight') ctx.rect(0, 0, w * e, h);
      else if (name === 'wipeUp') ctx.rect(0, h * (1 - e), w, h * e);
      else ctx.rect(0, 0, w, h * e);
      ctx.clip();
      ctx.drawImage(to, 0, 0, w, h);
      break;
    }
    case 'slideLeft':
    case 'slideRight': {
      const dir = name === 'slideLeft' ? -1 : 1;
      ctx.drawImage(from, dir * w * e, 0, w, h);
      ctx.drawImage(to, dir * w * (e - 1), 0, w, h);
      break;
    }
    case 'circleIn':
    case 'circleOut': {
      const R = Math.hypot(w, h) / 2;
      if (name === 'circleIn') {
        ctx.drawImage(from, 0, 0, w, h);
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, Math.max(0.01, R * e), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(to, 0, 0, w, h);
      } else {
        ctx.drawImage(to, 0, 0, w, h);
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, Math.max(0.01, R * (1 - e)), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(from, 0, 0, w, h);
      }
      break;
    }
    case 'zoomIn':
    case 'zoomOut': {
      const zin = name === 'zoomIn';
      const s1 = zin ? 1 + e * 0.6 : 1 - e * 0.3;
      const s2 = zin ? 0.7 + e * 0.3 : 1.4 - e * 0.4;
      ctx.globalAlpha = 1;
      drawScaled(ctx, from, w, h, s1);
      ctx.globalAlpha = EASES.inOutSine(clamp(p * 1.4 - 0.2));
      drawScaled(ctx, to, w, h, s2);
      break;
    }
    case 'spin': {
      ctx.drawImage(from, 0, 0, w, h);
      ctx.globalAlpha = clamp(p * 2);
      ctx.translate(w / 2, h / 2);
      ctx.rotate((1 - e) * -0.6);
      const s = 0.4 + 0.6 * e;
      ctx.scale(s, s);
      ctx.drawImage(to, -w / 2, -h / 2, w, h);
      break;
    }
    case 'blinds': {
      ctx.drawImage(from, 0, 0, w, h);
      const n = 10;
      const bh = h / n;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const local = clamp(e * 1.6 - (i / n) * 0.6);
        ctx.rect(0, i * bh, w, bh * local);
      }
      ctx.clip();
      ctx.drawImage(to, 0, 0, w, h);
      break;
    }
    case 'glitch': {
      ctx.drawImage(p < 0.5 ? from : to, 0, 0, w, h);
      const strength = 1 - Math.abs(p - 0.5) * 2;
      const src = p < 0.5 ? to : from;
      const bands = 7;
      for (let i = 0; i < bands; i++) {
        const r = hash01(i * 31 + 7, Math.floor(p * 24));
        if (r > strength * 0.9) continue;
        const y = hash01(i * 17 + 3, Math.floor(p * 24)) * h;
        const bh = h * (0.02 + 0.08 * hash01(i * 13 + 5, Math.floor(p * 24)));
        const dx = (hash01(i * 7 + 1, Math.floor(p * 30)) - 0.5) * w * 0.12 * strength;
        ctx.drawImage(src, 0, y, w, bh, dx, y, w, bh);
      }
      break;
    }
    case 'pixelate':
    case 'dissolve':
    case 'crossfade':
    default:
      ctx.drawImage(from, 0, 0, w, h);
      ctx.globalAlpha = name === 'crossfade' || name === 'dissolve' ? clamp(p) : e;
      ctx.drawImage(to, 0, 0, w, h);
      break;
  }
  ctx.restore();
}

function drawScaled(ctx: CanvasRenderingContext2D, src: Src, w: number, h: number, s: number): void {
  const sw = w * s;
  const sh = h * s;
  ctx.drawImage(src, (w - sw) / 2, (h - sh) / 2, sw, sh);
}
