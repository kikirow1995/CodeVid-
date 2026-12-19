import type { Vec2 } from '../../api';
import { TAU, clamp, num } from '../util/num';

/**
 * Path builders shared by CV.draw.* and ShapeNode (they write to a ctx or a Path2D), plus a
 * flattened-outline representation used for trim ("draw-on") rendering of every shape kind.
 */

export type PathTarget = CanvasPath;

export function pathRect(p: PathTarget, x: number, y: number, w: number, h: number): void {
  p.rect(x, y, w, h);
}

export function pathRoundRect(p: PathTarget, x: number, y: number, w: number, h: number, r: number): void {
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  const rr = clamp(num(r, 0), 0, Math.min(w, h) / 2);
  if (rr <= 0.01) {
    p.rect(x, y, w, h);
    return;
  }
  p.moveTo(x + rr, y);
  p.lineTo(x + w - rr, y);
  p.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
  p.lineTo(x + w, y + h - rr);
  p.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
  p.lineTo(x + rr, y + h);
  p.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
  p.lineTo(x, y + rr);
  p.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
  p.closePath();
}

export function pathCircle(p: PathTarget, x: number, y: number, r: number): void {
  p.moveTo(x + Math.abs(r), y);
  p.arc(x, y, Math.abs(r), 0, TAU);
  p.closePath();
}

export function pathEllipse(p: PathTarget, x: number, y: number, rx: number, ry: number, rotation: number): void {
  const a = Math.abs(rx);
  const b = Math.abs(ry);
  p.moveTo(x + a * Math.cos(rotation), y + a * Math.sin(rotation));
  p.ellipse(x, y, a, b, rotation, 0, TAU);
  p.closePath();
}

/** Regular polygon; first vertex points up (rotation 0). */
export function pathNgon(p: PathTarget, x: number, y: number, r: number, sides: number, rotation: number): void {
  const n = Math.max(3, Math.round(num(sides, 6)));
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + rotation + (i * TAU) / n;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) p.moveTo(px, py);
    else p.lineTo(px, py);
  }
  p.closePath();
}

/** Star with `points` tips; first tip points up. */
export function pathStar(p: PathTarget, x: number, y: number, points: number, outer: number, inner: number, rotation = 0): void {
  const n = Math.max(2, Math.round(num(points, 5)));
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + rotation + (i * Math.PI) / n;
    const r = i % 2 === 0 ? outer : inner;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) p.moveTo(px, py);
    else p.lineTo(px, py);
  }
  p.closePath();
}

/** Accepts [{x,y}] or [[x,y]] point lists; drops invalid entries. */
export function normPoints(points: unknown): Vec2[] {
  if (!Array.isArray(points)) return [];
  const out: Vec2[] = [];
  for (const pt of points) {
    if (Array.isArray(pt)) {
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
    } else if (pt && typeof pt === 'object') {
      const x = Number((pt as Vec2).x);
      const y = Number((pt as Vec2).y);
      if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
    }
  }
  return out;
}

export function pathPoints(p: PathTarget, pts: Vec2[], close: boolean): void {
  if (!pts.length) return;
  p.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) p.lineTo(pts[i].x, pts[i].y);
  if (close) p.closePath();
}

// ───────────────────────────── Flattened outlines (trim) ─────────────────────────────

export interface Subpath {
  /** Interleaved x,y. For closed subpaths the first point is repeated at the end. */
  pts: number[];
  /** Cumulative length at each point. */
  lens: number[];
  closed: boolean;
  /** Offset of this subpath along the whole outline. */
  start: number;
  length: number;
}

export interface Outline {
  subpaths: Subpath[];
  total: number;
}

/** Collects a polyline approximation of any path (curves flattened, ~6 design units/segment). */
export class OutlineBuilder implements PathTarget {
  private subs: Subpath[] = [];
  private cur: Subpath | null = null;
  private cx = 0;
  private cy = 0;
  private sx = 0;
  private sy = 0;

  private push(x: number, y: number): void {
    if (!this.cur) this.moveTo(this.cx, this.cy);
    const sub = this.cur as Subpath;
    const n = sub.pts.length;
    const px = sub.pts[n - 2];
    const py = sub.pts[n - 1];
    const d = Math.hypot(x - px, y - py);
    if (d < 1e-6) return;
    sub.pts.push(x, y);
    sub.lens.push(sub.lens[sub.lens.length - 1] + d);
    this.cx = x;
    this.cy = y;
  }

  moveTo(x: number, y: number): void {
    this.cur = { pts: [x, y], lens: [0], closed: false, start: 0, length: 0 };
    this.subs.push(this.cur);
    this.cx = this.sx = x;
    this.cy = this.sy = y;
  }

  lineTo(x: number, y: number): void {
    this.push(x, y);
  }

  closePath(): void {
    if (!this.cur) return;
    this.push(this.sx, this.sy);
    this.cur.closed = true;
    this.cur = null;
    this.cx = this.sx;
    this.cy = this.sy;
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    const x0 = this.cx;
    const y0 = this.cy;
    const est = Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
    const n = clamp(Math.ceil(est / 6), 2, 96);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      this.push(a * x0 + b * c1x + c * c2x + d * x, a * y0 + b * c1y + c * c2y + d * y);
    }
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    const x0 = this.cx;
    const y0 = this.cy;
    const est = Math.hypot(cpx - x0, cpy - y0) + Math.hypot(x - cpx, y - cpy);
    const n = clamp(Math.ceil(est / 6), 2, 96);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.push(u * u * x0 + 2 * u * t * cpx + t * t * x, u * u * y0 + 2 * u * t * cpy + t * t * y);
    }
  }

  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false): void {
    this.ellipse(x, y, r, r, 0, a0, a1, ccw);
  }

  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false): void {
    let sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep = (sweep % TAU) + TAU;
    if (ccw && sweep > 0) sweep = (sweep % TAU) - TAU;
    if (Math.abs(a1 - a0) >= TAU) sweep = ccw ? -TAU : TAU;
    const n = clamp(Math.ceil((Math.abs(sweep) * Math.max(rx, ry)) / 6), 8, 256);
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    for (let i = 0; i <= n; i++) {
      const a = a0 + (sweep * i) / n;
      const ex = Math.cos(a) * rx;
      const ey = Math.sin(a) * ry;
      const px = x + ex * cr - ey * sr;
      const py = y + ex * sr + ey * cr;
      if (i === 0 && !this.cur) this.moveTo(px, py);
      else this.push(px, py);
    }
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, _r: number): void {
    this.push(x1, y1);
    this.push(x2, y2);
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.push(x + w, y);
    this.push(x + w, y + h);
    this.push(x, y + h);
    this.closePath();
  }

  roundRect(x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | (number | DOMPointInit)[]): void {
    const r = typeof radii === 'number' ? radii : Array.isArray(radii) && typeof radii[0] === 'number' ? radii[0] : 0;
    pathRoundRect(this, x, y, w, h, r);
  }

  finish(): Outline {
    let total = 0;
    const subpaths: Subpath[] = [];
    for (const s of this.subs) {
      const len = s.lens[s.lens.length - 1];
      if (s.pts.length < 4 || !(len > 0)) continue;
      s.start = total;
      s.length = len;
      total += len;
      subpaths.push(s);
    }
    return { subpaths, total };
  }
}

/**
 * Trace the part of an outline between lengths [from,to] as the current path (caller strokes).
 * A fully covered closed subpath is closed so joins look right.
 */
export function traceOutline(ctx: CanvasPath, o: Outline, from: number, to: number): void {
  for (const s of o.subpaths) {
    const s0 = s.start;
    const s1 = s0 + s.length;
    if (s1 <= from || s0 >= to) continue;
    const la = Math.max(0, from - s0);
    const lb = Math.min(s.length, to - s0);
    if (lb - la < 1e-6) continue;
    const { pts, lens } = s;
    const n = lens.length;
    let i = 1;
    while (i < n - 1 && lens[i] < la) i++;
    // start point (interpolated on segment i-1 → i)
    {
      const seg = lens[i] - lens[i - 1] || 1;
      const t = (la - lens[i - 1]) / seg;
      ctx.moveTo(pts[(i - 1) * 2] + (pts[i * 2] - pts[(i - 1) * 2]) * t, pts[(i - 1) * 2 + 1] + (pts[i * 2 + 1] - pts[(i - 1) * 2 + 1]) * t);
    }
    while (i < n && lens[i] <= lb) {
      ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
      i++;
    }
    if (i < n && lens[i - 1] < lb) {
      const seg = lens[i] - lens[i - 1] || 1;
      const t = (lb - lens[i - 1]) / seg;
      ctx.lineTo(pts[(i - 1) * 2] + (pts[i * 2] - pts[(i - 1) * 2]) * t, pts[(i - 1) * 2 + 1] + (pts[i * 2 + 1] - pts[(i - 1) * 2 + 1]) * t);
    }
    if (s.closed && la <= 1e-6 && lb >= s.length - 1e-6) ctx.closePath();
  }
}
