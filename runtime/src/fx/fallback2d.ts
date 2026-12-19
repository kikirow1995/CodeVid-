/**
 * Canvas2D post-processing for devices without WebGL: grain, vignette, letterbox, mono, sepia,
 * noir (mono + grain), invert and flash via composite/blend modes (no ctx.filter — missing on
 * iOS Safari < 18). Other passes are skipped with one warning each.
 */
import type { ActivePass } from './chain';
import { cssOf, rgbToCss, type RGB } from './color';
import { flashIntensity } from './gl/passes/film';
import { hash1, slot } from './gl/passes/util';
import type { ParamReader } from './params';
import type { WarnFn } from './warn';

const TILE = 128;

export class Fallback2D {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private grain: CanvasPattern | null = null;
  private vignette: { amount: number; soft: number; color: RGB; grad: CanvasGradient } | null = null;

  static create(warn: WarnFn): Fallback2D | null {
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      return ctx ? new Fallback2D(canvas, ctx, warn) : null;
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, private readonly warn: WarnFn) {
    this.canvas = canvas;
    this.ctx = ctx;
  }

  private grainPattern(): CanvasPattern | null {
    if (this.grain) return this.grain;
    const tile = document.createElement('canvas');
    tile.width = tile.height = TILE;
    const tctx = tile.getContext('2d');
    if (!tctx) return null;
    const img = tctx.createImageData(TILE, TILE);
    for (let i = 0; i < TILE * TILE; i++) {
      const v = 128 + (hash1(i * 7 + 3) - 0.5) * 2 * 110;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    this.grain = this.ctx.createPattern(tile, 'repeat');
    return this.grain;
  }

  private drawGrain(amount: number, size: number, frame: number, w: number, h: number, scale: number): void {
    const pat = this.grainPattern();
    if (!pat || amount <= 0) return;
    const ctx = this.ctx;
    const s = Math.max(1, size * scale);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.min(1, amount * 3);
    ctx.setTransform(s, 0, 0, s, -hash1(frame * 2 + 1) * TILE * s, -hash1(frame * 2 + 2) * TILE * s);
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w / s + TILE * 2, h / s + TILE * 2);
    ctx.restore();
  }

  private fill(color: string, op: GlobalCompositeOperation, alpha: number, w: number, h: number): void {
    if (alpha <= 0) return;
    const ctx = this.ctx;
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
  }

  run(src: HTMLCanvasElement, list: readonly ActivePass[], p: ParamReader, time: number): HTMLCanvasElement | null {
    const w = src.width;
    const h = src.height;
    if (w < 2 || h < 2) return null;
    let any = false;
    for (const pass of list) {
      if (pass.meta.fallback2d && p.mix(pass) > 0.001) any = true;
      else if (!pass.meta.fallback2d) this.warn(`nogl:${pass.name}`, `'${pass.name}' needs WebGL, which this device lacks — skipped`);
    }
    if (!any) return null;
    const ctx = this.ctx;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.vignette = null;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    ctx.globalAlpha = 1;
    ctx.drawImage(src, 0, 0);
    const scale = Math.min(w, h) / 1080;
    for (const pass of list) {
      if (!pass.meta.fallback2d) continue;
      const mix = p.mix(pass);
      if (mix <= 0.001) continue;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      switch (pass.name) {
        case 'mono':
          this.fill('#808080', 'saturation', p.num(pass, 'amount') * mix, w, h);
          break;
        case 'sepia': {
          const a = p.num(pass, 'amount') * mix;
          this.fill('#808080', 'saturation', a, w, h);
          this.fill('#a5773f', 'color', a * 0.8, w, h);
          break;
        }
        case 'noir':
          this.fill('#808080', 'saturation', mix, w, h);
          this.drawGrain(p.num(pass, 'grain') * 0.12 * mix, 1.5, slot(time, 24), w, h, scale);
          break;
        case 'invert':
          this.fill('#ffffff', 'difference', p.num(pass, 'amount') * mix, w, h);
          break;
        case 'flash': {
          const i = flashIntensity(p.num(pass, 'amount'), p.num(pass, 'rate'), p.num(pass, 'decay'), time);
          this.fill(cssOf(p.color(pass, 'color')), 'screen', i * mix, w, h);
          break;
        }
        case 'grain': {
          const fps = p.num(pass, 'fps');
          this.drawGrain(p.num(pass, 'amount') * mix, p.num(pass, 'size'), fps > 0 ? slot(time, fps) : 0, w, h, scale);
          break;
        }
        case 'vignette': {
          const amount = p.num(pass, 'amount') * mix;
          const soft = p.num(pass, 'softness');
          const color = p.color(pass, 'color');
          let v = this.vignette;
          if (!v || Math.abs(v.amount - amount) > 1e-3 || Math.abs(v.soft - soft) > 1e-3 || v.color !== color) {
            const r = Math.hypot(w, h) / 2;
            const grad = ctx.createRadialGradient(w / 2, h / 2, r * (0.85 - 0.7 * soft) * 0.9, w / 2, h / 2, r * 1.12);
            grad.addColorStop(0, rgbToCss(color, 0));
            grad.addColorStop(1, rgbToCss(color, amount));
            v = { amount, soft, color, grad };
            this.vignette = v;
          }
          ctx.fillStyle = v.grad;
          ctx.fillRect(0, 0, w, h);
          break;
        }
        case 'letterbox': {
          const ratio = p.num(pass, 'ratio');
          const amount = p.num(pass, 'amount');
          ctx.fillStyle = cssOf(p.color(pass, 'color'));
          ctx.globalAlpha = mix;
          if (ratio >= w / h) {
            const bar = Math.round(0.5 * (h - w / ratio) * amount);
            ctx.fillRect(0, 0, w, bar);
            ctx.fillRect(0, h - bar, w, bar);
          } else {
            const bar = Math.round(0.5 * (w - h * ratio) * amount);
            ctx.fillRect(0, 0, bar, h);
            ctx.fillRect(w - bar, 0, bar, h);
          }
          break;
        }
        default:
          break;
      }
    }
    ctx.restore();
    return this.canvas;
  }
}
