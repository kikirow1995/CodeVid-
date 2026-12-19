import type { CharacterAction, CharacterSpec, Expression } from '../../api';

export type CharStyle = NonNullable<CharacterSpec['style']>;
export type Species = NonNullable<CharacterSpec['species']>;
export type HairStyle = NonNullable<NonNullable<CharacterSpec['hair']>['style']>;
export type Accessory = NonNullable<NonNullable<CharacterSpec['outfit']>['accessory']>;

export const STYLES: readonly CharStyle[] = ['cartoon', 'chibi', 'flat', 'stick', 'blob', 'robot'];
export const SPECIES: readonly Species[] = ['human', 'cat', 'dog', 'bear', 'rabbit', 'fox', 'robot', 'monster', 'alien', 'bird'];
export const HAIR_STYLES: readonly HairStyle[] = ['short', 'long', 'bun', 'spiky', 'bald', 'curly', 'ponytail', 'afro', 'mohawk'];
export const ACCESSORIES: readonly Accessory[] = ['none', 'hat', 'cap', 'glasses', 'scarf', 'crown', 'cape', 'headphones', 'bow'];
export const ACTIONS: readonly CharacterAction[] = ['idle', 'walk', 'run', 'jump', 'wave', 'talk', 'dance', 'sit', 'cheer', 'sad', 'think', 'point', 'fall'];
export const EXPRESSIONS: readonly Expression[] = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'wink', 'love', 'scared', 'sleepy'];

/** Rig units: the standing figure is 100 units tall (feet at y=0, head top at y=-100). */
export const RIG_HEIGHT = 100;

export interface Proportions {
  headR: number;
  /** Horizontal head scale (cheeks / box heads). */
  headRx: number;
  neck: number;
  torso: number;
  torsoTopW: number;
  torsoBotW: number;
  thigh: number;
  shin: number;
  /** Sole → ankle joint. */
  ankle: number;
  footLen: number;
  footH: number;
  upperArm: number;
  foreArm: number;
  handR: number;
  armW: number;
  legW: number;
  /** Face feature scale (eyes, mouth). */
  eyeScale: number;
  /** Eyes vertical position as a fraction of headR (+ = below centre). */
  eyeY: number;
}

export interface CharPalette {
  skin: string;
  skinShade: string;
  skinLight: string;
  /** Muzzle/belly/inner-ear tint for animals. */
  belly: string;
  hair: string;
  hairShade: string;
  hairLight: string;
  top: string;
  topShade: string;
  bottom: string;
  bottomShade: string;
  shoes: string;
  shoesShade: string;
  eyes: string;
  outline: string;
  brow: string;
  blush: string;
  mouth: string;
  tongue: string;
  accessory: string;
  accessoryShade: string;
  metal: string;
  metalShade: string;
  metalLight: string;
  led: string;
  nose: string;
  /** Far-side limbs are drawn slightly darker for depth. */
  farTint: string;
}

export interface Traits {
  /** Monster: number of eyes (1–3) and horn/spot/tail variety. */
  eyes: number;
  horns: boolean;
  spots: boolean;
  tail: boolean;
  /** Rabbit: one ear flopped. */
  flopEar: boolean;
  sleeves: 'short' | 'long';
  legwear: 'pants' | 'shorts' | 'skirt';
  /** Animals wear clothes only when outfit colours are given. */
  clothed: boolean;
  /** Body width variety (≈0.94–1.06). */
  build: number;
  /** Idle personality offsets (seconds/phase) so crowds do not move in sync. */
  phase: number;
}

export interface Look {
  style: CharStyle;
  species: Species;
  hairStyle: HairStyle;
  accessory: Accessory;
  /** Standing height in design units. */
  height: number;
  seed: number;
  name: string;
  /** Outline width in rig units (0 = none). */
  ow: number;
  p: Proportions;
  c: CharPalette;
  traits: Traits;
  /** Draw a soft contact shadow under the feet. */
  shadow: boolean;
}

/** Flat numeric pose (blendable). Angles in radians: limbs 0 = hanging down, + = swung forward. */
export interface Pose {
  /** 0 = facing camera, 1 = three-quarter view toward `facing`. */
  turn: number;
  lean: number;
  /** Whole-body rotation about the ground pivot (falls). + = forward. */
  rot: number;
  air: number;
  dx: number;
  sx: number;
  sy: number;
  breathe: number;
  headTilt: number;
  headNod: number;
  shrug: number;
  lookX: number;
  lookY: number;
  shN: number;
  elN: number;
  shF: number;
  elF: number;
  hipN: number;
  knN: number;
  hipF: number;
  knF: number;
  /** 0 mitten … 1 pointing finger. */
  handN: number;
  handF: number;
  /** Action-driven open mouth (cheer). */
  mouth: number;
  /** Procedural talking amount (talk gesture without voice). */
  talk: number;
  eyesClosed: number;
  /** Squint (fallen dizzy eyes). */
  squint: number;
  /** Dizzy stars after a fall. */
  dizzy: number;
  /** Blob style: extra wobble energy. */
  wobble: number;
}

export type PoseKey = keyof Pose;

export function newPose(): Pose {
  return {
    turn: 0.75, lean: 0, rot: 0, air: 0, dx: 0, sx: 1, sy: 1, breathe: 0, headTilt: 0, headNod: 0, shrug: 0,
    lookX: 0, lookY: 0, shN: 0.1, elN: 0.15, shF: -0.08, elF: 0.12, hipN: 0.09, knN: 0.03, hipF: -0.1, knF: 0.03,
    handN: 0, handF: 0, mouth: 0, talk: 0, eyesClosed: 0, squint: 0, dizzy: 0, wobble: 0,
  };
}

export const POSE_KEYS = Object.keys(newPose()) as PoseKey[];

export function copyPose(src: Pose, dst: Pose): Pose {
  for (const k of POSE_KEYS) dst[k] = src[k];
  return dst;
}

export function blendPose(a: Pose, b: Pose, w: number, out: Pose): Pose {
  for (const k of POSE_KEYS) out[k] = a[k] + (b[k] - a[k]) * w;
  return out;
}

export interface Pt {
  x: number;
  y: number;
}

/** Solved joint positions (rig units, y down, origin = ground point under the hips before rot/air). */
export interface Rig {
  hip: Pt;
  chest: Pt;
  neck: Pt;
  head: Pt;
  headAngle: number;
  spine: number;
  shN: Pt;
  elN: Pt;
  wrN: Pt;
  shF: Pt;
  elF: Pt;
  wrF: Pt;
  hpN: Pt;
  knN: Pt;
  anN: Pt;
  hpF: Pt;
  knF: Pt;
  anF: Pt;
  footN: number;
  footF: number;
  /** x multipliers for limb directions (far limbs mirror toward the front view). */
  mN: number;
  mF: number;
  torsoTopW: number;
  torsoBotW: number;
  torsoLen: number;
}

export function newRig(): Rig {
  const p = (): Pt => ({ x: 0, y: 0 });
  return {
    hip: p(), chest: p(), neck: p(), head: p(), headAngle: 0, spine: 0,
    shN: p(), elN: p(), wrN: p(), shF: p(), elF: p(), wrF: p(),
    hpN: p(), knN: p(), anN: p(), hpF: p(), knF: p(), anF: p(),
    footN: 0, footF: 0, mN: 1, mF: 1, torsoTopW: 20, torsoBotW: 20, torsoLen: 25,
  };
}

/** Per-frame face state resolved from expression, blink, speech and action. */
export interface Face {
  expression: Expression;
  blink: number;
  mouth: number;
  lookX: number;
  lookY: number;
  squint: number;
  t: number;
}
