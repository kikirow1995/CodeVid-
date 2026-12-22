/**
 * Shared behaviour of movie elements: timing (in/out), keyframed props (`animate`), default
 * entrances/exits and the local transform. Subclasses paint in local space around (0,0) = the
 * element's anchor, or drive a gfx node through `node`.
 */
import type { KernelServices, Kernel } from '../../../kernel';
import type { LayerName, Node2D } from '../../../api';
import type { CharacterNode } from '../../character/node';
import { EASES } from '../../util/ease';
import { isColor, mix } from '../../util/color';
import { clamp, pick, toNum, type Warn } from '../../util/validate';
import { coordOf } from '../coords';
import type { ElementType, NAnim, NElement } from '../spec';
import type { Theme } from '../theme';
import type { VideoClip } from '../video';

export interface ElEnv {
  k: Kernel;
  th: Theme;
  warn: Warn;
  report(err: unknown): void;
  seed: number;
  sceneId: string;
  /** Absolute start time of the scene (clock seconds). */
  sceneStart: number;
  sceneDuration: number;
  /** Background luminance 0–1 and whether it is photographic. */
  bgLum: number;
  busyBg: boolean;
  /** Detailed background (photo, sky, pattern): free text gets a soft shadow. */
  textured: boolean;
  /** Captions will appear at the bottom of this scene: keep low UI above them. */
  captionSafe: boolean;
  gfx: KernelServices['gfx'];
  clip(asset: string, loop: boolean, volume: number): VideoClip;
  makeCharacter(spec: unknown): CharacterNode;
}

export type Entrance = 'none' | 'fade' | 'rise' | 'pop' | 'zoom';

export interface ElDefaults {
  layer: LayerName;
  entrance: Entrance;
  enterDur: number;
  /** Used when `in` is not written: seconds from scene start. */
  autoIn: number;
}

const LAYER_RANK: Record<LayerName, number> = { background: 0, world: 1, fx: 2, ui: 3 };

const ENTRANCES: readonly Entrance[] = ['none', 'fade', 'rise', 'pop', 'zoom'];
const ENTRANCE_ALIASES: Record<string, Entrance> = {
  fadein: 'fade', fadeout: 'fade', up: 'rise', slideup: 'rise', fadeup: 'rise', slide: 'rise', scale: 'pop', scalein: 'pop',
  popin: 'pop', bounce: 'pop', grow: 'pop', zoomin: 'zoom', zoomout: 'zoom', cut: 'none', instant: 'none', off: 'none',
};

export abstract class MovieElement {
  readonly id: string;
  readonly type: ElementType;
  readonly z: number;
  readonly index: number;
  readonly layer: LayerName;
  readonly rank: number;
  readonly inT: number;
  readonly outT: number | undefined;
  enterDur: number;
  exitDur = 0.5;
  entrance: Entrance;
  exit: Entrance = 'fade';
  /** Current (animated) values of the element's props. */
  readonly props: Record<string, number | string> = {};
  /** Entrance / exit chosen in the spec (`enter`, `exit`), over the element type's defaults. */
  private readonly userEnter: Entrance | undefined;
  private readonly userExit: Entrance | undefined;
  private readonly base: Record<string, number | string> = {};
  private readonly anims: NAnim[];
  /** gfx node rendered by this element (text/shape/particles), if any. */
  node: Node2D | null = null;
  protected failed = false;

  constructor(
    protected readonly n: NElement,
    protected readonly env: ElEnv,
    d: ElDefaults,
  ) {
    this.id = n.id;
    this.type = n.type;
    this.z = n.z;
    this.index = n.index;
    this.layer = n.layer || d.layer;
    this.rank = LAYER_RANK[this.layer];
    this.inT = Number.isFinite(n.in) ? n.in : d.autoIn;
    this.outT = n.out !== undefined && n.out > this.inT ? n.out : undefined;
    if (n.out !== undefined && this.outT === undefined) env.warn(`el-out-${env.sceneId}-${n.id}`, `CV.movie: element "${n.id}" in scene "${env.sceneId}" has out (${n.out}) before in (${this.inT}) — ignored.`);
    this.entrance = d.entrance;
    this.enterDur = d.enterDur;
    this.userEnter = this.readEntrance(n.raw.enter ?? n.raw.entrance, 'enter');
    this.userExit = this.readEntrance(n.raw.exit, 'exit');
    this.anims = n.animate;
    this.prop('x', 0);
    this.prop('y', 0);
    this.prop('scale', 1);
    this.prop('rotation', 0);
    this.prop('alpha', 1);
  }

  private readEntrance(v: unknown, what: string): Entrance | undefined {
    if (v === undefined || v === null) return undefined;
    if (v === false) return 'none';
    const e = pick(v, ENTRANCES, ENTRANCE_ALIASES);
    if (!e) this.env.warn(`el-${what}-${String(v)}`, `CV.movie: ${what} "${String(v)}" — use one of ${ENTRANCES.join(', ')} (text effects go in style.effect).`);
    return e;
  }

  /** Declare an animatable prop and its base value. */
  protected prop(name: string, value: number | string): void {
    this.base[name] = value;
    this.props[name] = value;
  }

  /** Position from a spec value (number, "25%", "left"…); warns once and uses the fallback otherwise. */
  protected coord(v: unknown, axis: 'x' | 'y', fallback: number): number {
    if (v === undefined || v === null) return fallback;
    const c = coordOf(v, axis, this.env.th);
    if (c !== undefined) return c;
    this.warnCoord(v, axis);
    return fallback;
  }

  private warnCoord(v: unknown, axis: 'x' | 'y'): void {
    const th = this.env.th;
    const shown = typeof v === 'string' ? `"${v}"` : typeof v === 'object' ? 'an object' : String(v);
    const names = axis === 'x' ? 'left, center, right' : 'top, middle, bottom, floor';
    this.env.warn(`coord-${axis}-${shown}`, `CV.movie: ${axis} ${shown} is not a position — use design units (0–${axis === 'x' ? th.W : th.H}), a percentage like "25%" or ${names}.`);
  }

  /**
   * Check animate keys against the element's props (call at the end of the subclass constructor):
   * unknown keys warn, positions written as "50%"/"left" become numbers, and a non-numeric value
   * for a numeric prop is dropped (one warning) instead of blanking the element.
   */
  protected checkAnims(): void {
    for (const a of this.anims) {
      for (let j = 0; j < a.keys.length; j++) {
        const key = a.keys[j];
        if (!(key in this.base)) {
          this.env.warn(`anim-key-${this.type}-${key}`, `CV.movie: "${this.type}" elements cannot animate "${key}" — animatable: ${Object.keys(this.base).join(', ')}.`);
          continue;
        }
        const v = a.values[j];
        if (typeof this.base[key] !== 'number' || typeof v === 'number') continue;
        const n = key === 'x' || key === 'y' ? coordOf(v, key, this.env.th) : key === 'facing' && (v === 'left' || v === 'right') ? (v === 'left' ? -1 : 1) : toNum(v);
        if (n !== undefined) {
          a.values[j] = n;
          continue;
        }
        if (key === 'x' || key === 'y') this.warnCoord(v, key);
        else this.env.warn(`anim-val-${this.type}-${key}`, `CV.movie: animate ${key} needs a number (got "${String(v)}") — ignored.`);
        a.keys.splice(j, 1);
        a.values.splice(j, 1);
        j--;
      }
    }
  }

  num(key: string): number {
    const v = this.props[key];
    return typeof v === 'number' ? v : Number(v) || 0;
  }

  /** Evaluate base values + keyframes at scene time st (each anim tweens from the value before it). */
  evalProps(st: number): void {
    const p = this.props;
    const b = this.base;
    for (const key in b) p[key] = b[key];
    for (let i = 0; i < this.anims.length; i++) {
      const a = this.anims[i];
      if (st < a.at) break;
      const u = a.duration > 0 ? clamp((st - a.at) / a.duration) : 1;
      const e = a.ease(u);
      for (let j = 0; j < a.keys.length; j++) {
        const key = a.keys[j];
        const from = p[key];
        if (from === undefined) continue;
        const to = a.values[j];
        if (typeof from === 'number') {
          // Numeric props only take numbers (strings were converted or dropped in checkAnims).
          if (typeof to === 'number') p[key] = from + (to - from) * e;
        } else if (typeof to === 'string' && isColor(from) && isColor(to)) p[key] = mix(from, to, e);
        else p[key] = to;
      }
    }
  }

  /** Last scene time at which the element can still be visible. */
  get until(): number {
    return this.outT !== undefined ? this.outT + this.exitDur : Infinity;
  }

  visibleAt(st: number): boolean {
    return st >= this.inT && st < this.until;
  }

  /** Per-frame logic for live scenes (nodes, particles). */
  update(_dt: number, _t: number, _st: number): void {}

  /** Reset stateful parts after the clock jumped backwards. */
  reset(): void {}

  /** The scene stopped being live: free per-run resources (emitters, playing media). */
  release(): void {}

  render(ctx: CanvasRenderingContext2D, t: number, st: number): void {
    if (this.failed || !this.visibleAt(st)) return;
    this.evalProps(st);
    const ein = st - this.inT;
    const eout = this.outT !== undefined ? st - this.outT : -1;
    let a = clamp(this.num('alpha'));
    let dx = 0;
    let dy = 0;
    let sc = 1;
    const H = this.env.th.H;
    const entrance = this.userEnter ?? this.entrance;
    const enterDur = this.userEnter && this.enterDur <= 0 ? 0.5 : this.enterDur;
    if (entrance !== 'none' && ein < enterDur) {
      const u = clamp(ein / enterDur);
      const e = EASES.outCubic(u);
      switch (entrance) {
        case 'fade':
          a *= e;
          break;
        case 'rise':
          a *= clamp(u * 1.6);
          dy += (1 - e) * H * 0.035;
          break;
        case 'pop':
          a *= clamp(u * 2.5);
          sc *= Math.max(0.001, 0.55 + 0.45 * EASES.outBack(u));
          break;
        case 'zoom':
          a *= e;
          sc *= 1.06 - 0.06 * e;
          break;
      }
    }
    const exit = this.userExit ?? this.exit;
    if (eout >= 0 && exit !== 'none') {
      const u = clamp(eout / this.exitDur);
      const e = EASES.inCubic(u);
      a *= 1 - e;
      if (exit === 'rise') dy += e * H * 0.02;
      else if (exit === 'pop' || exit === 'zoom') sc *= 1 - 0.12 * e;
    }
    if (a <= 0.002) return;
    this.draw(ctx, t, st, a, dx, dy, sc, ein, eout);
  }

  /**
   * Default draw: own-painted elements get translate/rotate/scale/alpha applied and paint in
   * local space; node-backed elements copy the transform onto their gfx node.
   */
  protected draw(ctx: CanvasRenderingContext2D, t: number, st: number, a: number, dx: number, dy: number, sc: number, ein: number, eout: number): void {
    const x = this.num('x') + dx;
    const y = this.num('y') + dy;
    const s = this.num('scale') * sc;
    const r = this.num('rotation');
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.translate(x, y);
    if (r) ctx.rotate(r);
    if (s !== 1) ctx.scale(s, s);
    this.paint(ctx, t, st, ein, eout);
    ctx.restore();
  }

  /** Paint in local space (origin = anchor). */
  protected paint(_ctx: CanvasRenderingContext2D, _t: number, _st: number, _ein: number, _eout: number): void {}

  /** Render a gfx node with this element's transform (used by node-backed elements). */
  protected renderNode(ctx: CanvasRenderingContext2D, node: Node2D, t: number, a: number, x: number, y: number, s: number, r: number): void {
    node.x = x;
    node.y = y;
    node.scale = s;
    node.rotation = r;
    node.alpha = a;
    const gfx = this.env.gfx;
    if (gfx) gfx.renderNode(ctx, node, t);
    else {
      ctx.save();
      ctx.globalAlpha *= a;
      ctx.translate(x, y);
      if (r) ctx.rotate(r);
      ctx.scale(node.scaleX, node.scaleY);
      node.draw(ctx, t);
      ctx.restore();
    }
  }

  destroy(): void {
    const node = this.node;
    this.node = null;
    if (node && !node.destroyed) {
      try {
        node.destroy();
      } catch {
        /* already gone */
      }
    }
  }
}

/** Detach a freshly created gfx node from its global layer so only the movie draws it. */
export function adopt<T extends Node2D>(env: ElEnv, node: T): T {
  try {
    env.gfx?.detach(node);
  } catch (err) {
    env.report(err);
  }
  return node;
}
