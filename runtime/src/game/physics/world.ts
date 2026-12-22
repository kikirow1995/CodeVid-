/**
 * Fixed-step physics for game entities.
 *
 *  • Rect bodies: exact swept collision per axis against tiles and solid rect entities
 *    (no tunnelling at any speed).
 *  • Circles: AABB sweep against tiles; circle-rect / circle-circle against entities with
 *    sub-stepping and minimum-translation push-out (dynamic pairs exchange momentum).
 *  • One-way tiles block only bodies that were fully above them.
 *  • Contacts are tracked between steps so 'collide'/'overlap' fire once when they BEGIN.
 * Allocation-free in the steady state (reused sets/arrays; events only on contact begin).
 */

export type Side = 'left' | 'right' | 'top' | 'bottom';
export type OutMode = 'auto' | 'clamp' | 'destroy' | 'wrap' | 'none';

export interface TileGrid {
  readonly tileSize: number;
  readonly cols: number;
  readonly rows: number;
  /** 0 = empty, 1 = solid, 2 = one-way platform (solid from above only). */
  collisionAt(col: number, row: number): number;
  valueAt(col: number, row: number): number;
}

export interface TileHit {
  col: number;
  row: number;
  value: number;
}

export interface Body {
  readonly id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  shape: 'rect' | 'circle';
  vx: number;
  vy: number;
  solid: boolean;
  static: boolean;
  sensor: boolean;
  gravityScale: number;
  friction: number;
  bounce: number;
  readonly destroyed: boolean;
  readonly phys: PhysState;
}

const SIDE_BIT: Record<Side, number> = { left: 1, right: 2, top: 4, bottom: 8 };
const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];

export class PhysState {
  readonly touching = { left: false, right: false, top: false, bottom: false };
  onGround = false;
  /** Body this one stands on (moving platforms carry their riders). */
  ground: Body | null = null;
  /** One-way platforms are ignored until this game time (drop-through). */
  dropUntil = -1;
  /** Position at step start (for overlap side detection). */
  px = 0;
  py = 0;
  /** Position at the end of the previous step (displacement of kinematic bodies). */
  lastX = NaN;
  lastY = NaN;
  dispX = 0;
  dispY = 0;
  /** Bullet convention: collides with tiles/static solids even as a sensor, dies on hit. */
  bullet = false;
  out: OutMode = 'auto';
  /** Terminal velocity (units/s) applied after gravity; Infinity = none. */
  maxFall = Infinity;
  /** Ignore physics entirely (still drawn; e.g. while a death animation plays). */
  frozen = false;
  contacts = new Set<number>();
  nextContacts = new Set<number>();
  blocks = new Set<number>();
  nextBlocks = new Set<number>();
  tileBits = 0;
  tileBitsPrev = 0;
  readonly tileHits: Record<Side, TileHit> = {
    left: { col: 0, row: 0, value: 0 },
    right: { col: 0, row: 0, value: 0 },
    top: { col: 0, row: 0, value: 0 },
    bottom: { col: 0, row: 0, value: 0 },
  };
  /** Velocity just before the last vertical block (landing impact strength). */
  impactVy = 0;
  qstamp = 0;

  /** Forget contacts and motion history (entity revived on restart). */
  reset(): void {
    const t = this.touching;
    t.left = t.right = t.top = t.bottom = false;
    this.onGround = false;
    this.ground = null;
    this.dropUntil = -1;
    this.lastX = this.lastY = NaN;
    this.dispX = this.dispY = 0;
    this.frozen = false;
    this.contacts.clear();
    this.nextContacts.clear();
    this.blocks.clear();
    this.nextBlocks.clear();
    this.tileBits = this.tileBitsPrev = 0;
    this.impactVy = 0;
  }
}

export interface PhysEvent {
  type: 'collide' | 'overlap';
  a: Body;
  b: Body | null;
  info: { side: Side; tile?: number; col?: number; row?: number };
}

export interface StepEnv {
  dt: number;
  time: number;
  gravity: number;
  tiles: TileGrid | null;
  bounds: { x: number; y: number; w: number; h: number } | null;
  emit(ev: PhysEvent): void;
  kill(b: Body, reason: 'fell' | 'bounds' | 'hit'): void;
}

const EPS = 1e-6;
const INSET = 0.01;

const hw = (b: Body) => (b.shape === 'circle' ? b.r : b.w * 0.5);
const hh = (b: Body) => (b.shape === 'circle' ? b.r : b.h * 0.5);

function collidesTiles(b: Body): boolean {
  return !b.sensor || b.phys.bullet;
}
function blocksEntity(o: Body, b: Body): boolean {
  if (o === b || o.destroyed || o.phys.frozen || o.sensor || !o.solid) return false;
  if (b.phys.bullet) return o.static;
  if (b.sensor || !b.solid) return false;
  return true;
}

/**
 * Query stamp shared by every hash: bodies carry ONE qstamp field, so two hashes with their own
 * counters could collide (a body visited by one hash at stamp N would be skipped by the other).
 */
let queryStamp = 1;

/** Uniform spatial hash with pooled buckets. */
class SpatialHash {
  private readonly cells = new Map<number, Body[]>();
  private readonly used: Body[][] = [];
  constructor(private readonly size = 192) {}
  private key(cx: number, cy: number): number {
    return ((cx + 32768) & 0xffff) * 65536 + ((cy + 32768) & 0xffff);
  }
  clear(): void {
    for (const a of this.used) a.length = 0;
    this.used.length = 0;
  }
  insert(b: Body, minX: number, minY: number, maxX: number, maxY: number): void {
    const s = this.size;
    const x0 = Math.floor(minX / s), x1 = Math.floor(maxX / s), y0 = Math.floor(minY / s), y1 = Math.floor(maxY / s);
    if (x1 - x0 > 64 || y1 - y0 > 64) return this.insertBig(b);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const k = this.key(cx, cy);
        let a = this.cells.get(k);
        if (!a) this.cells.set(k, (a = []));
        if (!a.length) this.used.push(a);
        a.push(b);
      }
    }
  }
  private readonly big: Body[] = [];
  private insertBig(b: Body): void {
    if (!this.big.length) this.used.push(this.big);
    this.big.push(b);
  }
  /**
   * Bodies whose cells overlap the box, each once, written into `out` (cleared first and
   * returned) — callers keep one scratch array per call site, so queries never allocate.
   */
  collect(minX: number, minY: number, maxX: number, maxY: number, out: Body[]): Body[] {
    out.length = 0;
    const st = (queryStamp = (queryStamp + 1) % 0x3fffffff || 1);
    const s = this.size;
    const x0 = Math.floor(minX / s), x1 = Math.floor(maxX / s), y0 = Math.floor(minY / s), y1 = Math.floor(maxY / s);
    const big = this.big;
    for (let i = 0; i < big.length; i++) {
      const o = big[i]!;
      if (o.phys.qstamp !== st) {
        o.phys.qstamp = st;
        out.push(o);
      }
    }
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return out;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const a = this.cells.get(this.key(cx, cy));
        if (!a) continue;
        for (let i = 0; i < a.length; i++) {
          const o = a[i]!;
          if (o.phys.qstamp === st) continue;
          o.phys.qstamp = st;
          out.push(o);
        }
      }
    }
    return out;
  }
}

/** Overlap test between two bodies (tol > 0 also counts near-touching). */
export function bodiesOverlap(a: Body, b: Body, tol = 0): boolean {
  if (a.shape === 'circle' && b.shape === 'circle') {
    const dx = a.x - b.x, dy = a.y - b.y, rr = a.r + b.r + tol;
    return dx * dx + dy * dy < rr * rr;
  }
  if (a.shape === 'circle' || b.shape === 'circle') {
    const c = a.shape === 'circle' ? a : b, r = a.shape === 'circle' ? b : a;
    const qx = Math.max(r.x - r.w / 2, Math.min(c.x, r.x + r.w / 2));
    const qy = Math.max(r.y - r.h / 2, Math.min(c.y, r.y + r.h / 2));
    const dx = c.x - qx, dy = c.y - qy, rr = c.r + tol;
    return dx * dx + dy * dy < rr * rr;
  }
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * tol && Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * tol;
}

export class PhysicsWorld {
  private readonly hash = new SpatialHash();
  private readonly solids = new SpatialHash();
  /** Scratch arrays for hash queries (one per call site: no allocation, no aliasing). */
  private readonly qDepen: Body[] = [];
  private readonly qMoveX: Body[] = [];
  private readonly qMoveY: Body[] = [];
  private readonly qRound: Body[] = [];
  private readonly qPairs: Body[] = [];
  private readonly byId = new Map<number, Body>();
  private hitBody: Body | null = null;
  private readonly hitTile: TileHit = { col: 0, row: 0, value: 0 };
  private hitIsTile = false;

  step(bodies: readonly Body[], env: StepEnv): void {
    const { dt } = env;
    const n = bodies.length;
    // 1. Kinematic bodies (static, or frozen) move by velocity without collision; record displacement.
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      if (b.destroyed) continue;
      const p = b.phys;
      p.px = b.x;
      p.py = b.y;
      if (b.static) {
        if (b.vx || b.vy) {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          this.kinematicBounds(b, env);
        }
        p.dispX = Number.isFinite(p.lastX) ? b.x - p.lastX : 0;
        p.dispY = Number.isFinite(p.lastY) ? b.y - p.lastY : 0;
      }
    }
    // 2. Broadphase of blockers (static + dynamic solids) at step start.
    this.solids.clear();
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      if (b.destroyed || b.phys.frozen || b.sensor || !b.solid) continue;
      const ex = Math.abs(b.vx * dt) + 2, ey = Math.abs(b.vy * dt) + 2;
      this.solids.insert(b, b.x - hw(b) - ex, b.y - hh(b) - ey, b.x + hw(b) + ex, b.y + hh(b) + ey);
    }
    // 3. Dynamic bodies.
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      if (b.destroyed || b.static || b.phys.frozen) continue;
      this.integrate(b, env);
      if (b.destroyed) continue;
      this.applyBounds(b, env);
    }
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      b.phys.lastX = b.x;
      b.phys.lastY = b.y;
    }
    // 4. Contacts (overlap begin) and block begin events.
    this.contacts(bodies, env);
  }

  private integrate(b: Body, env: StepEnv): void {
    const p = b.phys, dt = env.dt;
    if (!Number.isFinite(b.vx)) b.vx = 0;
    if (!Number.isFinite(b.vy)) b.vy = 0;
    // Ride moving platforms (both directions, so rising platforms lift their riders).
    const g = p.ground;
    if (g && !g.destroyed && g.static && (g.phys.dispX || g.phys.dispY)) {
      b.x += g.phys.dispX;
      b.y += g.phys.dispY;
    }
    this.depenetrate(b, env);
    if (env.gravity && b.gravityScale) b.vy += env.gravity * b.gravityScale * dt;
    if (b.vy > p.maxFall) b.vy = p.maxFall;
    if (b.friction > 0) {
      const k = Math.pow(Math.max(0, 1 - Math.min(1, b.friction)), dt * 60);
      if (env.gravity) {
        if (p.onGround) b.vx *= k;
      } else {
        b.vx *= k;
        b.vy *= k;
      }
    }
    const t = p.touching;
    t.left = t.right = t.top = t.bottom = false;
    p.onGround = false;
    p.ground = null;
    p.tileBits = 0;
    let dx = b.vx * dt, dy = b.vy * dt;
    const maxStep = Math.max(2, Math.min(hw(b), hh(b)) * 0.9);
    const steps = Math.min(16, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / maxStep)));
    // Rect-only movers sweep exactly; sub-stepping is only needed for circle resolution.
    const sub = b.shape === 'circle' ? steps : 1;
    dx /= sub;
    dy /= sub;
    for (let s = 0; s < sub && !b.destroyed; s++) {
      if (dx) this.moveX(b, dx, env);
      if (dy) this.moveY(b, dy, env);
      this.resolveRound(b, env);
      if (b.vx === 0) dx = 0;
      if (b.vy === 0) dy = 0;
    }
  }

  /**
   * Push a body out of static solids / solid tiles it overlaps (a platform moved into it, or it
   * was spawned inside a wall). Rect-rect and tiles only; circles resolve in resolveRound.
   */
  private depenetrate(b: Body, env: StepEnv): void {
    if (b.sensor || (!b.solid && !b.phys.bullet)) return;
    const halfW = hw(b), halfH = hh(b);
    if (b.shape === 'rect' && b.solid) {
      const found = this.solids.collect(b.x - halfW, b.y - halfH, b.x + halfW, b.y + halfH, this.qDepen);
      for (let i = 0; i < found.length; i++) {
        const o = found[i]!;
        if (!o.static || o.shape !== 'rect' || !blocksEntity(o, b)) continue;
        const ox = (o.w + b.w) / 2 - Math.abs(b.x - o.x), oy = (o.h + b.h) / 2 - Math.abs(b.y - o.y);
        if (ox <= INSET || oy <= INSET) continue;
        if (ox < oy) b.x += b.x < o.x ? -ox : ox;
        else b.y += b.y < o.y ? -oy : oy;
      }
      found.length = 0;
    }
    const tiles = env.tiles;
    if (!tiles || !collidesTiles(b)) return;
    const ts = tiles.tileSize;
    for (let iter = 0; iter < 3; iter++) {
      const l = b.x - halfW + INSET, r = b.x + halfW - INSET, t = b.y - halfH + INSET, bt = b.y + halfH - INSET;
      const c0 = Math.floor(l / ts), c1 = Math.floor(r / ts), r0 = Math.floor(t / ts), r1 = Math.floor(bt / ts);
      let hitC = -1, hitR = -1;
      scan: for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          if (tiles.collisionAt(cc, rr) === 1) { hitC = cc; hitR = rr; break scan; }
        }
      }
      if (hitC < 0) return;
      // Candidate pushes to each side of the offending tile; prefer up, then the shortest free one.
      const up = b.y + halfH - hitR * ts, down = (hitR + 1) * ts - (b.y - halfH);
      const left = b.x + halfW - hitC * ts, right = (hitC + 1) * ts - (b.x - halfW);
      const opts: [number, number, number][] = [[0, -up, up * 0.6], [-left, 0, left], [right, 0, right], [0, down, down * 1.5]];
      opts.sort((a, z) => a[2] - z[2]);
      const [mx, my] = opts[0]!;
      if (Math.abs(mx) + Math.abs(my) > ts * 2.5) return;
      b.x += mx;
      b.y += my;
    }
  }

  private recordTile(b: Body, side: Side, hit: TileHit): void {
    const p = b.phys;
    p.tileBits |= SIDE_BIT[side];
    const th = p.tileHits[side];
    th.col = hit.col;
    th.row = hit.row;
    th.value = hit.value;
  }

  private blocked(b: Body, side: Side, env: StepEnv): void {
    const p = b.phys;
    p.touching[side] = true;
    if (side === 'bottom') {
      p.onGround = true;
      if (this.hitBody && !this.hitIsTile) p.ground = this.hitBody;
    }
    if (this.hitIsTile) this.recordTile(b, side, this.hitTile);
    else if (this.hitBody) {
      p.nextBlocks.add(this.hitBody.id);
      this.hitBody.phys.nextBlocks.add(b.id);
    }
    if (p.bullet) env.kill(b, 'hit');
  }

  private moveX(b: Body, dx: number, env: StepEnv): void {
    const halfW = hw(b), halfH = hh(b);
    const left = b.x - halfW, right = b.x + halfW, top = b.y - halfH, bottom = b.y + halfH;
    let allowed = dx;
    this.hitBody = null;
    this.hitIsTile = false;
    const tiles = env.tiles;
    if (tiles && collidesTiles(b)) {
      const ts = tiles.tileSize;
      const r0 = Math.floor((top + INSET) / ts), r1 = Math.floor((bottom - INSET) / ts);
      if (dx > 0) {
        const c0 = Math.floor((right - EPS) / ts) + 1, c1 = Math.floor((right + dx - EPS) / ts);
        outer: for (let c = c0; c <= c1; c++) {
          for (let r = r0; r <= r1; r++) {
            if (tiles.collisionAt(c, r) === 1) {
              allowed = Math.max(0, c * ts - right);
              this.setTileHit(c, r, tiles);
              break outer;
            }
          }
        }
      } else {
        const c0 = Math.floor((left + EPS) / ts) - 1, c1 = Math.floor((left + dx) / ts);
        outer: for (let c = c0; c >= c1; c--) {
          for (let r = r0; r <= r1; r++) {
            if (tiles.collisionAt(c, r) === 1) {
              allowed = Math.min(0, (c + 1) * ts - left);
              this.setTileHit(c, r, tiles);
              break outer;
            }
          }
        }
      }
    }
    if (b.shape === 'rect') {
      const qx0 = Math.min(left, left + allowed), qx1 = Math.max(right, right + allowed);
      const found = this.solids.collect(qx0, top, qx1, bottom, this.qMoveX);
      for (let i = 0; i < found.length; i++) {
        const o = found[i]!;
        if (o.shape !== 'rect' || !blocksEntity(o, b)) continue;
        const oTop = o.y - o.h / 2, oBottom = o.y + o.h / 2;
        if (oTop >= bottom - INSET || oBottom <= top + INSET) continue;
        const oLeft = o.x - o.w / 2, oRight = o.x + o.w / 2;
        if (allowed > 0) {
          if (oLeft >= right - INSET && oLeft < right + allowed) {
            allowed = Math.max(0, oLeft - right);
            this.hitBody = o;
            this.hitIsTile = false;
          }
        } else if (allowed < 0) {
          if (oRight <= left + INSET && oRight > left + allowed) {
            allowed = Math.min(0, oRight - left);
            this.hitBody = o;
            this.hitIsTile = false;
          }
        }
      }
      found.length = 0;
    }
    b.x += allowed;
    if (Math.abs(allowed - dx) > 1e-9) {
      const side: Side = dx > 0 ? 'right' : 'left';
      b.vx = b.bounce > 0 && Math.abs(b.vx) > 40 ? -b.vx * b.bounce : 0;
      this.blocked(b, side, env);
    }
  }

  private moveY(b: Body, dy: number, env: StepEnv): void {
    const halfW = hw(b), halfH = hh(b);
    const left = b.x - halfW, right = b.x + halfW, top = b.y - halfH, bottom = b.y + halfH;
    let allowed = dy;
    this.hitBody = null;
    this.hitIsTile = false;
    const tiles = env.tiles;
    const p = b.phys;
    if (tiles && collidesTiles(b)) {
      const ts = tiles.tileSize;
      const c0 = Math.floor((left + INSET) / ts), c1 = Math.floor((right - INSET) / ts);
      if (dy > 0) {
        const r0 = Math.floor((bottom - EPS) / ts) + 1, r1 = Math.floor((bottom + dy - EPS) / ts);
        const dropping = p.dropUntil > env.time;
        outer: for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const k = tiles.collisionAt(c, r);
            if (k === 1 || (k === 2 && !dropping)) {
              allowed = Math.max(0, r * ts - bottom);
              this.setTileHit(c, r, tiles);
              break outer;
            }
          }
        }
      } else {
        const r0 = Math.floor((top + EPS) / ts) - 1, r1 = Math.floor((top + dy) / ts);
        outer: for (let r = r0; r >= r1; r--) {
          for (let c = c0; c <= c1; c++) {
            if (tiles.collisionAt(c, r) === 1) {
              allowed = Math.min(0, (r + 1) * ts - top);
              this.setTileHit(c, r, tiles);
              break outer;
            }
          }
        }
      }
    }
    if (b.shape === 'rect') {
      const qy0 = Math.min(top, top + allowed), qy1 = Math.max(bottom, bottom + allowed);
      const found = this.solids.collect(left, qy0, right, qy1, this.qMoveY);
      for (let i = 0; i < found.length; i++) {
        const o = found[i]!;
        if (o.shape !== 'rect' || !blocksEntity(o, b)) continue;
        const oLeft = o.x - o.w / 2, oRight = o.x + o.w / 2;
        if (oLeft >= right - INSET || oRight <= left + INSET) continue;
        const oTop = o.y - o.h / 2, oBottom = o.y + o.h / 2;
        if (allowed > 0) {
          if (oTop >= bottom - INSET && oTop < bottom + allowed) {
            allowed = Math.max(0, oTop - bottom);
            this.hitBody = o;
            this.hitIsTile = false;
          }
        } else if (allowed < 0) {
          if (oBottom <= top + INSET && oBottom > top + allowed) {
            allowed = Math.min(0, oBottom - top);
            this.hitBody = o;
            this.hitIsTile = false;
          }
        }
      }
      found.length = 0;
    }
    b.y += allowed;
    if (Math.abs(allowed - dy) > 1e-9) {
      const side: Side = dy > 0 ? 'bottom' : 'top';
      if (side === 'bottom') p.impactVy = b.vy;
      const bounceOk = b.bounce > 0 && Math.abs(b.vy) > (env.gravity ? 140 : 40);
      b.vy = bounceOk ? -b.vy * b.bounce : 0;
      this.blocked(b, side, env);
      if (bounceOk && side === 'bottom') p.onGround = false;
    }
  }

  private setTileHit(c: number, r: number, tiles: TileGrid): void {
    this.hitIsTile = true;
    this.hitBody = null;
    this.hitTile.col = c;
    this.hitTile.row = r;
    this.hitTile.value = tiles.valueAt(c, r);
  }

  /** Push-out for pairs involving a circle (MTV); dynamic pairs exchange momentum. */
  private resolveRound(b: Body, env: StepEnv): void {
    if (b.sensor && !b.phys.bullet) return;
    const halfW = hw(b), halfH = hh(b);
    const found = this.solids.collect(b.x - halfW - 1, b.y - halfH - 1, b.x + halfW + 1, b.y + halfH + 1, this.qRound);
    for (let i = 0; i < found.length && !b.destroyed; i++) this.roundPair(b, found[i]!, env);
    found.length = 0;
  }

  /** One circle pair (or circle-rect pair) of resolveRound. */
  private roundPair(b: Body, o: Body, env: StepEnv): void {
    if ((o.shape !== 'circle' && b.shape !== 'circle') || !blocksEntity(o, b)) return;
    let nx = 0, ny = 0, pen = 0;
    if (b.shape === 'circle' && o.shape === 'circle') {
      const dx = b.x - o.x, dy = b.y - o.y;
      const d = Math.hypot(dx, dy), rr = b.r + o.r;
      if (d >= rr) return;
      if (d < 1e-6) { nx = 0; ny = -1; } else { nx = dx / d; ny = dy / d; }
      pen = rr - d;
    } else {
      const c = b.shape === 'circle' ? b : o, r = b.shape === 'circle' ? o : b;
      const rl = r.x - r.w / 2, rr = r.x + r.w / 2, rt = r.y - r.h / 2, rb = r.y + r.h / 2;
      const qx = Math.max(rl, Math.min(c.x, rr)), qy = Math.max(rt, Math.min(c.y, rb));
      let dx = c.x - qx, dy = c.y - qy;
      const d = Math.hypot(dx, dy);
      if (d >= c.r) return;
      if (d < 1e-6) {
        // Center inside the rect: push along the axis of least penetration.
        const pl = c.x - rl, pr = rr - c.x, pt = c.y - rt, pb = rb - c.y;
        const m = Math.min(pl, pr, pt, pb);
        dx = m === pl ? -1 : m === pr ? 1 : 0;
        dy = m === pt ? -1 : m === pb ? 1 : 0;
        if (dx && dy) dy = 0;
        pen = m + c.r;
      } else {
        dx /= d;
        dy /= d;
        pen = c.r - d;
      }
      // Normal points from o toward b.
      nx = b === c ? dx : -dx;
      ny = b === c ? dy : -dy;
    }
    if (pen <= 0) return;
    const dyn = !o.static;
    if (dyn) {
      const mb = b.shape === 'circle' ? b.r * b.r : b.w * b.h * 0.3, mo = o.shape === 'circle' ? o.r * o.r : o.w * o.h * 0.3;
      const wb = mo / (mb + mo), wo = mb / (mb + mo);
      b.x += nx * pen * wb;
      b.y += ny * pen * wb;
      o.x -= nx * pen * wo;
      o.y -= ny * pen * wo;
      const rv = (b.vx - o.vx) * nx + (b.vy - o.vy) * ny;
      if (rv < 0) {
        const e = Math.max(b.bounce, o.bounce);
        const j = (-(1 + e) * rv) / (1 / mb + 1 / mo);
        b.vx += (j / mb) * nx;
        b.vy += (j / mb) * ny;
        o.vx -= (j / mo) * nx;
        o.vy -= (j / mo) * ny;
      }
    } else {
      b.x += nx * pen;
      b.y += ny * pen;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const e = Math.abs(vn) > 40 ? b.bounce : 0;
        b.vx -= (1 + e) * vn * nx;
        b.vy -= (1 + e) * vn * ny;
      }
    }
    this.hitBody = o;
    this.hitIsTile = false;
    const side: Side = ny < -0.55 ? 'bottom' : ny > 0.55 ? 'top' : nx < 0 ? 'right' : 'left';
    if (side === 'bottom' && (b.vy > 0 || !dyn)) b.vy = Math.min(b.vy, 0);
    this.blocked(b, side, env);
  }

  /** Moving static bodies (scrolling obstacles, platforms): wrap, or drop once they left the world. */
  private kinematicBounds(b: Body, env: StepEnv): void {
    const bd = env.bounds, mode = b.phys.out;
    if (!bd || mode === 'none' || mode === 'clamp') return;
    const halfW = hw(b), halfH = hh(b);
    const l = b.x - halfW, r = b.x + halfW, t = b.y - halfH, bt = b.y + halfH;
    const bx1 = bd.x + bd.w, by1 = bd.y + bd.h;
    if (mode === 'wrap') {
      if (r < bd.x && b.vx < 0) b.x += bd.w + 2 * halfW;
      else if (l > bx1 && b.vx > 0) b.x -= bd.w + 2 * halfW;
      if (bt < bd.y && b.vy < 0) b.y += bd.h + 2 * halfH;
      else if (t > by1 && b.vy > 0) b.y -= bd.h + 2 * halfH;
      return;
    }
    const away = (r < bd.x && b.vx < 0) || (l > bx1 && b.vx > 0) || (bt < bd.y && b.vy < 0) || (t > by1 && b.vy > 0);
    if (away) env.kill(b, 'bounds');
  }

  private applyBounds(b: Body, env: StepEnv): void {
    const bd = env.bounds;
    if (!bd) return;
    const p = b.phys;
    let mode = p.out;
    const halfW = hw(b), halfH = hh(b);
    const l = b.x - halfW, r = b.x + halfW, t = b.y - halfH, bt = b.y + halfH;
    const bx1 = bd.x + bd.w, by1 = bd.y + bd.h;
    const outside = r < bd.x || l > bx1 || bt < bd.y || t > by1;
    if (mode === 'none') return;
    if (mode === 'auto') {
      if (b.sensor || !b.solid || p.bullet) mode = 'destroy';
      else mode = 'clamp';
    }
    if (mode === 'wrap') {
      if (r < bd.x) b.x += bd.w + 2 * halfW;
      else if (l > bx1) b.x -= bd.w + 2 * halfW;
      if (bt < bd.y) b.y += bd.h + 2 * halfH;
      else if (t > by1) b.y -= bd.h + 2 * halfH;
      return;
    }
    if (mode === 'destroy') {
      if (!outside) return;
      // Only when leaving: things spawned off-screen and moving in survive.
      const away = (r < bd.x && b.vx <= 0) || (l > bx1 && b.vx >= 0) || (bt < bd.y && b.vy <= 0) || (t > by1 && b.vy >= 0);
      if (away) env.kill(b, 'bounds');
      return;
    }
    // clamp (side view: falling out of the bottom kills)
    if (env.gravity > 0 && t > by1 + 40) {
      env.kill(b, 'fell');
      return;
    }
    if (l < bd.x) {
      b.x = bd.x + halfW;
      if (b.vx < 0) b.vx = b.bounce > 0 ? -b.vx * b.bounce : 0;
      p.touching.left = true;
    } else if (r > bx1) {
      b.x = bx1 - halfW;
      if (b.vx > 0) b.vx = b.bounce > 0 ? -b.vx * b.bounce : 0;
      p.touching.right = true;
    }
    if (t < bd.y) {
      b.y = bd.y + halfH;
      if (b.vy < 0) b.vy = b.bounce > 0 ? -b.vy * b.bounce : 0;
      p.touching.top = true;
    } else if (bt > by1 && env.gravity <= 0) {
      b.y = by1 - halfH;
      if (b.vy > 0) b.vy = b.bounce > 0 ? -b.vy * b.bounce : 0;
      p.touching.bottom = true;
    }
  }

  private contacts(bodies: readonly Body[], env: StepEnv): void {
    const n = bodies.length;
    this.hash.clear();
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      if (b.destroyed) continue;
      this.hash.insert(b, b.x - hw(b) - 1, b.y - hh(b) - 1, b.x + hw(b) + 1, b.y + hh(b) + 1);
    }
    for (let i = 0; i < n; i++) {
      const a = bodies[i]!;
      if (a.destroyed) continue;
      const found = this.hash.collect(a.x - hw(a) - 1, a.y - hh(a) - 1, a.x + hw(a) + 1, a.y + hh(a) + 1, this.qPairs);
      for (let j = 0; j < found.length; j++) {
        const o = found[j]!;
        if (o === a || o.destroyed || o.id <= a.id || (a.static && o.static)) continue;
        const solidPair = a.solid && o.solid && !a.sensor && !o.sensor;
        if (!bodiesOverlap(a, o, solidPair ? 0.5 : 0)) continue;
        a.phys.nextContacts.add(o.id);
        o.phys.nextContacts.add(a.id);
      }
      found.length = 0;
    }
    // Pairs that blocked each other this step are in contact too.
    for (let i = 0; i < n; i++) {
      const a = bodies[i]!;
      for (const id of a.phys.nextBlocks) a.phys.nextContacts.add(id);
    }
    const byId = this.byId;
    byId.clear();
    let needMap = false;
    for (let i = 0; i < n; i++) {
      const a = bodies[i]!;
      const p = a.phys;
      for (const id of p.nextContacts) if (!p.contacts.has(id)) { needMap = true; break; }
      if (!needMap) for (const id of p.nextBlocks) if (!p.blocks.has(id)) { needMap = true; break; }
      if (needMap) break;
    }
    if (needMap) for (let i = 0; i < n; i++) byId.set(bodies[i]!.id, bodies[i]!);
    for (let i = 0; i < n; i++) {
      const a = bodies[i]!;
      const p = a.phys;
      if (!a.destroyed) {
        for (const id of p.nextBlocks) {
          if (p.blocks.has(id)) continue;
          const o = byId.get(id);
          if (o && !o.destroyed) env.emit({ type: 'collide', a, b: o, info: { side: sideOf(a, o) } });
        }
        const newBits = p.tileBits & ~p.tileBitsPrev;
        if (newBits) {
          for (const side of SIDES) {
            if (!(newBits & SIDE_BIT[side])) continue;
            const th = p.tileHits[side];
            env.emit({ type: 'collide', a, b: null, info: { side, tile: th.value, col: th.col, row: th.row } });
          }
        }
        for (const id of p.nextContacts) {
          if (p.contacts.has(id)) continue;
          const o = byId.get(id);
          if (o && !o.destroyed) env.emit({ type: 'overlap', a, b: o, info: { side: sideOf(a, o) } });
        }
      }
      // Rotate contact sets (allocation-free).
      const c = p.contacts;
      p.contacts = p.nextContacts;
      p.nextContacts = c;
      c.clear();
      const k = p.blocks;
      p.blocks = p.nextBlocks;
      p.nextBlocks = k;
      k.clear();
      p.tileBitsPrev = p.tileBits;
    }
  }
}

/** Which side of `a` met `o`, judged from positions at the start of the step. */
export function sideOf(a: Body, o: Body): Side {
  const ap = a.phys, op = o.phys;
  const aBottom = ap.py + hh(a), aTop = ap.py - hh(a), oTop = op.py - hh(o), oBottom = op.py + hh(o);
  const tol = 2 + Math.abs(a.vy - o.vy) * 0.02;
  if (aBottom <= oTop + tol && a.y <= o.y) return 'bottom';
  if (aTop >= oBottom - tol && a.y >= o.y) return 'top';
  const dx = (a.x - o.x) / Math.max(1, hw(a) + hw(o)), dy = (a.y - o.y) / Math.max(1, hh(a) + hh(o));
  if (Math.abs(dy) > Math.abs(dx)) return dy < 0 ? 'bottom' : 'top';
  return dx < 0 ? 'right' : 'left';
}
