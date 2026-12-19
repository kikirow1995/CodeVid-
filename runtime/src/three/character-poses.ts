/**
 * Procedural character animation. A pose is a Float32Array of channels (angles in radians,
 * offsets in world units at scale 1). Every pose function is pure: (time, params) → pose,
 * so animation is deterministic, survives seeking and exports frame-exactly.
 *
 * Channel conventions (character faces +Z, left = +X):
 *   *X on limbs   = swing forward (+) / back (−)
 *   *Z on limbs   = raise sideways, away from the body (+)
 *   el / kn       = elbow / knee flexion (+)
 *   sp / hd X     = lean / nod forward (+);  Y = turn to the character's left (+)
 */
import type { Proportions, Rig } from './character-rig';
import { clamp, hash01, smoothstep } from './util';

export const CH = {
  hipY: 0, hipX: 1, hipRX: 2, hipRY: 3, hipRZ: 4,
  spX: 5, spY: 6, spZ: 7,
  hdX: 8, hdY: 9, hdZ: 10,
  shLX: 11, shLY: 12, shLZ: 13, elL: 14, elLZ: 15,
  shRX: 16, shRY: 17, shRZ: 18, elR: 19, elRZ: 20,
  thLX: 21, thLZ: 22, knL: 23,
  thRX: 24, thRZ: 25, knR: 26,
  mouth: 27,
  /** Extra body yaw (dance spins). */
  turn: 28,
} as const;
export const CHANNELS = 29;

export type Pose = Float32Array;
export const newPose = (): Pose => new Float32Array(CHANNELS);

/** Channels a waving / talking upper body keeps while the legs walk. */
export const WAVE_MASK = [CH.shRX, CH.shRY, CH.shRZ, CH.elR, CH.elRZ, CH.hdZ];
export const TALK_MASK = [CH.mouth, CH.shRX, CH.shRZ, CH.elR, CH.hdX];

/** Duration of the one-shot jump at speed 1 (seconds). */
export const JUMP_TIME = 1.05;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smooth 1D value noise in [0,1]. */
function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash01(i) * (1 - u) + hash01(i + 1) * u;
}

/**
 * Two-bone leg IK in the sagittal plane: put the ankle `footZ` ahead of the hip, on the
 * ground, given the current hip drop (o[hipY]). Knees bend forward.
 */
function plantLeg(o: Pose, left: boolean, P: Proportions, footZ: number): void {
  const a = P.thigh;
  const b = P.shin;
  const ankle = P.hipH - 0.02 - a - b;
  const hipJoint = P.hipH + o[CH.hipY] - 0.02;
  const dy = ankle - hipJoint;
  const c = clamp(Math.hypot(dy, footZ), Math.abs(a - b) + 1e-3, a + b - 1e-4);
  const toward = Math.atan2(footZ, -dy);
  const alpha = Math.acos(clamp((a * a + c * c - b * b) / (2 * a * c), -1, 1));
  const knee = Math.PI - Math.acos(clamp((a * a + b * b - c * c) / (2 * a * b), -1, 1));
  o[left ? CH.thLX : CH.thRX] = toward + alpha;
  o[left ? CH.knL : CH.knR] = knee;
}

export function poseIdle(o: Pose, t: number, seed: number): void {
  o.fill(0);
  const br = Math.sin(t * 1.6 + seed);
  const sw = Math.sin(t * 0.42 + seed * 2);
  o[CH.hipY] = 0.004 * br - 0.004;
  o[CH.hipX] = 0.014 * sw;
  o[CH.hipRZ] = 0.016 * sw;
  o[CH.spX] = 0.015 + 0.012 * br;
  o[CH.spZ] = -0.022 * sw;
  o[CH.hdX] = -0.015 + 0.012 * Math.sin(t * 0.8 + seed);
  o[CH.hdY] = 0.24 * (noise1(t * 0.16 + seed * 10) - 0.5);
  o[CH.hdZ] = 0.02 * sw;
  o[CH.shLZ] = o[CH.shRZ] = 0.08 + 0.012 * br;
  o[CH.shLX] = o[CH.shRX] = 0.04;
  o[CH.elL] = o[CH.elR] = 0.14 + 0.02 * br;
  // Weight shift: legs counter-rotate so the feet stay planted while the hips sway.
  o[CH.thLZ] = 0.03 - 0.017 * sw;
  o[CH.thRZ] = 0.03 + 0.017 * sw;
  o[CH.knL] = 0.04 + 0.03 * Math.max(0, -sw);
  o[CH.knR] = 0.04 + 0.03 * Math.max(0, sw);
}

/** Walk / run cycle at phase `phi` (radians; one cycle = two steps). */
export function poseWalk(o: Pose, phi: number, run: boolean): void {
  o.fill(0);
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const A = run ? 0.78 : 0.44;
  o[CH.thLX] = A * s;
  o[CH.thRX] = -A * s;
  const kA = run ? 1.5 : 0.85;
  o[CH.knL] = 0.06 + kA * Math.pow(Math.max(0, Math.cos(phi - 0.4)), 1.7);
  o[CH.knR] = 0.06 + kA * Math.pow(Math.max(0, Math.cos(phi + Math.PI - 0.4)), 1.7);
  o[CH.hipY] = run ? -0.075 + 0.06 * Math.abs(c) : -0.035 * s * s;
  o[CH.hipX] = -0.02 * c * (run ? 0.4 : 1);
  o[CH.hipRY] = -0.09 * s;
  o[CH.hipRZ] = 0.03 * c;
  o[CH.spX] = run ? 0.24 : 0.05;
  o[CH.spY] = 0.13 * s;
  o[CH.hdX] = run ? -0.16 : -0.03;
  o[CH.hdY] = -0.5 * (o[CH.spY] + o[CH.hipRY]);
  const aA = run ? 0.95 : 0.42;
  o[CH.shLX] = -aA * s;
  o[CH.shRX] = aA * s;
  o[CH.shLZ] = o[CH.shRZ] = run ? 0.12 : 0.07;
  const eB = run ? 1.35 : 0.2;
  const eA = run ? 0.25 : 0.35;
  o[CH.elL] = eB + eA * Math.max(0, -s);
  o[CH.elR] = eB + eA * Math.max(0, s);
  o[CH.thLZ] = o[CH.thRZ] = 0.02;
}

export function poseWave(o: Pose, tau: number, t: number, seed: number): void {
  poseIdle(o, t, seed);
  const up = smoothstep(0, 0.35, tau);
  const w = Math.sin(tau * 9);
  o[CH.shRZ] = mix(o[CH.shRZ], 1.95 + 0.05 * Math.sin(tau * 2), up);
  o[CH.shRX] = mix(o[CH.shRX], 0.28, up);
  o[CH.elR] = mix(o[CH.elR], 0.12, up);
  o[CH.elRZ] = (0.95 + 0.42 * w) * up;
  o[CH.hdZ] += 0.07 * up;
  o[CH.hdX] -= 0.03 * up;
  o[CH.spZ] += 0.04 * up;
}

export function poseTalk(o: Pose, tau: number, t: number, seed: number): void {
  poseIdle(o, t, seed);
  const phrase = smoothstep(-0.55, -0.2, Math.sin(tau * 0.85 + seed));
  const syl = 0.5 + 0.5 * Math.sin(tau * 12.5 + 2.2 * Math.sin(tau * 3.3 + seed));
  o[CH.mouth] = phrase * (0.12 + 0.88 * syl * syl);
  o[CH.hdX] += 0.035 * Math.sin(tau * 2.4 + seed) * phrase;
  o[CH.hdY] = 0.6 * o[CH.hdY] + 0.08 * Math.sin(tau * 0.7 + seed);
  o[CH.hdZ] += 0.025 * Math.sin(tau * 1.3);
  const g = 0.5 + 0.5 * Math.sin(tau * 1.1 + seed * 3);
  o[CH.shRX] = 0.25 + 0.35 * g;
  o[CH.shRZ] = 0.14;
  o[CH.elR] = 0.9 + 0.5 * g + 0.12 * Math.sin(tau * 3.1) * phrase;
  o[CH.shLX] = 0.15 + 0.2 * (1 - g);
  o[CH.elL] = 0.55 + 0.35 * (1 - g);
  o[CH.spY] += 0.05 * Math.sin(tau * 0.6);
}

/** One jump (crouch, take-off, airborne, landing) over JUMP_TIME seconds of `tau`. */
export function poseJump(o: Pose, tau: number, t: number, seed: number, P: Proportions): void {
  poseIdle(o, t, seed);
  const u = clamp(tau / JUMP_TIME, 0, 1);
  const height = P.hipH * 0.55;
  let crouch = 0;
  let air = 0;
  let h = 0;
  if (u < 0.24) crouch = Math.sin((u / 0.24) * Math.PI * 0.5);
  else if (u < 0.78) {
    const v = (u - 0.24) / 0.54;
    h = 4 * height * v * (1 - v);
    air = Math.sin(v * Math.PI);
    crouch = Math.max(0, 1 - v * 5);
  } else crouch = Math.sin(((u - 0.78) / 0.22) * Math.PI) * 0.9;
  o[CH.hipY] = -0.2 * crouch * (P.hipH / 0.93);
  if (h > 0) {
    // Airborne: tuck the legs; the hip height carries the body up.
    o[CH.hipY] += h;
    o[CH.thLX] = o[CH.thRX] = 0.25 + 0.5 * air;
    o[CH.knL] = o[CH.knR] = 0.25 + 0.95 * air;
  } else {
    plantLeg(o, true, P, 0.03);
    plantLeg(o, false, P, 0.03);
  }
  o[CH.spX] = 0.32 * crouch - 0.05 * air;
  const armsUp = smoothstep(0.2, 0.36, u) * (1 - smoothstep(0.62, 0.8, u));
  o[CH.shLX] = o[CH.shRX] = -0.7 * crouch * (1 - armsUp) + 2.6 * armsUp;
  o[CH.shLZ] = o[CH.shRZ] = 0.15 + 0.25 * armsUp;
  o[CH.elL] = o[CH.elR] = 0.3;
  o[CH.hdX] = -0.1 * air + 0.15 * crouch;
}

/** Sit on the ground (seat ≤ 0.2) or on a seat of the given height (world units at scale 1). */
export function poseSit(o: Pose, _tau: number, t: number, seed: number, P: Proportions, seat: number): void {
  o.fill(0);
  const br = Math.sin(t * 1.6 + seed);
  if (seat > 0.2) {
    o[CH.hipY] = seat + 0.07 - P.hipH;
    o[CH.thLX] = o[CH.thRX] = 1.5;
    o[CH.knL] = o[CH.knR] = 1.5;
    o[CH.thLZ] = o[CH.thRZ] = 0.08;
    o[CH.spX] = 0.06 + 0.01 * br;
    o[CH.shLX] = o[CH.shRX] = 0.55;
    o[CH.elL] = o[CH.elR] = 0.85;
    o[CH.shLZ] = o[CH.shRZ] = 0.12;
  } else {
    o[CH.hipY] = 0.11 - P.hipH;
    plantLeg(o, true, P, P.thigh * 1.05);
    plantLeg(o, false, P, P.thigh * 1.55);
    o[CH.thLZ] = 0.14;
    o[CH.thRZ] = 0.1;
    o[CH.spX] = -0.16 + 0.012 * br;
    o[CH.shLX] = o[CH.shRX] = -0.5;
    o[CH.shLZ] = o[CH.shRZ] = 0.3;
    o[CH.elL] = o[CH.elR] = 0.06;
    o[CH.hdX] = 0.1;
  }
  o[CH.hdY] = 0.24 * (noise1(t * 0.16 + seed * 10) - 0.5);
  o[CH.hdX] += 0.012 * Math.sin(t * 0.8 + seed);
}

/** 120 bpm dance: bounce on the beat, three arm routines, a spin every 24 beats. */
export function poseDance(o: Pose, tau: number, _t: number, _seed: number, P: Proportions): void {
  o.fill(0);
  const b = Math.max(0, tau) * 2;
  const s = Math.sin(Math.PI * b);
  const dip = 0.5 + 0.5 * Math.cos(2 * Math.PI * b);
  o[CH.hipY] = -0.07 * dip * (P.hipH / 0.93);
  o[CH.hipX] = 0.05 * s;
  o[CH.hipRZ] = -0.07 * s;
  o[CH.spZ] = 0.11 * s;
  o[CH.spX] = 0.06 * dip;
  o[CH.hdZ] = -0.08 * s;
  o[CH.hdX] = 0.1 * dip;
  plantLeg(o, true, P, 0.02 + 0.06 * Math.max(0, s));
  plantLeg(o, false, P, 0.02 + 0.06 * Math.max(0, -s));
  o[CH.thLZ] = 0.1 - 0.05 * s;
  o[CH.thRZ] = 0.1 + 0.05 * s;

  const sec = Math.floor(b / 8);
  const into = b - sec * 8;
  const blend = smoothstep(0, 0.6, into);
  armsFor(sec % 3, b, s, o, 1);
  if (blend < 1 && sec > 0) {
    // Cross-fade the arm routine at section boundaries.
    const keep = tmpArms;
    for (let i = 0; i < ARM_CHANNELS.length; i++) keep[i] = o[ARM_CHANNELS[i]];
    armsFor((sec - 1) % 3, b, s, o, 1);
    for (let i = 0; i < ARM_CHANNELS.length; i++) {
      const ch = ARM_CHANNELS[i];
      o[ch] = mix(o[ch], keep[i], blend);
    }
  }
  // Spin during the last two beats of every 24.
  const cyc = b % 24;
  o[CH.turn] = cyc > 22 ? Math.PI * 2 * smoothstep(22, 24, cyc) : 0;
}

const ARM_CHANNELS = [CH.shLX, CH.shLZ, CH.elL, CH.elLZ, CH.shRX, CH.shRZ, CH.elR, CH.elRZ];
const tmpArms = new Float32Array(ARM_CHANNELS.length);

function armsFor(routine: number, b: number, s: number, o: Pose, w: number): void {
  if (routine === 0) {
    // Pump: elbows bent, alternate punches.
    o[CH.shLX] = (0.5 + 0.8 * Math.max(0, s)) * w;
    o[CH.shRX] = (0.5 + 0.8 * Math.max(0, -s)) * w;
    o[CH.elL] = o[CH.elR] = 1.5 * w;
    o[CH.shLZ] = o[CH.shRZ] = 0.2 * w;
    o[CH.elLZ] = o[CH.elRZ] = 0;
  } else if (routine === 1) {
    // Hands up, swaying.
    o[CH.shLZ] = (2.5 + 0.25 * s) * w;
    o[CH.shRZ] = (2.5 - 0.25 * s) * w;
    o[CH.shLX] = o[CH.shRX] = 0.3 * w;
    o[CH.elL] = o[CH.elR] = 0.2 * w;
    o[CH.elLZ] = 0.35 * s * w;
    o[CH.elRZ] = -0.35 * s * w;
  } else {
    // Disco point: right arm up / down on alternate beats, left hand on the hip.
    const up = 0.5 + 0.5 * Math.sin(Math.PI * (b - 0.5));
    o[CH.shRZ] = mix(0.55, 2.55, up) * w;
    o[CH.shRX] = 0.35 * w;
    o[CH.elR] = 0.08 * w;
    o[CH.elRZ] = 0;
    o[CH.shLZ] = 0.75 * w;
    o[CH.shLX] = -0.25 * w;
    o[CH.elL] = 1.7 * w;
    o[CH.elLZ] = 0;
  }
}

/** Write a pose into the rig's joints. */
export function applyPose(rig: Rig, o: Pose): void {
  const P = rig.props;
  rig.hips.position.set(o[CH.hipX], P.hipH + o[CH.hipY], 0);
  rig.hips.rotation.set(o[CH.hipRX], o[CH.hipRY], o[CH.hipRZ]);
  rig.spine.rotation.set(o[CH.spX], o[CH.spY], o[CH.spZ]);
  rig.head.rotation.set(o[CH.hdX] * 0.75, o[CH.hdY] * 0.75, o[CH.hdZ]);
  rig.neck.rotation.set(o[CH.hdX] * 0.25, o[CH.hdY] * 0.25, 0);
  rig.shoulderL.rotation.set(-o[CH.shLX], o[CH.shLY], o[CH.shLZ]);
  rig.shoulderR.rotation.set(-o[CH.shRX], -o[CH.shRY], -o[CH.shRZ]);
  rig.elbowL.rotation.set(-o[CH.elL], 0, o[CH.elLZ]);
  rig.elbowR.rotation.set(-o[CH.elR], 0, -o[CH.elRZ]);
  rig.hipL.rotation.set(-o[CH.thLX], 0, o[CH.thLZ]);
  rig.hipR.rotation.set(-o[CH.thRX], 0, -o[CH.thRZ]);
  rig.kneeL.rotation.set(o[CH.knL], 0, 0);
  rig.kneeR.rotation.set(o[CH.knR], 0, 0);
}
