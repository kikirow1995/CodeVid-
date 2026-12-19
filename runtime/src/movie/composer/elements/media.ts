/**
 * Image and video elements: fitted into a box (cover / contain / fill), optional rounded
 * corners with a soft card shadow, and a subtle zoom-in entrance.
 */
import { clamp, num, numIn, pick, str } from '../../util/validate';
import type { NElement } from '../spec';
import type { VideoClip } from '../video';
import { MovieElement, type ElEnv } from './base';

type Fit = 'cover' | 'contain' | 'fill';

abstract class BoxMedia extends MovieElement {
  protected readonly asset: string;
  protected readonly fit: Fit;
  private readonly wSpec: number | undefined;
  private readonly hSpec: number | undefined;
  /** Box size computed by box() (fields, so per-frame sizing allocates nothing). */
  protected bw = 0;
  protected bh = 0;

  constructor(n: NElement, env: ElEnv, autoIn: number, kind: 'image' | 'video') {
    super(n, env, { layer: 'world', entrance: 'zoom', enterDur: 0.7, autoIn });
    const raw = n.raw;
    const { th } = env;
    this.asset = str(raw.asset ?? raw.src ?? raw.image ?? raw.video, '');
    if (!this.asset) {
      env.warn(`${kind}-asset-${env.sceneId}-${n.id}`, `CV.movie: ${kind} element "${n.id}" needs asset:'name' — skipped.`);
      this.failed = true;
    } else if (!env.k.assets.has(this.asset)) {
      env.warn(`${kind}-missing-${this.asset}`, `CV.movie: ${kind} asset "${this.asset}" is not in the project.`);
    }
    const w = raw.w ?? raw.width;
    const h = raw.h ?? raw.height;
    this.wSpec = w === undefined ? undefined : numIn(w, th.W * 0.5, 1, 20000);
    this.hSpec = h === undefined ? undefined : numIn(h, th.H * 0.5, 1, 20000);
    this.fit = pick(raw.fit, ['cover', 'contain', 'fill'] as const) || (this.wSpec !== undefined && this.hSpec !== undefined ? 'cover' : 'contain');
    this.prop('x', this.coord(raw.x, 'x', th.W / 2));
    this.prop('y', this.coord(raw.y, 'y', th.H / 2));
    this.prop('w', this.wSpec ?? 0);
    this.prop('h', this.hSpec ?? 0);
    this.prop('radius', numIn(raw.radius, 0, 0, 2000));
    this.exit = 'zoom';
  }

  /** Box size for a source of iw×ih (missing w/h follow the source aspect; default fits 60% of the stage). */
  protected box(iw: number, ih: number): void {
    const { th } = this.env;
    let w = this.wSpec !== undefined ? this.num('w') : 0;
    let h = this.hSpec !== undefined ? this.num('h') : 0;
    if (!w && !h) {
      const s = Math.min((th.W * 0.6) / iw, (th.H * 0.6) / ih);
      w = iw * s;
      h = ih * s;
    } else if (!w) w = (h * iw) / ih;
    else if (!h) h = (w * ih) / iw;
    this.bw = w;
    this.bh = h;
  }

  protected drawSource(ctx: CanvasRenderingContext2D, src: CanvasImageSource, iw: number, ih: number): void {
    this.box(iw, ih);
    const w = this.bw;
    const h = this.bh;
    const r = Math.min(this.num('radius'), w / 2, h / 2);
    if (r > 0) {
      // card shadow (on a cheap shape, not on the image)
      ctx.save();
      ctx.shadowColor = 'rgba(6,6,16,0.35)';
      ctx.shadowBlur = 36 * this.env.th.u;
      ctx.shadowOffsetY = 14 * this.env.th.u;
      ctx.beginPath();
      roundRect(ctx, -w / 2, -h / 2, w, h, r);
      ctx.fillStyle = '#000000';
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    if (r > 0) roundRect(ctx, -w / 2, -h / 2, w, h, r);
    else ctx.rect(-w / 2, -h / 2, w, h);
    if (this.fit !== 'contain') ctx.clip();
    if (this.fit === 'fill') ctx.drawImage(src, -w / 2, -h / 2, w, h);
    else {
      const s = this.fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
      ctx.drawImage(src, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
    }
    ctx.restore();
  }
}

export class ImageElement extends BoxMedia {
  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, autoIn, 'image');
    if (!this.failed && env.k.assets.has(this.asset)) env.k.assets.imageSync(this.asset);
    this.checkAnims();
  }

  protected paint(ctx: CanvasRenderingContext2D): void {
    let img: CanvasImageSource | undefined;
    try {
      img = this.env.k.assets.imageSync(this.asset);
    } catch {
      img = undefined;
    }
    if (!img) return;
    const iw = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width;
    const ih = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
    if (iw > 0 && ih > 0) this.drawSource(ctx, img, iw, ih);
  }
}

export class VideoElement extends BoxMedia {
  readonly clip: VideoClip | null;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, autoIn, 'video');
    const raw = n.raw;
    this.clip = this.failed ? null : env.clip(this.asset, raw.loop !== false, numIn(raw.volume, 0, 0, 1));
    this.checkAnims();
  }

  /** Clip-local time (seconds since the element appeared). */
  clipTime(st: number): number {
    return Math.max(0, st - this.inT);
  }

  isLive(st: number): boolean {
    return this.visibleAt(st);
  }

  protected paint(ctx: CanvasRenderingContext2D): void {
    const f = this.clip ? this.clip.frame() : null;
    if (!f) {
      this.box(16, 9);
      ctx.fillStyle = 'rgba(10,10,20,0.6)';
      ctx.fillRect(-this.bw / 2, -this.bh / 2, this.bw, this.bh);
      return;
    }
    this.drawSource(ctx, f, f.videoWidth, f.videoHeight);
  }
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = clamp(r, 0, Math.min(w, h) / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
