/**
 * Clock-driven camera moves. Every move is a pure function of clock time from its start
 * time, so moves are deterministic, survive fast-forward and replay identically. The move
 * with the latest start time that has begun controls the camera; finished one-shot moves
 * release it (snapping to their final pose), so user code can take over afterwards.
 */
import { CatmullRomCurve3, Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { CameraMoves, EaseName, Off } from '../api';
import type { Kernel } from '../kernel';
import type { GroundInfo } from './context';
import { clamp, hash01, num, toV3, type WarnFn } from './util';

type EaseFn = (x: number) => number;

interface Move {
  id: number;
  start: number;
  /** Infinity for continuous moves (orbit, follow). */
  end: number;
  /** Writes position and look target; returns false to skip this frame. */
  pose(t: number, dt: number, pos: Vector3, look: Vector3): boolean;
  resolve?: () => void;
  released: boolean;
}

interface Shake {
  start: number;
  duration: number;
  intensity: number;
  seed: number;
}

const LOCAL_EASE: Record<string, EaseFn> = {
  linear: (x) => x,
  inOutSine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  inOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  outCubic: (x) => 1 - Math.pow(1 - x, 3),
  inCubic: (x) => x * x * x,
  inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
};

export class CameraRig implements CameraMoves {
  /** Point the camera looks at (kept in sync with moves; used for shadows, DOF, controls). */
  readonly target = new Vector3(0, 1, 0);
  private moves: Move[] = [];
  private lookOverride: { start: number; duration: number; from: Vector3; to: Vector3; id: number } | null = null;
  private shakes: Shake[] = [];
  private nextId = 1;
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private readonly shakeOffset = new Vector3();
  private shakeApplied = false;
  private readonly savedPos = new Vector3();

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly k: Kernel,
    private readonly warn: WarnFn,
    private readonly ground: () => GroundInfo | null,
  ) {}

  private now(): number {
    return this.k.clock ? this.k.clock.time : 0;
  }

  private ease(name: unknown, fallback: EaseName): EaseFn {
    const n = typeof name === 'string' ? name : fallback;
    try {
      const api = this.k.cv?.ease;
      if (api && typeof api.get === 'function') {
        const f = api.get(n as EaseName);
        if (typeof f === 'function') return f;
      }
    } catch {
      /* fall through */
    }
    if (typeof name === 'function') return name as EaseFn;
    return LOCAL_EASE[n] ?? LOCAL_EASE[fallback] ?? LOCAL_EASE.linear;
  }

  private add(move: Omit<Move, 'id' | 'released'>): Move {
    const m: Move = { ...move, id: this.nextId++, released: false };
    this.moves.push(m);
    return m;
  }

  private removeMove(m: Move): void {
    const i = this.moves.indexOf(m);
    if (i >= 0) this.moves.splice(i, 1);
    m.resolve?.();
  }

  /** Current look direction × distance → a look point (for moves that keep orientation). */
  private currentForward(out: Vector3): Vector3 {
    this.camera.getWorldDirection(out);
    return out;
  }

  /** Keep the camera above terrain. */
  private clampToGround(p: Vector3): void {
    const g = this.ground();
    if (!g) return;
    const half = g.size / 2;
    if (Math.abs(p.x) > half || Math.abs(p.z) > half) return;
    const floor = Math.max(g.heightAt(p.x, p.z), g.waterLevel ?? -Infinity) + 1.2;
    if (p.y < floor) p.y = floor;
  }

  /** The camera was placed before there was a terrain: if that put it inside a hill, stand it on top. */
  standOnGround(): void {
    const g = this.ground();
    const p = this.camera.position;
    if (!g || Math.abs(p.x) > g.size / 2 || Math.abs(p.z) > g.size / 2) return;
    const floor = g.heightAt(p.x, p.z) + 1.2;
    if (p.y >= floor) return;
    p.y = floor;
    this.camera.lookAt(this.target);
  }

  // ───────────────────────────── public moves ─────────────────────────────

  orbit(target: [number, number, number], opts: { radius?: number; height?: number; speed?: number; start?: number } = {}): Off {
    const tgt = new Vector3(...toV3(target, [0, 0, 0], this.warn, 'orbit target'));
    const cam = this.camera.position;
    const dx = cam.x - tgt.x;
    const dz = cam.z - tgt.z;
    const curR = Math.hypot(dx, dz);
    const radius = num(opts.radius, curR > 0.5 ? curR : 8, 0.1);
    const height = num(opts.height, curR > 0.5 ? cam.y - tgt.y : 2.5);
    const speed = num(opts.speed, 0.25);
    const a0 = num(opts.start, curR > 0.5 ? Math.atan2(dx, dz) : 0);
    const t0 = this.now();
    const m = this.add({
      start: t0,
      end: Infinity,
      pose: (t, _dt, pos, look) => {
        const a = a0 + speed * (t - t0);
        pos.set(tgt.x + Math.sin(a) * radius, tgt.y + height, tgt.z + Math.cos(a) * radius);
        this.clampToGround(pos);
        look.copy(tgt);
        return true;
      },
    });
    return () => this.removeMove(m);
  }

  dolly(from: [number, number, number], to: [number, number, number], opts: { duration?: number; at?: number; ease?: EaseName; lookAt?: [number, number, number] } = {}): Promise<void> {
    const a = new Vector3(...toV3(from, this.camera.position.toArray() as [number, number, number], this.warn, 'dolly from'));
    const b = new Vector3(...toV3(to, a.toArray() as [number, number, number], this.warn, 'dolly to'));
    const duration = num(opts.duration, 3, 0.001);
    const start = num(opts.at, this.now());
    const ease = this.ease(opts.ease, 'inOutSine');
    const fixedLook = opts.lookAt !== undefined ? new Vector3(...toV3(opts.lookAt, [0, 0, 0], this.warn, 'dolly lookAt')) : null;
    // Without lookAt the camera keeps the heading it has when the move begins (captured on
    // the first evaluated frame, so a move scheduled with `at` follows the previous one).
    let fwd: Vector3 | null = null;
    return new Promise<void>((resolve) => {
      this.add({
        start,
        end: start + duration,
        resolve,
        pose: (t, _dt, pos, look) => {
          const p = ease(clamp((t - start) / duration, 0, 1));
          pos.copy(a).lerp(b, p);
          this.clampToGround(pos);
          if (fixedLook) look.copy(fixedLook);
          else {
            fwd ??= this.currentForward(new Vector3());
            look.copy(pos).addScaledVector(fwd, 10);
          }
          return true;
        },
      });
    });
  }

  flyThrough(points: [number, number, number][], opts: { duration?: number; at?: number; lookAt?: [number, number, number]; ease?: EaseName; loop?: boolean } = {}): Promise<void> {
    const pts = (Array.isArray(points) ? points : [])
      .map((p) => toV3(p, [NaN, NaN, NaN]))
      .filter((p) => p.every(Number.isFinite))
      .map((p) => new Vector3(p[0], p[1], p[2]));
    if (pts.length === 0) {
      this.warn('fly:empty', 'cameraMove.flyThrough needs at least 2 points [[x,y,z], …]');
      return Promise.resolve();
    }
    if (pts.length === 1) return this.dolly(this.camera.position.toArray() as [number, number, number], pts[0].toArray() as [number, number, number], opts);
    const loop = !!opts.loop;
    const curve = new CatmullRomCurve3(pts, loop, 'centripetal', 0.5);
    curve.arcLengthDivisions = 400;
    const duration = num(opts.duration, Math.max(4, curve.getLength() / 6), 0.001);
    const start = num(opts.at, this.now());
    const ease = this.ease(opts.ease, loop ? 'linear' : 'inOutSine');
    const fixedLook = opts.lookAt !== undefined ? new Vector3(...toV3(opts.lookAt, [0, 0, 0], this.warn, 'flyThrough lookAt')) : null;
    const tangent = new Vector3();
    const ahead = 0.035;
    return new Promise<void>((resolve) => {
      this.add({
        start,
        end: loop ? Infinity : start + duration,
        resolve,
        pose: (t, _dt, pos, look) => {
          const raw = (t - start) / duration;
          const u = loop ? ((raw % 1) + 1) % 1 : ease(clamp(raw, 0, 1));
          curve.getPointAt(u, pos);
          this.clampToGround(pos);
          if (fixedLook) look.copy(fixedLook);
          else if (loop || u + ahead <= 1) {
            curve.getPointAt(loop ? (u + ahead) % 1 : u + ahead, look);
            // Keep the horizon steady: look ahead along the path but damp the vertical swing.
            look.y = pos.y + (look.y - pos.y) * 0.6;
          } else {
            curve.getTangentAt(1, tangent);
            look.copy(pos).addScaledVector(tangent, 5);
          }
          return true;
        },
      });
    });
  }

  follow(object: unknown, opts: { offset?: [number, number, number]; lerp?: number; lookAhead?: number } = {}): Off {
    const target = resolveObject(object);
    if (!target) {
      this.warn('follow:target', 'cameraMove.follow needs a 3D object (mesh, group or character)');
      return () => undefined;
    }
    const offset = new Vector3(...toV3(opts.offset, [0, 3, 8], this.warn, 'follow offset'));
    const lerpK = num(opts.lerp, 0.1, 0.001, 1);
    const lookAhead = num(opts.lookAhead, 0, 0, 10);
    const desired = new Vector3();
    const prev = new Vector3();
    const vel = new Vector3();
    const wp = new Vector3();
    let started = false;
    const cur = new Vector3();
    const m = this.add({
      start: this.now(),
      end: Infinity,
      pose: (_t, dt, pos, look) => {
        target.getWorldPosition(wp);
        desired.copy(wp).add(offset);
        if (!started) {
          cur.copy(desired);
          prev.copy(wp);
          started = true;
        } else {
          const k = 1 - Math.pow(1 - lerpK, Math.max(0, dt) * 60);
          cur.lerp(desired, k);
          if (dt > 0) vel.copy(wp).sub(prev).divideScalar(dt);
          prev.copy(wp);
        }
        pos.copy(cur);
        this.clampToGround(pos);
        look.copy(wp).addScaledVector(vel, lookAhead);
        look.y += 0.8;
        return true;
      },
    });
    return () => this.removeMove(m);
  }

  crane(opts: { target: [number, number, number]; fromHeight: number; toHeight: number; radius?: number; duration?: number; at?: number }): Promise<void> {
    const o = opts ?? ({} as typeof opts);
    const tgt = new Vector3(...toV3(o.target, [0, 0, 0], this.warn, 'crane target'));
    const h0 = num(o.fromHeight, 0.5);
    const h1 = num(o.toHeight, 8);
    const duration = num(o.duration, 4, 0.001);
    const start = num(o.at, this.now());
    const ease = this.ease('inOutSine', 'inOutSine');
    // Angle (and radius, unless given) come from where the camera is when the crane begins,
    // so a crane scheduled after another move continues from that move's last pose.
    let a0 = NaN;
    let radius = NaN;
    return new Promise<void>((resolve) => {
      this.add({
        start,
        end: start + duration,
        resolve,
        pose: (t, _dt, pos, look) => {
          if (Number.isNaN(a0)) {
            const cam = this.camera.position;
            const curR = Math.hypot(cam.x - tgt.x, cam.z - tgt.z);
            radius = num(o.radius, curR > 0.5 ? curR : 8, 0.1);
            a0 = curR > 0.5 ? Math.atan2(cam.x - tgt.x, cam.z - tgt.z) : 0;
          }
          const p = ease(clamp((t - start) / duration, 0, 1));
          const a = a0 + p * 0.35;
          pos.set(tgt.x + Math.sin(a) * radius, tgt.y + h0 + (h1 - h0) * p, tgt.z + Math.cos(a) * radius);
          this.clampToGround(pos);
          look.copy(tgt);
          return true;
        },
      });
    });
  }

  shake(intensity?: number, duration?: number): void {
    this.shakes.push({
      start: this.now(),
      duration: num(duration, 0.5, 0.01, 30),
      intensity: num(intensity, 0.5, 0, 10),
      seed: this.shakes.length * 7.31 + 1,
    });
  }

  lookAt(target: [number, number, number], duration?: number): void {
    const to = new Vector3(...toV3(target, [0, 0, 0], this.warn, 'lookAt target'));
    this.lookOverride = { start: this.now(), duration: num(duration, 0, 0), from: this.target.clone(), to, id: this.nextId++ };
    if (!(this.lookOverride.duration > 0)) this.target.copy(to);
    if (!this.activeMove(this.now())) this.camera.lookAt(this.target);
  }

  /** Stop every move (pending promises resolve). Used when the user grabs the controls. */
  stopAll(): void {
    const all = this.moves.slice();
    this.moves.length = 0;
    for (const m of all) m.resolve?.();
    this.lookOverride = null;
  }

  // ───────────────────────────── per frame ─────────────────────────────

  private activeMove(t: number): Move | null {
    let best: Move | null = null;
    for (const m of this.moves) {
      if (m.start > t || m.released) continue;
      if (!best || m.start > best.start || (m.start === best.start && m.id > best.id)) best = m;
    }
    return best;
  }

  /** Update phase: evaluate the controlling move and the look override. */
  update(t: number, dt: number): void {
    const move = this.activeMove(t);
    let wrote = false;
    if (move) {
      const done = t >= move.end;
      const tt = done ? move.end : t;
      if (move.pose(tt, dt, this.pos, this.look)) {
        this.camera.position.copy(this.pos);
        this.target.copy(this.look);
        wrote = true;
      }
      if (done) {
        move.released = true;
        move.resolve?.();
        move.resolve = undefined;
      }
    }
    const lo = this.lookOverride;
    if (lo && t >= lo.start && (!move || lo.id > move.id)) {
      const p = lo.duration > 0 ? clamp((t - lo.start) / lo.duration, 0, 1) : 1;
      const e = p * p * (3 - 2 * p);
      this.target.copy(lo.from).lerp(lo.to, e);
      wrote = true;
    }
    if (wrote) this.camera.lookAt(this.target);
    else this.syncTargetFromCamera();
    // Resolve one-shot moves that ended while another move had control.
    for (const m of this.moves) {
      if (!m.released && m.end !== Infinity && t >= m.end && m !== move) {
        m.released = true;
        m.resolve?.();
        m.resolve = undefined;
      }
    }
    if (this.moves.length > 32) this.moves = this.moves.filter((m) => !m.released || m === move);
  }

  /** When nothing drives the camera, track where it looks (user code may move it). */
  private syncTargetFromCamera(): void {
    const dist = Math.max(1, this.camera.position.distanceTo(this.target));
    this.currentForward(this.look);
    this.target.copy(this.camera.position).addScaledVector(this.look, dist);
  }

  /** Draw phase: add the shake offset for this render (call restoreShake after). */
  applyShake(t: number): void {
    this.shakeApplied = false;
    if (!this.shakes.length) return;
    let ox = 0, oy = 0, oz = 0, roll = 0;
    this.shakes = this.shakes.filter((s) => t < s.start + s.duration || t < s.start);
    for (const s of this.shakes) {
      if (t < s.start) continue;
      const p = (t - s.start) / s.duration;
      const amp = s.intensity * (1 - p) * (1 - p);
      const f = (t - s.start) * 24;
      const n = (o: number): number => smoothNoise(f + o + s.seed) * 2 - 1;
      ox += n(0) * amp * 0.12;
      oy += n(13.7) * amp * 0.1;
      oz += n(27.1) * amp * 0.06;
      roll += n(41.3) * amp * 0.02;
    }
    if (ox === 0 && oy === 0 && oz === 0) return;
    this.savedPos.copy(this.camera.position);
    this.shakeOffset.set(ox, oy, oz).applyQuaternion(this.camera.quaternion);
    this.camera.position.add(this.shakeOffset);
    this.camera.rotateZ(roll);
    this.camera.updateMatrixWorld();
    this.shakeRoll = roll;
    this.shakeApplied = true;
  }

  private shakeRoll = 0;

  restoreShake(): void {
    if (!this.shakeApplied) return;
    this.camera.rotateZ(-this.shakeRoll);
    this.camera.position.copy(this.savedPos);
    this.camera.updateMatrixWorld();
    this.shakeApplied = false;
  }

  get busy(): boolean {
    return this.moves.some((m) => !m.released);
  }
}

/** Smooth 1D value noise in [0,1]. */
function smoothNoise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash01(i) * (1 - u) + hash01(i + 1) * u;
}

/** Object3D, Character3D-like ({ object }) or anything with a position vector. */
export function resolveObject(v: unknown): Object3D | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { isObject3D?: boolean; object?: unknown };
  if (o.isObject3D) return v as Object3D;
  if (o.object && (o.object as { isObject3D?: boolean }).isObject3D) return o.object as Object3D;
  return null;
}
