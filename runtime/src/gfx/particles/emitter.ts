import type { Emitter, LayerName, ParticleOptions, ParticlePreset, Vec2 } from '../../api';
import type { Gfx } from '../context';
import { BaseNode, NO_TRANSFORM, TICK } from '../display/node';
import { num } from '../util/num';
import { BASE_OPTIONS, PRESETS, isPreset, type FullOptions, type ScreenMode } from './presets';
import { ParticleSystem, type EmitterFrame, type SystemEnv } from './system';

export type EmitterOpts = Partial<ParticleOptions> &
  Partial<FullOptions> & {
    x?: number;
    y?: number;
    layer?: LayerName;
    z?: number;
    autoStart?: boolean;
    scale?: number;
    rotation?: number;
    visible?: boolean;
    preset?: ParticlePreset;
  };

const PLACEMENT_KEYS = new Set(['x', 'y', 'layer', 'z', 'autoStart', 'scale', 'preset', 'alpha', 'rotation', 'visible']);

/** `alpha` is the emitter node's opacity when a number, the particles' [start, end] ramp when an array. */
function isPlacement(k: string, v: unknown): boolean {
  return PLACEMENT_KEYS.has(k) && !(k === 'alpha' && Array.isArray(v));
}

function cloneOpts(base: Partial<FullOptions>): FullOptions {
  const o = { ...BASE_OPTIONS, ...base } as FullOptions;
  // fresh arrays/objects so live edits on one emitter never leak into presets or siblings
  o.life = [...(o.life as [number, number])] as [number, number];
  o.speed = [...(o.speed as [number, number])] as [number, number];
  o.size = [...(o.size as [number, number])] as [number, number];
  o.alpha = [...(o.alpha as [number, number])] as [number, number];
  o.spin = [...(o.spin as [number, number])] as [number, number];
  o.colors = [...o.colors];
  o.gravity = { ...o.gravity };
  if (o.area) o.area = { ...o.area };
  return o;
}

/**
 * Particle emitter node. Particles live in the emitter's parent space (moving the emitter leaves
 * a trail); the node's x/y is the spawn point, rotation turns the emission angle and `scale`
 * scales the whole effect (sizes, speeds, forces). Several systems can be layered (explosion).
 */
export class EmitterNode extends BaseNode implements Emitter {
  readonly [NO_TRANSFORM] = true;
  [TICK]: (dt: number, t: number) => void;
  emitting = false;
  readonly systems: ParticleSystem[];
  /** Effective default layer chosen at creation (for factories). */
  readonly defaultLayer: LayerName;
  private readonly primary: number;
  private target: Vec2 | null = null;
  private lastX = NaN;
  private lastY = NaN;
  private readonly frame: EmitterFrame = { x: 0, y: 0, prevX: 0, prevY: 0, rotation: 0, scale: 1, emitting: false };

  constructor(
    private readonly gfx: Gfx,
    env: SystemEnv,
    spec: ParticlePreset | Partial<ParticleOptions> | undefined,
    opts: EmitterOpts | undefined,
  ) {
    super();
    const o: EmitterOpts = opts && typeof opts === 'object' ? { ...opts } : {};
    let presetName: ParticlePreset | undefined;
    let overrides: Partial<FullOptions> = {};
    if (typeof spec === 'string') {
      if (isPreset(spec)) presetName = spec;
      else gfx.warn('particles:preset:' + spec, `unknown particle preset "${spec}" — using custom defaults`);
    } else if (spec && typeof spec === 'object') {
      const p = (spec as EmitterOpts).preset;
      if (isPreset(p)) presetName = p;
      for (const [k, v] of Object.entries(spec)) {
        if (isPlacement(k, v)) (o as Record<string, unknown>)[k] ??= v;
        else (overrides as Record<string, unknown>)[k] = v;
      }
    }
    for (const [k, v] of Object.entries(o)) if (!isPlacement(k, v)) (overrides as Record<string, unknown>)[k] = v;
    overrides = normalizeOverrides(overrides, gfx);

    const def = presetName ? PRESETS[presetName] : null;
    const positioned = o.x !== undefined || o.y !== undefined || overrides.area !== undefined;
    let screen: ScreenMode = def ? def.screen : null;
    if (screen && positioned) screen = null;
    const primary = def ? def.primary ?? 0 : 0;
    const bases = def ? def.systems : [{}];
    // a placed ambient preset spawns in the given area (all systems), else in its local area
    const placedArea = overrides.area && typeof overrides.area === 'object' ? overrides.area : def?.localArea;
    this.systems = bases.map((b, i) => {
      const merged = cloneOpts(b);
      if (def && !screen && def.screen && positioned && placedArea) merged.area = { ...placedArea };
      if (i === primary) Object.assign(merged, overrides);
      else if (overrides.seed !== undefined) merged.seed = overrides.seed;
      const seed = merged.seed !== undefined ? Math.floor(num(merged.seed, 0)) * 7919 + i * 104729 : gfx.nextSeed(31 + i);
      return new ParticleSystem(env, merged, seed, screen);
    });
    this.primary = primary;

    const st = gfx.k.currentStage;
    this.x = num(o.x, screen ? 0 : st ? st.cx : 960);
    this.y = num(o.y, screen ? 0 : st ? st.cy : 540);
    this.z = num(o.z, 0);
    if (o.scale !== undefined) this.scale = num(o.scale, 1);
    if (typeof o.alpha === 'number') this.alpha = num(o.alpha, 1);
    if (o.rotation !== undefined) this.rotation = num(o.rotation, 0);
    if (typeof o.visible === 'boolean') this.visible = o.visible;
    const inGame = !!gfx.k.uses.game;
    // ambient weather/atmosphere sits above everything in the world; positional effects join the
    // world (camera) in games, and the fx layer (over CV.onDraw output) otherwise
    this.defaultLayer = def?.ambient ? 'fx' : inGame ? 'world' : 'fx';
    this[TICK] = (dt, t) => this.tick(dt, t);

    if (o.autoStart !== false) {
      this.start();
      const pre = Math.max(0, ...this.systems.map((s) => num(s.o.prewarm, 0)));
      if (pre > 0) this.prewarm(Math.min(pre, 30));
    }
  }

  get options(): ParticleOptions {
    return this.systems[this.primary].o as unknown as ParticleOptions;
  }

  set options(v: ParticleOptions) {
    if (!v || typeof v !== 'object') return;
    const sys = this.systems[this.primary];
    sys.o = Object.assign(cloneOpts(sys.o), normalizeOverrides(v as Partial<FullOptions>, this.gfx));
  }

  get count(): number {
    let c = 0;
    for (const s of this.systems) c += s.n;
    return c;
  }

  start(): Emitter {
    this.emitting = true;
    const t = this.gfx.time;
    const f = this.syncFrame();
    for (const s of this.systems) {
      const b = Math.max(0, Math.floor(num(s.o.burst, 0)));
      if (b) s.burst(b, t, f);
    }
    return this;
  }

  stop(): Emitter {
    this.emitting = false;
    return this;
  }

  burst(n?: number): Emitter {
    const t = this.gfx.time;
    const f = this.syncFrame();
    const prim = this.systems[this.primary];
    const primBurst = Math.max(0, Math.floor(num(prim.o.burst, 0)));
    if (n === undefined || n === null) {
      let any = false;
      for (const s of this.systems) {
        const b = Math.max(0, Math.floor(num(s.o.burst, 0)));
        if (b) {
          s.burst(b, t, f);
          any = true;
        }
      }
      if (!any) prim.burst(30, t, f);
      return this;
    }
    const count = Math.max(0, Math.floor(num(n, 0)));
    for (let i = 0; i < this.systems.length; i++) {
      const s = this.systems[i];
      if (i === this.primary) s.burst(count, t, f);
      else if (primBurst > 0) {
        const b = Math.max(0, Math.floor(num(s.o.burst, 0)));
        if (b) s.burst(Math.max(1, Math.round((b * count) / primBurst)), t, f);
      }
    }
    return this;
  }

  follow(target: Vec2 | null): Emitter {
    if (target !== null && (typeof target !== 'object' || target === undefined)) {
      this.gfx.warn('particles:follow', 'emitter.follow(target) needs an object with x/y (or null)');
      return this;
    }
    this.target = target;
    if (target) {
      this.x = num(target.x, this.x);
      this.y = num(target.y, this.y);
      this.lastX = this.x;
      this.lastY = this.y;
    }
    return this;
  }

  private syncFrame(): EmitterFrame {
    const f = this.frame;
    f.x = num(this.x, 0);
    f.y = num(this.y, 0);
    f.prevX = Number.isFinite(this.lastX) ? this.lastX : f.x;
    f.prevY = Number.isFinite(this.lastY) ? this.lastY : f.y;
    f.rotation = num(this.rotation, 0);
    f.scale = Math.abs(num(this.scaleX, 1)) || 1;
    f.emitting = this.emitting;
    return f;
  }

  private tick(dt: number, t: number): void {
    const tg = this.target;
    if (tg) {
      if ((tg as { destroyed?: boolean }).destroyed) {
        this.target = null;
        this.emitting = false;
      } else {
        this.x = num(tg.x, this.x);
        this.y = num(tg.y, this.y);
      }
    }
    const f = this.syncFrame();
    const noise = this.gfx.k.cv.noise;
    for (const s of this.systems) s.step(dt, t, f, noise);
    this.lastX = f.x;
    this.lastY = f.y;
  }

  /** Simulate `seconds` up front (fixed 30 fps steps) so ambient effects start populated. */
  private prewarm(seconds: number): void {
    const step = 1 / 30;
    const steps = Math.ceil(seconds / step);
    const t0 = this.gfx.time - steps * step;
    for (let i = 1; i <= steps; i++) this.tick(step, t0 + i * step);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const s of this.systems) s.draw(ctx);
  }

  /** Remove all live particles (emission state unchanged). */
  clear(): void {
    for (const s of this.systems) s.clear();
  }

  protected onDestroy(): void {
    this.emitting = false;
    this.target = null;
    for (const s of this.systems) s.clear();
  }
}

/** Coerce loosely-typed user overrides (numbers for ranges, a number for gravity, a color string). */
function normalizeOverrides(o: Partial<FullOptions>, gfx: Gfx): Partial<FullOptions> {
  const out = { ...o } as Record<string, unknown>;
  for (const k of ['life', 'speed', 'size', 'alpha', 'spin'] as const) {
    const v = out[k];
    if (v === undefined) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = [v, v];
    else if (Array.isArray(v) && v.length) out[k] = [num(v[0], 0), num(v.length > 1 ? v[1] : v[0], 0)];
    else {
      gfx.warn('particles:' + k, `particle option "${k}" should be [min, max] — ignored`);
      delete out[k];
    }
  }
  const g = out.gravity;
  if (typeof g === 'number') out.gravity = { x: 0, y: g };
  else if (Array.isArray(g)) out.gravity = { x: num(g[0], 0), y: num(g[1], 0) };
  else if (g !== undefined && (typeof g !== 'object' || g === null)) delete out.gravity;
  const c = out.colors;
  if (typeof c === 'string') out.colors = [c];
  else if (c !== undefined && !Array.isArray(c)) delete out.colors;
  if (typeof out.color === 'string' && out.colors === undefined) out.colors = [out.color];
  delete out.color;
  return out as Partial<FullOptions>;
}
