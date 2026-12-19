/**
 * CV.ai — small deterministic behaviours for enemies and NPCs. Each one sets the entity's
 * velocity every fixed step (before game.onUpdate callbacks). In side view (gravity on and the
 * entity not floating) only vx is steered so gravity keeps working; flying entities
 * (gravityScale 0) and top-down games steer both axes.
 */
import type { AiApi, Entity, Off, Vec2 } from '../api';
import type { ModuleCtx } from './context';
import { EntityImpl } from './entity';
import { GameImpl, type Behaviour } from './game';
import { Rand, hashSeed } from './util/rng';
import { approach, describe, isObj, num } from './util/guard';

type Opts = Record<string, unknown>;

function hostOf(mod: ModuleCtx, e: unknown, name: string): GameImpl | null {
  if (!(e instanceof EntityImpl)) {
    mod.warn('ai-entity:' + name, `CV.ai.${name}(entity): pass an entity made with game.add(...) (got ${describe(e)})`);
    return null;
  }
  if (!(e.host instanceof GameImpl) || e.host.isDisposed) return null;
  return e.host;
}

function validTarget(mod: ModuleCtx, t: unknown, name: string): t is EntityImpl | Vec2 {
  if (isObj(t) && Number.isFinite(t.x) && Number.isFinite(t.y)) return true;
  mod.warn('ai-target:' + name, `CV.ai.${name}(e, target): target must be an entity or { x, y } (got ${describe(t)})`);
  return false;
}

function alive(t: EntityImpl | Vec2): boolean {
  return !(t instanceof EntityImpl) || !t.destroyed;
}

/** Side-view walker? (gravity pulls it, so steer only horizontally) */
function sideView(game: GameImpl, e: EntityImpl): boolean {
  return game.gravity > 0 && e.gravityScale !== 0 && !e.static;
}

/** Steer velocity toward (tx, ty) at `speed`, smoothly. */
function steer(game: GameImpl, e: EntityImpl, tx: number, ty: number, speed: number, dt: number, arrive = 0): void {
  const dx = tx - e.x, dy = ty - e.y;
  const rate = speed * 10 * dt;
  if (sideView(game, e)) {
    const want = Math.abs(dx) <= Math.max(2, arrive) ? 0 : Math.sign(dx) * speed;
    e.vx = approach(e.vx, want, rate);
  } else {
    const d = Math.hypot(dx, dy);
    let s = speed;
    if (arrive > 0 && d < arrive) s = speed * (d / arrive);
    const wx = d > 1e-6 ? (dx / d) * s : 0, wy = d > 1e-6 ? (dy / d) * s : 0;
    e.vx = approach(e.vx, wx, rate);
    e.vy = approach(e.vy, wy, rate);
  }
  if (Math.abs(e.vx) > 4) e.facing = e.vx > 0 ? 1 : -1;
}

function brake(game: GameImpl, e: EntityImpl, speed: number, dt: number): void {
  const rate = speed * 8 * dt;
  e.vx = approach(e.vx, 0, rate);
  if (!sideView(game, e)) e.vy = approach(e.vy, 0, rate);
}

export function createAiApi(mod: ModuleCtx): AiApi {
  const noop: Off = () => {};
  const seedBase = hashSeed(mod.k.boot.seed ?? 1);
  const speedOf = (o: Opts, def: number, name: string) => {
    const v = o.speed;
    if (v === undefined) return def;
    const n = num(v, NaN);
    if (!Number.isFinite(n) || n < 0) {
      mod.warn('ai-speed:' + name, `CV.ai.${name}: speed must be a positive number (got ${describe(v)})`);
      return def;
    }
    return n;
  };

  function patrol(eIn: Entity, points: Vec2[], speedIn?: number): Off {
    const game = hostOf(mod, eIn, 'patrol');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const pts = Array.isArray(points) ? points.filter((p) => isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: p.x, y: p.y })) : [];
    if (!pts.length) {
      mod.warn('ai-patrol-points', 'CV.ai.patrol(e, points): points must be an array of { x, y } (at least one)');
      return noop;
    }
    if (Array.isArray(points) && pts.length !== points.length) mod.warn('ai-patrol-bad', 'CV.ai.patrol: some points were not { x, y } and were skipped');
    const speed = speedIn === undefined ? 180 : Math.max(0, num(speedIn, 180));
    let i = 0, wait = 0;
    const b: Behaviour = {
      e, kind: 'ai:patrol', dead: false,
      reset() {
        i = 0;
        wait = 0;
      },
      step(dt) {
        if (wait > 0) {
          wait -= dt;
          brake(game, e, speed, dt);
          return;
        }
        const p = pts[i]!;
        const side = sideView(game, e);
        const dist = side ? Math.abs(p.x - e.x) : Math.hypot(p.x - e.x, p.y - e.y);
        if (dist < Math.max(6, speed * dt * 1.5) || (side && (p.x > e.x ? e.touching.right : e.touching.left))) {
          i = (i + 1) % pts.length;
          wait = pts.length > 1 ? 0.25 : 0;
          return;
        }
        steer(game, e, p.x, p.y, speed, dt);
      },
    };
    return game.addBehaviour(b);
  }

  function chase(eIn: Entity, target: Entity, optsIn?: { speed?: number; range?: number; usePath?: boolean }): Off {
    const game = hostOf(mod, eIn, 'chase');
    if (!game || !validTarget(mod, target, 'chase')) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const speed = speedOf(o, 200, 'chase');
    const range = Math.max(0, num(o.range, Infinity));
    const tgt = target as EntityImpl | Vec2;
    let path: Vec2[] = [];
    let pi = 0;
    let repath = (e.id % 7) * 0.05;
    const b: Behaviour = {
      e, kind: 'ai:chase', dead: false,
      reset() {
        path = [];
        pi = 0;
      },
      step(dt) {
        if (!alive(tgt)) {
          brake(game, e, speed, dt);
          return;
        }
        const d = Math.hypot(tgt.x - e.x, tgt.y - e.y);
        if (d > range) {
          brake(game, e, speed, dt);
          path = [];
          return;
        }
        const map = game.tilemap;
        const usePath = o.usePath === undefined ? !!map && !sideView(game, e) : o.usePath === true;
        if (usePath && map) {
          repath -= dt;
          if (repath <= 0) {
            repath = 0.45;
            path = map.path(e, tgt);
            pi = 0;
          }
          while (pi < path.length - 1 && Math.hypot(path[pi]!.x - e.x, path[pi]!.y - e.y) < map.tileSize * 0.35) pi++;
          const wp = path[pi];
          if (wp && path.length > 1) {
            steer(game, e, wp.x, wp.y, speed, dt);
            return;
          }
        }
        steer(game, e, tgt.x, tgt.y, speed, dt);
      },
    };
    return game.addBehaviour(b);
  }

  function flee(eIn: Entity, target: Entity, optsIn?: { speed?: number; range?: number }): Off {
    const game = hostOf(mod, eIn, 'flee');
    if (!game || !validTarget(mod, target, 'flee')) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const speed = speedOf(o, 220, 'flee');
    const range = Math.max(0, num(o.range, 400));
    const tgt = target as EntityImpl | Vec2;
    const b: Behaviour = {
      e, kind: 'ai:flee', dead: false,
      step(dt) {
        if (!alive(tgt)) {
          brake(game, e, speed, dt);
          return;
        }
        const dx = e.x - tgt.x, dy = e.y - tgt.y;
        const d = Math.hypot(dx, dy);
        if (d > range) {
          brake(game, e, speed, dt);
          return;
        }
        const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0;
        // slide along walls instead of pushing into them
        let tx = e.x + nx * 100, ty = e.y + ny * 100;
        if ((nx < 0 && e.touching.left) || (nx > 0 && e.touching.right)) tx = e.x;
        if ((ny < 0 && e.touching.top) || (ny > 0 && e.touching.bottom)) ty = e.y;
        if (tx === e.x && ty === e.y) {
          tx = e.x - ny * 100;
          ty = e.y + nx * 100;
        }
        steer(game, e, tx, ty, speed, dt);
      },
    };
    return game.addBehaviour(b);
  }

  function wander(eIn: Entity, optsIn?: { speed?: number; radius?: number }): Off {
    const game = hostOf(mod, eIn, 'wander');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const speed = speedOf(o, 110, 'wander');
    const radius = Math.max(0, num(o.radius, 220));
    let rnd = new Rand((seedBase ^ Math.imul(e.id, 0x9e3779b1)) >>> 0);
    let hx = e.x, hy = e.y, tx = e.x, ty = e.y, timer = 0, idle = 0;
    const pick = () => {
      const a = rnd.float(0, Math.PI * 2), r = Math.sqrt(rnd.next()) * radius;
      tx = hx + Math.cos(a) * r;
      ty = sideView(game, e) ? e.y : hy + Math.sin(a) * r;
      timer = rnd.float(1.5, 3.5);
    };
    const b: Behaviour = {
      e, kind: 'ai:wander', dead: false,
      reset() {
        rnd = new Rand((seedBase ^ Math.imul(e.id, 0x9e3779b1)) >>> 0);
        hx = e.x;
        hy = e.y;
        timer = 0;
        idle = 0;
      },
      step(dt) {
        if (idle > 0) {
          idle -= dt;
          brake(game, e, speed, dt);
          if (idle <= 0) pick();
          return;
        }
        timer -= dt;
        const blocked = (tx > e.x && e.touching.right) || (tx < e.x && e.touching.left);
        const close = sideView(game, e) ? Math.abs(tx - e.x) < 8 : Math.hypot(tx - e.x, ty - e.y) < 10;
        if (timer <= 0 || close || blocked) {
          idle = rnd.float(0.2, 0.9);
          return;
        }
        steer(game, e, tx, ty, speed, dt, 24);
      },
    };
    pick();
    return game.addBehaviour(b);
  }

  function walker(eIn: Entity, optsIn?: { speed?: number; turnAtLedges?: boolean }): Off {
    const game = hostOf(mod, eIn, 'walker');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const speed = speedOf(o, 140, 'walker');
    const ledges = o.turnAtLedges !== false;
    let dir: 1 | -1 = e.facing === -1 || num(o.dir, 1) < 0 ? -1 : 1;
    let cool = 0;
    const startDir = dir;
    const b: Behaviour = {
      e, kind: 'ai:walker', dead: false,
      reset() {
        dir = startDir;
        cool = 0;
      },
      step(dt) {
        cool -= dt;
        const hw = e.shape === 'circle' ? e.r : e.w / 2, hh = e.shape === 'circle' ? e.r : e.h / 2;
        let turn = false;
        if ((dir > 0 && e.touching.right) || (dir < 0 && e.touching.left)) turn = true;
        const bounds = game.bounds;
        if ((dir > 0 && e.x + hw >= bounds.x + bounds.w - 1) || (dir < 0 && e.x - hw <= bounds.x + 1)) turn = true;
        if (!turn && ledges && e.onGround && game.gravity > 0) {
          const fx = e.x + dir * (hw + 2), fy = e.y + hh + 4;
          const map = game.tilemap;
          let floor = map ? map.solidAt(fx, fy) : false;
          const g = e.phys.ground;
          if (!floor && g && !g.destroyed) {
            const ghw = g.shape === 'circle' ? g.r : g.w / 2;
            floor = fx >= g.x - ghw && fx <= g.x + ghw;
          }
          if (!floor && !map && !g) floor = true; // standing on the world floor
          if (!floor) turn = true;
        }
        if (turn && cool <= 0) {
          dir = dir > 0 ? -1 : 1;
          cool = 0.2;
        }
        if (sideView(game, e)) e.vx = approach(e.vx, dir * speed, speed * 10 * dt);
        else {
          e.vx = approach(e.vx, dir * speed, speed * 10 * dt);
          e.vy = approach(e.vy, 0, speed * 10 * dt);
        }
        e.facing = dir;
      },
    };
    return game.addBehaviour(b);
  }

  function shooter(eIn: Entity, target: Entity, optsIn: { every: number; speed: number; spawn: (from: Entity, dir: Vec2) => Entity }): Off {
    const game = hostOf(mod, eIn, 'shooter');
    if (!game || !validTarget(mod, target, 'shooter')) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    if (typeof o.spawn !== 'function') {
      mod.warn('ai-shooter-spawn', 'CV.ai.shooter(e, target, { every, speed, spawn: (from, dir) => game.add({...}) }): spawn must be a function returning the bullet');
      return noop;
    }
    const spawn = o.spawn as (from: Entity, dir: Vec2) => unknown;
    const every = Math.max(0.05, num(o.every, 1.5));
    const speed = Math.max(0, num(o.speed, 500));
    const range = Math.max(0, num(o.range, 1400));
    const tgt = target as EntityImpl | Vec2;
    let timer = every * (0.5 + ((e.id * 0.37) % 0.5));
    const b: Behaviour = {
      e, kind: 'ai:shooter', dead: false,
      reset() {
        timer = every * (0.5 + ((e.id * 0.37) % 0.5));
      },
      step(dt) {
        timer -= dt;
        if (timer > 0 || !alive(tgt)) return;
        const dx = tgt.x - e.x, dy = tgt.y - e.y;
        const d = Math.hypot(dx, dy);
        if (d > range) {
          timer = 0.2;
          return;
        }
        timer = every;
        const dir = { x: d > 1e-6 ? dx / d : e.facing, y: d > 1e-6 ? dy / d : 0 };
        if (Math.abs(dx) > 4) e.facing = dx > 0 ? 1 : -1;
        const out = mod.call('CV.ai.shooter spawn', spawn, e, dir);
        if (out instanceof EntityImpl && !out.destroyed && out.vx === 0 && out.vy === 0) {
          out.vx = dir.x * speed;
          out.vy = dir.y * speed;
        }
      },
    };
    return game.addBehaviour(b);
  }

  function fsm<S extends string>(initial: S, states: Record<S, { enter?(): void; update?(dt: number): S | void; exit?(): void }>) {
    const table = (isObj(states) ? states : {}) as Record<string, { enter?(): void; update?(dt: number): string | void; exit?(): void }>;
    if (!isObj(states)) mod.warn('fsm-states', 'CV.ai.fsm(initial, states): states must be an object { idle: { enter, update, exit }, … }');
    let cur: string = initial;
    let entered = false;
    if (!(initial in table)) mod.warn('fsm-initial', `CV.ai.fsm: initial state '${String(initial)}' is not in states`);
    const run = (name: string, hook: 'enter' | 'exit') => {
      const st = table[name];
      const fn = st && st[hook];
      if (typeof fn === 'function') mod.call(`fsm ${name}.${hook}`, () => fn.call(st));
    };
    const machine = {
      get state(): S {
        return cur as S;
      },
      go(s: S): void {
        if (!(s in table)) {
          mod.warn('fsm-go:' + String(s), `CV.ai.fsm: unknown state '${String(s)}'`);
          return;
        }
        if (entered) run(cur, 'exit');
        cur = s;
        entered = true;
        run(cur, 'enter');
      },
      update(dt: number): void {
        if (!entered) {
          entered = true;
          run(cur, 'enter');
        }
        const st = table[cur];
        const fn = st && st.update;
        if (typeof fn !== 'function') return;
        const next = mod.call(`fsm ${cur}.update`, () => fn.call(st, num(dt, 0)));
        if (typeof next === 'string' && next !== cur) machine.go(next as S);
      },
    };
    return machine;
  }

  return { patrol, chase, flee, wander, walker, shooter, fsm };
}
