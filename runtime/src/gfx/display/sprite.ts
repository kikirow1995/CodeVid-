import type { Color, SpriteNode, SpriteOptions } from '../../api';
import type { Gfx } from '../context';
import { naturalSize, type ImageResolver } from '../draw/image';
import { num } from '../util/num';
import { BaseNode, TICK, applyNodeOpts } from './node';

/**
 * Image / spritesheet node. Size defaults to the image's (or frame's) natural size; setting only
 * w or h keeps the aspect. Animations are clock-time driven (deterministic, seek-safe); calling
 * play() with the animation that is already playing does not restart it. Tints are cached
 * offscreen (multiply, alpha preserved) per source+color.
 */
export class SpriteNodeImpl extends BaseNode implements SpriteNode {
  source: string | CanvasImageSource;
  anchorX = 0.5;
  anchorY = 0.5;
  flipX = false;
  frame = 0;
  tint?: Color;
  frameWidth = 0;
  frameHeight = 0;
  animations: Record<string, number[]> = {};
  [TICK]: (dt: number, t: number) => void;

  private ew = NaN;
  private eh = NaN;
  private anim: string | undefined;
  private fps = 12;
  private loop = true;
  private animStart = 0;
  private tinted: { src: CanvasImageSource; tint: string; canvas: HTMLCanvasElement } | null = null;

  constructor(
    private readonly gfx: Gfx,
    private readonly images: ImageResolver,
    source: string | CanvasImageSource,
    opts: SpriteOptions | undefined,
  ) {
    super();
    this.source = source;
    if (source == null || (typeof source !== 'string' && typeof source !== 'object')) {
      gfx.warn('sprite:src', 'CV.sprite(source) needs an asset name, URL or canvas/image');
    }
    const o = opts && typeof opts === 'object' ? opts : {};
    applyNodeOpts(this, o);
    this.ew = num(o.w, NaN);
    this.eh = num(o.h, NaN);
    this.anchorX = num(o.anchorX, 0.5);
    this.anchorY = num(o.anchorY, 0.5);
    this.flipX = !!o.flipX;
    if (typeof o.tint === 'string') this.tint = o.tint;
    this.frameWidth = Math.max(0, num(o.frameWidth, 0));
    this.frameHeight = Math.max(0, num(o.frameHeight, this.frameWidth));
    if (this.frameHeight && !this.frameWidth) this.frameWidth = this.frameHeight;
    if (o.animations && typeof o.animations === 'object') {
      for (const [name, seq] of Object.entries(o.animations)) {
        if (Array.isArray(seq) && seq.length) this.animations[name] = seq.map((f) => Math.max(0, Math.floor(num(f, 0))));
      }
    }
    this[TICK] = (_dt, t) => this.advance(t);
  }

  get animation(): string | undefined {
    return this.anim;
  }

  get w(): number {
    if (Number.isFinite(this.ew)) return this.ew;
    const n = this.natural();
    if (!n) return 0;
    return Number.isFinite(this.eh) ? (this.eh * n.w) / n.h : n.w;
  }

  set w(v: number) {
    this.ew = num(v, NaN);
  }

  get h(): number {
    if (Number.isFinite(this.eh)) return this.eh;
    const n = this.natural();
    if (!n) return 0;
    return Number.isFinite(this.ew) ? (this.ew * n.h) / n.w : n.h;
  }

  set h(v: number) {
    this.eh = num(v, NaN);
  }

  play(anim: string, fps?: number, loop?: boolean): void {
    const seq = this.animations[anim];
    if (!seq) {
      const names = Object.keys(this.animations);
      this.gfx.warn('sprite:anim:' + anim, `sprite has no animation "${anim}"${names.length ? ` (has: ${names.join(', ')})` : ' (pass animations in CV.sprite options)'}`);
      return;
    }
    const f = Math.max(0.1, num(fps, 12));
    const l = loop !== false;
    if (this.anim === anim && this.fps === f && this.loop === l) return;
    this.anim = anim;
    this.fps = f;
    this.loop = l;
    this.animStart = this.gfx.time;
    this.frame = seq[0];
  }

  /** Stop the current animation (keeps the current frame). */
  stop(): void {
    this.anim = undefined;
  }

  private advance(t: number): void {
    if (!this.anim) return;
    const seq = this.animations[this.anim];
    if (!seq || !seq.length) return;
    const i = Math.floor(Math.max(0, t - this.animStart) * this.fps + 1e-6);
    this.frame = this.loop ? seq[i % seq.length] : seq[Math.min(i, seq.length - 1)];
  }

  /** Natural size of one frame (or the whole image), if the source is ready. */
  private natural(): { w: number; h: number } | null {
    const img = this.images.resolve(this.source);
    if (!img) return null;
    if (this.frameWidth > 0 && this.frameHeight > 0) return { w: this.frameWidth, h: this.frameHeight };
    const n = naturalSize(img);
    return n.w > 0 && n.h > 0 ? n : null;
  }

  private tintedSource(img: CanvasImageSource, iw: number, ih: number, tint: string): CanvasImageSource {
    const isVideo = typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement;
    if (!isVideo && this.tinted && this.tinted.src === img && this.tinted.tint === tint) return this.tinted.canvas;
    let canvas = this.tinted?.canvas;
    try {
      if (!canvas) canvas = document.createElement('canvas');
      if (canvas.width !== iw || canvas.height !== ih) {
        canvas.width = iw;
        canvas.height = ih;
      }
      const c = canvas.getContext('2d');
      if (!c) return img;
      c.globalCompositeOperation = 'copy';
      c.drawImage(img, 0, 0, iw, ih);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = '#ffffff';
      c.fillStyle = tint;
      c.fillRect(0, 0, iw, ih);
      c.globalCompositeOperation = 'destination-in';
      c.drawImage(img, 0, 0, iw, ih);
      c.globalCompositeOperation = 'source-over';
    } catch {
      return img;
    }
    this.tinted = { src: img, tint, canvas };
    return canvas;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const img = this.images.resolve(this.source);
    if (!img) return;
    const nat = naturalSize(img);
    if (!(nat.w > 0 && nat.h > 0)) return;
    const sheet = this.frameWidth > 0 && this.frameHeight > 0;
    const fw = sheet ? this.frameWidth : nat.w;
    const fh = sheet ? this.frameHeight : nat.h;
    let W = this.ew;
    let H = this.eh;
    if (!Number.isFinite(W) && !Number.isFinite(H)) {
      W = fw;
      H = fh;
    } else if (!Number.isFinite(W)) W = (H * fw) / fh;
    else if (!Number.isFinite(H)) H = (W * fh) / fw;
    if (!(W !== 0 && H !== 0)) return;
    const src = typeof this.tint === 'string' && this.tint ? this.tintedSource(img, nat.w, nat.h, this.tint) : img;
    if (this.flipX) ctx.scale(-1, 1);
    const ax = -W * num(this.anchorX, 0.5);
    const ay = -H * num(this.anchorY, 0.5);
    if (sheet) {
      const cols = Math.max(1, Math.floor(nat.w / fw));
      const rows = Math.max(1, Math.floor(nat.h / fh));
      const total = cols * rows;
      const f = ((Math.floor(num(this.frame, 0)) % total) + total) % total;
      ctx.drawImage(src, (f % cols) * fw, Math.floor(f / cols) * fh, fw, fh, ax, ay, W, H);
    } else {
      ctx.drawImage(src, ax, ay, W, H);
    }
  }

  protected onDestroy(): void {
    this.tinted = null;
  }
}
