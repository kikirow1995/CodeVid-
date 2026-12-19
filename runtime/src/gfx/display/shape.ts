import type { ShapeKind, ShapeNode, ShapeOptions, ShapeStyle, Vec2 } from '../../api';
import type { Gfx } from '../context';
import {
  OutlineBuilder,
  normPoints,
  pathNgon,
  pathPoints,
  pathRoundRect,
  pathStar,
  traceOutline,
  type Outline,
} from '../draw/geometry';
import { applyBaseStyle, paintPath, wantsFill, wantsStroke } from '../draw/paint';
import { parseSvgPath } from '../draw/svgpath';
import { clamp01, num, smoothstep } from '../util/num';
import { BaseNode, applyNodeOpts } from './node';

export const SHAPE_KINDS: readonly ShapeKind[] = ['rect', 'roundRect', 'circle', 'ellipse', 'star', 'ngon', 'line', 'polygon', 'path'];

/**
 * Retained vector shape. Geometry is centred on the node origin (rect/roundRect/ellipse/…);
 * `line` runs from the node position to (x2,y2) in parent space (or ±w/2 horizontally);
 * `polygon` vertices and `path` data are local coordinates. `trim` (0–1) draws the outline on
 * progressively for every kind; fills fade in over the last 15% of the trim.
 */
export class ShapeNodeImpl extends BaseNode implements ShapeNode {
  kind: ShapeKind;
  w = 200;
  h = 120;
  r = 60;
  rx = NaN;
  ry = NaN;
  points = 5;
  inner = NaN;
  sides = 6;
  x2 = NaN;
  y2 = NaN;
  vertices: Vec2[] = [];
  d = '';
  style: ShapeStyle;
  trim = 1;
  /** Start of the visible outline fraction (additive; with `trim` = end). */
  trimStart = 0;

  private outline: Outline | null = null;
  private sig: unknown[] = [];
  private path2d: { d: string; p: Path2D | null } | null = null;

  constructor(
    private readonly gfx: Gfx,
    kind: ShapeKind,
    opts: ShapeOptions | undefined,
  ) {
    super();
    if (!SHAPE_KINDS.includes(kind)) {
      gfx.warn('shape:' + String(kind), `unknown shape kind "${String(kind)}" — use ${SHAPE_KINDS.join(' | ')} (using 'rect')`);
      kind = 'rect';
    }
    this.kind = kind;
    const o = (opts && typeof opts === 'object' ? opts : {}) as ShapeOptions & { trim?: number; trimStart?: number };
    applyNodeOpts(this, o);
    const defaults: Record<ShapeKind, Partial<Record<'w' | 'h' | 'r', number>>> = {
      rect: { w: 200, h: 120 },
      roundRect: { w: 240, h: 140, r: 24 },
      circle: { r: 60 },
      ellipse: { w: 240, h: 140 },
      star: { r: 80 },
      ngon: { r: 80 },
      line: { w: 240 },
      polygon: {},
      path: {},
    };
    const def = defaults[kind];
    this.w = num(o.w, def.w ?? 200);
    this.h = num(o.h, def.h ?? 120);
    this.r = num(o.r, def.r ?? 60);
    this.rx = num(o.rx, NaN);
    this.ry = num(o.ry, NaN);
    this.points = num(o.points, kind === 'ngon' ? 6 : 5);
    this.sides = num(o.sides, kind === 'ngon' ? num(o.points, 6) : 6);
    this.inner = num(o.inner, NaN);
    this.x2 = num(o.x2, NaN);
    this.y2 = num(o.y2, NaN);
    this.vertices = normPoints(o.vertices);
    this.d = typeof o.d === 'string' ? o.d : '';
    if (kind === 'polygon' && this.vertices.length < 3) gfx.warn('shape:poly', "CV.shape('polygon') needs vertices: [{x,y}, …] (3+ points)");
    if (kind === 'path' && !this.d) gfx.warn('shape:path', "CV.shape('path') needs d: 'M0 0 L100 0 …' (SVG path data)");
    this.trim = num(o.trim, 1);
    this.trimStart = num(o.trimStart, 0);
    this.style = o.style && typeof o.style === 'object' ? o.style : looseStyle(o) ?? defaultStyle(gfx, kind);
  }

  private isOpen(): boolean {
    return this.kind === 'line' || (this.kind === 'path' && !/[zZ]\s*$/.test(this.d) && this.style.fill == null);
  }

  /** Append this shape's geometry to a path target (ctx or outline builder). */
  private build(ctx: CanvasPath): void {
    const w = this.w;
    const h = this.h;
    switch (this.kind) {
      case 'rect':
        ctx.rect(-w / 2, -h / 2, w, h);
        break;
      case 'roundRect':
        pathRoundRect(ctx, -w / 2, -h / 2, w, h, this.r);
        break;
      case 'circle': {
        const r = Math.abs(this.r);
        ctx.moveTo(0, -r);
        ctx.arc(0, 0, r, -Math.PI / 2, Math.PI * 1.5);
        ctx.closePath();
        break;
      }
      case 'ellipse': {
        const rx = Math.abs(num(this.rx, w / 2));
        const ry = Math.abs(num(this.ry, h / 2));
        ctx.moveTo(0, -ry);
        ctx.ellipse(0, 0, rx, ry, 0, -Math.PI / 2, Math.PI * 1.5);
        ctx.closePath();
        break;
      }
      case 'star': {
        const r = Math.abs(this.r);
        pathStar(ctx, 0, 0, this.points, r, Math.abs(num(this.inner, r * 0.45)));
        break;
      }
      case 'ngon':
        pathNgon(ctx, 0, 0, Math.abs(this.r), this.sides, 0);
        break;
      case 'line': {
        const [x1, y1, x2, y2] = this.lineEnds();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        break;
      }
      case 'polygon':
        pathPoints(ctx, this.vertices, true);
        break;
      case 'path':
        // drawn through a cached Path2D; only the trim outline parses the data itself
        if (ctx instanceof OutlineBuilder && this.d) parseSvgPath(this.d, ctx);
        break;
    }
  }

  private lineEnds(): [number, number, number, number] {
    if (Number.isFinite(this.x2) && Number.isFinite(this.y2)) return [0, 0, this.x2 - this.x, this.y2 - this.y];
    const w = this.w;
    return [-w / 2, 0, w / 2, 0];
  }

  private getPath2D(): Path2D | null {
    if (!this.path2d || this.path2d.d !== this.d) {
      let p: Path2D | null = null;
      try {
        p = this.d ? new Path2D(this.d) : null;
      } catch {
        p = null;
      }
      this.path2d = { d: this.d, p };
    }
    return this.path2d.p;
  }

  private getOutline(): Outline {
    const [x1, y1, x2, y2] = this.kind === 'line' ? this.lineEnds() : [0, 0, 0, 0];
    const v = this.vertices;
    const sig = [this.kind, this.w, this.h, this.r, this.rx, this.ry, this.points, this.inner, this.sides, x1, y1, x2, y2, v, v.length, v[0]?.x, v[0]?.y, v[v.length - 1]?.x, this.d];
    let same = !!this.outline && sig.length === this.sig.length;
    if (same) {
      for (let i = 0; i < sig.length; i++) {
        const a = sig[i];
        const b = this.sig[i];
        if (a !== b && !(typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b))) {
          same = false;
          break;
        }
      }
    }
    if (!same || !this.outline) {
      const b = new OutlineBuilder();
      this.build(b);
      this.outline = b.finish();
      this.sig = sig;
    }
    return this.outline;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const style = this.style || {};
    const kind = this.isOpen() ? 'open' : 'closed';
    const t1 = clamp01(num(this.trim, 1));
    const t0 = clamp01(num(this.trimStart, 0));
    if (t1 <= t0) return;
    applyBaseStyle(ctx, style, kind);
    if (t1 >= 1 && t0 <= 0) {
      if (this.kind === 'path') {
        const p = this.getPath2D();
        if (p) paintPath(ctx, style, kind, p);
      } else {
        ctx.beginPath();
        this.build(ctx);
        paintPath(ctx, style, kind, null);
      }
      return;
    }
    // draw-on: fill fades in at the end, the trimmed outline is stroked
    const o = this.getOutline();
    if (!(o.total > 0)) return;
    const fill = kind === 'closed' && wantsFill(style, kind);
    const hasStroke = wantsStroke(style, kind) && style.stroke != null;
    const fillAmt = fill && t0 <= 0 ? smoothstep(0.85, 1, t1) : 0;
    const baseAlpha = ctx.globalAlpha;
    if (fillAmt > 0) {
      ctx.globalAlpha = baseAlpha * fillAmt;
      if (this.kind === 'path') {
        const p = this.getPath2D();
        if (p) paintPath(ctx, style, kind, p, { fill: true, stroke: false });
      } else {
        ctx.beginPath();
        this.build(ctx);
        paintPath(ctx, style, kind, null, { fill: true, stroke: false });
      }
    }
    const strokeAlpha = hasStroke || kind === 'open' ? 1 : 1 - fillAmt;
    if (strokeAlpha <= 0) return;
    ctx.globalAlpha = baseAlpha * strokeAlpha;
    if (!hasStroke && kind === 'closed') {
      const size = Math.max(this.w, this.h, Math.abs(this.r) * 2);
      ctx.lineWidth = num(style.lineWidth, Math.max(3, size * 0.02));
    }
    ctx.beginPath();
    traceOutline(ctx, o, t0 * o.total, t1 * o.total);
    paintPath(ctx, style, 'open', null, { fill: false, stroke: true, strokeColor: hasStroke ? style.stroke : typeof style.fill === 'string' ? style.fill : '#ffffff' });
  }
}

const STYLE_KEYS = ['fill', 'stroke', 'lineWidth', 'glow', 'shadow', 'dash', 'lineCap', 'lineJoin'] as const;

/** Tolerate style keys written at the top level (CV.shape('circle', { r: 40, fill: 'red' })). */
function looseStyle(o: object): ShapeStyle | null {
  const src = o as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  for (const key of STYLE_KEYS) {
    if (src[key] === undefined) continue;
    out ??= {};
    out[key] = src[key];
  }
  return out as ShapeStyle | null;
}

function defaultStyle(gfx: Gfx, kind: ShapeKind): ShapeStyle {
  const accent = gfx.style()?.accent || '#4f8cff';
  if (kind === 'line') return { stroke: '#ffffff', lineWidth: 6 };
  if (kind === 'path') return { fill: accent };
  return { fill: accent };
}
