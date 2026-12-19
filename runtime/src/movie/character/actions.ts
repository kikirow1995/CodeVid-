import type { CharacterAction, Expression } from '../../api';
import { EASES } from '../util/ease';
import { noise1 } from '../util/rng';
import { clamp, lerp, smoothstep } from '../util/validate';
import { POSE_KEYS, newPose, type Pose } from './types';

const TAU = Math.PI * 2;
const NEUTRAL = newPose();

export interface ActionInput {
  /** Seconds since this action started. */
  t: number;
  /** Absolute clock time + personal phase offset (idle overlays). */
  T: number;
  /** Locomotion phase in cycles (walk/run); distance-driven while moving. */
  cycle: number;
  seed: number;
}

/** Gait cycles per second when an action plays in place (no travel). */
export const GAIT_HZ = { walk: 1.05, run: 1.55 } as const;
/** Travel per gait cycle as a fraction of body height (keeps feet from sliding). */
export const STRIDE = { walk: 0.62, run: 1.15 } as const;

function reset(out: Pose): Pose {
  for (const k of POSE_KEYS) out[k] = NEUTRAL[k];
  return out;
}

function breathing(out: Pose, T: number, amount = 1): void {
  const b = Math.sin((TAU * T) / 3.6);
  out.breathe = b * amount;
  out.shrug += 0.35 * b * amount;
}

function idle(a: ActionInput, o: Pose): void {
  const T = a.T;
  breathing(o, T);
  const sway = Math.sin((TAU * T) / 5.3);
  o.turn = 0.72;
  o.lean = 0.02 + 0.014 * sway;
  o.dx = 0.7 * sway;
  o.headTilt = 0.035 * Math.sin((TAU * T) / 4.1 + 1);
  o.shN = 0.1 + 0.03 * Math.sin((TAU * T) / 3.6 + 0.6);
  o.shF = -0.09 - 0.025 * Math.sin((TAU * T) / 3.6 + 0.9);
  o.elN = 0.2;
  o.elF = 0.16;
  o.hipN = 0.1 + 0.02 * sway;
  o.hipF = -0.12 + 0.02 * sway;
  // occasional glances
  o.lookX = 0.55 * Math.round(noise1(a.seed + 11, T / 2.6) * 1.6) * 0.6;
  o.lookY = 0.15 * noise1(a.seed + 23, T / 3.1);
}

function walk(a: ActionInput, o: Pose): void {
  const ph = TAU * a.cycle;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  o.turn = 1;
  o.lean = 0.07;
  o.hipN = 0.42 * s + 0.03;
  o.hipF = -0.42 * s + 0.03;
  o.knN = 0.08 + 0.78 * Math.pow(Math.max(0, c), 2);
  o.knF = 0.08 + 0.78 * Math.pow(Math.max(0, -c), 2);
  o.shN = -0.4 * s + 0.06;
  o.shF = 0.4 * s + 0.06;
  o.elN = 0.22 + 0.42 * Math.max(0, -s);
  o.elF = 0.22 + 0.42 * Math.max(0, s);
  o.headNod = 0.02 * Math.sin(2 * ph);
  o.shrug = 0.5 * Math.cos(2 * ph);
  o.breathe = 0.3 * Math.sin((TAU * a.T) / 3.6);
}

function run(a: ActionInput, o: Pose): void {
  const ph = TAU * a.cycle;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  o.turn = 1;
  o.lean = 0.22;
  o.hipN = 0.72 * s + 0.12;
  o.hipF = -0.72 * s + 0.12;
  o.knN = 0.22 + 1.45 * Math.pow(Math.max(0, Math.sin(ph + 2.2)), 1.6);
  o.knF = 0.22 + 1.45 * Math.pow(Math.max(0, Math.sin(ph + 2.2 + Math.PI)), 1.6);
  o.shN = -0.85 * s + 0.25;
  o.shF = 0.85 * s + 0.25;
  o.elN = 1.45 + 0.2 * s;
  o.elF = 1.45 - 0.2 * s;
  o.air = 3.2 * Math.pow(Math.max(0, -Math.cos(2 * ph + 0.5)), 1.5);
  o.headNod = -0.14 + 0.03 * Math.sin(2 * ph);
  o.shrug = 0.6 * Math.cos(2 * ph);
  o.sy = 1 + 0.025 * Math.cos(2 * ph);
  o.sx = 1 - 0.02 * Math.cos(2 * ph);
  void c;
}

interface Key {
  u: number;
  v: Partial<Pose>;
}

/** Evaluate sparse pose keyframes (fields missing from a key keep the neutral value). */
function keyed(keys: Key[], u: number, o: Pose, fields: (keyof Pose)[]): void {
  let i = 0;
  while (i < keys.length - 2 && u > keys[i + 1].u) i++;
  const k0 = keys[i];
  const k1 = keys[i + 1];
  const w = smoothstep(k0.u, k1.u, u);
  for (const f of fields) {
    const a = k0.v[f] ?? NEUTRAL[f];
    const b = k1.v[f] ?? NEUTRAL[f];
    o[f] = a + (b - a) * w;
  }
}

const JUMP_KEYS: Key[] = [
  { u: 0, v: { knN: 0.05, knF: 0.05 } },
  { u: 0.2, v: { hipN: 0.62, knN: 1.2, hipF: 0.55, knF: 1.15, lean: 0.3, shN: -0.75, shF: -0.85, elN: 0.3, elF: 0.3, sy: 0.9, sx: 1.07, headNod: 0.12 } },
  { u: 0.29, v: { hipN: 0.04, knN: 0.04, hipF: -0.04, knF: 0.04, lean: -0.04, shN: 2.75, shF: 2.6, elN: 0.15, elF: 0.2, sy: 1.12, sx: 0.93, headNod: -0.1 } },
  { u: 0.5, v: { hipN: 0.7, knN: 1.35, hipF: 0.5, knF: 1.2, lean: 0.05, shN: 2.4, shF: 2.2, elN: 0.5, elF: 0.5, sy: 1, sx: 1, headNod: -0.05 } },
  { u: 0.72, v: { hipN: 0.25, knN: 0.25, hipF: 0.1, knF: 0.2, lean: 0, shN: 1.5, shF: 1.3, elN: 0.3, elF: 0.3, sy: 1.06, sx: 0.96 } },
  { u: 0.8, v: { hipN: 0.55, knN: 1.0, hipF: 0.5, knF: 0.95, lean: 0.24, shN: 0.55, shF: 0.45, elN: 0.4, elF: 0.4, sy: 0.9, sx: 1.08, headNod: 0.08 } },
  { u: 0.97, v: {} },
  { u: 1, v: {} },
];
const JUMP_FIELDS: (keyof Pose)[] = ['hipN', 'knN', 'hipF', 'knF', 'lean', 'shN', 'shF', 'elN', 'elF', 'sy', 'sx', 'headNod'];
export const JUMP_PERIOD = 1.3;

function jump(a: ActionInput, o: Pose): void {
  const u = (a.t % JUMP_PERIOD) / JUMP_PERIOD;
  o.turn = 0.7;
  keyed(JUMP_KEYS, u, o, JUMP_FIELDS);
  const v = (u - 0.29) / (0.78 - 0.29);
  o.air = v > 0 && v < 1 ? 40 * 4 * v * (1 - v) : 0;
}

function wave(a: ActionInput, o: Pose): void {
  breathing(o, a.T, 0.6);
  const raise = EASES.outBack(clamp(a.t / 0.35));
  const w = Math.sin((TAU * a.t) / 0.62);
  o.turn = 0.55;
  o.shN = lerp(0.2, 2.55, raise) + 0.04 * w;
  o.elN = lerp(0.2, 0.6 + 0.5 * w, raise);
  o.shF = -0.06;
  o.elF = 0.18;
  o.headTilt = 0.09 + 0.03 * Math.sin((TAU * a.t) / 1.24);
  o.dx = 0.7 * Math.sin((TAU * a.t) / 1.24);
  o.lean = -0.01;
  o.lookX = 0.2;
}

function talk(a: ActionInput, o: Pose): void {
  breathing(o, a.T, 0.6);
  const t = a.t + a.seed * 0.37;
  const g1 = Math.sin((TAU * t) / 1.9);
  const g2 = Math.sin((TAU * t) / 1.27 + 1.7);
  const g3 = noise1(a.seed + 5, t * 0.9);
  o.turn = 0.62;
  o.shN = 0.6 + 0.22 * g1 + 0.12 * g3;
  o.elN = 1.3 + 0.32 * g2;
  o.shF = 0.22 + 0.14 * Math.sin((TAU * t) / 2.5 + 2);
  o.elF = 0.75 + 0.3 * Math.sin((TAU * t) / 1.7);
  o.headNod = 0.035 * Math.sin((TAU * t) / 0.85);
  o.headTilt = 0.045 * Math.sin((TAU * t) / 2.2);
  o.lean = 0.03 + 0.015 * g1;
  o.talk = 1;
}

const BEAT = 60 / 118;

function dance(a: ActionInput, o: Pose): void {
  const ph = (TAU * a.t) / BEAT;
  const bounce = 0.5 + 0.5 * Math.cos(ph);
  const sway = Math.sin((Math.PI * a.t) / BEAT);
  const arms = Math.sin((Math.PI * a.t) / (2 * BEAT));
  o.turn = 0.32;
  o.knN = o.knF = 0.12 + 0.5 * (1 - bounce);
  o.hipN = 0.1 + 0.25 * (1 - bounce) + 0.08 * sway;
  o.hipF = 0.1 + 0.25 * (1 - bounce) - 0.08 * sway;
  o.dx = 4 * sway;
  o.lean = 0.07 * sway;
  o.shN = 1.55 + 1.15 * arms;
  o.elN = 0.65 - 0.35 * arms;
  o.shF = 1.55 - 1.15 * arms;
  o.elF = 0.65 + 0.35 * arms;
  o.headTilt = -0.13 * sway;
  o.headNod = 0.06 * Math.cos(ph);
  o.sy = 1 - 0.035 * (1 - bounce);
  o.sx = 1 + 0.03 * (1 - bounce);
  o.mouth = 0.35;
}

function sit(a: ActionInput, o: Pose): void {
  breathing(o, a.T);
  o.turn = 0.8;
  o.hipN = 1.52;
  o.knN = 1.52;
  o.hipF = 1.42;
  o.knF = 1.36;
  o.lean = -0.05 + 0.01 * Math.sin((TAU * a.T) / 5);
  o.shN = 0.78;
  o.elN = 0.3;
  o.shF = 0.66;
  o.elF = 0.42;
  o.headTilt = 0.04 * Math.sin((TAU * a.T) / 4.4);
  o.lookX = 0.3 * noise1(a.seed + 3, a.T / 3);
}

function cheer(a: ActionInput, o: Pose): void {
  const ph = (TAU * a.t) / 0.62;
  const p = 0.5 + 0.5 * Math.sin(ph);
  const hop = Math.pow(Math.max(0, Math.sin(ph)), 2);
  o.turn = 0.18;
  o.shN = 2.62 + 0.14 * p;
  o.elN = 0.08 + 0.28 * (1 - p);
  o.shF = 2.62 + 0.14 * p;
  o.elF = 0.08 + 0.28 * (1 - p);
  o.air = 7 * hop;
  o.knN = o.knF = 0.12 + 0.35 * (1 - hop);
  o.hipN = 0.12 + 0.2 * (1 - hop);
  o.hipF = 0.08 + 0.2 * (1 - hop);
  o.headNod = -0.12;
  o.mouth = 0.75;
  o.sy = 1 + 0.04 * hop - 0.03 * (1 - hop);
  o.sx = 1 - 0.03 * hop + 0.02 * (1 - hop);
}

function sad(a: ActionInput, o: Pose): void {
  const T = a.T;
  const b = Math.sin((TAU * T) / 4.8);
  const sigh = Math.pow(Math.max(0, Math.sin((TAU * T) / 4.8 - 0.4)), 6);
  o.turn = 0.55;
  o.breathe = b * 0.8;
  o.lean = 0.2 + 0.02 * b;
  o.headNod = 0.34;
  o.headTilt = 0.08;
  o.shrug = -1.6 + 1.4 * sigh;
  o.shN = 0.14;
  o.elN = 0.1;
  o.shF = 0.0;
  o.elF = 0.08;
  o.knN = o.knF = 0.08;
  o.lookY = 0.6;
  o.dx = 0.5 * Math.sin((TAU * T) / 6.1);
}

function think(a: ActionInput, o: Pose): void {
  breathing(o, a.T, 0.7);
  o.turn = 0.72;
  o.shN = 0.95;
  o.elN = 2.25 + 0.05 * Math.sin((TAU * a.t) / 0.7);
  o.shF = 0.5;
  o.elF = 1.7;
  o.headTilt = -0.12 + 0.02 * Math.sin((TAU * a.T) / 3.3);
  o.headNod = -0.08;
  o.lookX = 0.5;
  o.lookY = -0.85;
  o.lean = -0.01;
}

function point(a: ActionInput, o: Pose): void {
  breathing(o, a.T, 0.6);
  const e = EASES.outBack(clamp(a.t / 0.38));
  o.turn = 0.95;
  o.shN = lerp(0.15, 1.62, e);
  o.elN = lerp(0.25, 0.03, e);
  o.handN = clamp(a.t / 0.2);
  o.shF = -0.15;
  o.elF = 0.25;
  o.lean = 0.05 * e;
  o.hipN = 0.16;
  o.hipF = -0.1;
  o.lookX = 1;
}

export const FALL_LAND = 0.62;

function fall(a: ActionInput, o: Pose): void {
  const t = a.t;
  o.turn = 1;
  if (t < 0.18) {
    const u = t / 0.18;
    o.shN = lerp(0.1, 2.6, u);
    o.shF = lerp(-0.1, 2.3, u);
    o.elN = 0.3;
    o.elF = 0.3;
    o.lean = -0.14 * u;
    o.knN = o.knF = 0.15 * u;
    return;
  }
  if (t < FALL_LAND) {
    const u = (t - 0.18) / (FALL_LAND - 0.18);
    const f = Math.sin(TAU * t * 3.2);
    o.rot = -(Math.PI / 2) * EASES.inQuad(u);
    o.shN = 2.4 + 0.5 * f;
    o.shF = 2.1 - 0.5 * f;
    o.elN = 0.5 + 0.3 * f;
    o.elF = 0.5 - 0.3 * f;
    o.lean = -0.14;
    o.hipN = 0.15 + 0.55 * u;
    o.knN = 0.3 + 0.3 * u;
    o.hipF = 0.1 + 0.35 * u;
    o.knF = 0.25;
    return;
  }
  const u = clamp((t - FALL_LAND) / 0.25);
  const bounce = Math.sin(Math.PI * u) * (1 - u) * 0.09;
  o.rot = -Math.PI / 2 + bounce;
  o.shN = lerp(2.4, 2.05, u);
  o.shF = lerp(2.1, 1.25, u);
  o.elN = 0.35;
  o.elF = 0.5;
  o.hipN = 0.6;
  o.knN = 0.75;
  o.hipF = 0.35;
  o.knF = 0.3;
  o.lean = -0.05;
  o.squint = clamp((t - FALL_LAND) / 0.12);
  o.dizzy = clamp((t - FALL_LAND - 0.1) / 0.3);
  o.breathe = 0.5 * Math.sin((TAU * a.T) / 3);
}

const TABLE: Record<CharacterAction, (a: ActionInput, o: Pose) => void> = {
  idle, walk, run, jump, wave, talk, dance, sit, cheer, sad, think, point, fall,
};

/** Write the pose of `action` at input `a` into `out` (deterministic, allocation-free). */
export function writeActionPose(action: CharacterAction, a: ActionInput, out: Pose): Pose {
  reset(out);
  (TABLE[action] || idle)(a, out);
  return out;
}

/** Facial expression an action suggests when the project did not set one explicitly. */
export function autoExpression(action: CharacterAction, t: number): Expression {
  switch (action) {
    case 'cheer':
    case 'dance':
    case 'wave':
    case 'jump':
      return 'happy';
    case 'sad':
      return 'sad';
    case 'fall':
      return t < FALL_LAND ? 'surprised' : 'neutral';
    default:
      return 'neutral';
  }
}

/** Seconds to blend into an action. */
export function blendTime(from: CharacterAction, to: CharacterAction): number {
  if (from === 'fall') return 0.45;
  if (to === 'fall') return 0.08;
  if ((from === 'walk' || from === 'run') && (to === 'walk' || to === 'run')) return 0.3;
  return 0.24;
}
