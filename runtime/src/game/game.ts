/**
 * The Game: entities + deterministic fixed-step simulation (default 1/120 s, accumulator from
 * clock dt, ≤ 8 steps per frame) in the update phase at UPDATE_ORDER.game, screens, lives,
 * score and events.
 *
 * Step order: input edges → controllers & AI → game.onUpdate callbacks → entity update
 * callbacks / life timers → physics (kinematic statics, then dynamic bodies) → collide/overlap
 * events → death timer → removal of destroyed entities.
 */
import { ORDER, UPDATE_ORDER } from '../kernel';
import type { Camera2D, Entity, EntityOptions, Game, GameOptions, Node2D, Off, Tilemap } from '../api';
import type { ModuleCtx } from './context';
import type { InputSystem } from './input/input';
import type { TouchHint, TouchMode } from './input/touch-controls';
import type { HudImpl } from './hud';
import type { SaveStore } from './save';
import type { SheetRegistry } from './sprites/sheet';
import { EntityImpl, type DestroyReason, type EntityExtras, type EntityHost, type EntitySnap } from './entity';
import { Effects, type BurstOptions } from './effects';
import { PhysicsWorld, type PhysEvent, type StepEnv } from './physics/world';
import { Screens, type Phase, type ScreenState } from './screens';
import { TilemapImpl } from './tilemap/tilemap';
import { describe, isObj, num, numW } from './util/guard';

export interface Behaviour {
  readonly e: EntityImpl;
  readonly kind: string;
  step(dt: number): void;
  /** Forget internal timers (entity revived on restart). */
  reset?(): void;
  dead: boolean;
}

interface Listener {
  fn: (...args: never[]) => unknown;
  gen: number;
  src: string;
}

type GameEvent = 'over' | 'win' | 'restart' | 'pause' | 'resume' | 'score' | 'start';
const GAME_EVENTS = new Set<string>(['over', 'win', 'restart', 'pause', 'resume', 'score', 'start']);
const GRAVITY_KINDS = ['platformer', 'runner', 'flap'];
const MAX_STEPS = 8;

type Rect = { x: number; y: number; w: number; h: number };

function sourceOf(fn: unknown): string {
  try {
    const s = Function.prototype.toString.call(fn);
    return s.includes('[native code]') ? '' : s;
  } catch {
    return '';
  }
}

export function isPlayerTag(tag: string): boolean {
  return tag.toLowerCase() === 'player';
}

function cloneJson<T>(v: T, fallback: T): T {
  try {
    return JSON.parse(JSON.stringify(v)) as T;
  } catch {
    return fallback;
  }
}

/** Node2D wrapper for things the game draws in the gfx world layer (tilemap, effects). */
function makeNode(z: number, draw: (ctx: CanvasRenderingContext2D, t: number) => void): Node2D {
  let destroyed = false;
  return {
    x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, alpha: 1, visible: true, z,
    get scale() { return 1; },
    set scale(_v: number) { /* fixed */ },
    draw,
    destroy() { destroyed = true; },
    get destroyed() { return destroyed; },
  };
}

export class GameImpl implements Game, EntityHost {
  readonly mod: ModuleCtx;
  readonly sheets: SheetRegistry;
  readonly pixelArt: boolean;
  readonly effects: Effects;
  private list: EntityImpl[] = [];
  private snap: Entity[] | null = null;
  private nextId = 1;
  private gravityOverride: number | undefined;
  readonly stepSize: number;
  private acc = 0;
  /** Game time: seconds of simulated gameplay. */
  time = 0;
  phase: Phase;
  phaseAt = 0;
  private pausedFlag = false;
  private pausedAt = 0;
  private scoreV = 0;
  /** Null until something changes it: the default depends on the controller in use. */
  private livesV: number | null = null;
  private readonly livesOpt: number | undefined;
  state: Record<string, unknown> = {};
  private boundsOverride: Rect | null = null;
  private readonly rectCache: Rect = { x: 0, y: 0, w: 1920, h: 1080 };
  /** Runner/side-scroller: world endless to the right, camera follows horizontally. */
  private endless = false;
  private scrollFollow: { e: EntityImpl; lead: number } | null = null;
  private cleanupT = 0;
  private map: TilemapImpl | undefined;
  private tileNode: Node2D | null = null;
  private fxNode: Node2D | null = null;
  behaviours: Behaviour[] = [];
  private kindsCache: Set<string> | null = null;
  private updates: Listener[] = [];
  private readonly events = new Map<string, Listener[]>();
  private gen = 0;
  private restarting = false;
  private inStep = false;
  private readonly world = new PhysicsWorld();
  private readonly queue: PhysEvent[] = [];
  private readonly env: StepEnv;
  private readonly screens: Screens;
  private readonly screenState: ScreenState;
  private readonly offs: Off[] = [];
  private readonly pendingRemoval: EntityImpl[] = [];
  private readonly screensOn: boolean;
  private readonly texts: { title: string; subtitle: string; overText: string; winText: string };
  private overMessage = '';
  private readonly touchMode: TouchMode;
  private readonly optButtons: string[] | undefined;
  private readonly hudOn: boolean;
  readonly sfxOn: boolean;
  private deathTimer = -1;
  private warnedRevive = false;
  /** Player destroyed this step/frame: lives before (decided at the end of the step). */
  private pendingDeath: { lives: number } | null = null;
  private deathAt: { x: number; y: number; color: string } | null = null;
  /** Entities/behaviours created during setup (restart fallback when nobody listens to 'restart'). */
  private setupEntities: { e: EntityImpl; snap: EntitySnap }[] = [];
  private setupBehaviours: Behaviour[] = [];
  private stateSnap: Record<string, unknown> | null = null;
  private best = 0;
  private newBest = false;
  private scoreChangedAt = -10;
  private disposed = false;
  private followed = false;
  private lastControlsKey = '';
  private readonly gfx: boolean;

  constructor(
    mod: ModuleCtx,
    sheets: SheetRegistry,
    private readonly input: InputSystem,
    private readonly hud: HudImpl,
    private readonly save: SaveStore,
    optsIn: GameOptions | undefined,
  ) {
    this.mod = mod;
    this.sheets = sheets;
    const warn = mod.warn;
    if (optsIn !== undefined && !isObj(optsIn)) warn('game-opts', `CV.game.create(options): expected an object, got ${describe(optsIn)}`);
    const opts = (isObj(optsIn) ? optsIn : {}) as GameOptions & { hud?: boolean; sfx?: boolean; title?: string };
    if (opts.gravity !== undefined) this.gravityOverride = numW(warn, 'game.gravity', opts.gravity, 2400, -100000, 100000);
    this.stepSize = numW(warn, 'fixedStep', opts.fixedStep, 1 / 120, 1 / 480, 1 / 15);
    if (opts.bounds !== undefined) this.bounds = opts.bounds;
    const tc = opts.touchControls;
    this.touchMode = tc === 'auto' || tc === 'joystick' || tc === 'dpad' || tc === 'buttons' || tc === 'none' ? tc : 'auto';
    if (tc !== undefined && tc !== this.touchMode) warn('touchControls', `touchControls '${String(tc)}' unknown — using 'auto'`);
    this.optButtons = Array.isArray(opts.buttons) ? opts.buttons.filter((b): b is string => typeof b === 'string') : undefined;
    this.pixelArt = opts.pixelArt === undefined ? mod.styleId() === 'pixel-art' : !!opts.pixelArt;
    const sc = opts.screens;
    this.screensOn = sc === undefined ? true : !!sc;
    const so = isObj(sc) ? (sc as Record<string, unknown>) : {};
    const bootTitle = typeof mod.k.boot.title === 'string' && mod.k.boot.title && mod.k.boot.title !== 'harness' ? mod.k.boot.title : '';
    this.texts = {
      title: typeof so.title === 'string' ? so.title : typeof opts.title === 'string' ? opts.title : bootTitle || 'Ready?',
      subtitle: typeof so.subtitle === 'string' ? so.subtitle : '',
      overText: typeof so.overText === 'string' ? so.overText : 'Game Over',
      winText: typeof so.winText === 'string' ? so.winText : 'You Win!',
    };
    this.livesOpt = opts.lives === undefined ? undefined : Math.round(numW(warn, 'lives', opts.lives, 3, 0, 99));
    this.hudOn = opts.hud === undefined ? true : !!opts.hud;
    this.sfxOn = opts.sfx === undefined ? true : !!opts.sfx;
    this.phase = this.screensOn ? 'title' : 'playing';
    this.best = num(save.get('best:' + this.texts.title, 0), 0);
    this.effects = new Effects(mod.k.boot.seed);
    this.screens = new Screens(mod);
    this.screenState = {
      phase: this.phase, phaseAt: 0, paused: false, pausedAt: 0, score: 0, best: 0, newBest: false, lives: 0, maxLives: 0,
      showLives: false, screens: this.screensOn, hud: this.hudOn, title: '', subtitle: '', overText: '', winText: '', hint: '',
      scoreChangedAt: -10, playerHealth: null,
    };
    this.env = {
      dt: this.stepSize, time: 0, gravity: 0, tiles: null, bounds: null,
      emit: (ev) => this.queue.push(ev),
      kill: (b, reason) => (b as EntityImpl).kill(reason),
    };
    const k = mod.k;
    this.gfx = mod.hasGfx();
    mod.ensureStage();
    this.offs.push(k.on('update', (_ctx, t, dt) => this.frame(t, dt), UPDATE_ORDER.game));
    this.offs.push(k.on('draw', (ctx, t, dt) => this.drawUi(ctx, t, dt), ORDER.ui + 20));
    if (this.gfx) {
      this.fxNode = makeNode(100000, (ctx) => this.effects.draw(ctx));
      this.gfxAdd(this.fxNode);
    } else {
      this.offs.push(k.on('draw', (ctx, t, dt) => this.drawWorldFallback(ctx, t, dt), ORDER.world));
    }
    k.uses.game = true;
    input.controls.hint = () => this.touchHint();
    input.onGesture = () => this.gesture();
    input.controls.refresh();
  }

  // ───────────────────────── Game API ─────────────────────────

  get entities(): Entity[] {
    if (!this.snap) this.snap = this.list.filter((e) => !e.destroyed);
    return this.snap;
  }

  get gravity(): number {
    if (this.gravityOverride !== undefined) return this.gravityOverride;
    return this.hasKind(GRAVITY_KINDS) ? 2400 : 0;
  }
  set gravity(v: number) {
    this.gravityOverride = numW(this.mod.warn, 'game.gravity', v, this.gravity, -100000, 100000);
  }

  get score(): number {
    return this.scoreV;
  }
  set score(v: number) {
    const n = num(v, NaN);
    if (!Number.isFinite(n)) {
      this.mod.warn('score-nan', `game.score must be a number (got ${describe(v)})`);
      return;
    }
    if (n === this.scoreV) return;
    this.scoreV = n;
    this.scoreChangedAt = this.mod.time;
    this.emit('score', n);
  }

  get lives(): number {
    return this.livesV ?? this.initialLives();
  }
  set lives(v: number) {
    const n = num(v, NaN);
    if (!Number.isFinite(n)) {
      this.mod.warn('lives-nan', `game.lives must be a number (got ${describe(v)})`);
      return;
    }
    this.livesV = Math.max(0, Math.round(n));
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get isOver(): boolean {
    return this.phase === 'over' || this.phase === 'won';
  }

  get bounds(): Rect {
    const b = this.worldRect();
    return { x: b.x, y: b.y, w: b.w, h: b.h };
  }

  /** Current world rectangle (reused object; explicit bounds > tilemap > endless runner > stage). */
  private worldRect(): Rect {
    if (this.boundsOverride) return this.boundsOverride;
    const r = this.rectCache;
    if (this.map) {
      r.x = 0;
      r.y = 0;
      r.w = this.map.width;
      r.h = this.map.height;
    } else {
      const s = this.mod.size();
      r.x = this.endless ? -1e5 : 0;
      r.y = 0;
      r.w = this.endless ? 1e8 : s.w;
      r.h = s.h;
    }
    return r;
  }
  set bounds(b: Rect) {
    if (b === null) {
      this.boundsOverride = null;
      return;
    }
    if (!isObj(b) || ![b.x, b.y, b.w, b.h].every((v) => typeof v === 'number' && Number.isFinite(v)) || b.w <= 0 || b.h <= 0) {
      this.mod.warn('bounds', `game.bounds must be { x, y, w, h } with positive w/h (got ${describe(b)})`);
      return;
    }
    this.boundsOverride = { x: b.x, y: b.y, w: b.w, h: b.h };
  }

  get camera(): Camera2D {
    return this.mod.camera();
  }

  get tilemap(): Tilemap | undefined {
    return this.map;
  }

  /** The first live entity tagged 'player' (extra). */
  get player(): Entity | undefined {
    return this.list.find((e) => !e.destroyed && isPlayerTag(e.tag));
  }

  add(opts: EntityOptions & EntityExtras): Entity {
    if (this.disposed) this.mod.warn('add-disposed', 'game.add(): this game was replaced by a newer CV.game.create() — add to the new game');
    if (this.list.length === 3000) this.mod.warn('too-many', 'game.add(): over 3000 entities — destroy off-screen ones (bullets: { life: 2 })');
    const e = new EntityImpl(this, this.nextId++, opts);
    this.list.push(e);
    this.snap = null;
    if (this.gfx) this.gfxAdd(e);
    if (isPlayerTag(e.tag) && !this.followed) this.autoFollow(e);
    if (this.time === 0 && !this.inStep && this.setupEntities.length < 4000) this.setupEntities.push({ e, snap: e.snapshot() });
    return e;
  }

  remove(e: Entity): void {
    if (e instanceof EntityImpl && e.host === this) e.kill('destroy');
    else if (e && typeof (e as Entity).destroy === 'function') (e as Entity).destroy();
  }

  find(tag: string): Entity[] {
    return this.findLive(tag);
  }

  findLive(tag: string): EntityImpl[] {
    if (typeof tag !== 'string') {
      this.mod.warn('find-tag', `game.find(tag): tag must be a string (got ${describe(tag)})`);
      return [];
    }
    const out: EntityImpl[] = [];
    for (const e of this.list) if (!e.destroyed && e.tag === tag) out.push(e);
    return out;
  }

  first(tag: string): Entity | undefined {
    if (typeof tag !== 'string') return undefined;
    return this.list.find((e) => !e.destroyed && e.tag === tag);
  }

  onUpdate(fn: (dt: number) => void): Off {
    if (typeof fn !== 'function') {
      this.mod.warn('onUpdate-fn', 'game.onUpdate(fn): fn must be a function (dt) => void');
      return () => {};
    }
    const l = this.listen(this.updates, fn);
    this.updates = l.list;
    return () => {
      this.updates = this.updates.filter((x) => x !== l.entry);
    };
  }

  on(event: GameEvent, fn: (data?: unknown) => void): Off {
    if (!GAME_EVENTS.has(event)) {
      this.mod.warn('game-event:' + String(event), `game.on('${String(event)}'): events are over, win, restart, pause, resume, score, start`);
      return () => {};
    }
    if (typeof fn !== 'function') {
      this.mod.warn('game-on-fn', `game.on('${event}', fn): fn must be a function`);
      return () => {};
    }
    const l = this.listen(this.events.get(event) ?? [], fn);
    this.events.set(event, l.list);
    return () => {
      this.events.set(event, (this.events.get(event) ?? []).filter((x) => x !== l.entry));
    };
  }

  /**
   * Add a listener; a listener registered with the same source text during an earlier
   * generation (i.e. before the latest restart) is replaced, so calling onUpdate/on inside a
   * setup() that re-runs on 'restart' never stacks duplicates.
   */
  private listen(list: Listener[], fn: (...args: never[]) => unknown): { list: Listener[]; entry: Listener } {
    const src = sourceOf(fn);
    const entry: Listener = { fn, gen: this.gen, src };
    const kept = src ? list.filter((l) => !(l.src === src && l.gen < this.gen)) : list.slice();
    kept.push(entry);
    return { list: kept, entry };
  }

  private emit(event: GameEvent, data?: unknown): void {
    const list = this.events.get(event);
    if (!list) return;
    for (const l of list) this.mod.call(`game.on('${event}') handler`, l.fn as (d?: unknown) => void, data);
  }

  pause(): void {
    if (this.pausedFlag) return;
    this.pausedFlag = true;
    this.pausedAt = this.mod.time;
    this.emit('pause');
    this.input.controls.refresh();
  }

  resume(): void {
    if (!this.pausedFlag) return;
    this.pausedFlag = false;
    this.emit('resume');
    this.input.controls.refresh();
  }

  /** Skip the title screen (extra). */
  start(): void {
    if (this.phase === 'title') this.beginPlay();
  }

  over(message?: string): void {
    if (this.phase === 'over' || this.phase === 'won') return;
    this.finish('over', message);
  }

  win(message?: string): void {
    if (this.phase === 'over' || this.phase === 'won') return;
    this.finish('won', message);
  }

  private finish(phase: 'over' | 'won', message?: string): void {
    this.phase = phase;
    this.phaseAt = this.mod.time;
    this.overMessage = typeof message === 'string' ? message : '';
    this.deathTimer = -1;
    this.newBest = this.scoreV > this.best;
    if (this.newBest) {
      this.best = this.scoreV;
      this.save.set('best:' + this.texts.title, this.best);
    }
    if (this.sfxOn) this.mod.sfx(phase === 'won' ? 'success' : 'fail', { volume: 0.55 });
    if (phase === 'won') {
      const p = this.player;
      if (p) this.effects.burst(p.x, p.y - 40, { kind: 'confetti', count: 50 });
    }
    this.emit(phase === 'won' ? 'win' : 'over', { score: this.scoreV, message: this.overMessage || undefined });
    this.input.controls.refresh();
  }

  restart(): void {
    this.reset(false);
  }

  private reset(retry: boolean): void {
    if (this.restarting) {
      this.mod.warn('restart-reentrant', 'game.restart() was called from inside a restart handler — ignored');
      return;
    }
    this.restarting = true;
    const listened = (this.events.get('restart')?.length ?? 0) > 0;
    const lives = retry ? this.lives : this.initialLives();
    try {
      this.effects.clear();
      this.hud.clearTransient();
      this.queue.length = 0;
      if (!retry) {
        this.scoreV = 0;
        this.scoreChangedAt = -10;
        this.livesV = null;
      }
      this.pausedFlag = false;
      this.acc = 0;
      this.time = 0;
      this.deathTimer = -1;
      this.pendingDeath = null;
      this.newBest = false;
      this.overMessage = '';
      this.followed = false;
      this.gen++;
      this.phase = 'playing';
      this.phaseAt = this.mod.time;
      if (listened) {
        for (const e of this.list) {
          e.discard();
          this.pendingRemoval.push(e);
        }
        this.list = [];
        this.behaviours = [];
        this.setupEntities = [];
        this.setupBehaviours = [];
        this.scrollFollow = null;
        this.endless = false;
        this.state = {};
        this.stateSnap = null;
        this.kindsCache = null;
        this.snap = null;
        this.flushRemovals();
        this.emit('restart', { retry, lives });
      } else this.revive();
    } finally {
      this.restarting = false;
    }
    this.input.controls.refresh();
  }

  /**
   * Restart without a 'restart' handler: bring every entity created during setup back to its
   * initial state (keeping its handlers and controllers) and drop everything spawned later.
   */
  private revive(): void {
    const keep = new Set<EntityImpl>();
    for (const s of this.setupEntities) keep.add(s.e);
    for (const e of this.list) {
      if (keep.has(e)) continue;
      e.discard();
      this.pendingRemoval.push(e);
    }
    this.flushRemovals();
    const list: EntityImpl[] = [];
    for (const { e, snap } of this.setupEntities) {
      const wasDead = e.destroyed;
      if (wasDead && this.gfx) this.gfxRemove(e);
      e.revive(snap);
      if (wasDead && this.gfx) this.gfxAdd(e);
      list.push(e);
      if (isPlayerTag(e.tag) && !this.followed) this.autoFollow(e);
    }
    this.list = list;
    this.snap = null;
    for (const b of this.setupBehaviours) {
      b.dead = false;
      b.reset?.();
    }
    this.behaviours = this.setupBehaviours.slice();
    this.kindsCache = null;
    this.state = this.stateSnap ? cloneJson(this.stateSnap, {}) : {};
    if (!this.warnedRevive) {
      this.warnedRevive = true;
      this.mod.k.log('info', "[CV game] restarted by resetting setup entities — for full control put level creation in a setup() function and call game.on('restart', setup)");
    }
  }

  useTilemap(map: Tilemap): void {
    if (!(map instanceof TilemapImpl)) {
      this.mod.warn('useTilemap', 'game.useTilemap(map): pass a map made with CV.tilemap.create(...)');
      return;
    }
    if (this.map === map) return;
    if (this.tileNode) this.gfxRemove(this.tileNode);
    this.tileNode = null;
    this.map = map;
    map.attach(this);
    if (this.gfx) {
      this.tileNode = makeNode(-100000, (ctx) => map.draw(ctx));
      this.gfxAdd(this.tileNode);
    }
    try {
      this.camera.bounds = { x: 0, y: 0, w: map.width, h: map.height };
    } catch {
      /* camera optional */
    }
    const p = this.player;
    if (p instanceof EntityImpl && !this.followed) this.autoFollow(p);
  }

  /** Particle burst at a world position (extra): kinds pop, dust, spark, confetti, smoke, ring. */
  burst(x: number, y: number, opts?: BurstOptions): void {
    this.effects.burst(num(x, 0), num(y, 0), isObj(opts) ? opts : {});
  }

  // ───────────────────────── EntityHost ─────────────────────────

  handleDestroy(e: EntityImpl, reason: DestroyReason): void {
    this.snap = null;
    this.pendingRemoval.push(e);
    if (reason === 'health') {
      this.effects.burst(e.x, e.y, { kind: 'pop', color: [e.color, '#ffffff'], count: 16, size: Math.min(16, Math.max(6, e.w * 0.14)) });
      this.effects.burst(e.x, e.y, { kind: 'ring', color: '#ffffff', size: Math.max(8, Math.min(e.w, e.h) * 0.3) });
      if (this.sfxOn && !isPlayerTag(e.tag)) this.mod.sfx('pop', { volume: 0.35, pan: this.pan(e.x) });
    } else if (reason === 'hit' && e.phys.bullet) {
      this.effects.burst(e.x, e.y, { kind: 'spark', color: e.color, count: 7 });
    }
    const livesBefore = (this.livesV = this.lives);
    e.emit('destroy', null, { reason });
    if (isPlayerTag(e.tag) && this.phase === 'playing' && !this.restarting && !this.pendingDeath) {
      this.pendingDeath = { lives: livesBefore };
      this.deathAt = { x: e.x, y: e.y, color: typeof e.color === 'string' ? e.color : '#ffffff' };
    }
  }

  /**
   * Player-death convention, decided after the step so project code had its chance: if no
   * player is alive any more and the game is still running, lose a life (unless the project
   * already changed lives) and retry the level after a beat — or end the game.
   */
  private checkDeath(): void {
    const pd = this.pendingDeath;
    if (!pd) return;
    this.pendingDeath = null;
    if (this.phase !== 'playing' || this.player) return;
    if (this.lives === pd.lives) this.livesV = Math.max(0, pd.lives - 1);
    this.deathTimer = 1.1;
    const at = this.deathAt;
    if (at) {
      this.effects.burst(at.x, at.y, { kind: 'pop', color: [at.color, '#ffffff'], count: 22, size: 12 });
      this.effects.burst(at.x, at.y, { kind: 'ring', color: '#ffffff', size: 18 });
    }
    try {
      this.camera.shake(18, 0.35);
    } catch {
      /* camera optional */
    }
    this.input.api.vibrate([40, 60, 40]);
    if (this.sfxOn) this.mod.sfx('death', { volume: 0.55 });
  }

  handleDamage(e: EntityImpl, _amount: number, _from: EntityImpl | null): void {
    if (isPlayerTag(e.tag)) {
      try {
        this.camera.shake(12, 0.25);
      } catch {
        /* camera optional */
      }
      this.input.api.vibrate(30);
      if (this.sfxOn) this.mod.sfx('hurt', { volume: 0.5 });
    } else if (this.sfxOn && e.health > 0) {
      this.mod.sfx('hit', { volume: 0.3, pan: this.pan(e.x) });
    }
  }

  // ───────────────────────── behaviours ─────────────────────────

  addBehaviour(b: Behaviour): Off {
    this.behaviours = [...this.behaviours, b];
    if (this.time === 0 && !this.inStep) this.setupBehaviours.push(b);
    this.kindsCache = null;
    if (b.kind && !b.kind.startsWith('ai:')) b.e.controller = b.kind;
    this.input.controls.refresh();
    return () => {
      b.dead = true;
      this.behaviours = this.behaviours.filter((x) => x !== b);
      this.setupBehaviours = this.setupBehaviours.filter((x) => x !== b);
      this.kindsCache = null;
      if (b.e.controller === b.kind) b.e.controller = undefined;
      this.input.controls.refresh();
    };
  }

  /** Controller/AI kinds in play (sticky for setup controllers, so a dead player keeps the look). */
  kinds(): Set<string> {
    if (!this.kindsCache) {
      const k = new Set<string>();
      for (const b of this.behaviours) if (!b.dead) k.add(b.kind);
      for (const b of this.setupBehaviours) if (!b.dead) k.add(b.kind);
      this.kindsCache = k;
    }
    return this.kindsCache;
  }

  hasKind(names: readonly string[]): boolean {
    const k = this.kinds();
    return names.some((n) => k.has(n));
  }

  private initialLives(): number {
    return this.livesOpt ?? (this.hasKind(['flap', 'runner']) ? 1 : 3);
  }

  // ───────────────────────── frame & step ─────────────────────────

  private frame(t: number, dtIn: number): void {
    if (this.disposed) return;
    const dt = Number.isFinite(dtIn) && dtIn > 0 ? Math.min(dtIn, 0.25) : 0;
    const input = this.input;
    input.gameActive = true;
    this.map?.sync();
    this.checkDeath();
    this.flushRemovals();
    if (this.phase === 'title') {
      if (input.anyPressed) this.beginPlay();
      else input.discardPending();
    } else if (this.phase === 'over' || this.phase === 'won') {
      if (this.screensOn && t - this.phaseAt > 0.75 && input.anyPressed) this.reset(false);
      else input.discardPending();
    } else if (input.actionPressedRaw('pause')) {
      if (this.pausedFlag) this.resume();
      else this.pause();
    } else if (this.pausedFlag && this.screensOn && input.tapRaw) {
      this.resume();
    }
    if (this.phase === 'playing' && !this.pausedFlag) {
      if (dt > 0) {
        input.stepConsumer = true;
        this.acc += dt;
        let n = 0;
        while (this.acc >= this.stepSize * 0.999999 && n < MAX_STEPS) {
          this.fixedStep();
          this.acc -= this.stepSize;
          n++;
          if (this.disposed) return;
        }
        if (n === MAX_STEPS && this.acc > this.stepSize) this.acc = 0;
        if (this.acc < 0) this.acc = 0;
      } else input.stepConsumer = true;
    } else input.discardPending();
    this.effects.update(this.pausedFlag ? 0 : dt);
    this.syncControls();
  }

  private fixedStep(): void {
    const dt = this.stepSize;
    this.input.beginStep();
    this.inStep = true;
    try {
      if (this.time === 0) this.stateSnap = cloneJson(this.state, {});
      this.time += dt;
      const bs = this.behaviours;
      let dead = false;
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i]!;
        if (b.dead || b.e.destroyed) {
          dead = true;
          continue;
        }
        try {
          b.step(dt);
        } catch (err) {
          this.mod.report(err, b.kind);
        }
      }
      if (dead && bs === this.behaviours) {
        this.behaviours = bs.filter((b) => !b.dead && !b.e.destroyed);
        this.kindsCache = null;
      }
      const ups = this.updates;
      for (let i = 0; i < ups.length; i++) this.mod.call('game.onUpdate', ups[i]!.fn as (dt: number) => void, dt);
      const list = this.list;
      const n = list.length;
      for (let i = 0; i < n; i++) {
        const e = list[i]!;
        if (e.destroyed) continue;
        if (e.userUpdate) this.mod.call(`entity '${e.tag || e.id}' update`, e.userUpdate, e, dt);
        if (e.life !== Infinity && !e.destroyed) {
          e.life -= dt;
          if (e.life <= 0) e.kill('life');
        }
      }
      const env = this.env;
      env.time = this.time;
      env.gravity = this.gravity;
      env.tiles = this.map ?? null;
      env.bounds = this.worldRect();
      this.world.step(this.list, env);
      const q = this.queue;
      for (let i = 0; i < q.length; i++) {
        const ev = q[i]!;
        if (!ev.a.destroyed) (ev.a as EntityImpl).emit(ev.type, ev.b as EntityImpl | null, ev.info);
      }
      q.length = 0;
      if (this.endless && !this.map && !this.boundsOverride) this.cleanupBehind(dt);
      this.checkDeath();
      if (this.deathTimer > 0) {
        this.deathTimer -= dt;
        if (this.deathTimer <= 0) this.resolveDeath();
      }
      this.compact();
    } finally {
      this.inStep = false;
      this.input.endStep();
    }
  }

  private compact(): void {
    const list = this.list;
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      if (!e.destroyed) list[w++] = e;
    }
    if (w !== list.length) {
      list.length = w;
      this.snap = null;
    }
  }

  private resolveDeath(): void {
    this.deathTimer = -1;
    if (this.phase !== 'playing' || this.player) return;
    if (this.lives > 0) {
      this.reset(true);
      const n = this.lives;
      this.hud.api.message(n === 1 ? 'Last life!' : `${n} lives left`, 1.3);
    } else this.over();
  }

  private beginPlay(): void {
    this.phase = 'playing';
    this.phaseAt = this.mod.time;
    if (this.sfxOn) this.mod.sfx('select', { volume: 0.4 });
    this.emit('start');
    this.input.controls.refresh();
  }

  private gesture(): void {
    try {
      const audio = this.mod.k.cv.audio;
      if (audio && !audio.unlocked) void audio.unlock().catch(() => {});
    } catch {
      /* audio optional */
    }
  }

  private autoFollow(e: EntityImpl): void {
    if (this.scrollFollow && this.scrollFollow.e === e) {
      this.applyScrollFollow();
      return;
    }
    const b = this.worldRect(), s = this.mod.size();
    if (b.w <= s.w + 1 && b.h <= s.h + 1) return;
    this.followed = true;
    try {
      const cam = this.camera;
      cam.follow(e, 0.12);
      cam.x = e.x;
      cam.y = e.y;
    } catch {
      /* camera optional */
    }
  }

  /** Runner / flap with a speed: endless world to the right, horizontal camera follow. */
  sideScroll(e: EntityImpl, lead: number): void {
    if (!this.boundsOverride) this.endless = true;
    this.scrollFollow = { e, lead };
    this.applyScrollFollow();
  }

  private applyScrollFollow(): void {
    const sf = this.scrollFollow;
    if (!sf) return;
    this.followed = true;
    const game = this;
    const target = {
      get x() {
        return sf.e.x + game.mod.size().w * sf.lead;
      },
      get y() {
        const h = game.mod.size().h;
        return game.map && game.map.height > h ? sf.e.y : h / 2;
      },
    };
    try {
      const cam = this.camera;
      cam.follow(target, 0.2);
      cam.x = target.x;
      cam.y = target.y;
    } catch {
      /* camera optional */
    }
  }

  /** Endless worlds: drop entities far behind the camera (projects often forget). */
  private cleanupBehind(dt: number): void {
    this.cleanupT -= dt;
    if (this.cleanupT > 0) return;
    this.cleanupT = 0.5;
    let left: number;
    try {
      left = this.camera.toWorld({ x: 0, y: 0 }).x - this.mod.size().w;
    } catch {
      return;
    }
    for (const e of this.list) {
      if (e.destroyed || isPlayerTag(e.tag)) continue;
      const hw = e.shape === 'circle' ? e.r : e.w / 2;
      if (e.x + hw < left) e.kill('bounds');
    }
  }

  private pan(x: number): number {
    try {
      const s = this.camera.toScreen({ x, y: 0 });
      const w = this.mod.size().w;
      return Math.max(-0.8, Math.min(0.8, (s.x / w) * 2 - 1));
    } catch {
      return 0;
    }
  }

  // ───────────────────────── gfx & drawing ─────────────────────────

  private gfxAdd(node: Node2D): void {
    try {
      this.mod.k.cv.add(node, 'world');
    } catch (err) {
      this.mod.report(err, 'CV.add (game)');
    }
  }

  private gfxRemove(node: Node2D): void {
    try {
      this.mod.k.cv.remove(node);
    } catch {
      /* already gone */
    }
  }

  private flushRemovals(): void {
    if (!this.pendingRemoval.length) return;
    if (this.gfx) for (const e of this.pendingRemoval) this.gfxRemove(e);
    this.pendingRemoval.length = 0;
    this.compact();
  }

  private drawWorldFallback(ctx: CanvasRenderingContext2D, t: number, dt: number): void {
    ctx.save();
    try {
      this.mod.updateFallbackCamera(dt);
      this.camera.apply(ctx);
      this.map?.draw(ctx);
      const sorted = this.list.filter((e) => !e.destroyed && e.visible).sort((a, b) => a.z - b.z || a.id - b.id);
      for (const e of sorted) {
        ctx.save();
        ctx.translate(e.x, e.y);
        if (e.rotation) ctx.rotate(e.rotation);
        if (e.scaleX !== 1 || e.scaleY !== 1) ctx.scale(e.scaleX, e.scaleY);
        ctx.globalAlpha *= e.alpha;
        if (e.blend) ctx.globalCompositeOperation = e.blend;
        e.draw(ctx, t);
        ctx.restore();
      }
      this.effects.draw(ctx);
    } catch (err) {
      this.mod.report(err, 'game draw');
    } finally {
      ctx.restore();
    }
  }

  private drawUi(ctx: CanvasRenderingContext2D, t: number, dt: number): void {
    if (this.disposed) return;
    const s = this.screenState;
    s.phase = this.phase;
    s.phaseAt = this.phaseAt;
    s.paused = this.pausedFlag;
    s.pausedAt = this.pausedAt;
    s.score = this.scoreV;
    s.best = Math.max(this.best, this.scoreV);
    s.newBest = this.newBest;
    s.lives = this.lives;
    s.maxLives = Math.max(this.initialLives(), s.lives);
    s.showLives = s.maxLives > 1;
    s.hud = this.hudOn && this.hud.userCount === 0;
    s.title = this.texts.title;
    s.subtitle = this.texts.subtitle;
    s.overText = this.overMessage || this.texts.overText;
    s.winText = this.overMessage || this.texts.winText;
    s.hint = this.phase === 'title' ? this.hintText() : '';
    s.scoreChangedAt = this.scoreChangedAt;
    const p = this.player as EntityImpl | undefined;
    s.playerHealth = p && p.maxHealth > 1 ? { value: p.health, max: p.maxHealth } : null;
    this.screens.draw(ctx, t, dt, s);
  }

  private hintText(): string {
    const k = this.kinds();
    const touch = this.input.touch;
    const fire = (this.optButtons ?? []).includes('fire') || this.input.queried.has('fire');
    if (k.has('platformer')) return touch ? 'Hold ◀ ▶ to run · tap the button to jump' : 'Arrows / WASD to move · Space to jump';
    if (k.has('runner')) return touch ? 'Tap to jump · swipe down to slide' : 'Space / ↑ to jump · ↓ to slide';
    if (k.has('flap')) return touch ? 'Tap to rise' : 'Space or click to rise';
    if (k.has('ship')) return touch ? 'Drag to steer and thrust · tap fire' : '← → turn · ↑ thrust · X fire';
    if (k.has('car')) return touch ? 'Drag where you want to drive' : '↑ gas · ↓ brake · ← → steer';
    if (k.has('topdown')) return touch ? 'Drag on the left to move' + (fire ? ' · tap fire' : '') : 'Arrows / WASD to move' + (fire ? ' · X to fire' : '');
    return '';
  }

  private touchHint(): TouchHint {
    return { mode: this.touchMode, kinds: this.kinds(), buttons: this.optButtons, playing: this.phase === 'playing' && !this.pausedFlag && !this.disposed };
  }

  private syncControls(): void {
    const key = `${this.phase}|${this.pausedFlag}|${this.behaviours.length}|${this.input.touch}`;
    if (key === this.lastControlsKey) return;
    this.lastControlsKey = key;
    this.input.controls.refresh();
  }

  /** Tear down (a newer CV.game.create() replaced this game). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offs) off();
    for (const e of this.list) {
      e.discard();
      if (this.gfx) this.gfxRemove(e);
    }
    this.list = [];
    this.behaviours = [];
    if (this.tileNode) this.gfxRemove(this.tileNode);
    if (this.fxNode) this.gfxRemove(this.fxNode);
    this.map?.detach(this);
    if (this.input.controls.hint) this.input.controls.hint = null;
    this.input.onGesture = null;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get generation(): number {
    return this.gen;
  }
}
