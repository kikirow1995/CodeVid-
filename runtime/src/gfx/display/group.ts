import type { Group, Node2D } from '../../api';
import { pathRoundRect } from '../draw/geometry';
import { num } from '../util/num';
import { Container } from './container';
import type { DisplayList } from './list';
import { BaseNode, TICK } from './node';

/** Optional clip rectangle (local coordinates) — additive extension for masks/reveals. */
export interface ClipRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Corner radius. */
  r?: number;
}

export class GroupNode extends BaseNode implements Group {
  /** Children container (z-sorted, mutation-safe). */
  readonly kids: Container;
  /** Clip children to this local rect (null = no clip). */
  clip: ClipRect | null = null;
  [TICK]: (dt: number, t: number) => void;

  constructor(private readonly dl: DisplayList) {
    super();
    this.kids = new Container(this, null);
    this[TICK] = (dt, t) => this.dl.updateContainer(this.kids, dt, t);
  }

  get children(): Node2D[] {
    return this.kids.children();
  }

  add<T extends Node2D>(child: T): T {
    return this.dl.attach(child, this.kids);
  }

  remove(child: Node2D): void {
    this.kids.removeChild(child);
  }

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    const c = this.clip;
    if (c && typeof c === 'object') {
      ctx.beginPath();
      pathRoundRect(ctx, num(c.x, 0), num(c.y, 0), num(c.w, 0), num(c.h, 0), num(c.r, 0));
      ctx.clip();
    }
    this.dl.drawContainer(ctx, this.kids, t);
  }

  protected onDestroy(): void {
    for (const child of this.kids.children().slice()) {
      try {
        child.destroy();
      } catch {
        /* user node */
      }
    }
    this.kids.compact();
  }
}
