import { clamp, lerp } from '../util/validate';
import type { Look, Pose, Rig } from './types';

/**
 * Forward kinematics: pose angles → joint positions (rig units, y down). The hips are placed
 * so the lowest sole touches the ground, which yields a natural bob in walk/run cycles for free.
 */
export function solveRig(look: Look, pose: Pose, rig: Rig): Rig {
  const P = look.p;
  const turn = clamp(pose.turn, 0, 1);
  const mF = lerp(-1, 1, turn);
  rig.mN = 1;
  rig.mF = mF;

  const breathe = pose.breathe;
  const tw = P.torsoTopW * lerp(1, 0.9, turn) * (1 + 0.014 * breathe);
  const bw = P.torsoBotW * lerp(1, 0.93, turn);
  const tl = P.torso * (1 + 0.012 * breathe);
  rig.torsoTopW = tw;
  rig.torsoBotW = bw;
  rig.torsoLen = tl;

  // Legs with the hip joint at the origin.
  const hipHalf = bw * lerp(0.27, 0.17, turn);
  legFk(P.thigh, P.shin, -hipHalf, pose.hipF, pose.knF, mF, rig.hpF, rig.knF, rig.anF);
  legFk(P.thigh, P.shin, hipHalf, pose.hipN, pose.knN, 1, rig.hpN, rig.knN, rig.anN);
  rig.footN = -(pose.hipN - pose.knN) * 0.45;
  rig.footF = -(pose.hipF - pose.knF) * 0.45;

  const lowest = Math.max(rig.anN.y, rig.anF.y) + P.ankle;
  const shiftY = -lowest;
  const shiftX = pose.dx;
  shift(rig.hpN, shiftX, shiftY);
  shift(rig.knN, shiftX, shiftY);
  shift(rig.anN, shiftX, shiftY);
  shift(rig.hpF, shiftX, shiftY);
  shift(rig.knF, shiftX, shiftY);
  shift(rig.anF, shiftX, shiftY);
  rig.hip.x = shiftX;
  rig.hip.y = shiftY;

  // Spine, neck and head.
  const lean = pose.lean;
  rig.spine = lean;
  const sx = Math.sin(lean);
  const cy = Math.cos(lean);
  rig.chest.x = rig.hip.x + sx * tl;
  rig.chest.y = rig.hip.y - cy * tl;
  const neckLean = lean * 0.6;
  const nl = Math.max(0, P.neck);
  rig.neck.x = rig.chest.x + Math.sin(neckLean) * nl;
  rig.neck.y = rig.chest.y - Math.cos(neckLean) * nl;
  const headDist = P.neck + P.headR * 0.94;
  rig.head.x = rig.chest.x + Math.sin(neckLean + pose.headNod * 0.25) * headDist;
  rig.head.y = rig.chest.y - Math.cos(neckLean + pose.headNod * 0.25) * headDist;
  rig.headAngle = lean * 0.35 + pose.headTilt + pose.headNod * 0.35;

  // Shoulders in torso space, then rotated by the lean.
  const shY = -tl + 3.2 - pose.shrug * 0.6;
  const shNx = tw * lerp(0.42, 0.33, turn);
  const shFx = -tw * lerp(0.42, 0.34, turn);
  rotInto(rig.hip.x, rig.hip.y, lean, shNx, shY, rig.shN);
  rotInto(rig.hip.x, rig.hip.y, lean, shFx, shY, rig.shF);

  armFk(P.upperArm, P.foreArm, pose.shN, pose.elN, 1, rig.shN, rig.elN, rig.wrN);
  armFk(P.upperArm, P.foreArm, pose.shF, pose.elF, mF, rig.shF, rig.elF, rig.wrF);
  return rig;
}

function legFk(
  thigh: number,
  shin: number,
  hx: number,
  hip: number,
  knee: number,
  m: number,
  hp: { x: number; y: number },
  kn: { x: number; y: number },
  an: { x: number; y: number },
): void {
  hp.x = hx;
  hp.y = 0;
  kn.x = hx + Math.sin(hip) * m * thigh;
  kn.y = Math.cos(hip) * thigh;
  const sa = hip - knee;
  an.x = kn.x + Math.sin(sa) * m * shin;
  an.y = kn.y + Math.cos(sa) * shin;
}

function armFk(
  upper: number,
  fore: number,
  sh: number,
  el: number,
  m: number,
  s: { x: number; y: number },
  e: { x: number; y: number },
  w: { x: number; y: number },
): void {
  e.x = s.x + Math.sin(sh) * m * upper;
  e.y = s.y + Math.cos(sh) * upper;
  const fa = sh + el;
  w.x = e.x + Math.sin(fa) * m * fore;
  w.y = e.y + Math.cos(fa) * fore;
}

function shift(p: { x: number; y: number }, dx: number, dy: number): void {
  p.x += dx;
  p.y += dy;
}

function rotInto(ox: number, oy: number, a: number, lx: number, ly: number, out: { x: number; y: number }): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  out.x = ox + lx * c - ly * s;
  out.y = oy + lx * s + ly * c;
}
