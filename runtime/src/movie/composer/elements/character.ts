/**
 * Character element: a CV.character driven entirely by the scene script — base action,
 * expression changes (`animate` with {action}/{expression}), and `walkTo` waypoints that walk
 * or run at a natural pace with automatic facing. Every frame is computed from clock time.
 */
import { coordOf } from '../coords';
import type { CharacterAction, Expression } from '../../../api';
import { STRIDE } from '../../character/actions';
import { ACTION_ALIASES, EXPR_ALIASES, type CharacterNode } from '../../character/node';
import { ACTIONS, EXPRESSIONS } from '../../character/types';
import { clamp, isObj, num, pick, toNum } from '../../util/validate';
import type { NElement } from '../spec';
import { MovieElement, type ElEnv } from './base';

interface Seg {
  t0: number;
  t1: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  run: boolean;
  dist: number;
  cyc0: number;
}

interface Key<T> {
  at: number;
  v: T;
}

export class CharacterElement extends MovieElement {
  readonly char: CharacterNode;
  private readonly actions: Key<CharacterAction>[] = [];
  private readonly exprs: Key<Expression | null>[] = [];
  private readonly segs: Seg[] = [];
  /** Scene times of animate keys that set `facing` (a turn after a walk wins over its direction). */
  private readonly facingKeys: number[] = [];

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'world', entrance: 'none', enterDur: 0.45, autoIn });
    const raw = n.raw;
    const { th, warn } = env;
    const spec = isObj(raw.character) ? raw.character : isObj(raw.spec) ? raw.spec : {};
    if (!isObj(raw.character) && !isObj(raw.spec)) warn(`char-spec-${env.sceneId}-${n.id}`, `CV.movie: character element "${n.id}" has no character:{...} spec — using a default character.`);
    this.char = env.makeCharacter(spec);
    this.char.speakerId = n.id;
    if (this.inT > 0) this.entrance = 'fade';
    this.exitDur = 0.45;
    const x = this.coord(raw.x, 'x', th.W / 2);
    const y = this.coord(raw.y, 'y', th.floor);
    this.prop('x', x);
    this.prop('y', y);
    const sc = toNum(raw.scale);
    this.prop('scale', sc !== undefined && sc > 0 ? sc : 1);
    // Facing: explicit (1 / -1 / 'left' / 'right'), else look toward the middle of the frame.
    const f = raw.facing === 'left' ? -1 : raw.facing === 'right' ? 1 : toNum(raw.facing);
    this.prop('facing', f !== undefined ? (f < 0 ? -1 : 1) : x > th.W * 0.55 ? -1 : 1);

    // Action / expression timelines: the element's base value at 0, then animate keys.
    const base = this.readAction(raw.action) || 'idle';
    this.actions.push({ at: -1e9, v: base });
    const be = raw.expression === undefined ? null : this.readExpr(raw.expression);
    this.exprs.push({ at: -1e9, v: be });
    for (const a of n.animate) {
      if (a.keys.includes('facing')) this.facingKeys.push(a.at);
      a.keys.forEach((key, i) => {
        if (key === 'action') {
          const v = this.readAction(a.values[i]);
          if (v) this.actions.push({ at: a.at, v });
        } else if (key === 'expression') {
          this.exprs.push({ at: a.at, v: this.readExpr(a.values[i]) });
        }
      });
    }
    // keep them out of the generic prop animation
    this.prop('action', base);
    this.prop('expression', be || '');
    this.buildWalk(raw.walkTo ?? raw.path ?? raw.moves, x, y);
    this.checkAnims();
  }

  private readAction(v: unknown): CharacterAction | undefined {
    if (v === undefined) return undefined;
    const a = pick(v, ACTIONS, ACTION_ALIASES);
    if (!a) this.env.warn(`char-action-${String(v)}`, `CV.movie: unknown character action "${String(v)}". Actions: ${ACTIONS.join(', ')}.`);
    return a;
  }

  private readExpr(v: unknown): Expression | null {
    const e = pick(v, EXPRESSIONS, EXPR_ALIASES);
    if (!e) this.env.warn(`char-expr-${String(v)}`, `CV.movie: unknown expression "${String(v)}". Expressions: ${EXPRESSIONS.join(', ')}.`);
    return e || null;
  }

  /**
   * Walk segments from walkTo / path entries: {x, y?, at?, run?, speed?} or a bare x. Entries with
   * `at` start then (interrupting a walk still in progress); entries without `at` follow on from
   * the previous one, so [{x: 600}, {x: 1400, run: true}] walks, then runs.
   */
  private buildWalk(v: unknown, x0: number, y0: number): void {
    if (v === undefined || v === null) return;
    const th = this.env.th;
    const list: { x: number; y: number | undefined; at: number | undefined; run: boolean; speed: number | undefined }[] = [];
    for (const w of Array.isArray(v) ? v : [v]) {
      const o: Record<string, unknown> = isObj(w) ? w : { x: w };
      const x = o.x === undefined || o.x === null ? undefined : coordOf(o.x, 'x', th);
      if (x === undefined) continue;
      const y = o.y === undefined || o.y === null ? undefined : coordOf(o.y, 'y', th);
      const at = toNum(o.at ?? o.time ?? o.start);
      const sp = toNum(o.speed);
      list.push({ x, y, at: at !== undefined ? Math.max(0, at) : undefined, run: o.run === true || o.action === 'run', speed: sp !== undefined && sp > 0 ? sp : undefined });
    }
    if (!list.length) {
      this.env.warn(`char-walk-${this.env.sceneId}-${this.id}`, `CV.movie: walkTo entries look like {x: 1400, at: 1, run: false} — none were usable.`);
      return;
    }
    // Fully timed lists may be written in any order.
    if (list.every((w) => w.at !== undefined)) list.sort((a, b) => (a.at as number) - (b.at as number));
    const height = this.char.look.height * this.num('scale');
    let x = x0;
    let y = y0;
    for (const w of list) {
      const prev = this.segs[this.segs.length - 1];
      let at = w.at ?? (prev ? prev.t1 : 0);
      if (prev && at < prev.t0) at = prev.t0;
      if (prev && at < prev.t1) {
        // A timed waypoint interrupts the previous walk where it is.
        const u = prev.t1 > prev.t0 ? (at - prev.t0) / (prev.t1 - prev.t0) : 1;
        prev.x1 = prev.x0 + (prev.x1 - prev.x0) * u;
        prev.y1 = prev.y0 + (prev.y1 - prev.y0) * u;
        prev.dist *= u;
        prev.t1 = at;
      }
      if (prev) {
        x = prev.x1;
        y = prev.y1;
      }
      const tx = w.x;
      const ty = w.y ?? y;
      const dist = Math.hypot(tx - x, ty - y);
      if (dist < 0.5) continue;
      const speed = w.speed ?? height * (w.run ? 2.0 : 0.78);
      this.segs.push({ t0: at, t1: at + dist / speed, x0: x, y0: y, x1: tx, y1: ty, run: w.run, dist, cyc0: 0 });
    }
    // Gait phase continues across segments so feet never jump.
    let cyc = 0;
    for (const s of this.segs) {
      s.cyc0 = cyc;
      cyc += s.dist / (height * (s.run ? STRIDE.run : STRIDE.walk));
    }
  }

  /** Action and its start at scene time st from the timeline. */
  private actionAt(st: number): Key<CharacterAction> {
    let k = this.actions[0];
    for (let i = 1; i < this.actions.length; i++) if (this.actions[i].at <= st) k = this.actions[i];
    return k;
  }

  private prevAction(st: number): Key<CharacterAction> {
    let k = this.actions[0];
    let prev = this.actions[0];
    for (let i = 1; i < this.actions.length; i++) {
      if (this.actions[i].at <= st) {
        prev = k;
        k = this.actions[i];
      }
    }
    return prev;
  }

  protected draw(ctx: CanvasRenderingContext2D, t: number, st: number, a: number, dx: number, dy: number, sc: number): void {
    const node = this.char;
    const S = this.env.sceneStart;
    let x = this.num('x');
    let y = this.num('y');
    let facing: 1 | -1 = this.num('facing') < 0 ? -1 : 1;
    // Locomotion from walkTo.
    let moving: Seg | null = null;
    let movingIdx = -1;
    let last: Seg | null = null;
    for (let i = 0; i < this.segs.length; i++) {
      const s = this.segs[i];
      if (st >= s.t0 && st < s.t1) {
        moving = s;
        movingIdx = i;
      }
      if (st >= s.t1) last = s;
    }
    const baseKey = this.actionAt(st);
    if (moving) {
      const u = clamp((st - moving.t0) / (moving.t1 - moving.t0));
      x = moving.x0 + (moving.x1 - moving.x0) * u;
      y = moving.y0 + (moving.y1 - moving.y0) * u;
      if (Math.abs(moving.x1 - moving.x0) > 1) facing = moving.x1 > moving.x0 ? 1 : -1;
      const stride = node.look.height * this.num('scale') * (moving.run ? STRIDE.run : STRIDE.walk);
      const cycle = moving.cyc0 + (u * moving.dist) / Math.max(1, stride);
      const before = movingIdx > 0 ? this.segs[movingIdx - 1] : null;
      const contiguous = before && Math.abs(before.t1 - moving.t0) < 1e-6;
      const prevName: CharacterAction = contiguous ? (before.run ? 'run' : 'walk') : this.actionAt(moving.t0).v;
      const prevStart = contiguous ? S + before.t0 : S + Math.max(-60, this.actionAt(moving.t0).at);
      node.script(moving.run ? 'run' : 'walk', S + moving.t0, prevName, prevStart, cycle);
    } else {
      if (last) {
        x = last.x1;
        y = last.y1;
        let turned = false;
        for (let i = 0; i < this.facingKeys.length; i++) if (this.facingKeys[i] >= last.t1 && this.facingKeys[i] <= st) turned = true;
        if (!turned && Math.abs(last.x1 - last.x0) > 1) facing = last.x1 > last.x0 ? 1 : -1;
      }
      if (last && last.t1 > baseKey.at) {
        // Arrived: blend from the gait into the current base action.
        node.script(baseKey.v, S + last.t1, last.run ? 'run' : 'walk', S + last.t0, null);
      } else {
        const prev = this.prevAction(st);
        node.script(baseKey.v, S + Math.max(-60, baseKey.at), prev.v, S + Math.max(-60, prev.at), null);
      }
    }
    // Expression timeline.
    let ek = this.exprs[0];
    for (let i = 1; i < this.exprs.length; i++) if (this.exprs[i].at <= st) ek = this.exprs[i];
    node.scriptExpression(ek.v, S + Math.max(-60, ek.at));
    node.facing = facing;
    node.x = x;
    node.y = y;
    const s = this.num('scale') * sc;
    const r = this.num('rotation');
    // scaleX lets the node keep speech bubbles at a readable size.
    node.scaleX = s;
    node.scaleY = s;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.translate(x + dx, y + dy);
    if (r) ctx.rotate(r);
    ctx.scale(s, s);
    node.draw(ctx, t);
    ctx.restore();
  }

  destroy(): void {
    this.char.destroy();
    super.destroy();
  }
}
