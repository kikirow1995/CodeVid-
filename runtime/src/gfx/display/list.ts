import type { LayerName, Node2D } from '../../api';
import { ORDER, UPDATE_ORDER } from '../../kernel';
import type { Gfx } from '../context';
import { num } from '../util/num';
import { Container } from './container';
import { NO_TRANSFORM, PARENT, TICK, type InternalNode } from './node';
import { LAYERS, isLayer } from './types';

/** What the world layer needs from the camera. */
export interface CameraLike {
  apply(ctx: CanvasRenderingContext2D): void;
}

const LAYER_ORDER: Record<LayerName, number> = {
  background: ORDER.background,
  world: ORDER.world,
  fx: ORDER.fx,
  ui: ORDER.ui,
};

/**
 * The retained-mode display list: four layers drawn at their kernel orders (the world layer
 * through CV.camera), node updates in the update phase, and the render/update primitives also
 * exposed as k.services.gfx.
 */
export class DisplayList {
  readonly layers: Record<LayerName, Container>;
  private readonly erroredNodes = new WeakSet<object>();

  constructor(
    private readonly gfx: Gfx,
    private readonly camera: CameraLike,
  ) {
    this.layers = {
      background: new Container(null, 'background'),
      world: new Container(null, 'world'),
      fx: new Container(null, 'fx'),
      ui: new Container(null, 'ui'),
    };
  }

  install(): void {
    const k = this.gfx.k;
    // A new draw pass: nothing of the world layer is drawn yet. (A frame can be rendered twice
    // without the clock advancing — capture/export re-renders — so the frame number alone is not
    // enough for the "background painted over world nodes" check.)
    k.on('draw', () => {
      this.gfx.worldCount = 0;
    }, ORDER.clear + 1);
    for (const name of LAYERS) {
      k.on('draw', (ctx, t) => this.drawLayer(name, ctx, t), LAYER_ORDER[name]);
    }
    k.on('update', (_ctx, t, dt) => this.updateAll(dt, t), UPDATE_ORDER.nodes);
  }

  layerOf(name: unknown, fallback: LayerName): Container {
    if (name === undefined || name === null) return this.layers[fallback];
    if (isLayer(name)) return this.layers[name];
    this.gfx.warn('layer:' + String(name), `unknown layer "${String(name)}" — use 'background' | 'world' | 'fx' | 'ui' (using '${fallback}')`);
    return this.layers[fallback];
  }

  /** Re-parent `node` into `into` (removing it from any previous layer/group). */
  attach<T extends Node2D>(node: T, into: Container): T {
    if (!node || typeof node !== 'object') {
      this.gfx.warn('add:invalid', 'CV.add/group.add expects a node object (CV.shape, CV.sprite, CV.node, …) — ignored');
      return node;
    }
    if (node.destroyed) {
      this.gfx.warn('add:destroyed', 'tried to add a destroyed node — create a new one instead');
      return node;
    }
    normalizeNode(node, this.gfx);
    if (into.owner === node || into.hasAncestor(node)) {
      this.gfx.warn('add:cycle', 'cannot add a group into itself or one of its descendants — ignored');
      return node;
    }
    // the stage must exist for anything to be drawn
    try {
      this.gfx.stage();
    } catch {
      /* stage creation failed; the core reports it */
    }
    into.add(node);
    if (into.layer) this.gfx.adopt(node);
    return node;
  }

  detach(node: Node2D): void {
    if (!node || typeof node !== 'object') return;
    const p = (node as InternalNode)[PARENT];
    if (p) p.removeChild(node);
  }

  renderNode(ctx: CanvasRenderingContext2D, node: Node2D, t: number): void {
    if (!node || node.destroyed || node.visible === false) return;
    const a = node.alpha;
    const alpha = typeof a === 'number' ? a : 1;
    if (!(alpha > 0)) return;
    const n = node as InternalNode;
    const sx = num(n.scaleX, 1);
    const sy = num(n.scaleY, 1);
    if (sx === 0 || sy === 0) return;
    ctx.save();
    this.gfx.pushTarget(ctx);
    try {
      if (!n[NO_TRANSFORM]) {
        const x = num(n.x, 0);
        const y = num(n.y, 0);
        if (x !== 0 || y !== 0) ctx.translate(x, y);
        const r = num(n.rotation, 0);
        if (r !== 0) ctx.rotate(r);
        if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      }
      if (alpha < 1) ctx.globalAlpha *= alpha;
      if (n.blend) ctx.globalCompositeOperation = n.blend;
      n.draw(ctx, t);
    } catch (e) {
      this.nodeError(n, e);
    } finally {
      this.gfx.popTarget();
      ctx.restore();
    }
  }

  updateNode(node: Node2D, dt: number, t: number): void {
    if (!node || node.destroyed) return;
    const n = node as InternalNode;
    const tick = n[TICK];
    if (tick) {
      try {
        tick.call(n, dt, t);
      } catch (e) {
        this.nodeError(n, e);
      }
    }
    const u = n.update;
    if (typeof u === 'function') {
      try {
        u.call(n, dt, t);
      } catch (e) {
        this.nodeError(n, e);
      }
    }
  }

  /** Draw the children of a container in z order; returns how many were visited. */
  drawContainer(ctx: CanvasRenderingContext2D, c: Container, t: number): number {
    c.sort();
    const len = c.begin();
    let drawn = 0;
    try {
      for (let i = 0; i < len; i++) {
        const node = c.at(i);
        if (!node) continue;
        this.renderNode(ctx, node, t);
        drawn++;
      }
    } finally {
      c.end();
    }
    return drawn;
  }

  updateContainer(c: Container, dt: number, t: number): void {
    const len = c.begin();
    try {
      for (let i = 0; i < len; i++) {
        const node = c.at(i);
        if (node) this.updateNode(node, dt, t);
      }
    } finally {
      c.end();
    }
  }

  private drawLayer(name: LayerName, ctx: CanvasRenderingContext2D, t: number): void {
    const c = this.layers[name];
    const isWorld = name === 'world';
    if (!c.list.length) {
      if (isWorld) this.gfx.worldCount = 0;
      return;
    }
    ctx.save();
    try {
      if (isWorld) this.camera.apply(ctx);
      const drawn = this.drawContainer(ctx, c, t);
      if (isWorld) {
        this.gfx.worldFrame = this.gfx.k.clock.frame;
        this.gfx.worldCount = drawn;
      }
    } catch (e) {
      this.gfx.report('layer:' + name, e);
    } finally {
      ctx.restore();
    }
  }

  private updateAll(dt: number, t: number): void {
    for (const name of LAYERS) {
      const c = this.layers[name];
      if (c.list.length) this.updateContainer(c, dt, t);
    }
  }

  private nodeError(node: object, e: unknown): void {
    if (this.erroredNodes.has(node)) return;
    this.erroredNodes.add(node);
    const msg = e instanceof Error ? e.message : String(e);
    this.gfx.report('node:' + msg, e);
  }

  /** Destroy every node in every layer (used on hard resets). */
  clearAll(): void {
    for (const name of LAYERS) {
      for (const n of this.layers[name].children().slice()) {
        try {
          n.destroy();
        } catch {
          /* ignore */
        }
      }
      this.layers[name].compact();
    }
  }
}

/**
 * Fill in missing Node2D fields on objects that only implement part of the interface
 * (AI-written `{ draw(ctx) {…} }` literals), so the renderer and tweens can rely on them.
 */
export function normalizeNode(node: Node2D, gfx: Gfx): void {
  const o = node as unknown as Record<string | symbol, unknown>;
  if (typeof o.draw !== 'function') {
    gfx.warn('node:nodraw', 'a node without a draw(ctx, t) function was added — it will not render');
    try {
      o.draw = () => undefined;
    } catch {
      /* frozen */
    }
  }
  const defaults: [string, unknown][] = [
    ['x', 0],
    ['y', 0],
    ['rotation', 0],
    ['scaleX', 1],
    ['scaleY', 1],
    ['alpha', 1],
    ['visible', true],
    ['z', 0],
  ];
  try {
    for (const [key, v] of defaults) if (!(key in o)) o[key] = v;
    if (!('scale' in o)) {
      Object.defineProperty(o, 'scale', {
        configurable: true,
        enumerable: false,
        get: () => o.scaleX,
        set: (v: unknown) => {
          const s = num(v, 1);
          o.scaleX = s;
          o.scaleY = s;
        },
      });
    }
    if (!('destroyed' in o) && typeof o.destroy !== 'function') {
      let dead = false;
      Object.defineProperty(o, 'destroyed', { configurable: true, enumerable: false, get: () => dead });
      o.destroy = () => {
        dead = true;
      };
    }
  } catch {
    /* frozen/sealed objects: render with what they have */
  }
}
