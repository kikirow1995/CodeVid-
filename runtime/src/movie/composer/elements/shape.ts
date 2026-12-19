/**
 * Shape element: a CV.shape node (gfx) when available — so ShapeOptions like trim, glow and
 * dashes behave exactly as elsewhere — with a small built-in painter as fallback.
 */
import type { ShapeKind, ShapeNode, ShapeOptions, ShapeStyle } from '../../../api';
import { isColor } from '../../util/color';
import { isObj, num, numIn, pick } from '../../util/validate';
import type { NElement } from '../spec';
import { paletteColor } from '../theme';
import { MovieElement, adopt, type ElEnv } from './base';
import { roundRect } from './media';

const KINDS: readonly ShapeKind[] = ['rect', 'roundRect', 'circle', 'ellipse', 'star', 'ngon', 'line', 'polygon', 'path'];

export class ShapeElement extends MovieElement {
  private readonly kind: ShapeKind;
  private readonly opts: ShapeOptions;
  private readonly style: ShapeStyle;
  private shape: ShapeNode | null = null;
  private path: Path2D | null = null;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'world', entrance: 'pop', enterDur: 0.55, autoIn });
    const raw = n.raw;
    const { th } = env;
    const kind = pick(raw.shape ?? raw.kind, KINDS, { square: 'rect', box: 'rect', rectangle: 'rect', rounded: 'roundRect', dot: 'circle', oval: 'ellipse', polygon: 'polygon', triangle: 'ngon', hexagon: 'ngon', svg: 'path' });
    if (!kind) env.warn(`shape-kind-${String(raw.shape)}`, `CV.movie: unknown shape "${String(raw.shape)}" — using circle. Shapes: ${KINDS.join(', ')}.`);
    this.kind = kind || 'circle';
    // Options may be nested under `options` or written flat on the element.
    const o: Record<string, unknown> = { ...(isObj(raw.options) ? raw.options : {}) };
    for (const key of ['w', 'h', 'r', 'rx', 'ry', 'points', 'inner', 'sides', 'x2', 'y2', 'vertices', 'd', 'style', 'fill', 'stroke', 'lineWidth']) {
      if (o[key] === undefined && raw[key] !== undefined) o[key] = raw[key];
    }
    const style: ShapeStyle = { ...(isObj(o.style) ? (o.style as ShapeStyle) : {}) };
    if (style.fill === undefined && isColor(o.fill)) style.fill = o.fill as string;
    if (style.stroke === undefined && isColor(o.stroke)) style.stroke = o.stroke as string;
    if (style.lineWidth === undefined && o.lineWidth !== undefined) style.lineWidth = numIn(o.lineWidth, 4, 0, 500);
    if (style.fill === undefined && style.stroke === undefined) {
      if (this.kind === 'line') style.stroke = paletteColor(th, n.index, env.bgLum);
      else style.fill = paletteColor(th, n.index, env.bgLum);
    }
    if (this.kind === 'line' && style.lineWidth === undefined) style.lineWidth = 8 * th.u;
    if (rawSides(raw) === 3 && this.kind === 'ngon') o.sides = 3;
    this.style = style;
    const size = 120 * th.u;
    this.opts = {
      w: numIn(o.w, size * 2, 0, 20000),
      h: numIn(o.h, size * 1.2, 0, 20000),
      r: numIn(o.r, this.kind === 'roundRect' ? 24 * th.u : size / 2, 0, 20000),
      rx: o.rx !== undefined ? numIn(o.rx, size, 0, 20000) : undefined,
      ry: o.ry !== undefined ? numIn(o.ry, size * 0.6, 0, 20000) : undefined,
      points: o.points !== undefined ? Math.round(numIn(o.points, 5, 2, 64)) : undefined,
      inner: o.inner !== undefined ? numIn(o.inner, 0.5, 0.05, 1) : undefined,
      sides: o.sides !== undefined ? Math.round(numIn(o.sides, 6, 3, 64)) : undefined,
      x2: o.x2 !== undefined ? num(o.x2, 0) : undefined,
      y2: o.y2 !== undefined ? num(o.y2, 0) : undefined,
      vertices: Array.isArray(o.vertices) ? (o.vertices as ShapeOptions['vertices']) : undefined,
      d: typeof o.d === 'string' ? o.d : undefined,
      style,
    };
    this.prop('x', this.coord(raw.x, 'x', th.W / 2));
    this.prop('y', this.coord(raw.y, 'y', th.H / 2));
    this.prop('w', this.opts.w ?? 0);
    this.prop('h', this.opts.h ?? 0);
    this.prop('r', this.opts.r ?? 0);
    this.prop('trim', 1);
    this.prop('fill', typeof style.fill === 'string' ? style.fill : '');
    this.prop('stroke', typeof style.stroke === 'string' ? style.stroke : '');
    this.prop('lineWidth', style.lineWidth ?? 0);
    const shapeFn = (env.k.cv as { shape?: (k: ShapeKind, o?: ShapeOptions) => ShapeNode }).shape;
    if (typeof shapeFn === 'function' && env.gfx) {
      try {
        this.shape = adopt(env, shapeFn(this.kind, { ...this.opts, x: 0, y: 0, layer: 'world' }));
        this.node = this.shape;
      } catch (err) {
        env.report(err);
      }
    }
    if (!this.shape && this.kind === 'path' && this.opts.d && typeof Path2D !== 'undefined') {
      try {
        this.path = new Path2D(this.opts.d);
      } catch {
        env.warn(`shape-path-${n.id}`, `CV.movie: shape "${n.id}" has an invalid SVG path.`);
      }
    }
    this.checkAnims();
  }

  protected draw(ctx: CanvasRenderingContext2D, t: number, _st: number, a: number, dx: number, dy: number, sc: number): void {
    const x = this.num('x') + dx;
    const y = this.num('y') + dy;
    const s = this.num('scale') * sc;
    const r = this.num('rotation');
    const p = this.props;
    if (this.shape) {
      const node = this.shape;
      node.w = this.num('w');
      node.h = this.num('h');
      node.r = this.num('r');
      node.trim = this.num('trim');
      if (typeof p.fill === 'string' && p.fill) node.style.fill = p.fill;
      if (typeof p.stroke === 'string' && p.stroke) node.style.stroke = p.stroke;
      if (this.num('lineWidth') > 0) node.style.lineWidth = this.num('lineWidth');
      this.renderNode(ctx, node, t, a, x, y, s, r);
      return;
    }
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.translate(x, y);
    if (r) ctx.rotate(r);
    if (s !== 1) ctx.scale(s, s);
    this.paintFallback(ctx);
    ctx.restore();
  }

  /** Minimal painter used without the gfx module. */
  private paintFallback(ctx: CanvasRenderingContext2D): void {
    const o = this.opts;
    const w = this.num('w');
    const h = this.num('h');
    const rr = this.num('r');
    ctx.beginPath();
    switch (this.kind) {
      case 'rect':
        ctx.rect(-w / 2, -h / 2, w, h);
        break;
      case 'roundRect':
        roundRect(ctx, -w / 2, -h / 2, w, h, rr);
        break;
      case 'circle':
        ctx.arc(0, 0, rr, 0, Math.PI * 2);
        break;
      case 'ellipse':
        ctx.ellipse(0, 0, o.rx ?? w / 2, o.ry ?? h / 2, 0, 0, Math.PI * 2);
        break;
      case 'star':
      case 'ngon': {
        const n = this.kind === 'star' ? (o.points ?? 5) * 2 : o.sides ?? 6;
        for (let i = 0; i < n; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / n;
          const rad = this.kind === 'star' && i % 2 ? rr * (o.inner ?? 0.5) : rr;
          if (i === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        break;
      }
      case 'line':
        ctx.moveTo(0, 0);
        ctx.lineTo(o.x2 ?? w, o.y2 ?? 0);
        break;
      case 'polygon': {
        const v = o.vertices || [];
        v.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.closePath();
        break;
      }
      case 'path':
        break;
    }
    const p = this.props;
    const fill = typeof p.fill === 'string' && p.fill ? p.fill : this.style.fill;
    const stroke = typeof p.stroke === 'string' && p.stroke ? p.stroke : this.style.stroke;
    if (fill && this.kind !== 'line') {
      ctx.fillStyle = fill;
      if (this.path) ctx.fill(this.path);
      else ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = this.num('lineWidth') || 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (this.path) ctx.stroke(this.path);
      else ctx.stroke();
    }
  }
}

function rawSides(raw: Record<string, unknown>): number | undefined {
  return typeof raw.shape === 'string' && raw.shape.toLowerCase() === 'triangle' ? 3 : undefined;
}
