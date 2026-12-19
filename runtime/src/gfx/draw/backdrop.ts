import type { Color } from '../../api';
import type { Gfx } from '../context';
import { css, parseColor } from '../util/color';
import { Lru } from '../util/lru';
import { clamp01, num } from '../util/num';
import { mulberry32 } from '../util/rng';

/**
 * Full-stage backdrops and gradients: sky, vignette (cached gradient), film grain (pre-generated
 * seeded noise tiles cycled per frame) and gradient helpers with tolerant stop parsing.
 */

export type Stops = Color[] | [number, Color][];

/** Normalize stops: plain colors are spread evenly; [offset,color] pairs are clamped. */
export function normStops(stops: unknown): [number, string][] {
  if (!Array.isArray(stops) || !stops.length) return [];
  const n = stops.length;
  const out: [number, string][] = [];
  stops.forEach((s, i) => {
    if (Array.isArray(s) && s.length >= 2) out.push([clamp01(num(Number(s[0]), i / Math.max(1, n - 1))), String(s[1])]);
    else if (typeof s === 'string') out.push([n === 1 ? 0 : i / (n - 1), s]);
  });
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

export function addStops(g: CanvasGradient, stops: [number, string][], gfx: Gfx): void {
  for (const [o, c] of stops) {
    try {
      g.addColorStop(o, c);
    } catch {
      gfx.warn('stop:' + c, `invalid gradient color "${c}" — ignored`);
    }
  }
}

/** Run fn in full-stage design space on ctx (camera/node transforms ignored). */
export function inStageSpace(gfx: Gfx, ctx: CanvasRenderingContext2D, fn: (w: number, h: number) => void): void {
  const st = gfx.stage();
  ctx.save();
  try {
    if (ctx === st.ctx) st.resetTransform();
    else if (ctx.canvas && ctx.canvas.width === st.bufferWidth && ctx.canvas.height === st.bufferHeight) st.applyBaseTransform(ctx);
    else if (ctx.canvas) ctx.setTransform(ctx.canvas.width / st.width, 0, 0, ctx.canvas.height / st.height, 0, 0);
    fn(st.width, st.height);
  } finally {
    ctx.restore();
  }
}

export class Backdrops {
  private readonly skyCache = new Lru<string, CanvasGradient>(16);
  private readonly vigCache = new Lru<string, CanvasGradient>(8);
  private grainTiles: CanvasPattern[] | null = null;
  private grainCtx: CanvasRenderingContext2D | null = null;

  constructor(private readonly gfx: Gfx) {}

  sky(ctx: CanvasRenderingContext2D, stops: unknown): void {
    const list = normStops(stops);
    if (!list.length) {
      this.gfx.warn('sky:stops', 'CV.draw.sky(stops) needs an array of colors, e.g. ["#0b1026", "#3a2a6b"]');
      return;
    }
    inStageSpace(this.gfx, ctx, (w, h) => {
      const key = `${h}|${list.map((s) => s.join(':')).join('|')}`;
      let g = this.skyCache.get(key);
      if (!g) {
        g = ctx.createLinearGradient(0, 0, 0, h);
        addStops(g, list, this.gfx);
        this.skyCache.set(key, g);
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  vignette(ctx: CanvasRenderingContext2D, strength: unknown, color: unknown): void {
    const s = clamp01(num(strength, 0.5));
    if (s <= 0) return;
    const col = typeof color === 'string' ? color : '#000';
    inStageSpace(this.gfx, ctx, (w, h) => {
      const key = `${w}x${h}|${s}|${col}`;
      // drawn in a space squashed to a circle so the falloff follows the frame's aspect
      const r = Math.hypot(w, w) / 2;
      let g = this.vigCache.get(key);
      if (!g) {
        g = ctx.createRadialGradient(w / 2, w / 2, r * 0.25, w / 2, w / 2, r);
        const steps = 8;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const a = s * 0.92 * Math.pow(Math.max(0, (t - 0.05) / 0.95), 2.2);
          g.addColorStop(t, withAlpha(col, a));
        }
        this.vigCache.set(key, g);
      }
      ctx.scale(1, h / w);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, w);
    });
  }

  grain(ctx: CanvasRenderingContext2D, amount: unknown): void {
    const a = clamp01(num(amount, 0.12));
    if (a <= 0) return;
    const tiles = this.tiles(ctx);
    if (!tiles) return;
    const frame = this.gfx.k.clock.frame | 0;
    const tile = tiles[frame % tiles.length];
    const rnd = mulberry32(frame * 2654435761);
    const ox = Math.floor(rnd() * 256);
    const oy = Math.floor(rnd() * 256);
    inStageSpace(this.gfx, ctx, (w, h) => {
      ctx.globalAlpha *= Math.min(1, a * 1.6);
      ctx.globalCompositeOperation = 'overlay';
      ctx.translate(-ox, -oy);
      ctx.fillStyle = tile;
      ctx.fillRect(ox, oy, w, h);
    });
  }

  private tiles(ctx: CanvasRenderingContext2D): CanvasPattern[] | null {
    if (this.grainTiles && this.grainCtx === ctx) return this.grainTiles;
    const size = 256;
    const rnd = mulberry32((this.gfx.k.boot.seed | 0) ^ 0x9e3779b9);
    const out: CanvasPattern[] = [];
    try {
      for (let t = 0; t < 4; t++) {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const cx = c.getContext('2d');
        if (!cx) return null;
        const img = cx.createImageData(size, size);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          // roughly gaussian (sum of 3 uniforms), centred on neutral grey for 'overlay'
          const v = 128 + ((rnd() + rnd() + rnd()) / 3 - 0.5) * 2 * 150;
          const c8 = v < 0 ? 0 : v > 255 ? 255 : v;
          d[i] = d[i + 1] = d[i + 2] = c8;
          d[i + 3] = 255;
        }
        cx.putImageData(img, 0, 0);
        const pat = ctx.createPattern(c, 'repeat');
        if (!pat) return null;
        out.push(pat);
      }
    } catch {
      return null;
    }
    this.grainTiles = out;
    this.grainCtx = ctx;
    return out;
  }

  clear(): void {
    this.skyCache.clear();
    this.vigCache.clear();
  }
}

function withAlpha(color: string, a: number): string {
  const c = parseColor(color) || { r: 0, g: 0, b: 0, a: 1 };
  return css({ r: c.r, g: c.g, b: c.b, a: 1 }, a);
}
