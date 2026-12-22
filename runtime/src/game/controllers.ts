/**
 * CV.controllers — input-driven movement attached to an entity. Each controller is a behaviour
 * stepped by the game's fixed step (before game.onUpdate callbacks), reading CV.input actions:
 * left/right/up/down (keys, WASD, d-pad, joystick, gamepad), jump, fire.
 * Defaults scale with the tilemap's tile size so generated levels are always beatable.
 */
import type { ControllersApi, Entity, Off, PlatformerOptions } from '../api';
import type { ModuleCtx } from './context';
import type { InputSystem } from './input/input';
import { EntityImpl } from './entity';
import { GameImpl, type Behaviour } from './game';
import { approach, describe, isObj, num } from './util/guard';

type Opts = Record<string, unknown>;

function hostOf(mod: ModuleCtx, e: unknown, name: string): GameImpl | null {
  if (!(e instanceof EntityImpl)) {
    mod.warn('ctl-entity:' + name, `CV.controllers.${name}(entity): pass an entity made with game.add(...) (got ${describe(e)})`);
    return null;
  }
  if (!(e.host instanceof GameImpl) || e.host.isDisposed) {
    mod.warn('ctl-game:' + name, `CV.controllers.${name}(): the entity belongs to a game that was replaced`);
    return null;
  }
  if (e.destroyed) mod.warn('ctl-dead:' + name, `CV.controllers.${name}(): the entity is already destroyed`);
  return e.host;
}

function opt(o: Opts, key: string, def: number, min: number, max: number, mod: ModuleCtx, ctl: string): number {
  const v = o[key];
  if (v === undefined) return def;
  const n = num(v, NaN);
  if (!Number.isFinite(n)) {
    mod.warn(`ctl-opt:${ctl}.${key}`, `CV.controllers.${ctl}: option ${key} must be a number (got ${describe(v)}) — using ${Math.round(def)}`);
    return def;
  }
  return Math.max(min, Math.min(max, n));
}

/** Tile-relative unit (64 when there is no tilemap). */
function unit(game: GameImpl): number {
  return game.tilemap?.tileSize ?? 64;
}

export function createControllersApi(mod: ModuleCtx, input: InputSystem): ControllersApi {
  const noop: Off = () => {};

  // ───────────────────────────── platformer ─────────────────────────────
  function platformer(eIn: Entity, optsIn?: PlatformerOptions): Off {
    const game = hostOf(mod, eIn, 'platformer');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'platformer';
    const coyote = opt(o, 'coyote', 0.1, 0, 1, mod, C);
    const bufferT = opt(o, 'buffer', 0.12, 0, 1, mod, C);
    const doubleJump = o.doubleJump === true;
    const wallJump = o.wallJump === true;
    const variable = o.variableJump !== false;
    const squashOn = o.squash !== false;
    const airControl = opt(o, 'airControl', 0.65, 0, 1, mod, C);
    let coyoteT = 0, bufT = 0, jumps = 0, wallLock = 0, wasGround = false, dustT = 0, cut = false;
    const b: Behaviour = {
      e, kind: 'platformer', dead: false,
      reset() {
        coyoteT = bufT = 0;
        jumps = 0;
        wallLock = 0;
        wasGround = false;
        cut = false;
      },
      step(dt) {
        const u = unit(game);
        const g = Math.max(1, game.gravity);
        const speed = opt(o, 'speed', 8.2 * u, 0, 100000, mod, C);
        const accel = opt(o, 'accel', speed * 9, 0, 1e7, mod, C);
        const jumpV = opt(o, 'jump', Math.sqrt(2 * g * 3.8 * u), 0, 100000, mod, C);
        if (e.phys.maxFall === Infinity) e.phys.maxFall = Math.max(900, jumpV * 1.35);
        const ground = e.onGround;
        const ax = input.axisRaw('x');
        // horizontal
        const target = ax * speed;
        let rate = Math.abs(ax) > 0.05 ? (Math.sign(target) !== Math.sign(e.vx) && e.vx !== 0 ? accel * 1.7 : accel) : accel * 1.25;
        if (!ground) rate *= airControl;
        if (wallLock > 0) {
          wallLock -= dt;
          rate *= 0.25;
        }
        e.vx = approach(e.vx, target, rate * dt);
        if (Math.abs(ax) > 0.1) e.facing = ax > 0 ? 1 : -1;
        // timers
        if (ground) {
          coyoteT = coyote;
          jumps = 0;
          cut = false;
        } else coyoteT -= dt;
        if (input.actionPressedRaw('jump')) bufT = bufferT;
        else bufT -= dt;
        // drop through one-way platforms
        if (ground && input.actionPressedRaw('down')) e.phys.dropUntil = game.time + 0.25;
        // jumps
        const touchL = e.touching.left, touchR = e.touching.right;
        if (bufT > 0) {
          if (coyoteT > 0) {
            e.vy = -jumpV;
            jumps = 1;
            coyoteT = 0;
            bufT = 0;
            cut = false;
            if (squashOn) e.squash(-0.22, 0.28);
            game.effects.burst(e.x, e.y + e.h / 2, { kind: 'dust', count: 6, color: '#ffffff', size: Math.max(4, u * 0.1) });
            if (game.sfxOn) mod.sfx('jump', { volume: 0.35 });
          } else if (wallJump && !ground && (touchL || touchR)) {
            const dir = touchL ? 1 : -1;
            e.vy = -jumpV * 0.92;
            e.vx = dir * speed * 1.05;
            e.facing = dir;
            wallLock = 0.16;
            bufT = 0;
            jumps = 1;
            cut = false;
            if (squashOn) e.squash(-0.18, 0.22);
            game.effects.burst(e.x - dir * e.w / 2, e.y, { kind: 'dust', count: 6, color: '#ffffff' });
            if (game.sfxOn) mod.sfx('jump', { volume: 0.35, pitch: 1.1 });
          } else if (doubleJump && jumps < 2) {
            e.vy = -jumpV * 0.9;
            jumps = 2;
            bufT = 0;
            cut = false;
            if (squashOn) e.squash(-0.2, 0.26);
            game.effects.burst(e.x, e.y + e.h / 2, { kind: 'ring', color: '#ffffff', size: e.w * 0.4 });
            if (game.sfxOn) mod.sfx('jump', { volume: 0.35, pitch: 1.25 });
          }
        }
        // variable jump height: releasing early cuts the rise
        if (variable && !cut && e.vy < 0 && !input.actionHeld('jump') && !ground) {
          if (e.vy < -jumpV * 0.42) e.vy = -jumpV * 0.42;
          cut = true;
        }
        // snappier fall
        if (e.vy > 0 && !ground) e.vy += g * 0.3 * dt;
        // wall slide
        if (wallJump && !ground && e.vy > 0 && ((touchL && ax < -0.3) || (touchR && ax > 0.3))) {
          e.vy = Math.min(e.vy, 5 * u);
          dustT -= dt;
          if (dustT <= 0) {
            dustT = 0.08;
            game.effects.burst(e.x + (touchL ? -e.w / 2 : e.w / 2), e.y + e.h * 0.3, { kind: 'dust', count: 1, color: '#ffffff' });
          }
        }
        // landing & running feedback
        if (ground && !wasGround) {
          const impact = Math.min(1, Math.max(0.25, e.phys.impactVy / (jumpV * 1.2)));
          if (squashOn) e.squash(0.3 * impact, -0.26 * impact);
          if (impact > 0.4) {
            game.effects.burst(e.x, e.y + e.h / 2, { kind: 'dust', count: Math.round(4 + impact * 6), color: '#ffffff', size: Math.max(4, u * 0.1) });
            if (game.sfxOn) mod.sfx('land', { volume: 0.2 * impact });
          }
        }
        if (ground && Math.abs(e.vx) > speed * 0.55) {
          dustT -= dt;
          if (dustT <= 0) {
            dustT = 0.14;
            game.effects.burst(e.x - e.facing * e.w * 0.35, e.y + e.h / 2, { kind: 'dust', count: 1, color: '#ffffff', size: Math.max(3, u * 0.07) });
          }
        }
        wasGround = ground;
      },
    };
    return game.addBehaviour(b);
  }

  // ───────────────────────────── top-down ─────────────────────────────
  function topdown(eIn: Entity, optsIn?: { speed?: number; accel?: number; friction?: number; faceMovement?: boolean }): Off {
    const game = hostOf(mod, eIn, 'topdown');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'topdown';
    const face = o.faceMovement === true;
    const b: Behaviour = {
      e, kind: 'topdown', dead: false,
      step(dt) {
        const speed = opt(o, 'speed', 6.6 * unit(game), 0, 100000, mod, C);
        const accel = opt(o, 'accel', speed * 9, 0, 1e7, mod, C);
        const fric = opt(o, 'friction', speed * 11, 0, 1e7, mod, C);
        let ax = input.axisRaw('x'), ay = input.axisRaw('y');
        const len = Math.hypot(ax, ay);
        if (len > 1) {
          ax /= len;
          ay /= len;
        }
        const tx = ax * speed, ty = ay * speed;
        const dx = tx - e.vx, dy = ty - e.vy;
        const d = Math.hypot(dx, dy);
        const rate = (len > 0.05 ? accel : fric) * dt;
        if (d <= rate) {
          e.vx = tx;
          e.vy = ty;
        } else {
          e.vx += (dx / d) * rate;
          e.vy += (dy / d) * rate;
        }
        if (Math.abs(ax) > 0.1) e.facing = ax > 0 ? 1 : -1;
        if (face && Math.hypot(e.vx, e.vy) > speed * 0.15) {
          const want = Math.atan2(e.vy, e.vx);
          let diff = want - e.rotation;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          e.rotation += diff * Math.min(1, dt * 14);
        }
      },
    };
    return game.addBehaviour(b);
  }

  // ───────────────────────────── runner ─────────────────────────────
  function runner(eIn: Entity, optsIn?: { speed?: number; jump?: number; accelerate?: number }): Off {
    const game = hostOf(mod, eIn, 'runner');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'runner';
    const doubleJump = o.doubleJump === true;
    let cur = NaN, coyoteT = 0, bufT = 0, jumps = 0, slideT = 0, baseH = e.h, wasGround = false, dustT = 0, cut = false;
    const b: Behaviour = {
      e, kind: 'runner', dead: false,
      reset() {
        cur = NaN;
        coyoteT = bufT = slideT = 0;
        jumps = 0;
        baseH = e.h;
        wasGround = false;
      },
      step(dt) {
        const u = unit(game);
        const g = Math.max(1, game.gravity);
        const speed = opt(o, 'speed', 9.5 * u, 0, 100000, mod, C);
        const jumpV = opt(o, 'jump', Math.sqrt(2 * g * 3.4 * u), 0, 100000, mod, C);
        const acc = opt(o, 'accelerate', 0.12 * u, -10000, 10000, mod, C);
        if (!Number.isFinite(cur)) cur = speed;
        cur = Math.min(speed * 2.2, Math.max(speed * 0.3, cur + acc * dt));
        e.vx = cur;
        e.facing = 1;
        if (e.phys.maxFall === Infinity) e.phys.maxFall = jumpV * 1.4;
        const ground = e.onGround;
        if (ground) {
          coyoteT = 0.1;
          jumps = 0;
          cut = false;
        } else coyoteT -= dt;
        const swipe = input.swipeRaw();
        if (input.actionPressedRaw('jump') || input.tapRaw || swipe === 'up') bufT = 0.12;
        else bufT -= dt;
        if (bufT > 0 && (coyoteT > 0 || (doubleJump && jumps < 2))) {
          e.vy = -jumpV * (coyoteT > 0 ? 1 : 0.88);
          jumps = coyoteT > 0 ? 1 : 2;
          coyoteT = 0;
          bufT = 0;
          cut = false;
          if (slideT > 0) slideT = 0.0001;
          e.squash(-0.2, 0.26);
          game.effects.burst(e.x, e.y + e.h / 2, { kind: 'dust', count: 5, color: '#ffffff' });
          if (game.sfxOn) mod.sfx('jump', { volume: 0.35 });
        }
        // variable jump: release early (keyboard/pad) → lower hop
        if (!cut && e.vy < 0 && !ground && !input.actionHeld('jump') && !input.pointerDown) {
          if (e.vy < -jumpV * 0.5) e.vy = -jumpV * 0.5;
          cut = true;
        }
        if (e.vy > 0 && !ground) e.vy += g * 0.25 * dt;
        // slide (down / swipe down): crouch the body for a moment
        if ((input.actionPressedRaw('down') || swipe === 'down') && slideT <= 0) {
          slideT = 0.65;
          if (!ground) e.vy = Math.max(e.vy, jumpV * 0.9);
          baseH = e.h;
          const nh = baseH * 0.55;
          e.y += (baseH - nh) / 2;
          e.h = nh;
          if (game.sfxOn) mod.sfx('swoosh', { volume: 0.3 });
        }
        if (slideT > 0) {
          slideT -= dt;
          if (ground) {
            dustT -= dt;
            if (dustT <= 0) {
              dustT = 0.05;
              game.effects.burst(e.x - e.w * 0.4, e.y + e.h / 2, { kind: 'dust', count: 1, color: '#ffffff' });
            }
          }
          if (slideT <= 0) {
            const map = game.tilemap;
            const top = e.y + e.h / 2 - baseH;
            const blocked = map ? map.solidAt(e.x - e.w * 0.4, top + 1) || map.solidAt(e.x + e.w * 0.4, top + 1) : false;
            if (blocked) slideT = 0.05;
            else {
              e.y -= (baseH - e.h) / 2;
              e.h = baseH;
            }
          }
        }
        if (ground && !wasGround) {
          e.squash(0.22, -0.2);
          game.effects.burst(e.x, e.y + e.h / 2, { kind: 'dust', count: 4, color: '#ffffff' });
        }
        wasGround = ground;
      },
    };
    attachSideScrollCamera(game, e, 0.22);
    return game.addBehaviour(b);
  }

  // ───────────────────────────── flap ─────────────────────────────
  function flap(eIn: Entity, optsIn?: { flap?: number; maxFall?: number }): Off {
    const game = hostOf(mod, eIn, 'flap');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'flap';
    const b: Behaviour = {
      e, kind: 'flap', dead: false,
      step(dt) {
        const lift = opt(o, 'flap', 820, 0, 100000, mod, C);
        const maxFall = opt(o, 'maxFall', 1000, 0, 100000, mod, C);
        const speed = opt(o, 'speed', 0, -100000, 100000, mod, C);
        e.phys.maxFall = maxFall;
        if (speed) {
          e.vx = speed;
          e.facing = speed > 0 ? 1 : -1;
        }
        if (input.actionPressedRaw('jump') || input.tapRaw || input.actionPressedRaw('up')) {
          e.vy = -lift;
          e.squash(-0.18, 0.22);
          game.effects.burst(e.x - e.w * 0.3, e.y + e.h * 0.2, { kind: 'dust', count: 3, color: '#ffffff', angle: 160, spread: 50 });
          if (game.sfxOn) mod.sfx('swish', { volume: 0.3 });
        }
        const want = Math.max(-0.45, Math.min(1.1, e.vy / 900));
        e.rotation += (want - e.rotation) * Math.min(1, dt * 10);
      },
    };
    if (num(o.speed, 0) > 0) attachSideScrollCamera(game, e, 0.3);
    return game.addBehaviour(b);
  }

  // ───────────────────────────── car ─────────────────────────────
  function car(eIn: Entity, optsIn?: { accel?: number; maxSpeed?: number; turn?: number; drift?: number }): Off {
    const game = hostOf(mod, eIn, 'car');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'car';
    let skidT = 0;
    const b: Behaviour = {
      e, kind: 'car', dead: false,
      step(dt) {
        const u = unit(game);
        const accel = opt(o, 'accel', 14 * u, 0, 1e6, mod, C);
        const maxSpeed = opt(o, 'maxSpeed', 14 * u, 0, 1e6, mod, C);
        const turn = opt(o, 'turn', 3.2, 0, 50, mod, C);
        const drift = opt(o, 'drift', 0.35, 0, 1, mod, C);
        let h = e.rotation;
        const fx = Math.cos(h), fy = Math.sin(h);
        let vf = e.vx * fx + e.vy * fy;
        let vl = -e.vx * fy + e.vy * fx;
        let throttle = (input.actionHeld('up') ? 1 : 0) - (input.actionHeld('down') ? 1 : 0);
        let steer = (input.actionHeld('right') ? 1 : 0) - (input.actionHeld('left') ? 1 : 0);
        // analog stick: drive toward where the stick points
        const sx = input.analog('x'), sy = input.analog('y');
        const mag = Math.hypot(sx, sy);
        if (mag > 0.25 && throttle === 0 && steer === 0) {
          const want = Math.atan2(sy, sx);
          const diff = Math.atan2(Math.sin(want - h), Math.cos(want - h));
          steer = Math.max(-1, Math.min(1, diff * 2.2));
          throttle = Math.abs(diff) > 2.4 ? -0.6 : Math.min(1, mag * 1.2);
        }
        if (throttle > 0) vf += throttle * accel * dt;
        else if (throttle < 0) vf += throttle * accel * (vf > 0 ? 1.8 : 0.7) * dt;
        else vf *= Math.exp(-1.2 * dt);
        vf = Math.max(-maxSpeed * 0.4, Math.min(maxSpeed, vf));
        const grip = 1.5 + (1 - drift) * 16;
        vl *= Math.exp(-grip * dt);
        const steerScale = Math.min(1, Math.abs(vf) / (3 * u)) * Math.sign(vf || 1);
        h += steer * turn * dt * steerScale;
        e.rotation = h;
        const nx = Math.cos(h), ny = Math.sin(h);
        e.vx = nx * vf - ny * vl;
        e.vy = ny * vf + nx * vl;
        e.thrusting = throttle > 0.1;
        if (Math.abs(vl) > 3.4 * u || (throttle < 0 && vf > 4 * u)) {
          skidT -= dt;
          if (skidT <= 0) {
            skidT = 0.03;
            const bx = e.x - nx * e.w * 0.35, by = e.y - ny * e.w * 0.35;
            const px = -ny * e.h * 0.35, py = nx * e.h * 0.35;
            game.effects.burst(bx + px, by + py, { kind: 'skid', count: 1, size: Math.max(3, e.h * 0.12) });
            game.effects.burst(bx - px, by - py, { kind: 'skid', count: 1, size: Math.max(3, e.h * 0.12) });
          }
        }
      },
    };
    return game.addBehaviour(b);
  }

  // ───────────────────────────── ship ─────────────────────────────
  function ship(eIn: Entity, optsIn?: { thrust?: number; turn?: number; drag?: number }): Off {
    const game = hostOf(mod, eIn, 'ship');
    if (!game) return noop;
    const e = eIn as EntityImpl;
    const o = (isObj(optsIn) ? optsIn : {}) as Opts;
    const C = 'ship';
    if (o.wrap !== false && e.phys.out === 'auto') e.phys.out = 'wrap';
    let flameT = 0;
    const b: Behaviour = {
      e, kind: 'ship', dead: false,
      step(dt) {
        const thrust = opt(o, 'thrust', 1100, 0, 1e6, mod, C);
        const turn = opt(o, 'turn', 4.2, 0, 50, mod, C);
        const drag = opt(o, 'drag', 0.6, 0, 20, mod, C);
        const maxSpeed = opt(o, 'maxSpeed', 1000, 0, 1e6, mod, C);
        let steer = (input.actionHeld('right') ? 1 : 0) - (input.actionHeld('left') ? 1 : 0);
        let throttle = input.actionHeld('up') ? 1 : 0;
        const sx = input.analog('x'), sy = input.analog('y');
        const mag = Math.hypot(sx, sy);
        if (mag > 0.25 && steer === 0 && throttle === 0) {
          const want = Math.atan2(sy, sx);
          const diff = Math.atan2(Math.sin(want - e.rotation), Math.cos(want - e.rotation));
          steer = Math.max(-1, Math.min(1, diff * 3));
          throttle = Math.abs(diff) < 1.1 ? Math.min(1, mag * 1.15) : 0;
        }
        e.rotation += steer * turn * dt;
        const fx = Math.cos(e.rotation), fy = Math.sin(e.rotation);
        if (throttle > 0) {
          e.vx += fx * thrust * throttle * dt;
          e.vy += fy * thrust * throttle * dt;
          flameT -= dt;
          if (flameT <= 0) {
            flameT = 0.035;
            const r = Math.max(e.w, e.h) * 0.5;
            game.effects.burst(e.x - fx * r, e.y - fy * r, { kind: 'spark', count: 1, color: ['#ffd166', '#ff7b00'], angle: (e.rotation * 180) / Math.PI + 180, spread: 25, speed: 260, life: 0.3 });
          }
        }
        const k = Math.exp(-drag * dt);
        e.vx *= k;
        e.vy *= k;
        const sp = Math.hypot(e.vx, e.vy);
        if (sp > maxSpeed) {
          e.vx *= maxSpeed / sp;
          e.vy *= maxSpeed / sp;
        }
        e.thrusting = throttle > 0.1;
      },
    };
    return game.addBehaviour(b);
  }

  const api: ControllersApi = { platformer, topdown, runner, flap, car, ship };
  // 'flappy' is what people call this kind of game, so it works as a name too.
  return Object.assign(api, { flappy: flap });
}

/**
 * Runner-style camera: follow the entity horizontally only, with it placed left of center,
 * and make the world endless to the right unless the project set bounds or a tilemap.
 */
function attachSideScrollCamera(game: GameImpl, e: EntityImpl, lead: number): void {
  game.sideScroll(e, lead);
}
