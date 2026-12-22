/**
 * Custom element: the project's own draw(ctx, t, sceneTime) inside the element's transform (its
 * origin is the element's x/y, the top left corner of the stage by default) and the scene camera. A throwing draw is reported once and then skipped for the rest of the run.
 */
import type { NElement } from '../spec';
import { MovieElement, type ElEnv } from './base';

type DrawFn = (ctx: CanvasRenderingContext2D, t: number, sceneTime: number) => void;

export class CustomElement extends MovieElement {
  private readonly fn: DrawFn | null;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'world', entrance: 'none', enterDur: 0.3, autoIn });
    const raw = n.raw;
    const fn = raw.draw ?? raw.render ?? raw.paint;
    this.fn = typeof fn === 'function' ? (fn as DrawFn) : null;
    if (!this.fn) {
      env.warn(`custom-draw-${env.sceneId}-${n.id}`, `CV.movie: custom element "${n.id}" needs draw(ctx, t, sceneTime) — skipped.`);
      this.failed = true;
    }
    if (raw.in !== undefined && n.in > 0) this.entrance = 'fade';
    this.prop('x', this.coord(raw.x, 'x', 0));
    this.prop('y', this.coord(raw.y, 'y', 0));
    this.checkAnims();
  }

  protected paint(ctx: CanvasRenderingContext2D, t: number, st: number): void {
    const fn = this.fn;
    if (!fn) return;
    ctx.save();
    try {
      fn(ctx, t, st);
    } catch (err) {
      this.failed = true;
      this.env.report(err);
    } finally {
      ctx.restore();
    }
  }
}
