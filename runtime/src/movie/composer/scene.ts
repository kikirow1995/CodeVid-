/**
 * One scene at run time: its background, elements and camera. Rendering is a pure function of
 * clock time (apart from particle simulation), so the movie can draw a scene directly or into a
 * transition buffer, at any time, in any order.
 *
 * Layers: background (+ background-layer elements) with half the camera motion (parallax),
 * onDraw and world/fx elements with the full camera, ui elements without camera.
 */
import type { Kernel } from '../../kernel';
import type { CharacterNode } from '../character/node';
import { hashString } from '../util/rng';
import type { Warn } from '../util/validate';
import { Background, defaultBackground } from './background';
import { applyCamera, evalCamera, viewBounds, type Bounds, type CamState } from './camera';
import type { ElEnv, MovieElement } from './elements/base';
import { createElements } from './elements/index';
import type { NBackground, NScene } from './spec';
import type { Theme } from './theme';
import type { VideoClip } from './video';

export interface SceneEnv {
  k: Kernel;
  th: Theme;
  warn: Warn;
  report(err: unknown): void;
  seed: number;
  hasStyle: boolean;
  /** Movie-wide default background (spec.background), if any. */
  background: NBackground | null;
  /** Burned-in captions are on for the movie's voice lines. */
  captions: boolean;
  clip(asset: string, loop: boolean, volume: number): VideoClip;
  makeCharacter(spec: unknown): CharacterNode;
}

const BG_PARALLAX = 0.5;

export class SceneRuntime {
  readonly bg: Background;
  readonly elements: MovieElement[];
  readonly byId = new Map<string, MovieElement>();
  /** Scene seed (camera drift, background details). */
  readonly seed: number;
  /** onEnter already ran for this pass through the movie. */
  entered = false;
  /** Elements are being updated (scene on screen or about to be). */
  live = false;
  private readonly cam: CamState = { x: 0, y: 0, zoom: 1, rotation: 0 };
  private readonly view: Bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly worldView: Bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private drawFailed = false;

  constructor(
    readonly n: NScene,
    private readonly env: SceneEnv,
  ) {
    this.seed = (env.seed ^ hashString(`scene/${n.index}/${n.id}`)) >>> 0;
    let spec = n.background ?? env.background;
    // 3D scenes (onEnter) without a background show the 3D world underneath.
    if (!spec && n.onEnter) spec = { kind: 'none' };
    this.bg = new Background(spec ?? defaultBackground(env.th, env.hasStyle), { k: env.k, th: env.th, warn: env.warn, seed: this.seed, clip: env.clip });
    const elEnv: ElEnv = {
      k: env.k,
      th: env.th,
      warn: env.warn,
      report: env.report,
      seed: this.seed,
      sceneId: n.id,
      sceneStart: n.start,
      sceneDuration: n.duration,
      bgLum: this.bg.lum,
      busyBg: this.bg.busy,
      textured: this.bg.textured,
      captionSafe: env.captions && n.voice.length > 0,
      gfx: env.k.services.gfx,
      clip: env.clip,
      makeCharacter: env.makeCharacter,
    };
    this.elements = createElements(n.elements, elEnv);
    for (const el of this.elements) this.byId.set(el.id, el);
  }

  get transparent(): boolean {
    return this.bg.transparent;
  }

  /** Per-frame logic while live (particles, kinetic text nodes). */
  update(dt: number, t: number): void {
    const st = t - this.n.start;
    for (let i = 0; i < this.elements.length; i++) {
      const el = this.elements[i];
      try {
        el.update(dt, t, st);
      } catch (err) {
        this.env.report(err);
      }
    }
  }

  /** Draw the whole scene at clock time t onto ctx (design space). */
  render(ctx: CanvasRenderingContext2D, t: number): void {
    const n = this.n;
    const { W, H } = this.env.th;
    const st = t - n.start;
    const cam = evalCamera(n.camera, st, n.duration, this.seed, W, this.cam);
    const els = this.elements;
    let i = 0;
    // Background + background-layer elements (half camera motion).
    ctx.save();
    applyCamera(ctx, cam, W, H, BG_PARALLAX);
    try {
      this.bg.draw(ctx, st, n.duration, viewBounds(cam, W, H, BG_PARALLAX, this.view), BG_PARALLAX);
    } catch (err) {
      this.env.report(err);
    }
    for (; i < els.length && els[i].rank === 0; i++) this.renderEl(ctx, els[i], t, st);
    ctx.restore();
    // Ground, onDraw and world/fx elements (full camera).
    ctx.save();
    applyCamera(ctx, cam, W, H, 1);
    if (this.bg.ground) {
      try {
        this.bg.ground.drawNear(ctx, viewBounds(cam, W, H, 1, this.worldView));
      } catch (err) {
        this.env.report(err);
      }
    }
    if (n.onDraw && !this.drawFailed) {
      ctx.save();
      try {
        n.onDraw(ctx, t, st);
      } catch (err) {
        // A broken hook is reported once instead of every frame.
        this.drawFailed = true;
        this.env.report(err);
      }
      ctx.restore();
    }
    for (; i < els.length && els[i].rank <= 2; i++) this.renderEl(ctx, els[i], t, st);
    ctx.restore();
    // UI (no camera).
    for (; i < els.length; i++) this.renderEl(ctx, els[i], t, st);
  }

  private renderEl(ctx: CanvasRenderingContext2D, el: MovieElement, t: number, st: number): void {
    ctx.save();
    try {
      el.render(ctx, t, st);
    } catch (err) {
      this.env.report(err);
    }
    ctx.restore();
  }

  /** The scene left the screen: free per-run resources. */
  release(): void {
    this.live = false;
    for (const el of this.elements) {
      try {
        el.release();
      } catch (err) {
        this.env.report(err);
      }
    }
  }

  /** The clock jumped backwards: forget run state. */
  reset(): void {
    this.entered = false;
    this.drawFailed = false;
    for (const el of this.elements) {
      try {
        el.reset();
      } catch (err) {
        this.env.report(err);
      }
    }
  }

  destroy(): void {
    for (const el of this.elements) {
      try {
        el.destroy();
      } catch (err) {
        this.env.report(err);
      }
    }
    this.elements.length = 0;
    this.byId.clear();
  }
}
