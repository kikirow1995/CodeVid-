import type { Color, DrawApi, ShapeStyle, TextStyle, Vec2 } from '../../api';
import type { Gfx } from '../context';
import type { Fonts } from '../fonts';
import { STACKS } from '../fonts';
import { Lru } from '../util/lru';
import { TAU, num } from '../util/num';
import { addStops, normStops, type Backdrops } from './backdrop';
import { normPoints, pathEllipse, pathNgon, pathPoints, pathRoundRect, pathStar } from './geometry';
import { drawFitted, naturalSize, type ImageResolver } from './image';
import { applyBaseStyle, paintPath, type PaintKind } from './paint';
import { drawTextBlock, resolvePaint } from './text-draw';
import type { TextEngine, TextLayout } from './text-layout';

export interface DrawDeps {
  gfx: Gfx;
  text: TextEngine;
  fonts: Fonts;
  images: ImageResolver;
  backdrops: Backdrops;
}

type WithOpts = Parameters<DrawApi['with']>[0];
type ImageOpts = NonNullable<Parameters<DrawApi['image']>[5]>;

/** Default body text family (active style's body font, else the Inter stack). */
export function bodyFamily(gfx: Gfx): string {
  const f = gfx.style()?.fonts?.body;
  return typeof f === 'string' && f.trim() ? f : STACKS.body;
}

/** Resolve a TextStyle into a cached layout (auto-fetching its web font). */
export function layoutText(d: DrawDeps, str: unknown, style: TextStyle | undefined, defSize = 64, defWeight = '400', family?: string): TextLayout {
  const p = d.text.params(style, { family: family || bodyFamily(d.gfx), size: defSize, weight: defWeight });
  d.fonts.ensure(p.family, p.weight);
  return d.text.layout(str, p);
}

/**
 * Immediate-mode drawing on the current target (stage ctx, or the ctx of the node/scene being
 * rendered). Design units; every call restores the context state it touched.
 */
export class Draw implements DrawApi {
  private readonly paths = new Lru<string, Path2D>(256);
  /** Gradients are plain descriptions (usable on any 2D context): reuse identical ones. */
  private readonly gradients = new Lru<string, CanvasGradient>(64);

  constructor(private readonly d: DrawDeps) {}

  /** What to paint on. A picture painted between frames is wiped before anyone sees it: say so. */
  private target(name: string): CanvasRenderingContext2D {
    const { gfx } = this.d;
    if (!gfx.rendering && gfx.k.drawing === false && gfx.k.stage().autoClear) {
      gfx.warn('draw:outside', `CV.draw.${name}() outside of drawing is wiped by the next frame — call it every frame in CV.onDraw((ctx, t) => …), or make something that stays with CV.text.create or CV.shape`);
    }
    return gfx.target();
  }

  private shape(name: string, style: ShapeStyle | undefined, kind: PaintKind, build: (ctx: CanvasRenderingContext2D) => void, path?: Path2D | null): void {
    const { gfx } = this.d;
    let ctx: CanvasRenderingContext2D;
    try {
      ctx = this.target(name);
    } catch (e) {
      gfx.report('draw:' + name, e);
      return;
    }
    ctx.save();
    try {
      applyBaseStyle(ctx, style, kind);
      if (!path) {
        ctx.beginPath();
        build(ctx);
      }
      paintPath(ctx, style, kind, path || null);
    } catch (e) {
      gfx.report('draw:' + name, e);
    } finally {
      ctx.restore();
    }
  }

  /** Warn when an opaque full-stage paint in user drawing hides world-layer nodes drawn earlier. */
  private checkOverpaint(what: string, ctx: CanvasRenderingContext2D): void {
    const { gfx } = this.d;
    if (gfx.worldCount <= 0 || gfx.worldFrame !== gfx.k.clock.frame || gfx.rendering) return;
    const st = gfx.k.currentStage;
    if (!st || ctx !== st.ctx) return;
    gfx.warn(
      'overpaint',
      `${what} painted the whole stage over ${gfx.worldCount} world-layer node(s) drawn earlier this frame, hiding them. ` +
        "Draw backgrounds first: CV.onDraw(fn, -3000) / CV.on('draw', fn, -3000), or put nodes on layer 'fx'/'ui'.",
    );
  }

  rect(x: number, y: number, w: number, h: number, style?: ShapeStyle): void {
    const X = num(x, 0);
    const Y = num(y, 0);
    const W = num(w, 0);
    const H = num(h, 0);
    if (style?.fill != null && !(num(style.alpha, 1) < 1)) {
      const st = this.d.gfx.k.currentStage;
      if (st && X <= 0 && Y <= 0 && X + W >= st.width && Y + H >= st.height) this.checkOverpaint('CV.draw.rect', this.d.gfx.target());
    }
    this.shape('rect', style, 'closed', (ctx) => ctx.rect(X, Y, W, H));
  }

  roundRect(x: number, y: number, w: number, h: number, r: number, style?: ShapeStyle): void {
    this.shape('roundRect', style, 'closed', (ctx) => pathRoundRect(ctx, num(x, 0), num(y, 0), num(w, 0), num(h, 0), num(r, 0)));
  }

  circle(x: number, y: number, r: number, style?: ShapeStyle): void {
    const R = Math.abs(num(r, 0));
    this.shape('circle', style, 'closed', (ctx) => ctx.arc(num(x, 0), num(y, 0), R, 0, TAU));
  }

  ellipse(x: number, y: number, rx: number, ry: number, rotation?: number, style?: ShapeStyle): void {
    if (rotation !== null && typeof rotation === 'object' && style === undefined) {
      style = rotation as ShapeStyle;
      rotation = 0;
    }
    this.shape('ellipse', style, 'closed', (ctx) => pathEllipse(ctx, num(x, 0), num(y, 0), num(rx, 0), num(ry, 0), num(rotation, 0)));
  }

  line(x1: number, y1: number, x2: number, y2: number, style?: ShapeStyle): void {
    this.shape('line', style, 'open', (ctx) => {
      ctx.moveTo(num(x1, 0), num(y1, 0));
      ctx.lineTo(num(x2, 0), num(y2, 0));
    });
  }

  polyline(points: Vec2[], style?: ShapeStyle): void {
    const pts = normPoints(points);
    if (pts.length < 2) return;
    this.shape('polyline', style, 'open', (ctx) => pathPoints(ctx, pts, false));
  }

  polygon(points: Vec2[], style?: ShapeStyle): void {
    const pts = normPoints(points);
    if (pts.length < 3) return;
    this.shape('polygon', style, 'closed', (ctx) => pathPoints(ctx, pts, true));
  }

  ngon(x: number, y: number, r: number, sides: number, rotation?: number, style?: ShapeStyle): void {
    if (rotation !== null && typeof rotation === 'object' && style === undefined) {
      style = rotation as ShapeStyle;
      rotation = 0;
    }
    this.shape('ngon', style, 'closed', (ctx) => pathNgon(ctx, num(x, 0), num(y, 0), Math.abs(num(r, 0)), num(sides, 6), num(rotation, 0)));
  }

  star(x: number, y: number, points: number, outer: number, inner: number, style?: ShapeStyle): void {
    const o = Math.abs(num(outer, 50));
    const i = Math.abs(num(inner, o * 0.45));
    this.shape('star', style, 'closed', (ctx) => pathStar(ctx, num(x, 0), num(y, 0), num(points, 5), o, i));
  }

  arc(x: number, y: number, r: number, start: number, end: number, style?: ShapeStyle): void {
    const X = num(x, 0);
    const Y = num(y, 0);
    const R = Math.abs(num(r, 0));
    const a0 = num(start, 0);
    const a1 = num(end, TAU);
    const pie = style?.fill != null;
    this.shape('arc', style, pie ? 'closed' : 'open', (ctx) => {
      if (pie) ctx.moveTo(X, Y);
      ctx.arc(X, Y, R, a0, a1, a1 < a0);
      if (pie) ctx.closePath();
    });
  }

  path(d: string, style?: ShapeStyle): void {
    if (typeof d !== 'string' || !d.trim()) return;
    let p = this.paths.get(d);
    if (!p) {
      try {
        p = this.paths.set(d, new Path2D(d));
      } catch (e) {
        this.d.gfx.report('draw:path', e);
        return;
      }
    }
    const closed = /[zZ]\s*$/.test(d) || style?.fill != null;
    this.shape('path', style, closed ? 'closed' : 'open', () => undefined, p);
  }

  text(str: string, x: number, y: number, style?: TextStyle): { width: number; height: number; lines: string[] } {
    const { gfx } = this.d;
    try {
      const l = layoutText(this.d, str, style);
      const ctx = this.target('text');
      // Default colour: the applied CV.style's ink (dark on light styles), else white.
      drawTextBlock(ctx, this.d.text, l, num(x, 0), num(y, 0), style?.align || 'left', style?.baseline || 'middle', resolvePaint(style, gfx.style()?.ink ?? '#ffffff'), num(style?.alpha, 1));
      return { width: l.width, height: l.height, lines: l.lines as string[] };
    } catch (e) {
      gfx.report('draw:text', e);
      return { width: 0, height: 0, lines: [] };
    }
  }

  image(src: string | CanvasImageSource, x: number, y: number, w?: number, h?: number, opts?: ImageOpts): void {
    const { gfx } = this.d;
    const img = this.d.images.resolve(src);
    if (!img) return;
    const nat = naturalSize(img);
    if (!(nat.w > 0 && nat.h > 0)) return;
    let W = num(w, NaN);
    let H = num(h, NaN);
    if (!Number.isFinite(W) && !Number.isFinite(H)) {
      W = nat.w;
      H = nat.h;
    } else if (!Number.isFinite(W)) W = (H * nat.w) / nat.h;
    else if (!Number.isFinite(H)) H = (W * nat.h) / nat.w;
    if (!(Math.abs(W) > 0 && Math.abs(H) > 0)) return;
    const o = opts || {};
    const fit = o.fit === 'cover' || o.fit === 'contain' ? o.fit : 'fill';
    const center = o.anchor === 'center';
    const left = center ? num(x, 0) - W / 2 : num(x, 0);
    const top = center ? num(y, 0) - H / 2 : num(y, 0);
    const ctx = this.target('image');
    const st = gfx.k.currentStage;
    if (st && !(num(o.alpha, 1) < 1) && left <= 0 && top <= 0 && left + W >= st.width && top + H >= st.height) this.checkOverpaint('CV.draw.image', ctx);
    ctx.save();
    try {
      const a = num(o.alpha, 1);
      if (a < 1) ctx.globalAlpha *= Math.max(0, a);
      const rot = num(o.rotation, 0);
      if (rot || o.flipX) {
        ctx.translate(left + W / 2, top + H / 2);
        if (rot) ctx.rotate(rot);
        if (o.flipX) ctx.scale(-1, 1);
        drawFitted(ctx, img, nat.w, nat.h, -W / 2, -H / 2, W, H, fit);
      } else drawFitted(ctx, img, nat.w, nat.h, left, top, W, H, fit);
    } catch (e) {
      gfx.report('draw:image', e);
    } finally {
      ctx.restore();
    }
  }

  linearGradient(x0: number, y0: number, x1: number, y1: number, stops: Color[] | [number, Color][]): CanvasGradient {
    const X0 = num(x0, 0);
    const Y0 = num(y0, 0);
    const X1 = num(x1, 0);
    const Y1 = num(y1, 0);
    const key = `L${X0},${Y0},${X1},${Y1}|${stopsKey(stops)}`;
    const hit = this.gradients.get(key);
    if (hit) return hit;
    const g = this.d.gfx.target().createLinearGradient(X0, Y0, X1, Y1);
    addStops(g, normStops(stops), this.d.gfx);
    return this.gradients.set(key, g);
  }

  radialGradient(x: number, y: number, r0: number, r1: number, stops: Color[] | [number, Color][]): CanvasGradient {
    const X = num(x, 0);
    const Y = num(y, 0);
    const R0 = Math.abs(num(r0, 0));
    const R1 = Math.abs(num(r1, 100));
    const key = `R${X},${Y},${R0},${R1}|${stopsKey(stops)}`;
    const hit = this.gradients.get(key);
    if (hit) return hit;
    const g = this.d.gfx.target().createRadialGradient(X, Y, R0, X, Y, R1);
    addStops(g, normStops(stops), this.d.gfx);
    return this.gradients.set(key, g);
  }

  sky(stops: Color[]): void {
    const ctx = this.target('sky');
    this.checkOverpaint('CV.draw.sky', ctx);
    try {
      this.d.backdrops.sky(ctx, stops);
    } catch (e) {
      this.d.gfx.report('draw:sky', e);
    }
  }

  vignette(strength?: number, color?: Color): void {
    try {
      this.d.backdrops.vignette(this.target('vignette'), strength, color);
    } catch (e) {
      this.d.gfx.report('draw:vignette', e);
    }
  }

  grain(amount?: number): void {
    try {
      this.d.backdrops.grain(this.target('grain'), amount);
    } catch (e) {
      this.d.gfx.report('draw:grain', e);
    }
  }

  with(opts: WithOpts, fn: (ctx: CanvasRenderingContext2D) => void): void {
    const { gfx } = this.d;
    if (typeof fn !== 'function') return;
    const ctx = this.target('with');
    const o = opts || {};
    ctx.save();
    try {
      const x = num(o.x, 0);
      const y = num(o.y, 0);
      if (x || y) ctx.translate(x, y);
      const r = num(o.rotation, 0);
      if (r) ctx.rotate(r);
      const s = num(o.scale, 1);
      const sx = num(o.scaleX, 1) * s;
      const sy = num(o.scaleY, 1) * s;
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      const a = num(o.alpha, 1);
      if (a < 1) ctx.globalAlpha *= Math.max(0, a);
      if (o.blend) ctx.globalCompositeOperation = o.blend;
      fn(ctx);
    } catch (e) {
      gfx.report('draw:with', e);
    } finally {
      ctx.restore();
    }
  }
}

/** Cache key of a stops list (colors or [offset, color] pairs). */
function stopsKey(stops: unknown): string {
  if (!Array.isArray(stops)) return '';
  let k = '';
  for (const st of stops) k += (Array.isArray(st) ? `${String(st[0])}:${String(st[1])}` : String(st)) + ';';
  return k;
}
