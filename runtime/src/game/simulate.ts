/**
 * k.services.simulateInput — deterministic "autopilot" used by headless checks so captured
 * frames show real gameplay: taps through the title, then plays according to the controllers in
 * use (runs and jumps over gaps/walls/enemies, flaps through pipe gaps, steers toward pickups,
 * fires), taps to retry after game over. Pieces without CV.game still get keys, taps and stick
 * motion. Everything derives from the clock and the (deterministic) game state.
 */
import type { ModuleCtx } from './context';
import type { InputSystem } from './input/input';
import type { EntityImpl } from './entity';
import type { GameImpl } from './game';
import { Rand } from './util/rng';

export class Autopilot {
  private readonly held = new Set<string>();
  private readonly want = new Set<string>();
  private rnd: Rand;
  private lastT = 0;
  private ptrUntil = -1;
  private ptrX = 960;
  private ptrY = 540;
  private jumpUntil = -1;
  private nextJump = 1.5;
  private stuckT = 0;
  private lastX = NaN;
  private reverseUntil = -1;
  private flapCool = 0;
  private angle = 0;
  private fireT = 0;
  private lastPhase = '';
  private retryAt = -1;
  private repath = 0;
  private route: { x: number; y: number }[] = [];
  private ri = 0;
  private goal: { x: number; y: number } | null = null;

  constructor(private readonly mod: ModuleCtx, private readonly input: InputSystem, private readonly game: () => GameImpl | null) {
    this.rnd = new Rand((mod.k.boot.seed ?? 1) + ':autopilot');
  }

  step(t: number, _frame: number): void {
    const dt = Math.max(0, Math.min(0.1, t - this.lastT));
    this.lastT = t;
    const want = this.want;
    want.clear();
    const input = this.input;
    input.sim.x = 0;
    input.sim.y = 0;
    const g = this.game();
    const size = this.mod.size();
    if (!g || g.isDisposed) {
      this.generic(t, dt, size);
    } else {
      if (g.phase !== this.lastPhase) {
        this.lastPhase = g.phase;
        this.retryAt = t + (g.phase === 'title' ? 0.3 : 1.7);
      }
      if (g.phase === 'title' || g.phase === 'over' || g.phase === 'won') {
        if (t >= this.retryAt) {
          this.tap(t, size.w / 2, size.h * 0.62);
          this.retryAt = t + 1.2;
        }
      } else if (g.paused) {
        this.tap(t, size.w / 2, size.h / 2);
      } else this.play(g, t, dt, size);
    }
    // apply keys
    for (const code of this.held) {
      if (!want.has(code)) {
        input.simKey(code, false);
        this.held.delete(code);
      }
    }
    for (const code of want) {
      if (!this.held.has(code)) {
        input.simKey(code, true);
        this.held.add(code);
      }
    }
    input.simPointer(this.ptrX, this.ptrY, t < this.ptrUntil);
  }

  private tap(t: number, x: number, y: number): void {
    if (t < this.ptrUntil + 0.05) return;
    this.ptrX = x;
    this.ptrY = y;
    this.ptrUntil = t + 0.08;
  }

  private generic(t: number, dt: number, size: { w: number; h: number }): void {
    const cyc = t % 4;
    if (cyc > 0.4 && cyc < 2.2) this.want.add('ArrowRight');
    else if (cyc > 2.6 && cyc < 3.6) this.want.add('ArrowLeft');
    if (t % 1.1 < 0.06 && t > 0.5) this.want.add('Space');
    if (t % 0.6 < 0.05 && t > 0.8) this.want.add('KeyX');
    this.ptrX = size.w * (0.5 + 0.3 * Math.sin(t * 0.9));
    this.ptrY = size.h * (0.5 + 0.25 * Math.sin(t * 1.3 + 1));
    if (t >= 0.3 && (t - 0.3) % 1.7 < dt + 1e-6) this.ptrUntil = t + 0.1;
    this.angle += (this.rnd.next() - 0.5) * dt * 4;
    this.input.sim.x = Math.cos(this.angle) * 0.7;
    this.input.sim.y = Math.sin(this.angle) * 0.7;
  }

  private play(g: GameImpl, t: number, dt: number, size: { w: number; h: number }): void {
    const kinds = g.kinds();
    const b = g.behaviours.find((x) => !x.dead && !x.e.destroyed && !x.kind.startsWith('ai:'));
    const p = (b?.e ?? (g.player as EntityImpl | undefined)) as EntityImpl | undefined;
    const fires = this.input.queried.has('fire') || kinds.has('ship');
    if (fires) {
      this.fireT -= dt;
      if (this.fireT <= 0) {
        this.fireT = kinds.has('ship') ? 0.28 : 0.45;
        this.want.add('KeyX');
      }
    }
    if (!p) {
      this.generic(t, dt, size);
      return;
    }
    if (kinds.has('platformer')) this.platformer(g, p, t, dt);
    else if (kinds.has('runner')) this.runner(g, p, t);
    else if (kinds.has('flappy')) this.flappy(g, p, dt, size);
    else if (kinds.has('ship')) this.ship(g, p, dt);
    else if (kinds.has('topdown') || kinds.has('car')) this.topdown(g, p, dt);
    else this.generic(t, dt, size);
  }

  /** Is there something to stand on at world point (x, y)? (tiles or static solid entities) */
  private groundAt(g: GameImpl, x: number, y: number, self: EntityImpl): boolean {
    const map = g.tilemap;
    if (map && map.solidAt(x, y)) return true;
    for (const e of g.entities as EntityImpl[]) {
      if (e === self || e.destroyed || !e.static || e.sensor || !e.solid) continue;
      const hw = e.shape === 'circle' ? e.r : e.w / 2, hh = e.shape === 'circle' ? e.r : e.h / 2;
      if (x >= e.x - hw && x <= e.x + hw && y >= e.y - hh && y <= e.y + hh) return true;
    }
    return false;
  }

  private unit(g: GameImpl): number {
    return g.tilemap?.tileSize ?? 64;
  }

  private platformer(g: GameImpl, p: EntityImpl, t: number, dt: number): void {
    const u = this.unit(g);
    // stuck detection → jump, then briefly turn around
    if (Number.isFinite(this.lastX) && Math.abs(p.x - this.lastX) < 40 * dt) this.stuckT += dt;
    else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    this.lastX = p.x;
    if (this.stuckT > 2.6 && t > this.reverseUntil) {
      this.reverseUntil = t + 0.9;
      this.stuckT = 0;
    }
    const dir = t < this.reverseUntil ? -1 : 1;
    this.want.add(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
    const map = g.tilemap;
    const hw = p.w / 2, hh = p.h / 2;
    let jump = false;
    if (p.onGround) {
      if (dir > 0 ? p.touching.right : p.touching.left) jump = true;
      const fx = p.x + dir * (hw + u * 0.8);
      if (!this.groundAt(g, fx, p.y + hh + u * 0.5, p) && !this.groundAt(g, fx, p.y + hh + u * 1.5, p)) jump = true;
      if (map && map.solidAt(p.x + dir * (hw + u * 0.5), p.y + hh - u * 0.5)) jump = true;
      for (const e of g.entities as EntityImpl[]) {
        if (e === p || e.destroyed) continue;
        const tag = e.tag.toLowerCase();
        if (!tag.includes('enemy') && !tag.includes('spike') && !tag.includes('hazard')) continue;
        const dx = (e.x - p.x) * dir;
        if (dx > 0 && dx < u * 3 && Math.abs(e.y - p.y) < u * 1.6) jump = true;
      }
      if (this.stuckT > 0.6) jump = true;
      if (t > this.nextJump) {
        jump = true;
        this.nextJump = t + 1.4 + this.rnd.next() * 1.6;
      }
    }
    if (jump && t > this.jumpUntil + 0.12) this.jumpUntil = t + 0.32;
    if (t < this.jumpUntil) this.want.add('Space');
  }

  private runner(g: GameImpl, p: EntityImpl, t: number): void {
    const u = this.unit(g);
    const reach = Math.max(u * 2, Math.abs(p.vx) * 0.32);
    let jump = false, slide = false;
    for (const e of g.entities as EntityImpl[]) {
      if (e === p || e.destroyed) continue;
      const tag = e.tag.toLowerCase();
      if (tag.includes('coin') || tag.includes('gem') || tag.includes('star') || tag.includes('ground') || tag.includes('floor')) continue;
      const dx = e.x - e.w / 2 - (p.x + p.w / 2);
      if (dx < -4 || dx > reach) continue;
      const top = e.y - e.h / 2, bottom = e.y + e.h / 2;
      if (bottom < p.y - p.h * 0.1 && top < p.y - p.h / 2) slide = true;
      else if (top < p.y + p.h / 2 - 2) jump = true;
    }
    const ahead = p.x + p.w / 2 + Math.max(u * 0.6, Math.abs(p.vx) * 0.12);
    if (p.onGround && !this.groundAt(g, ahead, p.y + p.h / 2 + 12, p)) jump = true;
    if (jump && p.onGround && t > this.jumpUntil + 0.1) this.jumpUntil = t + 0.3;
    if (t < this.jumpUntil) this.want.add('Space');
    if (slide && p.onGround) this.want.add('ArrowDown');
  }

  private flappy(g: GameImpl, p: EntityImpl, dt: number, size: { w: number; h: number }): void {
    this.flapCool -= dt;
    // next column of obstacles ahead → aim at the centre of its largest gap
    let nx = Infinity;
    const list = g.entities as EntityImpl[];
    for (const e of list) {
      if (e === p || e.destroyed || e.sensor) continue;
      const right = e.x + (e.shape === 'circle' ? e.r : e.w / 2);
      if (right > p.x - p.w / 2 && e.x < nx && e.h > p.h) nx = e.x;
    }
    let target = g.bounds.y + g.bounds.h / 2;
    if (nx !== Infinity) {
      const spans: [number, number][] = [];
      for (const e of list) {
        if (e === p || e.destroyed || e.sensor || Math.abs(e.x - nx) > 8) continue;
        spans.push([e.y - e.h / 2, e.y + e.h / 2]);
      }
      spans.sort((a, b) => a[0] - b[0]);
      let best = -1, prev = g.bounds.y;
      for (const [a, bb] of spans) {
        if (a - prev > best) {
          best = a - prev;
          target = (a + prev) / 2;
        }
        prev = Math.max(prev, bb);
      }
      const end = g.bounds.y + Math.min(g.bounds.h, size.h);
      if (end - prev > best) target = (end + prev) / 2;
    }
    if (p.y > target + p.h * 0.25 && p.vy > -150 && this.flapCool <= 0) {
      this.want.add('Space');
      this.flapCool = 0.16;
    }
  }

  private topdown(g: GameImpl, p: EntityImpl, dt: number): void {
    this.angle += (this.rnd.next() - 0.5) * dt * 5;
    if (p.touching.left || p.touching.right) this.angle = Math.PI - this.angle + (this.rnd.next() - 0.5);
    if (p.touching.top || p.touching.bottom) this.angle = -this.angle + (this.rnd.next() - 0.5);
    let ax = Math.cos(this.angle), ay = Math.sin(this.angle);
    // head for the nearest pickup (or the exit / a far floor cell), around walls via A*
    const map = g.tilemap;
    this.repath -= dt;
    if (this.repath <= 0) {
      this.repath = 0.6;
      let best: { x: number; y: number } | null = null, bd = Infinity;
      for (const e of g.entities as EntityImpl[]) {
        const tag = e.tag.toLowerCase();
        if (e === p || e.destroyed || !(tag.includes('coin') || tag.includes('gem') || tag.includes('key') || tag.includes('star') || tag.includes('pickup') || tag.includes('exit') || tag.includes('goal'))) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y) * (tag.includes('exit') || tag.includes('goal') ? 3 : 1);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (!best && map) {
        const cell = { col: this.rnd.int(0, map.cols - 1), row: this.rnd.int(0, map.rows - 1) };
        if (!map.isSolid(cell.col, cell.row)) best = map.toWorld(cell.col, cell.row);
      }
      this.goal = best ? { x: best.x, y: best.y } : null;
      this.route = map && this.goal ? map.path(p, this.goal) : [];
      this.ri = 0;
    }
    let tx: number | null = null, ty = 0;
    if (this.route.length) {
      const u = map ? map.tileSize : 64;
      while (this.ri < this.route.length - 1 && Math.hypot(this.route[this.ri]!.x - p.x, this.route[this.ri]!.y - p.y) < u * 0.45) this.ri++;
      const wp = this.route[this.ri]!;
      tx = wp.x;
      ty = wp.y;
    } else if (this.goal) {
      tx = this.goal.x;
      ty = this.goal.y;
    }
    if (tx !== null) {
      const d = Math.hypot(tx - p.x, ty - p.y) || 1;
      ax = ax * 0.15 + ((tx - p.x) / d) * 0.85;
      ay = ay * 0.15 + ((ty - p.y) / d) * 0.85;
    }
    const m = Math.hypot(ax, ay) || 1;
    this.input.sim.x = (ax / m) * 0.95;
    this.input.sim.y = (ay / m) * 0.95;
  }

  private ship(g: GameImpl, p: EntityImpl, dt: number): void {
    let best: EntityImpl | null = null, bd = Infinity;
    for (const e of g.entities as EntityImpl[]) {
      if (e === p || e.destroyed || e.phys.bullet || e.tag.toLowerCase().includes('bullet')) continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    this.angle += (this.rnd.next() - 0.5) * dt * 3;
    let ax = Math.cos(this.angle), ay = Math.sin(this.angle);
    const fleeing = !!best && bd < Math.max(best.w, best.h) * 0.9 + 160;
    if (best) {
      const dx = (best.x - p.x) / bd, dy = (best.y - p.y) / bd;
      ax = fleeing ? -dx : dx;
      ay = fleeing ? -dy : dy;
    }
    const m = fleeing ? 0.9 : 0.55;
    this.input.sim.x = ax * m;
    this.input.sim.y = ay * m;
  }
}
