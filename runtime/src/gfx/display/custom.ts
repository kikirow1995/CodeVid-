import type { Gfx } from '../context';
import { BaseNode } from './node';

/** CV.node(drawFn): a node whose draw is user code (local space, anchor at 0,0). */
export class CustomNode extends BaseNode {
  constructor(
    private readonly fn: (ctx: CanvasRenderingContext2D, t: number) => void,
    gfx: Gfx,
  ) {
    super();
    if (typeof fn !== 'function') {
      gfx.warn('node:fn', 'CV.node(draw, opts) needs a draw function (ctx, t) => { … }');
      this.fn = () => undefined;
    }
  }

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    this.fn.call(this, ctx, t);
  }
}
