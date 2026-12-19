/**
 * Scene backgrounds: colour (with soft radial depth), gradients, images with Ken Burns motion,
 * video, skies and animated patterns. Every painter fills the camera's visible bounds, so pans,
 * zooms and rotations never reveal an edge.
 */
import type { Kernel } from '../../kernel';
import { EASES } from '../util/ease';
import { luminance, mix } from '../util/color';
import { clamp, type Warn } from '../util/validate';
import type { Bounds } from './camera';
import { Ground } from './ground';
import { PatternBg } from './pattern';
import { Sky } from './sky';
import type { NBackground } from './spec';
import type { Theme } from './theme';
import type { VideoClip } from './video';

export interface BgEnv {
  k: Kernel;
  th: Theme;
  warn: Warn;
  seed: number;
  /** Create (and register for syncing) a video clip. */
  clip(asset: string, loop: boolean, volume: number): VideoClip;
}

/** Default look when a scene has no background: the style colour, else a deep indigo gradient. */
export function defaultBackground(th: Theme, hasStyle: boolean): NBackground {
  if (hasStyle) return { kind: 'color', color: th.bg };
  return { kind: 'gradient', colors: ['#1a1f45', '#2d1f4f', '#121530'], angle: Math.PI * 0.35 };
}

export class Background {
  readonly transparent: boolean;
  private grad: CanvasGradient | null = null;
  private depth: CanvasGradient | null = null;
  private sky: Sky | null = null;
  private pattern: PatternBg | null = null;
  readonly ground: Ground | null = null;
  readonly clip: VideoClip | null = null;
  private imgLum: number | undefined;
  private warnedImage = false;

  constructor(
    readonly bg: NBackground,
    private readonly env: BgEnv,
  ) {
    this.transparent = bg.kind === 'none';
    const { th, seed } = env;
    if (bg.kind === 'sky') this.sky = new Sky(bg.sky, th.W, th.H, seed);
    else if (bg.kind === 'pattern') this.pattern = new PatternBg(bg.pattern, bg.colors, th, seed);
    else if (bg.kind === 'video') this.clip = env.clip(bg.asset, bg.loop, bg.volume);
    else if (bg.kind === 'image') this.preload(bg.asset);
    if (bg.ground) this.ground = new Ground(bg.ground, bg.kind === 'sky' ? bg.sky : undefined, th, seed);
  }

  private preload(asset: string): void {
    const { k, warn } = this.env;
    if (!k.assets.has(asset)) {
      warn(`bg-img-missing-${asset}`, `CV.movie: background image "${asset}" is not a project asset.`);
      return;
    }
    // Starts decoding now (and holds the start) so the first frame already has the picture.
    k.assets.imageSync(asset);
  }

  /** Approximate background luminance 0–1 (for automatic text colour). */
  get lum(): number {
    const bg = this.bg;
    switch (bg.kind) {
      case 'color':
        return luminance(bg.color);
      case 'gradient': {
        let s = 0;
        for (const c of bg.colors) s += luminance(c);
        return s / bg.colors.length;
      }
      case 'image':
        return this.imgLum ?? 0.3;
      case 'video':
        return 0.3;
      case 'sky':
        return this.sky ? this.sky.lum : 0.3;
      case 'pattern':
        return this.pattern ? this.pattern.lum : 0.3;
      default:
        return 0.3;
    }
  }

  /** True for photographic backgrounds (titles get a scrim/shadow for legibility). */
  get busy(): boolean {
    return this.bg.kind === 'image' || this.bg.kind === 'video';
  }

  /** Detailed backgrounds (photos, skies, patterns) where text needs a soft shadow. */
  get textured(): boolean {
    return this.busy || this.bg.kind === 'sky' || this.bg.kind === 'pattern';
  }

  draw(ctx: CanvasRenderingContext2D, st: number, dur: number, v: Bounds, px: number): void {
    this.drawBase(ctx, st, dur, v, px);
    this.ground?.drawFar(ctx);
  }

  private drawBase(ctx: CanvasRenderingContext2D, st: number, dur: number, v: Bounds, px: number): void {
    const bg = this.bg;
    const { th } = this.env;
    switch (bg.kind) {
      case 'none':
        return;
      case 'color':
        ctx.fillStyle = bg.color;
        ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
        this.drawDepth(ctx, v, luminance(bg.color));
        return;
      case 'gradient': {
        if (!this.grad) {
          const dx = Math.cos(bg.angle);
          const dy = Math.sin(bg.angle);
          const L = Math.abs((th.W / 2) * dx) + Math.abs((th.H / 2) * dy);
          const g = ctx.createLinearGradient(th.W / 2 - dx * L, th.H / 2 - dy * L, th.W / 2 + dx * L, th.H / 2 + dy * L);
          const n = bg.colors.length;
          bg.colors.forEach((c, i) => g.addColorStop(n === 1 ? 0 : i / (n - 1), c));
          this.grad = g;
        }
        ctx.fillStyle = this.grad;
        ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
        this.drawDepth(ctx, v, this.lum);
        return;
      }
      case 'image':
        this.drawImage(ctx, bg, st, dur, v);
        return;
      case 'video': {
        const frame = this.clip ? this.clip.frame() : null;
        if (!frame) {
          ctx.fillStyle = '#0b0d16';
          ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
          return;
        }
        this.cover(ctx, frame, frame.videoWidth, frame.videoHeight, 1, 0, 0, v);
        return;
      }
      case 'sky':
        this.sky?.draw(ctx, st, v, px);
        return;
      case 'pattern':
        this.pattern?.draw(ctx, st, v, px);
        return;
    }
  }

  /** Soft radial light/vignette that gives flat colours some depth. */
  private drawDepth(ctx: CanvasRenderingContext2D, v: Bounds, lum: number): void {
    const { th } = this.env;
    if (!this.depth) {
      const r = Math.hypot(th.W, th.H) * 0.62;
      const g = ctx.createRadialGradient(th.W * 0.5, th.H * 0.42, 0, th.W * 0.5, th.H * 0.42, r);
      const light = lum < 0.5 ? 0.08 : 0.12;
      g.addColorStop(0, `rgba(255,255,255,${light})`);
      g.addColorStop(0.55, 'rgba(255,255,255,0)');
      g.addColorStop(1, `rgba(0,0,0,${lum < 0.5 ? 0.32 : 0.12})`);
      this.depth = g;
    }
    ctx.fillStyle = this.depth;
    ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
  }

  private drawImage(ctx: CanvasRenderingContext2D, bg: Extract<NBackground, { kind: 'image' }>, st: number, dur: number, v: Bounds): void {
    const { k, th } = this.env;
    let img: CanvasImageSource | undefined;
    try {
      img = k.assets.imageSync(bg.asset);
    } catch {
      img = undefined;
    }
    if (!img) {
      // Not decoded yet (or missing): a neutral dark gradient instead of a black hole.
      ctx.fillStyle = mix(th.bg, '#000000', 0.2);
      ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
      if (!k.assets.has(bg.asset) && !this.warnedImage) {
        this.warnedImage = true;
        this.env.warn(`bg-img-${bg.asset}`, `CV.movie: background image "${bg.asset}" not found among the project assets.`);
      }
      return;
    }
    const iw = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width;
    const ih = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
    if (!(iw > 0 && ih > 0)) return;
    if (this.imgLum === undefined) this.imgLum = sampleLuminance(img);
    const e = EASES.inOutSine(clamp(dur > 0 ? st / dur : 0));
    const s = bg.from.scale + (bg.to.scale - bg.from.scale) * e;
    const x = bg.from.x + (bg.to.x - bg.from.x) * e;
    const y = bg.from.y + (bg.to.y - bg.from.y) * e;
    this.cover(ctx, img, iw, ih, s, x, y, v);
  }

  /** Draw a source cover-fitted to the stage, scaled/offset, and grown if needed to cover `v`. */
  private cover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, iw: number, ih: number, s: number, ox: number, oy: number, v: Bounds): void {
    const { th } = this.env;
    const base = Math.max(th.W / iw, th.H / ih) * s;
    let w = iw * base;
    let h = ih * base;
    const cx = th.W / 2 + ox;
    const cy = th.H / 2 + oy;
    const need = Math.max(1, (cx - v.x0) / (w / 2), (v.x1 - cx) / (w / 2), (cy - v.y0) / (h / 2), (v.y1 - cy) / (h / 2));
    w *= need;
    h *= need;
    ctx.drawImage(src, cx - w / 2, cy - h / 2, w, h);
  }
}

/** Average luminance of an image (8×8 downsample), or 0.3 when pixels are unreadable. */
function sampleLuminance(img: CanvasImageSource): number {
  try {
    const c = document.createElement('canvas');
    c.width = 8;
    c.height = 8;
    const x = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings);
    if (!x) return 0.3;
    x.drawImage(img, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / 64;
  } catch {
    return 0.3;
  }
}
