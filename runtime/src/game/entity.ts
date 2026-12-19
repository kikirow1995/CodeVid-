/**
 * Game entity: a physics body that is also a gfx Node2D (drawn in the 'world' layer, so the 2D
 * camera applies). x/y is the CENTER of the body for both rects and circles.
 */
import type { Color, Entity, EntityOptions, Off } from '../api';
import type { ModuleCtx } from './context';
import { PhysState, bodiesOverlap, type OutMode } from './physics/world';
import type { SheetRegistry } from './sprites/sheet';
import { isDescriptor } from './sprites/sheet';
import { drawEntity, type DrawCache } from './entity-draw';
import { parseColor } from './util/color';
import { describe, num, numW } from './util/guard';

export type EntityEvent = 'collide' | 'overlap' | 'destroy' | 'damage';
export type DestroyReason = 'destroy' | 'health' | 'fell' | 'bounds' | 'hit' | 'life';
type Handler = (other: Entity | null, info?: unknown) => void;

const EVENTS = new Set<string>(['collide', 'overlap', 'destroy', 'damage']);

/** What an entity needs from its game (implemented by GameImpl). */
export interface EntityHost {
  readonly mod: ModuleCtx;
  readonly sheets: SheetRegistry;
  /** Game time in seconds (advances only while gameplay runs). */
  readonly time: number;
  readonly gravity: number;
  readonly pixelArt: boolean;
  handleDestroy(e: EntityImpl, reason: DestroyReason): void;
  handleDamage(e: EntityImpl, amount: number, from: EntityImpl | null): void;
  findLive(tag: string): EntityImpl[];
}

/** Extra (documented) entity options beyond api.ts EntityOptions. */
export interface EntityExtras {
  anim?: string;
  spriteScale?: number;
  outOfBounds?: OutMode;
  invulnerable?: number;
  maxFall?: number;
  life?: number;
  bullet?: boolean;
  facing?: 1 | -1;
  rotation?: number;
  alpha?: number;
  visible?: boolean;
  scale?: number;
}

const TAG_COLORS: Record<string, string> = {
  player: '#4cc9f0', hero: '#4cc9f0', enemy: '#ff5d73', coin: '#ffd23f', bullet: '#ffe66d', goal: '#7bd389',
  gem: '#4ee6c8', star: '#ffd23f', wall: '#5c6b8a', platform: '#7c6a58', block: '#5c6b8a', crate: '#c98b4f',
  heart: '#ff4d6d', key: '#ffd23f', spike: '#c3cad8', hazard: '#ff8c42', asteroid: '#9a8f86', rock: '#9a8f86',
};
export interface EntitySnap {
  x: number; y: number; vx: number; vy: number; w: number; h: number; r: number; health: number;
  rotation: number; scaleX: number; scaleY: number; alpha: number; visible: boolean; facing: 1 | -1;
  life: number; data: string | null; solid: boolean; sensor: boolean; isStatic: boolean; gravityScale: number;
  color: Color; z: number; anim: string | undefined;
}

const FALLBACK_COLORS = ['#4cc9f0', '#f72585', '#7bd389', '#ffd23f', '#b388ff', '#ff9f1c', '#4ee6c8', '#ff5d73'];

export function defaultColor(tag: string, isStatic: boolean): string {
  const t = tag.toLowerCase();
  for (const key of Object.keys(TAG_COLORS)) if (t === key || t.includes(key)) return TAG_COLORS[key]!;
  if (isStatic) return '#5c6b8a';
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length]!;
}

export class EntityImpl implements Entity {
  readonly id: number;
  tag: string;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  shape: 'rect' | 'circle';
  vx: number;
  vy: number;
  solid: boolean;
  'static': boolean;
  sensor: boolean;
  gravityScale: number;
  friction: number;
  bounce: number;
  color: Color;
  health: number;
  /** Health given at creation (HUD bars). */
  maxHealth: number;
  data: Record<string, unknown>;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  alpha = 1;
  visible = true;
  z: number;
  blend?: GlobalCompositeOperation;

  // ── extras ──
  /** 1 = facing right, -1 = left (controllers set it; sprites flip). */
  facing: 1 | -1 = 1;
  /** Force a sprite animation by name (undefined = automatic from movement). */
  anim: string | undefined;
  spriteScale: number;
  sprite: unknown;
  /** Seconds until auto-destroy (Infinity = never). */
  life: number;
  readonly phys = new PhysState();
  /** Thrusting (ship/car flame visuals). */
  thrusting = false;

  // ── internal visual/game state ──
  readonly host: EntityHost;
  readonly userDraw?: (ctx: CanvasRenderingContext2D, e: Entity) => void;
  readonly userUpdate?: (e: Entity, dt: number) => void;
  readonly invulnTime: number | undefined;
  flashUntil = -1;
  flashColor = '#ffffff';
  invulnUntil = -1;
  hurtUntil = -1;
  sqT = -10;
  sqX = 0;
  sqY = 0;
  /** Controller kind attached ('platformer', …) — visuals and simulation hints. */
  controller: string | undefined;
  readonly cache: DrawCache = { key: '', a: null, b: null };
  private readonly handlers = new Map<string, Handler[]>();
  private dead = false;

  constructor(host: EntityHost, id: number, opts: EntityOptions & EntityExtras) {
    const warn = host.mod.warn;
    this.host = host;
    this.id = id;
    const o = (opts && typeof opts === 'object' ? opts : {}) as EntityOptions & EntityExtras;
    if (!opts || typeof opts !== 'object') warn('add-opts', `game.add(options): expected an options object, got ${describe(opts)}`);
    this.tag = typeof o.tag === 'string' ? o.tag : o.tag === undefined ? '' : String(o.tag);
    const size = host.mod.size();
    const hasR = o.r !== undefined && o.r !== null;
    const hasWH = o.w !== undefined || o.h !== undefined;
    this.shape = o.shape === 'circle' || (o.shape !== 'rect' && hasR && !hasWH) ? 'circle' : 'rect';
    if (o.shape !== undefined && o.shape !== 'circle' && o.shape !== 'rect') warn('shape:' + String(o.shape), `entity shape '${String(o.shape)}' is not supported — use 'rect' or 'circle'`);
    const w = numW(warn, 'entity.w', o.w, hasR ? num(o.r, 32) * 2 : 64, 0.5, 100000);
    const h = numW(warn, 'entity.h', o.h, o.w !== undefined ? w : hasR ? num(o.r, 32) * 2 : 64, 0.5, 100000);
    this.r = numW(warn, 'entity.r', o.r, Math.min(w, h) / 2, 0.5, 50000);
    this.w = this.shape === 'circle' && !hasWH ? this.r * 2 : w;
    this.h = this.shape === 'circle' && !hasWH ? this.r * 2 : h;
    this.x = numW(warn, 'entity.x', o.x, size.w / 2);
    this.y = numW(warn, 'entity.y', o.y, size.h / 2);
    this.vx = numW(warn, 'entity.vx', o.vx, 0, -1e5, 1e5);
    this.vy = numW(warn, 'entity.vy', o.vy, 0, -1e5, 1e5);
    this.static = !!o.static;
    this.sensor = !!o.sensor;
    this.solid = o.solid === undefined ? true : !!o.solid;
    // Sensors (pickups, triggers) and bullets float unless asked: they pass through tiles, so
    // gravity would only make them fall out of the world.
    const floats = this.sensor || o.bullet === true || (o.bullet === undefined && this.tag.toLowerCase().includes('bullet'));
    this.gravityScale = numW(warn, 'entity.gravityScale', o.gravityScale, floats ? 0 : 1, -10, 10);
    this.friction = numW(warn, 'entity.friction', o.friction, 0, 0, 1);
    this.bounce = numW(warn, 'entity.bounce', o.bounce, 0, 0, 1.5);
    this.color = typeof o.color === 'string' && parseColor(o.color) ? o.color : defaultColor(this.tag, this.static);
    if (o.color !== undefined && this.color !== o.color) warn('color:' + String(o.color), `entity color ${describe(o.color)} is not a CSS color — using ${this.color}`);
    this.health = numW(warn, 'entity.health', o.health, 1, -1e9, 1e9);
    this.maxHealth = Math.max(1, this.health);
    this.data = o.data && typeof o.data === 'object' ? o.data : {};
    const tagL = this.tag.toLowerCase();
    this.z = numW(warn, 'entity.z', o.z, tagL === 'player' ? 10 : tagL.includes('bullet') ? 6 : tagL === 'enemy' ? 5 : 0);
    this.sprite = o.sprite;
    if (o.sprite !== undefined && o.sprite !== null && typeof o.sprite !== 'string' && typeof o.sprite !== 'object') {
      warn('sprite-type', `entity sprite must be an asset name, an image/canvas or CV.sprites.make(...) — got ${describe(o.sprite)}`);
      this.sprite = undefined;
    }
    if (isDescriptor(o.sprite)) this.sprite = o.sprite;
    if (typeof o.draw === 'function') this.userDraw = o.draw;
    else if (o.draw !== undefined) warn('draw-type', 'entity draw must be a function (ctx, e) => void');
    if (typeof o.update === 'function') this.userUpdate = o.update;
    else if (o.update !== undefined) warn('update-type', 'entity update must be a function (e, dt) => void');
    this.anim = typeof o.anim === 'string' ? o.anim : undefined;
    this.spriteScale = num(o.spriteScale, 1);
    this.life = o.life === undefined ? Infinity : num(o.life, Infinity);
    this.invulnTime = o.invulnerable === undefined ? undefined : num(o.invulnerable, 0);
    if (o.facing === -1) this.facing = -1;
    if (o.rotation !== undefined) this.rotation = num(o.rotation, 0);
    if (o.alpha !== undefined) this.alpha = num(o.alpha, 1);
    if (o.visible === false) this.visible = false;
    if (o.scale !== undefined) this.scaleX = this.scaleY = num(o.scale, 1);
    this.phys.bullet = o.bullet === true || (o.bullet === undefined && tagL.includes('bullet'));
    const out = o.outOfBounds;
    if (out === 'auto' || out === 'clamp' || out === 'destroy' || out === 'wrap' || out === 'none') this.phys.out = out;
    else if (out !== undefined) warn('out:' + String(out), `outOfBounds '${String(out)}' unknown — use 'clamp' | 'destroy' | 'wrap' | 'none'`);
    if (o.maxFall !== undefined) this.phys.maxFall = num(o.maxFall, Infinity);
  }

  get scale(): number {
    return this.scaleX;
  }
  set scale(v: number) {
    const n = num(v, 1);
    this.scaleX = this.scaleY = n;
  }

  get onGround(): boolean {
    return this.phys.onGround;
  }

  get touching(): { left: boolean; right: boolean; top: boolean; bottom: boolean } {
    return this.phys.touching;
  }

  get destroyed(): boolean {
    return this.dead;
  }

  /** Remaining invulnerability in seconds (0 when vulnerable). */
  get invulnerable(): number {
    return Math.max(0, this.invulnUntil - this.host.time);
  }

  on(event: EntityEvent, fn: Handler): Off {
    if (!EVENTS.has(event)) {
      this.host.mod.warn('entity-event:' + String(event), `entity.on('${String(event)}'): events are 'collide', 'overlap', 'destroy', 'damage'`);
      return () => {};
    }
    if (typeof fn !== 'function') {
      this.host.mod.warn('entity-on-fn', `entity.on('${event}', fn): fn must be a function`);
      return () => {};
    }
    const list = this.handlers.get(event) ?? [];
    this.handlers.set(event, [...list, fn]);
    return () => {
      const cur = this.handlers.get(event);
      if (cur) this.handlers.set(event, cur.filter((f) => f !== fn));
    };
  }

  hasHandlers(event: EntityEvent): boolean {
    return (this.handlers.get(event)?.length ?? 0) > 0;
  }

  emit(event: EntityEvent, other: Entity | null, info?: unknown): void {
    const list = this.handlers.get(event);
    if (!list) return;
    for (const fn of list) this.host.mod.call(`entity '${this.tag || this.id}' ${event} handler`, fn, other, info);
  }

  damage(amount = 1, from?: Entity): void {
    if (this.dead) return;
    const a = num(amount, 1);
    if (a <= 0) return;
    if (this.host.time < this.invulnUntil) return;
    this.health -= a;
    const src = from instanceof EntityImpl ? from : null;
    this.hurtUntil = this.host.time + 0.32;
    this.flash('#ffffff', 0.12);
    const inv = this.invulnTime ?? (this.maxHealth > 1 || this.tag.toLowerCase() === 'player' ? 0.9 : 0);
    this.invulnUntil = this.host.time + inv;
    if (src && !this.static && this.health > 0) {
      const dir = Math.sign(this.x - src.x) || -this.facing || 1;
      this.vx = dir * 430;
      if (this.host.gravity > 0) this.vy = Math.min(this.vy, -560);
      else this.vy += Math.sign(this.y - src.y) * 300;
    }
    this.emit('damage', src, { amount: a, health: this.health });
    this.host.handleDamage(this, a, src);
    if (this.health <= 0 && !this.dead) this.kill('health');
  }

  flash(color: Color = '#ffffff', duration = 0.12): void {
    this.flashColor = typeof color === 'string' && parseColor(color) ? color : '#ffffff';
    this.flashUntil = this.host.time + Math.max(0.02, num(duration, 0.12));
  }

  /** Visual squash/stretch impulse (spring back automatically). */
  squash(sx: number, sy: number): void {
    this.sqT = this.host.time;
    this.sqX = sx;
    this.sqY = sy;
  }

  /** True when this entity overlaps an entity (or any entity with the tag) right now. */
  overlaps(target: Entity | string): boolean {
    if (this.dead) return false;
    if (typeof target === 'string') return this.host.findLive(target).some((o) => o !== this && bodiesOverlap(this, o));
    return target instanceof EntityImpl && !target.destroyed && target !== this && bodiesOverlap(this, target);
  }

  distanceTo(target: { x: number; y: number }): number {
    return Math.hypot((target?.x ?? this.x) - this.x, (target?.y ?? this.y) - this.y);
  }

  destroy(): void {
    this.kill('destroy');
  }

  kill(reason: DestroyReason): void {
    if (this.dead) return;
    this.dead = true;
    this.host.handleDestroy(this, reason);
  }

  /** State captured when the entity was created during setup (restart without a 'restart' handler). */
  snapshot(): EntitySnap {
    let data: string | null = null;
    try {
      data = JSON.stringify(this.data);
    } catch {
      data = null;
    }
    return {
      x: this.x, y: this.y, vx: this.vx, vy: this.vy, w: this.w, h: this.h, r: this.r, health: this.health,
      rotation: this.rotation, scaleX: this.scaleX, scaleY: this.scaleY, alpha: this.alpha, visible: this.visible,
      facing: this.facing, life: this.life, data, solid: this.solid, sensor: this.sensor, isStatic: this.static,
      gravityScale: this.gravityScale, color: this.color, z: this.z, anim: this.anim,
    };
  }

  /** Bring a setup entity back to its captured state (handlers are kept). */
  revive(s: EntitySnap): void {
    this.dead = false;
    this.x = s.x; this.y = s.y; this.vx = s.vx; this.vy = s.vy; this.w = s.w; this.h = s.h; this.r = s.r;
    this.health = s.health; this.rotation = s.rotation; this.scaleX = s.scaleX; this.scaleY = s.scaleY;
    this.alpha = s.alpha; this.visible = s.visible; this.facing = s.facing; this.life = s.life;
    this.solid = s.solid; this.sensor = s.sensor; this.static = s.isStatic; this.gravityScale = s.gravityScale;
    this.color = s.color; this.z = s.z; this.anim = s.anim;
    if (s.data !== null) {
      try {
        this.data = JSON.parse(s.data) as Record<string, unknown>;
      } catch {
        /* keep current data */
      }
    }
    this.flashUntil = this.invulnUntil = this.hurtUntil = -1;
    this.sqT = -10;
    this.thrusting = false;
    this.phys.reset();
  }

  /** Silent removal (restart / game replaced): no events. */
  discard(): void {
    this.dead = true;
  }

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    if (this.dead) return;
    drawEntity(this, ctx, t);
  }
}
