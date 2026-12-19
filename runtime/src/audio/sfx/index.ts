/**
 * Sound-effect registry: the 51 procedural effects, name resolution for imperfect input
 * ("woosh", "power-up", "Laser.wav"), and the voice wrapper that adds variation, pan, level
 * and the reverb send around a definition's synth.
 */
import type { SfxName } from '../../api';
import { gain, panner } from '../dsp';
import { Prng } from '../rng';
import { resolveName } from '../util';
import { FOLEY } from './defs-foley';
import { TONAL } from './defs-tonal';
import type { SfxDef } from './types';

export const SFX: Record<string, SfxDef> = { ...FOLEY, ...TONAL };

export const SFX_NAMES: readonly SfxName[] = [
  'whoosh', 'swoosh', 'swish', 'impact', 'hit', 'punch', 'explosion', 'boom', 'laser',
  'zap', 'coin', 'pickup', 'powerup', 'jump', 'land', 'step', 'click', 'pop', 'bubble',
  'blip', 'select', 'error', 'success', 'fail', 'riser', 'drop', 'thunder', 'glass',
  'bell', 'chime', 'magic', 'sparkle', 'heartbeat', 'alarm', 'engine', 'door', 'typing',
  'camera', 'notification', 'sword', 'shield', 'hurt', 'death', 'levelup', 'countdown',
  'drumroll', 'cymbal', 'splash', 'wind-gust', 'tick', 'gong',
];

/** Common synonyms AI-written code reaches for. Keys are normalized (lowercase, dashes). */
const ALIASES: Record<string, SfxName> = {
  woosh: 'whoosh', swoop: 'swoosh', transition: 'whoosh', slash: 'swish', 'whip': 'swish',
  slam: 'impact', crash: 'impact', thud: 'hit', smack: 'hit', knock: 'hit', blast: 'explosion',
  bang: 'explosion', kaboom: 'explosion', 'sub-drop': 'drop', 'bass-drop': 'drop', shoot: 'laser',
  pew: 'laser', blaster: 'laser', shot: 'laser', electric: 'zap', shock: 'zap', spark: 'zap',
  collect: 'pickup', item: 'pickup', gem: 'pickup', 'power-up': 'powerup', 'level-up': 'levelup',
  footstep: 'step', walk: 'step', landing: 'land', button: 'click', tap: 'click', press: 'click',
  beep: 'blip', hover: 'blip', confirm: 'select', choose: 'select', wrong: 'error', buzz: 'error',
  denied: 'error', win: 'success', correct: 'success', victory: 'success', complete: 'success',
  lose: 'fail', 'game-over': 'fail', uplifter: 'riser', 'build-up': 'riser', rise: 'riser',
  lightning: 'thunder', shatter: 'glass', ding: 'bell', ring: 'bell', chimes: 'chime',
  twinkle: 'sparkle', shimmer: 'sparkle', glitter: 'sparkle', spell: 'magic', heart: 'heartbeat',
  siren: 'alarm', motor: 'engine', 'car': 'engine', keyboard: 'typing', type: 'typing',
  shutter: 'camera', photo: 'camera', notify: 'notification', alert: 'notification',
  message: 'notification', blade: 'sword', block: 'shield', parry: 'shield', damage: 'hurt',
  ouch: 'hurt', die: 'death', dead: 'death', 'drum-roll': 'drumroll', cymbals: 'cymbal',
  water: 'splash', gust: 'wind-gust', clock: 'tick', tock: 'tick', 'bubble-pop': 'pop', plop: 'pop',
};

export function resolveSfx(input: unknown): { name: SfxName; exact: boolean } | null {
  return resolveName<SfxName>(input, SFX_NAMES, ALIASES);
}

export interface SfxParams {
  name: SfxName;
  volume: number;
  /** Frequency multiplier (already including variation). */
  pitch: number;
  pan: number;
  /** Seconds of extra delay from variation. */
  jitter: number;
  seed: number;
  /** Stretch length for stretchable effects (0 = the effect's default). */
  length: number;
}

/** Ring-out after the stretched part of stretchable effects. */
const STRETCH_TAIL: Partial<Record<SfxName, number>> = { riser: 0.15, 'wind-gust': 0.1, typing: 0.1, drumroll: 3.2 };

/** Derive the seeded per-trigger parameters (deterministic for a given seed). */
export function sfxParams(
  name: SfxName,
  seed: number,
  opts: { volume: number; pitch: number; pan: number; variation: number; length: number },
): SfxParams {
  const rng = new Prng(seed ^ 0x51f15e);
  const v = opts.variation;
  const semis = (rng.next() * 2 - 1) * 1.5 * v;
  const level = 1 - rng.next() * 0.18 * v;
  const jitter = rng.next() * 0.018 * v;
  return {
    name,
    volume: opts.volume * level,
    pitch: opts.pitch * Math.pow(2, semis / 12),
    pan: opts.pan,
    jitter,
    seed,
    length: SFX[name]?.stretch ? Math.max(0, opts.length) : 0,
  };
}

/** Seconds from the trigger until the effect is silent. */
export function sfxDuration(p: SfxParams): number {
  const def = SFX[p.name];
  if (!def) return 0.5;
  if (def.stretch && p.length > 0) return p.jitter + Math.max(0.3, p.length) + (STRETCH_TAIL[p.name] ?? 0.2);
  return p.jitter + def.dur;
}

/**
 * Build one effect voice: synth → level → pan → dry output, plus the reverb send.
 * Returns the context time at which the voice is silent and its level node.
 */
export function synthSfx(ctx: BaseAudioContext, dry: AudioNode, wet: AudioNode | null, when: number, p: SfxParams): { end: number; out: GainNode } {
  const def = SFX[p.name];
  const out = gain(ctx, def ? def.gain * p.volume : 0);
  if (!def) return { end: when, out };
  let node: AudioNode = out;
  if (p.pan) node = node.connect(panner(ctx, p.pan));
  node.connect(dry);
  let extraWet: AudioNode | null = null;
  if (wet) {
    if (def.wet > 0) node.connect(gain(ctx, def.wet)).connect(wet);
    // Extra-wet material (tails) goes straight into the send at the voice's level.
    const tap = gain(ctx, def.gain * p.volume);
    tap.connect(wet);
    extraWet = tap;
  }
  def.synth({ ctx, out, wet: extraWet, t: when + p.jitter, rng: new Prng(p.seed), pitch: p.pitch, length: p.length });
  return { end: when + sfxDuration(p) + 0.05, out };
}
