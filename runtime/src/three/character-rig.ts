/**
 * Character rigs: a joint hierarchy (Object3D per joint) with one merged, vertex-coloured
 * mesh per joint (≈13 draw calls per character). Three looks share the same skeleton
 * layout and pose channels: 'lowpoly' (faceted), 'toon' (smooth, chibi proportions, ink
 * outline) and 'robot' (metal shell, glowing visor).
 *
 * Local frame: the character faces +Z, its left side is +X, y = 0 at the soles.
 */
import {
  BackSide,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshToonMaterial,
  Object3D,
  SphereGeometry,
  type BufferAttribute,
  type BufferGeometry,
  type Matrix4,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeParts, trs, type SlotRange } from './geometry';
import { toonRamp } from './textures';

export type CharacterStyle = 'lowpoly' | 'toon' | 'robot';
export const CHARACTER_STYLES: readonly CharacterStyle[] = ['lowpoly', 'toon', 'robot'];

/** User-facing colour slots plus internal ones. */
export type ColorSlot = 'skin' | 'top' | 'bottom' | 'hair' | 'shoes' | 'eye' | 'mouth' | 'white' | 'cheek' | 'joint';

/** Body measurements in world units at scale 1. */
export interface Proportions {
  /** Height of the hips joint above the soles. */
  hipH: number;
  hipW: number;
  thigh: number;
  shin: number;
  spineBase: number;
  chestH: number;
  shoulderY: number;
  shoulderX: number;
  upperArm: number;
  forearm: number;
  neck: number;
  headR: number;
  /** Head centre above the head joint. */
  headY: number;
  /** Distance covered by one full walk cycle (two steps). */
  stride: number;
  runStride: number;
  walkSpeed: number;
  runSpeed: number;
  /** Height of the eyes above the soles (look-at origin). */
  eyeH: number;
}

export const PROPORTIONS: Record<CharacterStyle, Proportions> = {
  lowpoly: {
    hipH: 0.93, hipW: 0.095, thigh: 0.44, shin: 0.43, spineBase: 0.06, chestH: 0.47, shoulderY: 0.42, shoulderX: 0.205,
    upperArm: 0.29, forearm: 0.26, neck: 0.07, headR: 0.125, headY: 0.12, stride: 1.35, runStride: 2.5, walkSpeed: 1.4, runSpeed: 3.6, eyeH: 1.67,
  },
  toon: {
    hipH: 0.6, hipW: 0.085, thigh: 0.28, shin: 0.28, spineBase: 0.05, chestH: 0.34, shoulderY: 0.29, shoulderX: 0.185,
    upperArm: 0.21, forearm: 0.19, neck: 0.03, headR: 0.24, headY: 0.21, stride: 0.95, runStride: 1.8, walkSpeed: 1.0, runSpeed: 2.6, eyeH: 1.23,
  },
  robot: {
    hipH: 0.95, hipW: 0.11, thigh: 0.44, shin: 0.44, spineBase: 0.07, chestH: 0.5, shoulderY: 0.44, shoulderX: 0.26,
    upperArm: 0.29, forearm: 0.27, neck: 0.06, headR: 0.13, headY: 0.13, stride: 1.3, runStride: 2.3, walkSpeed: 1.25, runSpeed: 3.2, eyeH: 1.73,
  },
};

export interface Rig {
  readonly root: Group;
  readonly hips: Object3D;
  readonly spine: Object3D;
  readonly neck: Object3D;
  readonly head: Object3D;
  readonly shoulderL: Object3D;
  readonly elbowL: Object3D;
  readonly shoulderR: Object3D;
  readonly elbowR: Object3D;
  readonly hipL: Object3D;
  readonly kneeL: Object3D;
  readonly hipR: Object3D;
  readonly kneeR: Object3D;
  /** Scaled on Y to blink. */
  readonly eyes: Object3D;
  /** Scaled to open the mouth. */
  readonly mouth: Object3D;
  readonly props: Proportions;
  readonly style: CharacterStyle;
  readonly palette: Record<ColorSlot, Color>;
  /** Re-apply palette colours to every mesh (after setColors). */
  recolor(): void;
  dispose(): void;
}

interface PendingPart {
  slot: ColorSlot;
  geo: BufferGeometry;
  matrix?: Matrix4;
}

/** Collects parts per joint, then merges each joint's parts into one mesh. */
class Builder {
  private readonly main = new Map<Object3D, PendingPart[]>();
  private readonly glow = new Map<Object3D, PendingPart[]>();
  readonly meshes: Mesh[] = [];

  constructor(
    private readonly smooth: boolean,
    private readonly palette: Record<ColorSlot, Color>,
  ) {}

  add(joint: Object3D, slot: ColorSlot, geo: BufferGeometry, matrix?: Matrix4): void {
    let list = this.main.get(joint);
    if (!list) this.main.set(joint, (list = []));
    list.push({ slot, geo, matrix });
  }

  /** Emissive parts (robot visor, chest light) drawn with the glow material. */
  addGlow(joint: Object3D, geo: BufferGeometry, matrix?: Matrix4): void {
    let list = this.glow.get(joint);
    if (!list) this.glow.set(joint, (list = []));
    list.push({ slot: 'hair', geo, matrix });
  }

  build(material: Material, glowMaterial: Material | null, outline: Material | null): void {
    const make = (joint: Object3D, parts: PendingPart[], mat: Material, small: boolean): void => {
      const geo = mergeParts(parts.map((p) => ({ geo: p.geo, matrix: p.matrix, color: this.palette[p.slot], smooth: this.smooth, slot: p.slot })));
      const mesh = new Mesh(geo, mat);
      mesh.name = `cv:char:${joint.name}`;
      if (small) mesh.userData.cvNoShadow = true;
      joint.add(mesh);
      this.meshes.push(mesh);
      if (outline && mat === material) {
        const hull = new Mesh(geo, outline);
        hull.userData.cvNoShadow = true;
        hull.userData.cvInternal = true;
        joint.add(hull);
      }
    };
    for (const [joint, parts] of this.main) make(joint, parts, material, joint.name === 'eyes' || joint.name === 'mouth');
    if (glowMaterial) for (const [joint, parts] of this.glow) make(joint, parts, glowMaterial, true);
  }
}

function joint(name: string, parent: Object3D, x = 0, y = 0, z = 0): Object3D {
  const o = new Object3D();
  o.name = name;
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

export function buildRig(style: CharacterStyle, palette: Record<ColorSlot, Color>, hairStyle: number, flat: boolean): Rig {
  const P = PROPORTIONS[style];
  const root = new Group();
  root.name = `character:${style}`;
  const hips = joint('hips', root, 0, P.hipH, 0);
  const spine = joint('spine', hips, 0, P.spineBase, 0);
  const neck = joint('neck', spine, 0, P.chestH, 0);
  const head = joint('head', neck, 0, P.neck, 0);
  const shoulderL = joint('shoulderL', spine, P.shoulderX, P.shoulderY, 0);
  const elbowL = joint('elbowL', shoulderL, 0, -P.upperArm, 0);
  const shoulderR = joint('shoulderR', spine, -P.shoulderX, P.shoulderY, 0);
  const elbowR = joint('elbowR', shoulderR, 0, -P.upperArm, 0);
  const hipL = joint('hipL', hips, P.hipW, -0.02, 0);
  const kneeL = joint('kneeL', hipL, 0, -P.thigh, 0);
  const hipR = joint('hipR', hips, -P.hipW, -0.02, 0);
  const kneeR = joint('kneeR', hipR, 0, -P.thigh, 0);
  const eyeY = P.headY + (style === 'toon' ? -0.01 : 0.015);
  const eyes = joint('eyes', head, 0, eyeY, 0);
  const mouthY = P.headY + (style === 'toon' ? -0.1 : style === 'robot' ? -0.06 : -0.058);
  const mouth = joint('mouth', head, 0, mouthY, 0);

  const smooth = style !== 'lowpoly' && !flat;
  const b = new Builder(smooth, palette);
  const J = { hips, spine, neck, head, shoulderL, elbowL, shoulderR, elbowR, hipL, kneeL, hipR, kneeR, eyes, mouth };
  if (style === 'toon') buildToon(b, P, J, hairStyle);
  else if (style === 'robot') buildRobot(b, P, J);
  else buildLowpoly(b, P, J, hairStyle);

  // Materials: one vertex-coloured material per character (+ glow / outline).
  let material: Material;
  let glow: Material | null = null;
  let outline: Material | null = null;
  if (style === 'toon') {
    material = new MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp() });
    outline = outlineMaterial();
  } else if (style === 'robot') {
    material = new MeshStandardMaterial({ vertexColors: true, metalness: 0.62, roughness: 0.34, flatShading: flat });
    glow = new MeshBasicMaterial({ color: palette.hair.clone().multiplyScalar(2.6) });
  } else {
    material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, flatShading: true });
  }
  b.build(material, glow, outline);

  const recolor = (): void => {
    for (const mesh of b.meshes) {
      const slots = mesh.geometry.userData.cvSlots as SlotRange[] | undefined;
      const col = mesh.geometry.getAttribute('color') as BufferAttribute | undefined;
      if (!slots || !col || mesh.material === glow) continue;
      for (const r of slots) {
        const c = palette[r.slot as ColorSlot];
        for (let i = r.start; i < r.start + r.count; i++) col.setXYZ(i, c.r, c.g, c.b);
      }
      col.needsUpdate = true;
    }
    if (glow) (glow as MeshBasicMaterial).color.copy(palette.hair).multiplyScalar(2.6);
  };

  const dispose = (): void => {
    for (const m of b.meshes) m.geometry.dispose();
    material.dispose();
    glow?.dispose();
    outline?.dispose();
  };

  return { root, ...J, props: P, style, palette, recolor, dispose };
}

/** Ink outline: back faces pushed out along the normal (inverted hull). */
function outlineMaterial(): Material {
  const m = new MeshBasicMaterial({ color: '#1c1720', side: BackSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = vec3( position ) + normalize( normal ) * 0.011;');
  };
  m.customProgramCacheKey = () => 'cv-ink-hull';
  return m;
}

type Joints = Pick<Rig, 'hips' | 'spine' | 'neck' | 'head' | 'shoulderL' | 'elbowL' | 'shoulderR' | 'elbowR' | 'hipL' | 'kneeL' | 'hipR' | 'kneeR' | 'eyes' | 'mouth'>;

/** Foot centre height relative to the knee so the sole touches y = 0 when standing. */
function footY(P: Proportions, footH: number): number {
  const ankle = P.hipH - 0.02 - P.thigh - P.shin;
  return -(P.shin + ankle) + footH / 2;
}

function buildLowpoly(b: Builder, P: Proportions, J: Joints, hairStyle: number): void {
  const R = P.headR;
  b.add(J.hips, 'bottom', new CylinderGeometry(0.15, 0.158, 0.2, 8), trs(0, 0, 0, 0, 0, 0, 1, 1, 0.72));
  b.add(J.spine, 'top', new CylinderGeometry(0.188, 0.15, 0.3, 8), trs(0, 0.15, 0, 0, 0, 0, 1, 1, 0.66));
  b.add(J.spine, 'top', new CylinderGeometry(0.2, 0.188, 0.18, 8), trs(0, 0.385, 0, 0, 0, 0, 1, 1, 0.66));
  for (const s of [1, -1]) b.add(J.spine, 'top', new IcosahedronGeometry(0.066, 0), trs(s * P.shoulderX, P.shoulderY + 0.005, 0));
  b.add(J.neck, 'skin', new CylinderGeometry(0.05, 0.058, P.neck + 0.05, 6), trs(0, P.neck / 2 - 0.015, 0));
  b.add(J.head, 'skin', new IcosahedronGeometry(R, 1), trs(0, P.headY, 0, 0, 0, 0, 0.92, 1.06, 1));
  b.add(J.head, 'skin', new ConeGeometry(0.02, 0.05, 4), trs(0, P.headY - 0.015, R * 0.96, Math.PI / 2, Math.PI / 4));
  for (const s of [1, -1]) b.add(J.head, 'skin', new IcosahedronGeometry(0.03, 0), trs(s * R * 0.9, P.headY, -0.005, 0, 0, 0, 0.5, 1, 0.8));
  // Brows give the face a readable expression at a distance.
  for (const s of [1, -1]) b.add(J.head, 'hair', new BoxGeometry(0.048, 0.012, 0.014), trs(s * 0.046, P.headY + 0.058, R * 0.9, 0, 0, s * -0.12));
  // Hair: cap + variant (long / bun / spiky).
  b.add(J.head, 'hair', new SphereGeometry(R * 1.09, 9, 5, 0, Math.PI * 2, 0, Math.PI * 0.5), trs(0, P.headY + 0.012, -0.012, -0.22, 0, 0, 1, 1.04, 1.04));
  if (hairStyle === 1) b.add(J.head, 'hair', new BoxGeometry(R * 1.95, R * 1.7, R * 0.7), trs(0, P.headY - R * 0.45, -R * 0.62, 0.08));
  else if (hairStyle === 2) b.add(J.head, 'hair', new IcosahedronGeometry(R * 0.42, 0), trs(0, P.headY + R * 0.95, -R * 0.55));
  else if (hairStyle === 3) {
    for (let i = 0; i < 5; i++) {
      const a = (i - 2) * 0.42;
      b.add(J.head, 'hair', new ConeGeometry(R * 0.22, R * 0.6, 4), trs(Math.sin(a) * R * 0.6, P.headY + R * 1.02, -R * 0.12 + Math.cos(a) * 0.01, -0.35, 0, -a * 0.9));
    }
  }
  for (const s of [1, -1]) b.add(J.eyes, 'eye', new IcosahedronGeometry(0.021, 1), trs(s * 0.046, 0, R * 0.9, 0, 0, 0, 1, 1.15, 0.55));
  b.add(J.mouth, 'mouth', new BoxGeometry(0.05, 0.014, 0.014), trs(0, 0, R * 0.88));

  for (const [sh, el] of [[J.shoulderL, J.elbowL], [J.shoulderR, J.elbowR]] as const) {
    b.add(sh, 'top', new CylinderGeometry(0.053, 0.045, P.upperArm, 6), trs(0, -P.upperArm / 2, 0));
    b.add(el, 'skin', new CylinderGeometry(0.043, 0.035, P.forearm, 6), trs(0, -P.forearm / 2, 0));
    b.add(el, 'skin', new IcosahedronGeometry(0.048, 0), trs(0, -P.forearm - 0.035, 0, 0, 0, 0, 0.75, 1.1, 0.6));
  }
  for (const [hp, kn] of [[J.hipL, J.kneeL], [J.hipR, J.kneeR]] as const) {
    b.add(hp, 'bottom', new CylinderGeometry(0.08, 0.062, P.thigh + 0.03, 7), trs(0, -P.thigh / 2, 0));
    b.add(kn, 'bottom', new CylinderGeometry(0.06, 0.047, P.shin, 7), trs(0, -P.shin / 2, 0));
    b.add(kn, 'shoes', new BoxGeometry(0.105, 0.08, 0.25), trs(0, footY(P, 0.08), 0.045));
  }
}

function buildToon(b: Builder, P: Proportions, J: Joints, hairStyle: number): void {
  const R = P.headR;
  b.add(J.hips, 'bottom', new SphereGeometry(0.15, 18, 12), trs(0, 0.01, 0, 0, 0, 0, 1, 0.78, 0.82));
  b.add(J.spine, 'top', new CapsuleGeometry(0.15, 0.14, 6, 16), trs(0, 0.17, 0, 0, 0, 0, 1, 1, 0.8));
  for (const s of [1, -1]) b.add(J.spine, 'top', new SphereGeometry(0.062, 12, 8), trs(s * P.shoulderX, P.shoulderY, 0));
  b.add(J.neck, 'skin', new CylinderGeometry(0.05, 0.055, P.neck + 0.06, 10), trs(0, P.neck / 2, 0));
  b.add(J.head, 'skin', new SphereGeometry(R, 32, 22), trs(0, P.headY, 0, 0, 0, 0, 1, 0.94, 0.95));
  for (const s of [1, -1]) {
    b.add(J.head, 'skin', new SphereGeometry(0.045, 10, 8), trs(s * R * 0.98, P.headY - 0.01, 0, 0, 0, 0, 0.45, 1, 0.8));
    b.add(J.head, 'cheek', new SphereGeometry(0.036, 12, 8), trs(s * R * 0.52, P.headY - 0.075, R * 0.8, 0, s * 0.55, 0, 1, 0.62, 0.35));
  }
  // Hair cap with a fringe, plus a variant.
  b.add(J.head, 'hair', new SphereGeometry(R * 1.06, 32, 14, 0, Math.PI * 2, 0, Math.PI * 0.47), trs(0, P.headY + 0.02, -0.012, -0.28));
  for (let i = -2; i <= 2; i++) b.add(J.head, 'hair', new SphereGeometry(R * 0.3, 12, 8), trs(i * R * 0.27, P.headY + R * 0.62, R * 0.66 - Math.abs(i) * 0.02, 0, 0, i * 0.2, 1, 0.75, 0.62));
  if (hairStyle === 1) {
    for (const s of [1, -1]) b.add(J.head, 'hair', new CapsuleGeometry(R * 0.32, R * 0.9, 4, 12), trs(s * R * 0.82, P.headY - R * 0.45, -R * 0.2, 0.12, 0, s * 0.08));
    b.add(J.head, 'hair', new SphereGeometry(R * 1.02, 24, 12), trs(0, P.headY - R * 0.2, -R * 0.25, 0, 0, 0, 1, 1.05, 0.85));
  } else if (hairStyle === 2) {
    b.add(J.head, 'hair', new SphereGeometry(R * 0.42, 16, 12), trs(0, P.headY + R * 0.92, -R * 0.42));
  } else if (hairStyle === 3) {
    for (const s of [1, -1]) b.add(J.head, 'hair', new SphereGeometry(R * 0.34, 14, 10), trs(s * R * 0.9, P.headY + R * 0.55, -R * 0.2));
  }
  for (const s of [1, -1]) {
    b.add(J.eyes, 'eye', new SphereGeometry(0.044, 16, 12), trs(s * R * 0.36, 0, R * 0.88, 0, s * 0.35, 0, 0.8, 1.15, 0.42));
    b.add(J.eyes, 'white', new SphereGeometry(0.013, 8, 6), trs(s * R * 0.36 + 0.012, 0.02, R * 0.94, 0, 0, 0, 1, 1, 0.5));
  }
  b.add(J.mouth, 'mouth', new SphereGeometry(0.03, 14, 8), trs(0, 0, R * 0.9, 0, 0, 0, 1, 0.45, 0.35));

  for (const [sh, el] of [[J.shoulderL, J.elbowL], [J.shoulderR, J.elbowR]] as const) {
    b.add(sh, 'top', new CapsuleGeometry(0.056, P.upperArm - 0.06, 4, 12), trs(0, -P.upperArm / 2, 0));
    b.add(el, 'skin', new CapsuleGeometry(0.048, P.forearm - 0.07, 4, 12), trs(0, -P.forearm / 2, 0));
    b.add(el, 'skin', new SphereGeometry(0.06, 14, 10), trs(0, -P.forearm - 0.03, 0));
  }
  for (const [hp, kn] of [[J.hipL, J.kneeL], [J.hipR, J.kneeR]] as const) {
    b.add(hp, 'bottom', new CapsuleGeometry(0.072, P.thigh - 0.1, 4, 12), trs(0, -P.thigh / 2, 0));
    b.add(kn, 'bottom', new CapsuleGeometry(0.06, P.shin - 0.1, 4, 12), trs(0, -P.shin / 2, 0));
    b.add(kn, 'shoes', new SphereGeometry(0.08, 16, 10), trs(0, footY(P, 0.09), 0.04, 0, 0, 0, 0.95, 0.65, 1.45));
  }
}

function buildRobot(b: Builder, P: Proportions, J: Joints): void {
  const R = P.headR;
  b.add(J.hips, 'bottom', new RoundedBoxGeometry(0.31, 0.15, 0.21, 2, 0.035), trs(0, 0, 0));
  b.add(J.spine, 'joint', new CylinderGeometry(0.11, 0.13, 0.14, 12), trs(0, 0.04, 0));
  b.add(J.spine, 'top', new RoundedBoxGeometry(0.44, 0.42, 0.27, 2, 0.05), trs(0, 0.3, 0));
  b.add(J.spine, 'joint', new BoxGeometry(0.3, 0.06, 0.25), trs(0, 0.115, 0));
  b.addGlow(J.spine, new CylinderGeometry(0.05, 0.05, 0.02, 18), trs(0, 0.33, 0.137, Math.PI / 2));
  for (const s of [1, -1]) b.add(J.spine, 'joint', new SphereGeometry(0.075, 12, 8), trs(s * P.shoulderX, P.shoulderY, 0));
  b.add(J.neck, 'joint', new CylinderGeometry(0.045, 0.05, P.neck + 0.05, 10), trs(0, P.neck / 2, 0));
  b.add(J.head, 'top', new RoundedBoxGeometry(R * 2.15, R * 1.85, R * 2, 2, 0.04), trs(0, P.headY, 0));
  b.add(J.head, 'eye', new BoxGeometry(R * 1.8, R * 0.62, 0.02), trs(0, P.headY + 0.02, R * 1.0));
  for (const s of [1, -1]) b.add(J.head, 'joint', new CylinderGeometry(0.045, 0.045, 0.04, 14), trs(s * R * 1.1, P.headY, 0, 0, 0, Math.PI / 2));
  b.add(J.head, 'joint', new CylinderGeometry(0.008, 0.008, 0.14, 6), trs(0.05, P.headY + R * 0.92 + 0.07, 0));
  b.addGlow(J.head, new SphereGeometry(0.022, 10, 8), trs(0.05, P.headY + R * 0.92 + 0.15, 0));
  for (const s of [1, -1]) b.addGlow(J.eyes, new BoxGeometry(0.05, 0.03, 0.012), trs(s * 0.055, 0.005, R * 1.0 + 0.012));
  b.addGlow(J.mouth, new BoxGeometry(0.09, 0.014, 0.01), trs(0, 0, R * 1.0 + 0.004));

  for (const [sh, el] of [[J.shoulderL, J.elbowL], [J.shoulderR, J.elbowR]] as const) {
    b.add(sh, 'top', new CylinderGeometry(0.052, 0.046, P.upperArm - 0.04, 10), trs(0, -P.upperArm / 2, 0));
    b.add(el, 'joint', new SphereGeometry(0.056, 12, 8), trs(0, 0, 0));
    b.add(el, 'bottom', new CylinderGeometry(0.046, 0.052, P.forearm - 0.05, 10), trs(0, -P.forearm / 2, 0));
    b.add(el, 'joint', new RoundedBoxGeometry(0.07, 0.09, 0.055, 1, 0.015), trs(0, -P.forearm - 0.03, 0));
  }
  for (const [hp, kn] of [[J.hipL, J.kneeL], [J.hipR, J.kneeR]] as const) {
    b.add(hp, 'bottom', new CylinderGeometry(0.072, 0.062, P.thigh - 0.05, 10), trs(0, -P.thigh / 2, 0));
    b.add(kn, 'joint', new SphereGeometry(0.066, 12, 8), trs(0, 0, 0));
    b.add(kn, 'top', new CylinderGeometry(0.062, 0.072, P.shin - 0.06, 10), trs(0, -P.shin / 2, 0));
    b.add(kn, 'bottom', new RoundedBoxGeometry(0.13, 0.09, 0.27, 1, 0.025), trs(0, footY(P, 0.09), 0.045));
  }
}
