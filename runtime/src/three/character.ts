/**
 * Character3D: a procedural, clock-driven humanoid. State is a small timeline — the current
 * and previous action (with start times) and the active move — and every frame the pose is
 * evaluated from clock time, so playback is deterministic and seek/fast-forward safe.
 *
 * moveTo() walks along a straight line with eased start/stop; the walk phase is derived
 * from the distance travelled, so feet do not slide. Characters follow the terrain.
 */
import { Group, Vector3, type Color as ThreeColor, type Object3D } from 'three';
import type { Character3D, Color } from '../api';
import { applyPose, CH, CHANNELS, JUMP_TIME, newPose, poseDance, poseIdle, poseJump, poseSit, poseTalk, poseWalk, poseWave, TALK_MASK, WAVE_MASK, type Pose } from './character-poses';
import { buildRig, CHARACTER_STYLES, type CharacterStyle, type ColorSlot, type Rig } from './character-rig';
import { resolveObject } from './camera-moves';
import type { WorldCtx } from './context';
import { clamp, hash01, num, oneOf, smoothstep, toColor, toV3 } from './util';

export const CHARACTER_ACTIONS = ['idle', 'walk', 'run', 'wave', 'jump', 'dance', 'sit', 'talk'] as const;
export type CharacterAction = (typeof CHARACTER_ACTIONS)[number];

/** Cross-fade time into each action (seconds). */
const FADE: Record<CharacterAction, number> = { idle: 0.3, walk: 0.25, run: 0.25, wave: 0.3, jump: 0.12, dance: 0.35, sit: 0.7, talk: 0.3 };

const PALETTE = {
  skin: ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#f5cfa0', '#a86b4a'],
  top: ['#e4572e', '#2e86ab', '#76b041', '#f2a541', '#9b5de5', '#ef476f', '#118ab2', '#f6bd60'],
  bottom: ['#2d3142', '#3d405b', '#4f5d75', '#5c4033', '#1d3557', '#3a3a3a'],
  hair: ['#2b1d14', '#4a2c17', '#a0522d', '#d6b370', '#141414', '#7b3f00', '#c0392b'],
};

export interface CharacterSpec {
  skin?: Color;
  top?: Color;
  bottom?: Color;
  hair?: Color;
  style?: CharacterStyle;
  scale?: number;
  /** Extras: */
  name?: string;
  hairStyle?: number;
  position?: unknown;
  /** Stick to the terrain height (default true when a terrain exists). */
  ground?: boolean;
}

interface ActionState {
  action: CharacterAction;
  t0: number;
  speed: number;
  seat: number;
  /** When a timed / one-shot action hands back to idle. */
  until: number;
}

interface Move {
  t0: number;
  from: Vector3;
  to: Vector3;
  dirX: number;
  dirZ: number;
  dist: number;
  v: number;
  ramp: number;
  dur: number;
  yaw0: number;
  yaw1: number;
  run: boolean;
  stride: number;
  resolve: (() => void) | null;
}

interface Turn {
  t0: number;
  from: number;
  to: number;
  dur: number;
}

const wrapPi = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

let characterCount = 0;

export function createCharacter(ctx: WorldCtx, spec: CharacterSpec): Character3D {
  return new Character(ctx, spec && typeof spec === 'object' ? spec : {});
}

class Character implements Character3D {
  readonly object: Group;
  /** 0–1 mouth opening set by user code (lip sync); combined with talk / voice level. */
  mouth = 0;
  private readonly rig: Rig;
  private readonly seed: number;
  private readonly scale: number;
  private readonly name: string | undefined;
  private readonly snap: boolean;
  private cur: ActionState;
  private prev: ActionState | null = null;
  private changeT = -Infinity;
  private move: Move | null = null;
  private turn: Turn | null = null;
  private yaw = 0;
  private lastYawWritten = 0;
  private lookTarget: Vector3 | Object3D | null = null;
  private lookPrev: Vector3 | Object3D | null = null;
  private lookT0 = -Infinity;
  private readonly poseA: Pose = newPose();
  private readonly poseB: Pose = newPose();
  private readonly poseW: Pose = newPose();
  private readonly out: Pose = newPose();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private removed = false;
  private readonly offTicker: () => void;

  constructor(
    private readonly ctx: WorldCtx,
    spec: CharacterSpec,
  ) {
    const defStyle: CharacterStyle = ctx.style?.toon ? 'toon' : 'lowpoly';
    const style = oneOf(spec.style, CHARACTER_STYLES, defStyle, ctx.warn, 'character style');
    const rand = ctx.random('character');
    this.seed = rand.float(0, 10);
    this.scale = num(spec.scale, 1, 0.01, 100);
    this.name = typeof spec.name === 'string' ? spec.name : undefined;
    this.snap = spec.ground !== false;
    const pick = (list: string[]): string => list[rand.int(0, list.length - 1)];
    const robot = style === 'robot';
    const palette: Record<ColorSlot, ThreeColor> = {
      skin: toColor(spec.skin, robot ? '#3a3f48' : pick(PALETTE.skin), ctx.warn),
      top: toColor(spec.top, robot ? '#d5d9e0' : pick(PALETTE.top), ctx.warn),
      bottom: toColor(spec.bottom, robot ? '#5b6475' : pick(PALETTE.bottom), ctx.warn),
      hair: toColor(spec.hair, robot ? '#3ee6ff' : pick(PALETTE.hair), ctx.warn),
      shoes: toColor(style === 'toon' ? '#4a3434' : '#2b2b33', '#2b2b33'),
      eye: toColor(robot ? '#11141a' : '#1b1b22', '#1b1b22'),
      mouth: toColor(style === 'toon' ? '#5b1e2a' : '#6a2328', '#6a2328'),
      white: toColor('#ffffff', '#ffffff'),
      cheek: toColor('#ff9f9f', '#ff9f9f'),
      joint: toColor(spec.skin, '#3a3f48', ctx.warn),
    };
    const hairStyle = Number.isFinite(spec.hairStyle) ? Math.abs(Math.round(spec.hairStyle as number)) % 4 : rand.int(0, 3);
    this.rig = buildRig(style, palette, hairStyle, !!ctx.style?.flat);
    this.object = this.rig.root;
    this.object.name = `character${++characterCount}`;
    this.object.scale.setScalar(this.scale);
    this.object.userData.cvCharacter = this;
    if (spec.position !== undefined) {
      const p = toV3(spec.position, [0, 0, 0], ctx.warn, 'character position');
      this.object.position.set(p[0], p[1], p[2]);
    }
    const now = ctx.now();
    this.cur = { action: 'idle', t0: now, speed: 1, seat: 0, until: Infinity };
    this.offTicker = ctx.addTicker((_dt, t) => this.update(t));
    this.object.userData.cvOnRemove = () => this.dispose();
    ctx.addObject(this.object);
    this.update(ctx.time.value);
  }

  // ───────────────────────────── public API ─────────────────────────────

  get action(): CharacterAction {
    return this.cur.action;
  }

  get moving(): boolean {
    return this.move !== null;
  }

  play(action: CharacterAction, opts: { speed?: number; duration?: number; seat?: number } = {}): void {
    const a = oneOf(action, CHARACTER_ACTIONS, 'idle', this.ctx.warn, 'character action');
    const o = opts && typeof opts === 'object' ? opts : {};
    const speed = num(o.speed, 1, 0.05, 10);
    const now = this.ctx.now();
    if (a === this.cur.action && a !== 'jump' && speed === this.cur.speed && o.duration === undefined && o.seat === undefined) return;
    let until = o.duration !== undefined ? now + num(o.duration, 1, 0) : Infinity;
    if (a === 'jump') until = now + JUMP_TIME / speed;
    this.setAction({ action: a, t0: now, speed, seat: num(o.seat, 0, 0, 10) / this.scale, until }, now);
  }

  moveTo(target: [number, number, number], opts: { speed?: number; run?: boolean } = {}): Promise<void> {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = this.ctx.now();
    this.evalMove(now);
    this.finishMove();
    const from = this.object.position.clone();
    const tv = toV3(target, [from.x, from.y, from.z], this.ctx.warn, 'moveTo target');
    const to = new Vector3(tv[0], tv[1], tv[2]);
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    if (this.cur.action === 'sit' || this.cur.action === 'dance' || this.cur.action === 'jump') {
      this.setAction({ action: 'idle', t0: now, speed: 1, seat: 0, until: Infinity }, now);
    }
    if (dist < 1e-3) {
      this.object.position.copy(to);
      return Promise.resolve();
    }
    const run = !!o.run;
    const P = this.rig.props;
    const v = num(o.speed, (run ? P.runSpeed : P.walkSpeed) * this.scale, 0.01, 1000);
    const ramp = Math.min(run ? 0.4 : 0.3, dist / v);
    const yaw0 = this.currentYaw(now);
    const yaw1 = Math.atan2(dx, dz);
    this.turn = null;
    return new Promise<void>((resolve) => {
      this.move = {
        t0: now, from, to, dirX: dx / dist, dirZ: dz / dist, dist, v, ramp, dur: dist / v + ramp,
        yaw0, yaw1: yaw0 + wrapPi(yaw1 - yaw0), run, stride: (run ? P.runStride : P.stride) * this.scale, resolve,
      };
    });
  }

  lookAt(target: [number, number, number] | Object3D | null): void {
    const now = this.ctx.now();
    let next: Vector3 | Object3D | null = resolveObject(target);
    if (!next && target !== null && target !== undefined) {
      const v = toV3(target, [0, 0, 0], this.ctx.warn, 'lookAt target');
      next = new Vector3(v[0], v[1], v[2]);
    }
    this.lookPrev = this.lookTarget;
    this.lookTarget = next;
    this.lookT0 = now;
    // Targets well behind the shoulder turn the whole body (when standing still).
    if (next && !this.move) {
      const rel = this.relativeYaw(this.targetPos(next, this.tmp), now);
      if (Math.abs(rel) > 1.3) this.turnTo(this.currentYaw(now) + rel, now);
    }
  }

  /** Extra: turn the body to face a point. */
  face(target: [number, number, number] | Object3D): void {
    const now = this.ctx.now();
    const obj = resolveObject(target);
    const p = obj ? obj.getWorldPosition(this.tmp) : this.tmp.set(...toV3(target, [0, 0, 1], this.ctx.warn, 'face target'));
    const yaw = Math.atan2(p.x - this.object.position.x, p.z - this.object.position.z);
    this.turnTo(this.currentYaw(now) + wrapPi(yaw - this.currentYaw(now)), now);
  }

  /** Extra: stop walking where the character is now. */
  stop(): void {
    this.evalMove(this.ctx.now());
    this.finishMove();
  }

  setColors(colors: { skin?: Color; top?: Color; bottom?: Color; hair?: Color }): void {
    if (!colors || typeof colors !== 'object') return;
    const p = this.rig.palette;
    for (const key of ['skin', 'top', 'bottom', 'hair'] as const) {
      if (colors[key] !== undefined) p[key].copy(toColor(colors[key], '#' + p[key].getHexString(), this.ctx.warn));
    }
    if (colors.skin !== undefined) p.joint.copy(p.skin);
    this.rig.recolor();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private setAction(next: ActionState, at: number): void {
    this.prev = this.cur;
    this.cur = next;
    this.changeT = at;
  }

  private turnTo(yaw: number, now: number): void {
    const from = this.currentYaw(now);
    this.turn = { t0: now, from, to: from + wrapPi(yaw - from), dur: 0.5 };
  }

  private currentYaw(t: number): number {
    if (this.move) return this.moveYaw(this.move, t);
    const tr = this.turn;
    if (tr) return tr.from + (tr.to - tr.from) * smoothstep(tr.t0, tr.t0 + tr.dur, t);
    return this.yaw;
  }

  private moveYaw(m: Move, t: number): number {
    const tau = clamp(t - m.t0, 0, m.dur);
    return m.yaw0 + (m.yaw1 - m.yaw0) * smoothstep(0, Math.min(0.45, m.dur), tau);
  }

  /** Distance along the move at time t (eased start and stop). */
  private moveDist(m: Move, tau: number): number {
    const { v, ramp: r, dur: D, dist } = m;
    if (tau <= 0) return 0;
    if (tau >= D) return dist;
    if (tau < r) return (v * tau * tau) / (2 * r);
    if (tau > D - r) return dist - (v * (D - tau) * (D - tau)) / (2 * r);
    return (v * r) / 2 + v * (tau - r);
  }

  private moveSpeed(m: Move, tau: number): number {
    if (tau <= 0 || tau >= m.dur) return 0;
    if (tau < m.ramp) return tau / m.ramp;
    if (tau > m.dur - m.ramp) return (m.dur - tau) / m.ramp;
    return 1;
  }

  /** Position the body for the active move at time t; returns the walk weight (0–1). */
  private evalMove(t: number): number {
    const m = this.move;
    if (!m) return 0;
    const tau = Math.max(0, t - m.t0);
    const s = this.moveDist(m, tau);
    const x = m.from.x + m.dirX * s;
    const z = m.from.z + m.dirZ * s;
    this.object.position.x = x;
    this.object.position.z = z;
    const g = this.groundAt(x, z);
    this.object.position.y = g ?? m.from.y + (m.to.y - m.from.y) * (s / m.dist);
    this.yaw = this.moveYaw(m, t);
    if (tau >= m.dur) {
      this.finishMove();
      return 0;
    }
    return this.moveSpeed(m, tau);
  }

  private finishMove(): void {
    const m = this.move;
    if (!m) return;
    this.move = null;
    const r = m.resolve;
    m.resolve = null;
    r?.();
  }

  private groundAt(x: number, z: number): number | null {
    const g = this.ctx.terrainInfo;
    if (!g || !this.snap) return null;
    const half = g.size / 2;
    if (Math.abs(x) > half || Math.abs(z) > half) return null;
    return g.heightAt(x, z);
  }

  /** World point to look at: another character's eyes, an object's origin, or a point. */
  private targetPos(target: Vector3 | Object3D, out: Vector3): Vector3 {
    if (!(target as Object3D).isObject3D) return out.copy(target as Vector3);
    const obj = target as Object3D;
    obj.getWorldPosition(out);
    const other = obj.userData.cvCharacter as Character | undefined;
    if (other instanceof Character) out.y += other.eyeHeight;
    return out;
  }

  /** Eye height above the feet in world units (used when another character looks at this one). */
  get eyeHeight(): number {
    return this.rig.props.eyeH * this.scale;
  }

  /** Yaw of a world point relative to where the body faces (+ = to the character's left). */
  private relativeYaw(p: Vector3, t: number): number {
    const o = this.object.position;
    return wrapPi(Math.atan2(p.x - o.x, p.z - o.z) - this.currentYaw(t));
  }

  private lookAngles(target: Vector3 | Object3D | null, t: number, out: { yaw: number; pitch: number }): void {
    out.yaw = 0;
    out.pitch = 0;
    if (!target) return;
    const p = this.targetPos(target, this.tmp2);
    const o = this.object.position;
    const eyeY = o.y + this.rig.props.eyeH * this.scale;
    out.yaw = clamp(this.relativeYaw(p, t), -1.25, 1.25);
    out.pitch = clamp(Math.atan2(eyeY - p.y, Math.hypot(p.x - o.x, p.z - o.z)), -0.5, 0.6);
  }

  private readonly lookA = { yaw: 0, pitch: 0 };
  private readonly lookB = { yaw: 0, pitch: 0 };

  private evalAction(st: ActionState, t: number, out: Pose): void {
    const tau = (t - st.t0) * st.speed;
    const P = this.rig.props;
    switch (st.action) {
      case 'walk':
      case 'run': {
        const run = st.action === 'run';
        const f = (run ? P.runSpeed / P.runStride : P.walkSpeed / P.stride) * Math.PI * 2;
        poseWalk(out, Math.max(0, tau) * f, run);
        break;
      }
      case 'wave':
        poseWave(out, tau, t, this.seed);
        break;
      case 'talk':
        poseTalk(out, tau, t, this.seed);
        break;
      case 'jump':
        poseJump(out, tau, t, this.seed, P);
        break;
      case 'dance':
        poseDance(out, tau, t, this.seed, P);
        break;
      case 'sit':
        poseSit(out, tau, t, this.seed, P, st.seat);
        break;
      default:
        poseIdle(out, t, this.seed);
    }
  }

  private update(t: number): void {
    if (this.removed) return;
    // A user rotation of the object (outside moves/turns) becomes the new facing.
    if (!this.move && !this.turn && Math.abs(this.object.rotation.y - this.lastYawWritten) > 1e-6) {
      this.yaw = this.object.rotation.y - this.out[CH.turn];
    }
    // Timed actions hand back to idle exactly at their end time.
    if (t >= this.cur.until) this.setAction({ action: 'idle', t0: this.cur.until, speed: 1, seat: 0, until: Infinity }, this.cur.until);

    const walkW = this.evalMove(t);
    const m = this.move;
    if (!m && this.turn) {
      this.yaw = this.currentYaw(t);
      if (t >= this.turn.t0 + this.turn.dur) this.turn = null;
    }

    // Action pose with cross-fade from the previous action.
    const out = this.out;
    this.evalAction(this.cur, t, this.poseB);
    const fade = FADE[this.cur.action];
    const ft = t - this.changeT;
    if (this.prev && ft < fade && ft >= 0) {
      this.evalAction(this.prev, t, this.poseA);
      const w = smoothstep(0, fade, ft);
      for (let i = 0; i < CHANNELS; i++) out[i] = this.poseA[i] + (this.poseB[i] - this.poseA[i]) * w;
    } else out.set(this.poseB);

    // Locomotion blends over the action; waving / talking keep their upper body.
    if (walkW > 0 && m) {
      const s = this.moveDist(m, t - m.t0);
      poseWalk(this.poseW, (s / m.stride) * Math.PI * 2, m.run);
      const mask = this.cur.action === 'wave' ? WAVE_MASK : this.cur.action === 'talk' ? TALK_MASK : null;
      for (let i = 0; i < CHANNELS; i++) {
        if (mask && mask.includes(i as never)) continue;
        out[i] += (this.poseW[i] - out[i]) * walkW;
      }
    }

    // Head (and a little torso) toward the look target, blended over 0.4 s.
    if (this.lookTarget || this.lookPrev) {
      this.lookAngles(this.lookTarget, t, this.lookB);
      const w = smoothstep(this.lookT0, this.lookT0 + 0.4, t);
      let yaw = this.lookB.yaw;
      let pitch = this.lookB.pitch;
      if (w < 1) {
        this.lookAngles(this.lookPrev, t, this.lookA);
        yaw = this.lookA.yaw + (yaw - this.lookA.yaw) * w;
        pitch = this.lookA.pitch + (pitch - this.lookA.pitch) * w;
      } else this.lookPrev = null;
      const k = this.lookTarget || w < 1 ? 1 : 0;
      out[CH.hdY] = out[CH.hdY] * (1 - 0.8 * k) + yaw * 0.8 * k;
      out[CH.spY] += yaw * 0.2 * k;
      out[CH.hdX] = out[CH.hdX] * (1 - 0.8 * k) + pitch * 0.8 * k;
    }

    // Mouth: talk pattern, user lip sync value, live voice level while talking.
    let mouth = Math.max(out[CH.mouth], clamp(num(this.mouth, 0), 0, 1));
    if (this.cur.action === 'talk') {
      const level = this.voiceLevel();
      if (level > 0.02) mouth = Math.max(clamp(level * 1.6, 0, 1), clamp(num(this.mouth, 0), 0, 1));
    }

    applyPose(this.rig, out);
    const yaw = this.yaw + out[CH.turn];
    this.object.rotation.y = yaw;
    this.lastYawWritten = yaw;
    if (!m) {
      const g = this.groundAt(this.object.position.x, this.object.position.z);
      if (g !== null) this.object.position.y = g;
    }
    this.rig.mouth.scale.set(1 - 0.25 * mouth, 1 + 3.2 * mouth, 1);
    this.rig.eyes.scale.y = 1 - 0.9 * this.blink(t);
  }

  private voiceLevel(): number {
    const fn = this.ctx.k.services.voiceLevel;
    if (typeof fn !== 'function') return 0;
    try {
      const v = fn(this.name);
      return Number.isFinite(v) ? v : 0;
    } catch {
      return 0;
    }
  }

  /** 0 open … 1 closed: a short blink every ~4 s on a per-character hashed schedule. */
  private blink(t: number): number {
    const period = 3.6 + (this.seed % 1) * 1.6;
    const u = (t + this.seed * 3.7) / period;
    const k = Math.floor(u);
    const at = 0.15 + 0.7 * hash01(k * 31 + Math.floor(this.seed * 1000));
    const d = Math.abs(u - k - at) * period;
    return 1 - smoothstep(0, 0.075, d);
  }

  private dispose(): void {
    if (this.removed) return;
    this.removed = true;
    this.offTicker();
    this.finishMove();
  }
}
