import type { CharacterAction, CharacterSpec, Character2D, Expression, VoiceLine } from '../../api';
import { clamp, lerp, pick, type Warn } from '../util/validate';
import { GAIT_HZ, STRIDE, autoExpression, blendTime, writeActionPose } from './actions';
import { Blinker, BLINK_DURATION, blinkCurve } from './blink';
import { type Bubble, drawBubble, makeBubble } from './bubble';
import { paintCharacter } from './draw';
import { drawGroundShadow } from './draw/limbs';
import type { DrawState } from './draw/paint';
import { solveRig } from './rig';
import { estimateSpeech, levelToMouth, talkMouth } from './speech';
import { ACTIONS, EXPRESSIONS, blendPose, newPose, newRig, type Face, type Look, type Pose } from './types';

/** What a character needs from its host (kernel-backed in production, mockable in tests). */
export interface CharacterHost {
  now(): number;
  warn: Warn;
  /** CV.voice.say when the audio module is present. */
  say?(text: string, opts: { asset?: string; voice?: string; at?: number; speaker: string; captions?: boolean }): VoiceLine | undefined;
  voiceLevel?(speaker: string): number;
  /** Caption fallback when there is no voice module. */
  caption?(text: string, start: number, end: number): void;
  /** Remove from the display list (gfx), if attached. */
  detach?(node: CharacterNode): void;
  reportError(err: unknown): void;
}

interface ActionSlot {
  name: CharacterAction;
  start: number;
}

interface Line {
  text: string;
  start: number;
  end: number;
  bubble: Bubble | null;
  heard: boolean;
}

interface Move {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  start: number;
  dur: number;
  run: boolean;
  dist: number;
  resolve: () => void;
  done: boolean;
}

export const ACTION_ALIASES: Record<string, CharacterAction> = {
  stand: 'idle', standing: 'idle', rest: 'idle', walking: 'walk', running: 'run', sprint: 'run', jumping: 'jump', hop: 'jump',
  waving: 'wave', hello: 'wave', talking: 'talk', speak: 'talk', speaking: 'talk', dancing: 'dance', sitting: 'sit',
  celebrate: 'cheer', cheering: 'cheer', yay: 'cheer', cry: 'sad', crying: 'sad', thinking: 'think', ponder: 'think',
  pointing: 'point', falling: 'fall', trip: 'fall',
};
export const EXPR_ALIASES: Record<string, Expression> = {
  smile: 'happy', smiling: 'happy', joy: 'happy', excited: 'happy', glad: 'happy', unhappy: 'sad', crying: 'sad', mad: 'angry',
  furious: 'angry', shocked: 'surprised', surprise: 'surprised', amazed: 'surprised', winking: 'wink', inlove: 'love',
  hearts: 'love', afraid: 'scared', fear: 'scared', frightened: 'scared', tired: 'sleepy', bored: 'sleepy', calm: 'neutral',
  normal: 'neutral', default: 'neutral',
};

let nodeCounter = 0;

export class CharacterNode implements Character2D {
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  alpha = 1;
  visible = true;
  z = 0;
  blend?: GlobalCompositeOperation;
  facing: 1 | -1 = 1;
  readonly spec: CharacterSpec;
  /** Key used for CV.voice speaker levels (spec.name or an auto id). */
  speakerId: string;

  private _destroyed = false;
  private cur: ActionSlot = { name: 'idle', start: 0 };
  private prev: ActionSlot = { name: 'idle', start: -10 };
  private blendDur = 0.25;
  private baseAction: CharacterAction = 'idle';
  private exprValue: Expression = 'neutral';
  private exprExplicit = false;
  private exprChanged = -10;
  private manualMouth = 0;
  private liveMouth = 0;
  private lines: Line[] = [];
  private move: Move | null = null;
  private lookTarget: { x: number; y: number } | null = null;
  private walkCycleOffset = 0;
  /** External locomotion (movie walkTo): overrides the gait phase while `on`. */
  private readonly extLoco = { on: false, cycle: 0 };

  private readonly blinker: Blinker;
  private readonly poseA: Pose = newPose();
  private readonly poseB: Pose = newPose();
  private readonly pose: Pose = newPose();
  private readonly rig = newRig();
  private readonly face: Face = { expression: 'neutral', blink: 0, mouth: 0, lookX: 0, lookY: 0, squint: 0, t: 0 };
  private readonly ds: DrawState;

  constructor(
    readonly look: Look,
    spec: CharacterSpec,
    private readonly host: CharacterHost,
  ) {
    this.spec = spec;
    this.speakerId = look.name || `character${++nodeCounter}`;
    this.blinker = new Blinker(look.seed);
    const now = host.now();
    this.cur = { name: 'idle', start: now };
    this.prev = { name: 'idle', start: now - 10 };
    this.ds = {
      ctx: null as unknown as CanvasRenderingContext2D,
      L: look,
      R: this.rig,
      P: this.pose,
      F: this.face,
      t: 0,
      move: 0,
      ow: look.ow,
      oc: look.c.outline,
      hr: look.p.headR,
      hrx: look.p.headR * look.p.headRx,
      fx: 0,
      turn: 0.7,
    };
  }

  get destroyed(): boolean {
    return this._destroyed;
  }

  get scale(): number {
    return this.scaleX;
  }
  set scale(v: number) {
    const n = Number.isFinite(v) ? v : 1;
    this.scaleX = n;
    this.scaleY = n;
  }

  get action(): CharacterAction {
    return this.baseAction;
  }
  set action(v: CharacterAction) {
    this.setAction(v, this.host.now());
  }

  /** Set the base action as of clock time `at` (exact transition start for deterministic timelines). */
  setAction(v: unknown, at: number): void {
    const a = pick(v, ACTIONS, ACTION_ALIASES);
    if (!a) {
      this.host.warn(`char-action-${String(v)}`, `[CV.character] unknown action "${String(v)}" — keeping "${this.baseAction}". Actions: ${ACTIONS.join(', ')}.`);
      return;
    }
    if (a === this.baseAction && this.cur.name === a) return;
    this.baseAction = a;
    if (!this.locomoting(at)) this.transition(a, at);
  }

  get expression(): Expression {
    return this.exprExplicit ? this.exprValue : autoExpression(this.cur.name, this.host.now() - this.cur.start);
  }
  set expression(v: Expression) {
    this.setExpression(v, this.host.now());
  }

  setExpression(v: unknown, at: number): void {
    const e = pick(v, EXPRESSIONS, EXPR_ALIASES);
    if (!e) {
      this.host.warn(`char-expr-${String(v)}`, `[CV.character] unknown expression "${String(v)}". Expressions: ${EXPRESSIONS.join(', ')}.`);
      return;
    }
    if (this.exprExplicit && e === this.exprValue) return;
    this.exprValue = e;
    this.exprExplicit = true;
    this.exprChanged = at;
  }

  get mouth(): number {
    return this.liveMouth;
  }
  set mouth(v: number) {
    this.manualMouth = clamp(Number.isFinite(v) ? v : 0);
  }

  private transition(a: CharacterAction, at: number): void {
    if (this.cur.name === a) return;
    this.blendDur = blendTime(this.cur.name, a);
    this.prev = { name: this.cur.name, start: this.cur.start };
    this.cur = { name: a, start: at };
  }

  private locomoting(t: number): boolean {
    const m = this.move;
    return !!m && !m.done && t >= m.start && t < m.start + m.dur;
  }

  /**
   * Movie composer: set the complete action state for this frame from the scene script, so the
   * pose depends only on clock time (seeking backwards or fast-forwarding gives the same frame).
   * `cycle` drives the gait phase while the scripted action is walk/run (null = time based).
   */
  script(cur: CharacterAction, curStart: number, prev: CharacterAction, prevStart: number, cycle: number | null): void {
    this.baseAction = cur === 'walk' || cur === 'run' ? this.baseAction : cur;
    this.cur.name = cur;
    this.cur.start = curStart;
    this.prev.name = prev;
    this.prev.start = prevStart;
    this.blendDur = blendTime(prev, cur);
    this.extLoco.on = cycle !== null && (cur === 'walk' || cur === 'run');
    this.extLoco.cycle = cycle ?? 0;
    if (this.move && !this.move.done) {
      this.move.done = true;
      this.move.resolve();
    }
  }

  /** Movie composer: scripted expression (null = automatic from the action) that changed at `since`. */
  scriptExpression(e: Expression | null, since: number): void {
    if (e) {
      this.exprValue = e;
      this.exprExplicit = true;
      this.exprChanged = since;
    } else {
      this.exprExplicit = false;
    }
  }

  say(text: string, opts?: { asset?: string; voice?: string; bubble?: boolean; at?: number; captions?: boolean }): VoiceLine {
    const str = typeof text === 'string' ? text : String(text ?? '');
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = this.host.now();
    const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : now;
    const bubble = o.bubble !== false;
    const captions = typeof o.captions === 'boolean' ? o.captions : !bubble;
    let line: VoiceLine | undefined;
    try {
      line = this.host.say?.(str, { asset: o.asset, voice: o.voice, at, speaker: this.speakerId, captions });
    } catch (err) {
      this.host.reportError(err);
    }
    const start = line && Number.isFinite(line.start) ? line.start : at;
    let dur = line && line.duration > 0 && Number.isFinite(line.duration) ? line.duration : estimateSpeech(str);
    if (!(dur > 0)) dur = estimateSpeech(str);
    if (!line && captions) this.host.caption?.(str, start, start + dur);
    this.addLine(str, start, dur, bubble);
    if (line) return line;
    return this.stubLine(str, start, dur);
  }

  /** Register a line for lip sync / bubble without speaking it (movie voice lines). */
  addLine(text: string, start: number, dur: number, bubble: boolean): void {
    this.lines.push({ text, start, end: start + dur, bubble: bubble ? makeBubble(text, start, start + dur) : null, heard: false });
    this.lines.sort((a, b) => a.start - b.start);
    if (this.lines.length > 200) this.lines.splice(0, this.lines.length - 200);
  }

  private stubLine(text: string, start: number, duration: number): VoiceLine {
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((r) => (resolveDone = r));
    const entry = { end: start + duration, resolve: resolveDone };
    this.pendingDone.push(entry);
    return {
      text,
      start,
      duration,
      done,
      stop: () => {
        const l = this.lines.find((x) => x.start === start && x.text === text);
        if (l) l.end = Math.min(l.end, this.host.now());
        entry.end = this.host.now();
      },
    };
  }
  private pendingDone: { end: number; resolve: () => void }[] = [];

  moveTo(x: number, y?: number, opts?: { speed?: number; run?: boolean }): Promise<void> {
    const tx = Number(x);
    if (!Number.isFinite(tx)) {
      this.host.warn('char-move-x', '[CV.character] moveTo(x): x must be a number.');
      return Promise.resolve();
    }
    const ty = y === undefined || y === null || !Number.isFinite(Number(y)) ? this.y : Number(y);
    const o = opts && typeof opts === 'object' ? opts : {};
    const run = !!o.run;
    const now = this.host.now();
    if (this.move && !this.move.done) {
      this.move.done = true;
      this.move.resolve();
    }
    const dist = Math.hypot(tx - this.x, ty - this.y);
    const h = this.look.height * Math.abs(this.scaleX || 1);
    const speed = typeof o.speed === 'number' && o.speed > 0 ? o.speed : h * (run ? 2.0 : 0.78);
    if (dist < 0.5) {
      this.x = tx;
      this.y = ty;
      return Promise.resolve();
    }
    if (Math.abs(tx - this.x) > 1) this.facing = tx > this.x ? 1 : -1;
    return new Promise<void>((resolve) => {
      this.move = { fromX: this.x, fromY: this.y, toX: tx, toY: ty, start: now, dur: dist / speed, run, dist, resolve, done: false };
      this.transition(run ? 'run' : 'walk', now);
    });
  }

  lookAt(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.lookTarget = { x, y };
    if (Math.abs(x - this.x) > 2) this.facing = x > this.x ? 1 : -1;
  }

  update(_dt: number, t: number): void {
    this.advance(Number.isFinite(t) ? t : this.host.now());
  }

  /** Movement, arrivals and finished lines as of clock time t. */
  private advance(t: number): void {
    const m = this.move;
    if (m && !m.done) {
      if (t < m.start) {
        // clock went backwards past the start of this move (loop/seek) — abandon it
        m.done = true;
        m.resolve();
      } else {
        const u = clamp((t - m.start) / m.dur);
        this.x = lerp(m.fromX, m.toX, u);
        this.y = lerp(m.fromY, m.toY, u);
        if (u >= 1) {
          m.done = true;
          this.walkCycleOffset += m.dist / this.strideLen(m.run);
          this.transition(this.baseAction, m.start + m.dur);
          m.resolve();
        }
      }
    }
    if (this.pendingDone.length) {
      for (let i = this.pendingDone.length - 1; i >= 0; i--) {
        if (t >= this.pendingDone[i].end) {
          this.pendingDone[i].resolve();
          this.pendingDone.splice(i, 1);
        }
      }
    }
  }

  private strideLen(run: boolean): number {
    return this.look.height * Math.abs(this.scaleX || 1) * (run ? STRIDE.run : STRIDE.walk);
  }

  private gaitCycle(action: CharacterAction, slot: ActionSlot, t: number): number {
    if (this.extLoco.on && (action === 'walk' || action === 'run')) return this.extLoco.cycle;
    const m = this.move;
    if (m && (action === 'walk' || action === 'run') && t >= m.start) {
      const u = clamp((t - m.start) / m.dur);
      return this.walkCycleOffset + (u * m.dist) / this.strideLen(m.run);
    }
    const hz = action === 'run' ? GAIT_HZ.run : GAIT_HZ.walk;
    return (t - slot.start) * hz;
  }

  private evalPose(t: number): void {
    const seed = this.look.seed & 0xffff;
    const T = t + this.look.traits.phase;
    const cur = this.cur;
    writeActionPose(cur.name, { t: Math.max(0, t - cur.start), T, cycle: this.gaitCycle(cur.name, cur, t), seed }, this.poseB);
    const w = this.blendDur > 0 ? clamp((t - cur.start) / this.blendDur) : 1;
    if (w < 1) {
      const prev = this.prev;
      writeActionPose(prev.name, { t: Math.max(0, t - prev.start), T, cycle: this.gaitCycle(prev.name, prev, t), seed }, this.poseA);
      const e = w * w * (3 - 2 * w);
      blendPose(this.poseA, this.poseB, e, this.pose);
    } else {
      blendPose(this.poseB, this.poseB, 0, this.pose);
    }
    // auto "talk" gestures while speaking from idle
    const speaking = this.activeLine(t);
    if (speaking && cur.name === 'idle' && !this.extLoco.on) {
      const k = clamp((t - speaking.start) / 0.3) * clamp((speaking.end - t) / 0.3);
      if (k > 0) {
        writeActionPose('talk', { t: t - speaking.start, T, cycle: 0, seed }, this.poseA);
        blendPose(this.pose, this.poseA, k * 0.85, this.pose);
        this.pose.talk = 0;
      }
    }
    if (this.lookTarget) {
      const dx = (this.lookTarget.x - this.x) * this.facing;
      const dy = this.lookTarget.y - (this.y - this.look.height * 0.85);
      const d = Math.hypot(dx, dy) || 1;
      this.pose.lookX = clamp(dx / d, -1, 1);
      this.pose.lookY = clamp(dy / d, -1, 1) * 0.8;
    }
  }

  private activeLine(t: number): Line | null {
    const ls = this.lines;
    for (let i = ls.length - 1; i >= 0; i--) {
      const l = ls[i];
      if (t >= l.start && t < l.end) return l;
      if (l.end < t - 30) break;
    }
    return null;
  }

  private evalFace(t: number): void {
    const f = this.face;
    const P = this.pose;
    f.t = t;
    f.expression = this.exprExplicit ? this.exprValue : autoExpression(this.cur.name, t - this.cur.start);
    let blink = this.blinker.amount(t);
    const sinceExpr = t - this.exprChanged;
    if (sinceExpr >= 0 && sinceExpr < BLINK_DURATION) blink = Math.max(blink, blinkCurve(sinceExpr));
    if (f.expression === 'sleepy') blink = Math.max(blink, 0.25 + 0.25 * Math.sin(t * 1.3));
    f.blink = Math.max(blink, P.eyesClosed);
    f.squint = P.squint;
    f.lookX = P.lookX;
    f.lookY = P.lookY;
    // mouth: voice level → procedural line → talk action → manual
    let m = this.manualMouth;
    const line = this.activeLine(t);
    if (line) {
      let lvl = 0;
      try {
        lvl = this.host.voiceLevel ? this.host.voiceLevel(this.speakerId) : 0;
      } catch {
        lvl = 0;
      }
      if (lvl > 0.03) line.heard = true;
      m = Math.max(m, line.heard ? levelToMouth(lvl) : talkMouth(t - line.start, line.end - line.start, line.text));
    } else if (P.talk > 0.01) {
      m = Math.max(m, P.talk * talkMouth((t - this.cur.start) % 6, 6, this.speakerId));
    }
    f.mouth = m;
    this.liveMouth = m;
  }

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    if (this._destroyed) return;
    const time = Number.isFinite(t) ? t : this.host.now();
    try {
      this.paint(ctx, time);
    } catch (err) {
      this.host.reportError(err);
    }
  }

  private paint(ctx: CanvasRenderingContext2D, t: number): void {
    this.advance(t);
    this.evalPose(t);
    this.evalFace(t);
    const L = this.look;
    const P = this.pose;
    solveRig(L, P, this.rig);
    const ds = this.ds;
    ds.ctx = ctx;
    ds.t = t;
    ds.turn = clamp(P.turn, 0, 1);
    ds.move = this.cur.name === 'run' ? 2 : this.cur.name === 'walk' ? 1 : 0;
    const k = L.height / 100;
    const flip = this.facing === -1 ? -1 : 1;
    ctx.save();
    ctx.scale(k * flip, k);
    // When knocked over, rest on the thickest part (usually the head) instead of sinking into the floor.
    const lying = Math.abs(Math.sin(P.rot));
    if (L.shadow) {
      const sw = L.style === 'blob' ? L.p.torsoBotW * 0.62 : L.p.torsoBotW * 0.95 + 8;
      drawGroundShadow(ctx, sw * (1 + lying * 0.9), P.air, Math.sin(P.rot) * 44);
    }
    const rest = Math.max(this.rig.torsoBotW * 0.5, L.p.headR * L.p.headRx * 0.95);
    ctx.translate(0, -P.air - lying * rest);
    if (P.rot) ctx.rotate(P.rot);
    if (P.sx !== 1 || P.sy !== 1) ctx.scale(P.sx, P.sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    paintCharacter(ds);
    ctx.restore();
    const line = this.activeLine(t) || this.recentBubble(t);
    if (line && line.bubble) {
      const inv = clamp(1 / Math.max(0.05, Math.abs(this.scaleX || 1)), 0.5, 2.2);
      drawBubble(ctx, line.bubble, t, -L.height * (L.style === 'chibi' ? 1.02 : 1.0) - 10, flip as 1 | -1, inv);
    }
  }

  private recentBubble(t: number): Line | null {
    const ls = this.lines;
    for (let i = ls.length - 1; i >= 0; i--) {
      const l = ls[i];
      if (l.bubble && t >= l.end && t < l.end + 0.5) return l;
      if (l.end < t - 1) break;
    }
    return null;
  }

  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this.move && !this.move.done) {
      this.move.done = true;
      this.move.resolve();
    }
    for (const p of this.pendingDone) p.resolve();
    this.pendingDone = [];
    this.host.detach?.(this);
    const hooks = this.destroyHooks;
    this.destroyHooks = [];
    for (const fn of hooks) {
      try {
        fn();
      } catch (err) {
        this.host.reportError(err);
      }
    }
  }

  private destroyHooks: (() => void)[] = [];
  /** Run `fn` once when the node is destroyed (used to drop fallback phase handlers). */
  onDestroy(fn: () => void): void {
    if (this._destroyed) fn();
    else this.destroyHooks.push(fn);
  }
}
