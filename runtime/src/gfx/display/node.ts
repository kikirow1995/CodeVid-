import type { BlendMode } from './types';
import type { Node2D } from '../../api';
import { num } from '../util/num';

/**
 * Display-list node base. Internal hooks live on symbol keys so user code can freely assign
 * `node.update = fn` without breaking built-in behaviour (sprite animation, particle simulation,
 * group children):
 *   PARENT        the Container currently holding the node
 *   TICK          built-in per-frame logic, run before the user's update()
 *   NO_TRANSFORM  render without applying x/y/rotation/scale (particles simulate in parent space)
 */
export const PARENT: unique symbol = Symbol('cv.parent');
export const TICK: unique symbol = Symbol('cv.tick');
export const NO_TRANSFORM: unique symbol = Symbol('cv.noTransform');

export interface ContainerLike {
  readonly owner: Node2D | null;
  removeChild(node: Node2D): boolean;
}

export interface NodeHooks {
  [PARENT]?: ContainerLike | null;
  [TICK]?: (dt: number, t: number) => void;
  [NO_TRANSFORM]?: boolean;
}

export type InternalNode = Node2D & NodeHooks;

export interface NodeOpts {
  x?: number;
  y?: number;
  rotation?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  alpha?: number;
  z?: number;
  blend?: BlendMode;
  visible?: boolean;
}

export class BaseNode implements Node2D {
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  alpha = 1;
  visible = true;
  z = 0;
  blend?: GlobalCompositeOperation;
  update?: (dt: number, t: number) => void;
  [PARENT]?: ContainerLike | null;
  protected dead = false;

  get scale(): number {
    return this.scaleX;
  }

  set scale(v: number) {
    const s = num(v, 1);
    this.scaleX = s;
    this.scaleY = s;
  }

  get destroyed(): boolean {
    return this.dead;
  }

  draw(_ctx: CanvasRenderingContext2D, _t: number): void {
    /* overridden */
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.onDestroy();
  }

  /** Release resources (subclasses). */
  protected onDestroy(): void {
    /* overridden */
  }
}

/** Apply the common transform options to a node (ignores invalid values). */
export function applyNodeOpts(n: Node2D, o: NodeOpts | undefined): void {
  if (!o || typeof o !== 'object') return;
  if (o.x !== undefined) n.x = num(o.x, n.x);
  if (o.y !== undefined) n.y = num(o.y, n.y);
  if (o.rotation !== undefined) n.rotation = num(o.rotation, n.rotation);
  if (o.scale !== undefined) n.scale = num(o.scale, 1);
  if (o.scaleX !== undefined) n.scaleX = num(o.scaleX, n.scaleX);
  if (o.scaleY !== undefined) n.scaleY = num(o.scaleY, n.scaleY);
  if (o.alpha !== undefined) n.alpha = num(o.alpha, n.alpha);
  if (o.z !== undefined) n.z = num(o.z, n.z);
  if (typeof o.blend === 'string') n.blend = o.blend;
  if (o.visible !== undefined) n.visible = !!o.visible;
}
