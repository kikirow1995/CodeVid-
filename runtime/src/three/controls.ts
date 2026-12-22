/**
 * Interactive camera controls (interactive mode only): 'orbit' (three's OrbitControls with
 * damping), 'fly' (drag to look, WASD/QE or pinch/two-finger drag to move) and 'firstPerson'
 * (walks on the terrain; on touch the left half of the screen is a move stick, the right
 * half looks around). Grabbing the controls stops scripted camera moves.
 *
 * They listen on the canvas on top of the stage, which changes when effects are switched on or off.
 */
import { Euler, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { StageInternal } from '../kernel';
import type { GroundInfo } from './context';

export interface Controls {
  update(dt: number): void;
  dispose(): void;
}

export type ControlsMode = 'orbit' | 'fly' | 'firstPerson';

export interface ControlsHost {
  readonly camera: PerspectiveCamera;
  readonly cameraMove: { stopAll(): void; readonly target: Vector3; readonly busy: boolean };
  readonly terrainInfo: GroundInfo | null;
}

/** Controls that can move to another element. */
interface Bound extends Controls {
  listen(el: HTMLElement): void;
}

export function createControls(host: ControlsHost, stage: StageInternal, mode: ControlsMode): Controls {
  const controls = mode === 'orbit' ? orbitControls(host) : freeControls(host, mode === 'firstPerson');
  let el = stage.display;
  controls.listen(el);
  return {
    update(dt) {
      if (stage.display !== el) controls.listen((el = stage.display));
      controls.update(dt);
    },
    dispose: () => controls.dispose(),
  };
}

function orbitControls(host: ControlsHost): Bound {
  let c: OrbitControls | null = null;
  return {
    listen(el) {
      c?.dispose();
      c = new OrbitControls(host.camera, el);
      c.target = host.cameraMove.target;
      c.enableDamping = true;
      c.dampingFactor = 0.08;
      c.screenSpacePanning = true;
      c.maxPolarAngle = Math.PI * 0.495;
      c.addEventListener('start', () => host.cameraMove.stopAll());
    },
    update: () => void c?.update(),
    dispose: () => c?.dispose(),
  };
}

const KEYS: Record<string, [number, number, number]> = {
  KeyW: [0, 0, 1], ArrowUp: [0, 0, 1], KeyS: [0, 0, -1], ArrowDown: [0, 0, -1],
  KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0], KeyD: [1, 0, 0], ArrowRight: [1, 0, 0],
  KeyE: [0, 1, 0], Space: [0, 1, 0], KeyQ: [0, -1, 0], KeyC: [0, -1, 0],
};

function freeControls(host: ControlsHost, walk: boolean): Bound {
  const cam = host.camera;
  const euler = new Euler(0, 0, 0, 'YXZ').setFromQuaternion(cam.quaternion);
  let yaw = euler.y;
  let pitch = euler.x;
  const held = new Set<string>();
  const vel = new Vector3();
  const wish = new Vector3();
  const fwd = new Vector3();
  const right = new Vector3();
  const move = new Vector3();
  let fast = false;
  /** True once the user took the camera; a scripted move started later takes it back. */
  let engaged = false;
  let wheel = 0;
  // Touch / pointer state.
  const pointers = new Map<number, { x: number; y: number; sx: number; sy: number; stick: boolean }>();
  let pinch = 0;
  let pan = { x: 0, y: 0 };
  let stick = { x: 0, y: 0 };

  const grab = (): void => {
    if (!engaged) {
      euler.setFromQuaternion(cam.quaternion, 'YXZ');
      yaw = euler.y;
      pitch = euler.x;
    }
    engaged = true;
    host.cameraMove.stopAll();
  };
  const scale = (): number => {
    const g = host.terrainInfo;
    if (walk) return 4;
    const d = cam.position.distanceTo(host.cameraMove.target);
    return MathUtils.clamp(Math.max(d * 0.6, g ? g.size / 25 : 4), 2, 80);
  };

  const onDown = (e: PointerEvent): void => {
    const el = e.currentTarget as HTMLElement;
    grab();
    el.setPointerCapture?.(e.pointerId);
    const r = el.getBoundingClientRect();
    const isStick = walk && e.pointerType === 'touch' && e.clientX - r.left < r.width / 2;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, stick: isStick });
    if (pointers.size === 2) pinch = distance();
  };
  const distance = (): number => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onMove = (e: PointerEvent): void => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (p.stick) {
      stick = { x: MathUtils.clamp((p.x - p.sx) / 60, -1, 1), y: MathUtils.clamp((p.y - p.sy) / 60, -1, 1) };
      return;
    }
    const looking = [...pointers.values()].filter((q) => !q.stick);
    if (looking.length >= 2 && !walk) {
      const d = distance();
      wheel += (d - pinch) * 0.02;
      pinch = d;
      pan = { x: pan.x + dx * 0.5, y: pan.y + dy * 0.5 };
      return;
    }
    yaw -= dx * 0.0042;
    pitch = MathUtils.clamp(pitch - dy * 0.0042, -1.45, 1.45);
  };
  const onUp = (e: PointerEvent): void => {
    const p = pointers.get(e.pointerId);
    if (p?.stick) stick = { x: 0, y: 0 };
    pointers.delete(e.pointerId);
    pinch = distance();
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    grab();
    wheel -= Math.sign(e.deltaY) * 1.5;
  };
  const typing = (): boolean => {
    const a = document.activeElement as HTMLElement | null;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (typing()) return;
    fast = e.shiftKey;
    if (!(e.code in KEYS)) return;
    if (e.type === 'keydown') {
      held.add(e.code);
      grab();
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    } else held.delete(e.code);
  };
  const onBlur = (): void => held.clear();

  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  window.addEventListener('blur', onBlur);

  let unlisten = (): void => undefined;
  const listen = (el: HTMLElement): void => {
    unlisten();
    pointers.clear();
    stick = { x: 0, y: 0 };
    const touchAction = el.style.touchAction;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    unlisten = () => {
      el.style.touchAction = touchAction;
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel);
    };
  };

  return {
    listen,
    update(dt: number): void {
      if (engaged && host.cameraMove.busy) engaged = false;
      if (!engaged) {
        vel.set(0, 0, 0);
        return;
      }
      const step = Math.min(0.1, Math.max(0, dt));
      wish.set(0, 0, 0);
      for (const code of held) {
        const k = KEYS[code];
        wish.x += k[0];
        wish.y += k[1];
        wish.z += k[2];
      }
      wish.x += stick.x;
      wish.z -= stick.y;
      if (walk) wish.y = 0;
      const speed = scale() * (fast ? 2.5 : 1);
      cam.quaternion.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'));
      cam.getWorldDirection(fwd);
      if (walk) fwd.setY(0).normalize();
      right.crossVectors(fwd, cam.up).normalize();
      move.set(0, 0, 0).addScaledVector(fwd, wish.z).addScaledVector(right, wish.x).addScaledVector(cam.up, wish.y);
      if (move.lengthSq() > 1) move.normalize();
      move.multiplyScalar(speed);
      // Smooth acceleration (frame-rate independent).
      vel.lerp(move, 1 - Math.exp(-step * 10));
      cam.position.addScaledVector(vel, step);
      if (wheel !== 0) {
        cam.position.addScaledVector(fwd, wheel * speed * 0.12);
        wheel = 0;
      }
      if (pan.x !== 0 || pan.y !== 0) {
        cam.position.addScaledVector(right, -pan.x * speed * 0.004).addScaledVector(cam.up, pan.y * speed * 0.004);
        pan = { x: 0, y: 0 };
      }
      const g = host.terrainInfo;
      if (g && Math.abs(cam.position.x) < g.size / 2 && Math.abs(cam.position.z) < g.size / 2) {
        const floor = Math.max(g.heightAt(cam.position.x, cam.position.z), g.waterLevel ?? -Infinity);
        if (walk) cam.position.y = floor + 1.7;
        else cam.position.y = Math.max(cam.position.y, floor + 1);
      } else if (walk) cam.position.y = 1.7;
    },
    dispose(): void {
      unlisten();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
    },
  };
}
