import type { Node2D, SceneDef, ScenesApi, TransitionName } from '../api';
import { ORDER, UPDATE_ORDER } from '../kernel';
import type { Gfx } from './context';
import { inOutCubic, outCubic } from './util/ease';
import { clamp01, num } from './util/num';

/** Additive SceneDef fields (not in the contract): incoming transition and a background pass. */
export interface SceneExtras {
  /** Transition used when this scene is entered (go() options win). */
  transition?: TransitionName | { type: TransitionName; duration?: number };
  /** Drawn under everything (right after the background layer) — paint scene backdrops here. */
  background?(ctx: CanvasRenderingContext2D, t: number): void;
}

type Def = SceneDef & SceneExtras;

const TRANSITIONS = new Set<string>([
  'cut', 'fade', 'fadeWhite', 'crossfade', 'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circleIn',
  'circleOut', 'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'glitch', 'dissolve', 'blinds', 'pixelate',
  'flash', 'spin',
]);

/** Transitions that hide the cut behind their midpoint: the new scene starts at p = 0.5. */
const MID_SWITCH = new Set<string>(['fade', 'fadeWhite', 'flash', 'pixelate', 'spin']);

const DEFAULT_TRANSITION: TransitionName = 'crossfade';
const DEFAULT_DURATION = 0.6;
/** Scene update order: after CV.onUpdate, before display-list nodes. */
const SCENE_UPDATE = (UPDATE_ORDER.user + UPDATE_ORDER.nodes) / 2;
/** Transitions are composited after the ui layer, under captions. */
const TRANSITION_ORDER = ORDER.ui + 500;

interface Active {
  name: string;
  def: Def;
  start: number;
  owned: Set<Node2D>;
}

interface Pending {
  name: string;
  opts: { transition?: TransitionName; duration?: number; data?: unknown } | undefined;
}

/**
 * CV.scenes: named scenes with enter/update/draw/exit, auto-advance (duration → next) on exact
 * clock boundaries, and transitions (fx module's renderer when present, else a built-in set).
 * Nodes created inside a scene's callbacks belong to it and are destroyed when it exits
 * (CV.scenes.keep(node) opts out).
 */
export class Scenes implements ScenesApi {
  private readonly defs = new Map<string, Def>();
  private active: Active | null = null;
  private initial: { name: string; data: unknown } | null = null;
  private queue: Pending[] = [];
  private inDraw = false;
  private depth = 0;
  // transition state
  private trName: TransitionName = 'cut';
  private trStart = 0;
  private trDur = 0;
  private trActive = false;
  private fromBuf: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  private toBuf: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  private rendered = false;
  /** Scene switch deferred to the midpoint of a mid-timed transition (fade, flash, …). */
  private pendingMid: { name: string; opts: Pending['opts']; at: number } | null = null;

  constructor(private readonly gfx: Gfx) {}

  install(): void {
    const k = this.gfx.k;
    k.on('update', () => this.flush(), UPDATE_ORDER.game - 50);
    k.on('update', (_ctx, _t, dt) => this.update(dt), SCENE_UPDATE);
    k.on('draw', () => {
      this.inDraw = true;
    }, ORDER.clear + 1);
    k.on('draw', (ctx) => this.drawBackground(ctx), ORDER.background + 10);
    k.on('draw', (ctx) => this.drawScene(ctx), ORDER.user - 10);
    k.on('draw', (ctx) => this.drawTransition(ctx), TRANSITION_ORDER);
    k.on('post', () => {
      this.inDraw = false;
      this.rendered = true;
    }, -1e9);
    k.onEvent('restart', () => this.restart());
    k.onEvent('stage', () => this.dropBuffers());
  }

  get current(): string | undefined {
    return this.active?.name;
  }

  get time(): number {
    return this.active ? Math.max(0, this.gfx.time - this.active.start) : 0;
  }

  define(name: string, scene: SceneDef): void {
    if (typeof name !== 'string' || !name) {
      this.gfx.warn('scenes:name', 'CV.scenes.define(name, scene) needs a non-empty string name');
      return;
    }
    if (!scene || typeof scene !== 'object') {
      this.gfx.warn('scenes:def:' + name, `CV.scenes.define('${name}', scene) needs an object with enter/update/draw/exit`);
      return;
    }
    this.defs.set(name, scene as Def);
    if (this.active && this.active.name === name) this.active.def = scene as Def;
  }

  go(name: string, opts?: { transition?: TransitionName; duration?: number; data?: unknown }): void {
    if (!this.defs.has(name)) {
      const known = [...this.defs.keys()];
      this.gfx.warn('scenes:unknown:' + String(name), `CV.scenes.go('${String(name)}'): no such scene${known.length ? ` (defined: ${known.join(', ')})` : ' — define it first with CV.scenes.define'}`);
      return;
    }
    // Scenes draw on the stage: make sure it exists (a scenes-only piece would otherwise stay blank).
    if (!this.gfx.k.currentStage) this.gfx.k.stage();
    if (this.inDraw || this.depth > 0) {
      // switching mid-draw (or from inside enter/exit) happens at the start of the next update
      this.queue.push({ name, opts });
      return;
    }
    this.switchTo(name, opts, this.gfx.time);
  }

  /** Keep a node alive across scene changes (it was created inside a scene callback). */
  keep<T extends Node2D>(node: T): T {
    this.active?.owned.delete(node);
    return node;
  }

  private flush(): void {
    this.inDraw = false;
    if (!this.queue.length) return;
    const q = this.queue;
    this.queue = [];
    for (const p of q) this.switchTo(p.name, p.opts, this.gfx.time);
  }

  private resolveTransition(def: Def, opts: Pending['opts']): { name: TransitionName; dur: number } {
    let name: unknown = opts?.transition;
    let dur: unknown = opts?.duration;
    const own = def.transition;
    if (name === undefined && own !== undefined) {
      if (typeof own === 'string') name = own;
      else if (own && typeof own === 'object') {
        name = own.type;
        if (dur === undefined) dur = own.duration;
      }
    }
    if (name === undefined) name = DEFAULT_TRANSITION;
    if (typeof name !== 'string' || !TRANSITIONS.has(name)) {
      // the fx module accepts the same loose names as CV.fx.transition ('wipe', 'iris', 'fade-to-black'…)
      const canon = this.gfx.k.services.resolveTransition?.(name);
      if (canon && TRANSITIONS.has(canon)) name = canon;
      else {
        this.gfx.warn('scenes:transition:' + String(name), `unknown transition "${String(name)}" — using '${DEFAULT_TRANSITION}'. Names: ${[...TRANSITIONS].join(', ')}`);
        name = DEFAULT_TRANSITION;
      }
    }
    return { name: name as TransitionName, dur: Math.max(0, num(dur, DEFAULT_DURATION)) };
  }

  private switchTo(name: string, opts: Pending['opts'], start: number): void {
    const def = this.defs.get(name);
    if (!def) return;
    // a newer switch completes a deferred one first
    this.commitPending(start);
    const prev = this.active;
    const tr = this.resolveTransition(def, opts);
    const k = this.gfx.k;
    // snapshot the outgoing picture (last rendered frame) for the transition
    const wantTransition = !!prev && tr.name !== 'cut' && tr.dur > 0 && this.rendered && !k.clock.fastForwarding && this.snapshot();
    this.trActive = !!wantTransition;
    this.trName = tr.name;
    this.trStart = start;
    this.trDur = tr.dur;
    if (wantTransition && MID_SWITCH.has(tr.name)) {
      // the old picture covers the first half: the new scene starts (time 0) when it shows
      this.pendingMid = { name, opts, at: start + tr.dur / 2 };
      return;
    }
    this.enterScene(name, def, opts, start);
  }

  private commitPending(now: number): void {
    const p = this.pendingMid;
    if (!p) return;
    this.pendingMid = null;
    const def = this.defs.get(p.name);
    if (def) this.enterScene(p.name, def, p.opts, Math.min(p.at, now));
  }

  /** Exit the active scene (destroying the nodes it owns) and enter `name`, starting at `start`. */
  private enterScene(name: string, def: Def, opts: Pending['opts'], start: number): void {
    const prev = this.active;
    if (prev) {
      this.run(prev, 'exit', () => prev.def.exit?.());
      for (const n of prev.owned) {
        try {
          if (!n.destroyed) n.destroy();
        } catch {
          /* ignore */
        }
      }
      prev.owned.clear();
    }
    const next: Active = { name, def, start, owned: new Set() };
    this.active = next;
    if (!this.initial) this.initial = { name, data: opts?.data };
    this.run(next, 'enter', () => def.enter?.(opts?.data));
  }

  /** Run a scene callback with node ownership + error isolation. */
  private run(scene: Active, what: string, fn: () => void): void {
    const gfx = this.gfx;
    const prevHook = gfx.adoptHook;
    gfx.adoptHook = (n) => scene.owned.add(n);
    this.depth++;
    try {
      fn();
    } catch (e) {
      gfx.report(`scene:${scene.name}:${what}`, e);
    } finally {
      this.depth--;
      gfx.adoptHook = prevHook;
    }
  }

  private update(dt: number): void {
    // auto-advance on exact boundaries (frame-rate independent); bounded per frame
    for (let guard = 0; guard < 32; guard++) {
      const pm = this.pendingMid;
      if (pm) {
        if (this.gfx.time < pm.at) break;
        this.commitPending(pm.at);
        this.flush();
        continue;
      }
      const a = this.active;
      if (!a) return;
      const d = num(a.def.duration, 0);
      if (!(d > 0) || typeof a.def.next !== 'string' || this.gfx.time - a.start < d) break;
      if (!this.defs.has(a.def.next)) {
        this.gfx.warn('scenes:next:' + a.def.next, `scene '${a.name}' has next: '${a.def.next}', which is not defined`);
        break;
      }
      this.switchTo(a.def.next, undefined, a.start + d);
      this.flush();
    }
    const a = this.active;
    if (!a || typeof a.def.update !== 'function') return;
    const t = Math.max(0, this.gfx.time - a.start);
    this.run(a, 'update', () => a.def.update?.(dt, t));
    this.flush();
  }

  private drawBackground(ctx: CanvasRenderingContext2D): void {
    const a = this.active;
    if (!a || typeof a.def.background !== 'function') return;
    this.drawWith(a, ctx, 'background', (t) => a.def.background?.(ctx, t));
  }

  private drawScene(ctx: CanvasRenderingContext2D): void {
    const a = this.active;
    if (!a || typeof a.def.draw !== 'function') return;
    this.drawWith(a, ctx, 'draw', (t) => a.def.draw?.(ctx, t));
  }

  private drawWith(a: Active, ctx: CanvasRenderingContext2D, what: string, fn: (t: number) => void): void {
    const t = Math.max(0, this.gfx.time - a.start);
    ctx.save();
    this.gfx.pushTarget(ctx);
    try {
      this.run(a, what, () => fn(t));
    } finally {
      this.gfx.popTarget();
      ctx.restore();
    }
  }

  // ───────────────────────────── transitions ─────────────────────────────

  private buffer(which: 'from' | 'to'): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    const st = this.gfx.k.currentStage;
    if (!st) return null;
    let b = which === 'from' ? this.fromBuf : this.toBuf;
    if (b && (b.canvas.width !== st.bufferWidth || b.canvas.height !== st.bufferHeight)) b = null;
    if (!b) {
      try {
        b = st.createBuffer();
      } catch (e) {
        this.gfx.report('scenes:buffer', e);
        return null;
      }
      if (which === 'from') this.fromBuf = b;
      else this.toBuf = b;
    }
    return b;
  }

  private snapshot(): boolean {
    const st = this.gfx.k.currentStage;
    if (!st) return false;
    const b = this.buffer('from');
    if (!b) return false;
    try {
      b.ctx.setTransform(1, 0, 0, 1, 0, 0);
      b.ctx.globalAlpha = 1;
      b.ctx.globalCompositeOperation = 'copy';
      b.ctx.drawImage(st.canvas, 0, 0);
      b.ctx.globalCompositeOperation = 'source-over';
      return true;
    } catch (e) {
      this.gfx.report('scenes:snapshot', e);
      return false;
    }
  }

  private dropBuffers(): void {
    this.fromBuf = null;
    this.toBuf = null;
    this.trActive = false;
  }

  private drawTransition(ctx: CanvasRenderingContext2D): void {
    if (!this.trActive) return;
    const p = this.trDur > 0 ? (this.gfx.time - this.trStart) / this.trDur : 1;
    if (p >= 1 || p < 0) {
      this.trActive = p < 0;
      return;
    }
    const st = this.gfx.k.currentStage;
    const from = this.fromBuf;
    const to = this.buffer('to');
    if (!st || !from || !to) {
      this.trActive = false;
      return;
    }
    const W = st.bufferWidth;
    const H = st.bufferHeight;
    ctx.save();
    try {
      to.ctx.setTransform(1, 0, 0, 1, 0, 0);
      to.ctx.globalAlpha = 1;
      to.ctx.globalCompositeOperation = 'copy';
      to.ctx.drawImage(st.canvas, 0, 0);
      to.ctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.filter = 'none';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      const svc = this.gfx.k.services.transition;
      if (typeof svc === 'function') svc(ctx, this.trName, p, from.canvas, to.canvas, W, H);
      else paintTransition(ctx, this.trName, p, from.canvas, to.canvas, W, H);
    } catch (e) {
      this.gfx.report('scenes:transition', e);
      this.trActive = false;
    } finally {
      ctx.restore();
    }
  }

  /** Loop wrap: back to the first scene, as on a fresh start. */
  private restart(): void {
    const init = this.initial;
    if (!init || !this.defs.has(init.name)) return;
    this.queue = [];
    this.trActive = false;
    this.pendingMid = null;
    this.switchTo(init.name, { transition: 'cut', data: init.data }, 0);
  }
}

/** Built-in transitions (used when the fx module is not loaded). Unknown names crossfade. */
export function paintTransition(
  ctx: CanvasRenderingContext2D,
  name: TransitionName,
  p: number,
  from: CanvasImageSource,
  to: CanvasImageSource,
  W: number,
  H: number,
): void {
  const e = inOutCubic(clamp01(p));
  switch (name) {
    case 'cut':
      ctx.drawImage(to, 0, 0);
      return;
    case 'fade':
    case 'fadeWhite': {
      const half = p < 0.5;
      ctx.drawImage(half ? from : to, 0, 0);
      ctx.globalAlpha = half ? p * 2 : (1 - p) * 2;
      ctx.fillStyle = name === 'fade' ? '#000' : '#fff';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    case 'flash': {
      ctx.drawImage(p < 0.35 ? from : to, 0, 0);
      const f = p < 0.35 ? p / 0.35 : 1 - (p - 0.35) / 0.65;
      ctx.globalAlpha = clamp01(f) ** 1.5;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    case 'wipeLeft':
    case 'wipeRight':
    case 'wipeUp':
    case 'wipeDown': {
      ctx.drawImage(from, 0, 0);
      ctx.save();
      ctx.beginPath();
      if (name === 'wipeLeft') ctx.rect(W * (1 - e), 0, W * e + 1, H);
      else if (name === 'wipeRight') ctx.rect(0, 0, W * e, H);
      else if (name === 'wipeUp') ctx.rect(0, H * (1 - e), W, H * e + 1);
      else ctx.rect(0, 0, W, H * e);
      ctx.clip();
      ctx.drawImage(to, 0, 0);
      ctx.restore();
      return;
    }
    case 'slideLeft':
    case 'slideRight': {
      const dir = name === 'slideLeft' ? -1 : 1;
      ctx.drawImage(from, dir * W * e, 0);
      ctx.drawImage(to, dir * W * (e - 1), 0);
      return;
    }
    case 'circleIn':
    case 'circleOut': {
      const R = Math.hypot(W, H) / 2;
      ctx.drawImage(name === 'circleOut' ? to : from, 0, 0);
      ctx.save();
      ctx.beginPath();
      if (name === 'circleOut') {
        // the old picture shrinks away into a circle
        ctx.arc(W / 2, H / 2, Math.max(0.01, R * (1 - e)), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(from, 0, 0);
      } else {
        ctx.arc(W / 2, H / 2, Math.max(0.01, R * e), 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(to, 0, 0);
      }
      ctx.restore();
      return;
    }
    case 'zoomIn':
    case 'zoomOut': {
      const zin = name === 'zoomIn';
      const sFrom = zin ? 1 + e * 0.6 : 1 - e * 0.25;
      const sTo = zin ? 0.75 + 0.25 * e : 1.6 - 0.6 * e;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(sFrom, sFrom);
      ctx.drawImage(from, -W / 2, -H / 2);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = outCubic(clamp01(p * 1.4));
      ctx.translate(W / 2, H / 2);
      ctx.scale(sTo, sTo);
      ctx.drawImage(to, -W / 2, -H / 2);
      ctx.restore();
      return;
    }
    default:
      ctx.drawImage(from, 0, 0);
      ctx.globalAlpha = e;
      ctx.drawImage(to, 0, 0);
  }
}
