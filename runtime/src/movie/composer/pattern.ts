/**
 * Animated pattern backgrounds (dots, grid, stripes, noise, waves). Repeating motifs are
 * pre-rendered into one tile at device resolution and filled as a CanvasPattern that drifts
 * slowly; waves are drawn as a few layered curves.
 */
import { luminance, mix } from '../util/color';
import { Prng } from '../util/rng';
import type { Bounds } from './camera';
import type { PatternName } from './spec';
import type { Theme } from './theme';

export class PatternBg {
  readonly lum: number;
  private readonly bg: string;
  private readonly fg: string;
  private readonly fg2: string;
  private tile: HTMLCanvasElement | null = null;
  private pat: CanvasPattern | null = null;
  private tileScale = 0;
  private readonly T: number;
  private noiseImg: HTMLCanvasElement | null = null;

  constructor(
    readonly kind: PatternName,
    colors: string[],
    private readonly th: Theme,
    private readonly seed: number,
  ) {
    this.bg = colors[0] || th.bg;
    const dark = luminance(this.bg) < 0.4;
    this.fg = colors[1] || mix(this.bg, dark ? '#ffffff' : '#000000', dark ? 0.16 : 0.1);
    this.fg2 = colors[2] || mix(this.fg, th.accent, 0.35);
    this.lum = luminance(this.bg);
    this.T = (kind === 'grid' ? 84 : kind === 'stripes' ? 70 : 56) * th.u;
  }

  private buildTile(px: number): void {
    if (this.tile && Math.abs(px - this.tileScale) / this.tileScale < 0.15) return;
    this.tileScale = px;
    this.pat = null;
    if (typeof document === 'undefined') return;
    const T = this.T;
    const n = Math.max(2, Math.round(T * px));
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const x = c.getContext('2d');
    if (!x) return;
    const s = n / T;
    x.scale(s, s);
    if (this.kind === 'dots') {
      x.fillStyle = this.fg;
      x.beginPath();
      x.arc(T / 2, T / 2, T * 0.1, 0, Math.PI * 2);
      x.fill();
    } else if (this.kind === 'grid') {
      x.strokeStyle = this.fg;
      x.lineWidth = Math.max(1, T * 0.025);
      x.beginPath();
      x.moveTo(0, 0.5);
      x.lineTo(T, 0.5);
      x.moveTo(0.5, 0);
      x.lineTo(0.5, T);
      x.stroke();
      x.fillStyle = this.fg2;
      x.globalAlpha = 0.6;
      x.fillRect(-2, -2, 4, 4);
    } else if (this.kind === 'stripes') {
      // Seamless 45° stripes: one band across the diagonal plus the two corner pieces.
      x.fillStyle = this.fg;
      const w = T * 0.25;
      for (const o of [-T, 0, T]) {
        x.beginPath();
        x.moveTo(o, T);
        x.lineTo(o + w, T);
        x.lineTo(o + T + w, 0);
        x.lineTo(o + T, 0);
        x.closePath();
        x.fill();
      }
    }
    this.tile = c;
  }

  private buildNoise(): void {
    if (this.noiseImg || typeof document === 'undefined') return;
    // A small soft value-noise field, scaled up with smoothing at draw time → organic blobs.
    const w = 48;
    const h = 27;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    if (!x) return;
    const r = new Prng(this.seed);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        x.globalAlpha = Math.pow(r.next(), 2.2) * 0.9;
        x.fillStyle = r.chance(0.3) ? this.fg2 : this.fg;
        x.fillRect(i, j, 1, 1);
      }
    }
    this.noiseImg = c;
  }

  draw(ctx: CanvasRenderingContext2D, st: number, v: Bounds, px: number): void {
    const { th } = this;
    ctx.fillStyle = this.bg;
    ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    if (this.kind === 'waves') {
      this.waves(ctx, st, v);
      return;
    }
    if (this.kind === 'noise') {
      this.buildNoise();
      const img = this.noiseImg;
      if (!img) return;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      const W = th.W;
      const H = th.H;
      for (let layer = 0; layer < 2; layer++) {
        const sc = layer ? 1.6 : 1.15;
        const dx = Math.sin(st * 0.07 + layer * 2) * W * 0.08 - W * (sc - 1) / 2;
        const dy = Math.cos(st * 0.05 + layer) * H * 0.06 - H * (sc - 1) / 2;
        ctx.globalAlpha = layer ? 0.45 : 0.8;
        ctx.drawImage(img, dx - W * 0.1, dy - H * 0.1, W * sc * 1.2, H * sc * 1.2);
      }
      ctx.restore();
      return;
    }
    this.buildTile(px);
    if (!this.tile) return;
    if (!this.pat) this.pat = ctx.createPattern(this.tile, 'repeat');
    if (!this.pat) return;
    const T = this.T;
    const speed = this.kind === 'stripes' ? 14 : 9;
    const ox = (st * speed * th.u) % T;
    const oy = this.kind === 'stripes' ? 0 : (st * speed * 0.6 * th.u) % T;
    const scale = this.tile.width / T;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(1 / scale, 1 / scale);
    ctx.fillStyle = this.pat;
    const x0 = Math.floor((v.x0 - ox) / T - 1) * T;
    const y0 = Math.floor((v.y0 - oy) / T - 1) * T;
    ctx.fillRect(x0 * scale, y0 * scale, (v.x1 - v.x0 + T * 3) * scale, (v.y1 - v.y0 + T * 3) * scale);
    ctx.restore();
  }

  private waves(ctx: CanvasRenderingContext2D, st: number, v: Bounds): void {
    const { W, H } = this.th;
    const layers = 6;
    for (let i = 0; i < layers; i++) {
      const base = H * (0.42 + i * 0.1);
      const amp = H * (0.035 - i * 0.003);
      const k = (Math.PI * 2) / (W * (0.55 + i * 0.12));
      const ph = st * (0.35 + i * 0.12) + i * 1.3;
      ctx.beginPath();
      ctx.moveTo(v.x0, v.y1);
      for (let x = v.x0; x <= v.x1 + 40; x += 40) ctx.lineTo(x, base + Math.sin(x * k + ph) * amp + Math.sin(x * k * 2.3 - ph * 0.7) * amp * 0.3);
      ctx.lineTo(v.x1 + 40, v.y1);
      ctx.closePath();
      ctx.fillStyle = mix(this.fg, this.fg2, i / (layers - 1));
      ctx.globalAlpha = 0.35 + i * 0.1;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
