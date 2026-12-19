import type { CharacterSpec, StyleId } from '../../api';
import { isColor, lighten, luminance, mix } from '../util/color';
import { Prng, hashString } from '../util/rng';
import { type Warn, isObj, num, pick } from '../util/validate';
import {
  ACCESSORIES,
  HAIR_STYLES,
  SPECIES,
  STYLES,
  type Accessory,
  type CharPalette,
  type CharStyle,
  type HairStyle,
  type Look,
  type Proportions,
  type Species,
  type Traits,
} from './types';

const SHADOW_TONE = '#2a1f4a';
const DEFAULT_OUTLINE = '#2b2235';

const SKIN_TONES = ['#ffe0c7', '#f9d2b6', '#f1c09c', '#e3a982', '#cf9168', '#b67752', '#9a603f', '#7d4a30', '#5f3826'];
const HAIR_COLORS = ['#2b1d16', '#3d281d', '#5a3a24', '#8a5530', '#b7773a', '#d9a95b', '#1d1b24', '#a8452f', '#e6c27a'];
const HAIR_FUN = ['#7c5cff', '#ff6fa8', '#2fb5a3', '#4f7cff'];
const TOPS = ['#ff6b5e', '#4f7cff', '#2fb38f', '#ffb84d', '#8f5cf7', '#ff7eb6', '#35b7e8', '#e8505b', '#f2efe6', '#3b4a6b', '#59c27a', '#f08a4b'];
const BOTTOMS = ['#2f3a56', '#3d4f7a', '#4b3b33', '#2a2d34', '#5d6b8a', '#b89b74', '#38604f', '#563d63'];
const SHOES = ['#2a2a30', '#f4f2ee', '#b5483c', '#5a3e2b', '#3c5fa8', '#ffcf3f'];
const ACCENTS = ['#e8505b', '#ffcf3f', '#4f7cff', '#2fb38f', '#ff7eb6', '#8f5cf7', '#ff8a3d'];

const FUR: Record<Exclude<Species, 'human'>, string[]> = {
  cat: ['#f39c4a', '#9a9cab', '#3a3540', '#f4efe6', '#d2a679', '#e8b98a'],
  dog: ['#c98b52', '#e6c38f', '#8a5a3a', '#f2ede4', '#4a3c3a', '#d9a066'],
  bear: ['#8a5a3b', '#b9824f', '#6a4632', '#f1eee8'],
  rabbit: ['#f6f2ec', '#c4b4a4', '#dcc6a8', '#a99d98'],
  fox: ['#f07a2a', '#e8893f', '#d9692e', '#efeae2'],
  monster: ['#8f5cf7', '#4cc38a', '#3fa7f5', '#ff7eb6', '#ffb84d', '#e8505b'],
  alien: ['#7ed957', '#53d6c4', '#b49cff', '#a3e05e'],
  bird: ['#3fa7f5', '#e8505b', '#ffcc33', '#59c27a', '#ff8a3d', '#8f5cf7'],
  robot: ['#c3cdd9', '#dde2ea', '#8d9db0', '#b8c7d6'],
};

const BASE_PROPS: Record<CharStyle, Proportions> = {
  cartoon: { headR: 19.5, headRx: 1.03, neck: 2, torso: 25, torsoTopW: 25, torsoBotW: 25, thigh: 15, shin: 14, ankle: 4.4, footLen: 14.5, footH: 7.4, upperArm: 12.5, foreArm: 11.5, handR: 4.9, armW: 7, legW: 9.2, eyeScale: 1, eyeY: 0.12 },
  chibi: { headR: 26, headRx: 1.06, neck: -2.5, torso: 21, torsoTopW: 22, torsoBotW: 24, thigh: 9.5, shin: 9.5, ankle: 4.2, footLen: 12, footH: 6.8, upperArm: 9.5, foreArm: 8.5, handR: 4.7, armW: 6.8, legW: 8.6, eyeScale: 1.12, eyeY: 0.18 },
  flat: { headR: 15.5, headRx: 1, neck: 3.5, torso: 29, torsoTopW: 24, torsoBotW: 20, thigh: 17.5, shin: 17, ankle: 2.6, footLen: 12.5, footH: 4.6, upperArm: 14.5, foreArm: 13.5, handR: 3.9, armW: 6.2, legW: 7.2, eyeScale: 0.95, eyeY: 0.08 },
  stick: { headR: 12.5, headRx: 1, neck: 5, torso: 31, torsoTopW: 2, torsoBotW: 2, thigh: 19.5, shin: 19.5, ankle: 0, footLen: 6, footH: 2, upperArm: 15, foreArm: 14, handR: 2.4, armW: 3.4, legW: 3.4, eyeScale: 0.9, eyeY: 0.04 },
  blob: { headR: 30, headRx: 1, neck: 0, torso: 40, torsoTopW: 56, torsoBotW: 64, thigh: 5, shin: 5, ankle: 3, footLen: 13, footH: 7, upperArm: 9, foreArm: 8, handR: 4.6, armW: 6.6, legW: 7, eyeScale: 1.25, eyeY: -0.05 },
  robot: { headR: 17.5, headRx: 1.12, neck: 5, torso: 26, torsoTopW: 28, torsoBotW: 23, thigh: 14.5, shin: 14.5, ankle: 4.6, footLen: 14, footH: 7.5, upperArm: 12.5, foreArm: 11.5, handR: 5.2, armW: 6.8, legW: 8, eyeScale: 1, eyeY: 0.04 },
};

/** Map a visual style (CV.style) to a character style + outline treatment. */
export function styleHints(id: StyleId | undefined): { style: CharStyle; outlineScale: number; outline?: string } {
  switch (id) {
    case 'anime':
      return { style: 'chibi', outlineScale: 0.8 };
    case 'minimal':
    case 'low-poly':
    case 'pixel-art':
    case 'vaporwave':
      return { style: 'flat', outlineScale: 1 };
    case 'sketch':
      return { style: 'cartoon', outlineScale: 0.9, outline: '#2a2a2a' };
    case 'comic':
      return { style: 'cartoon', outlineScale: 1.35, outline: '#111111' };
    case 'storybook':
    case 'watercolor':
      return { style: 'cartoon', outlineScale: 0.85, outline: '#4a3428' };
    case 'claymation':
      return { style: 'chibi', outlineScale: 0.6, outline: '#3a2b2b' };
    case 'cyberpunk':
      return { style: 'cartoon', outlineScale: 1, outline: '#1a1030' };
    default:
      return { style: 'cartoon', outlineScale: 1 };
  }
}

let autoSeed = 0;

/** First present value among keys. */
function first(o: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) if (o[k] !== undefined) return o[k];
  return undefined;
}

/**
 * hair / outfit as objects, also accepting the flat shapes AI-written specs often use:
 * hair:'long' or hair:'#333', hairStyle, hairColor, top/shirt, bottom/pants, shoes, accessory,
 * color (fur for animals, top for people).
 */
function flatFields(spec: Record<string, unknown>, species: Species): { hair: Record<string, unknown>; outfit: Record<string, unknown> } {
  const hair: Record<string, unknown> = isObj(spec.hair) ? { ...spec.hair } : {};
  if (typeof spec.hair === 'string') {
    if (isColor(spec.hair)) hair.color = spec.hair;
    else hair.style = spec.hair;
  }
  if (hair.style === undefined) hair.style = first(spec, ['hairStyle', 'hairstyle', 'hair_style']);
  if (hair.color === undefined) hair.color = first(spec, ['hairColor', 'haircolor', 'hair_color']);
  const outfit: Record<string, unknown> = isObj(spec.outfit) ? { ...spec.outfit } : isObj(spec.clothes) ? { ...spec.clothes } : {};
  if (outfit.top === undefined) outfit.top = first(spec, ['top', 'shirt', 'jacket', 'dress', 'topColor']) ?? (species === 'human' && isColor(spec.color) ? spec.color : undefined);
  if (outfit.bottom === undefined) outfit.bottom = first(spec, ['bottom', 'pants', 'trousers', 'skirt', 'shorts']);
  if (outfit.shoes === undefined) outfit.shoes = first(spec, ['shoes', 'boots']);
  if (outfit.accessory === undefined) {
    let acc = first(spec, ['accessory', 'accessories', 'hat']);
    if (Array.isArray(acc)) acc = acc[0];
    if (acc === true) acc = 'hat';
    outfit.accessory = acc;
  }
  for (const k of ['top', 'bottom', 'shoes', 'accessory'] as const) if (outfit[k] === undefined) delete outfit[k];
  for (const k of ['style', 'color'] as const) if (hair[k] === undefined) delete hair[k];
  return { hair, outfit };
}

/** Normalize an AI-written CharacterSpec into a fully resolved Look (never throws). */
export function resolveLook(rawSpec: unknown, warn: Warn, opts: { baseSeed?: number; styleDefault?: StyleId } = {}): Look {
  const spec: Record<string, unknown> = isObj(rawSpec) ? rawSpec : {};
  if (rawSpec !== undefined && !isObj(rawSpec)) warn('char-spec', 'CV.character(spec): spec should be an object — using defaults.');
  const hints = styleHints(opts.styleDefault);

  let style = pick(spec.style, STYLES, { simple: 'flat', minimal: 'flat', cute: 'chibi', kawaii: 'chibi', stickfigure: 'stick', slime: 'blob', mech: 'robot' });
  if (spec.style !== undefined && !style) warn(`char-style-${String(spec.style)}`, `CV.character: unknown style "${String(spec.style)}" — using "${hints.style}". Styles: ${STYLES.join(', ')}.`);
  style = style || hints.style;

  let species = pick(spec.species, SPECIES, {
    person: 'human', man: 'human', woman: 'human', boy: 'human', girl: 'human', kitten: 'cat', kitty: 'cat', puppy: 'dog',
    bunny: 'rabbit', hare: 'rabbit', panda: 'bear', droid: 'robot', android: 'robot', bot: 'robot', creature: 'monster',
    owl: 'bird', chick: 'bird', penguin: 'bird', parrot: 'bird', duck: 'bird', wolf: 'fox',
  });
  if (spec.species !== undefined && !species) warn(`char-species-${String(spec.species)}`, `CV.character: unknown species "${String(spec.species)}" — using "human". Species: ${SPECIES.join(', ')}.`);
  species = species || 'human';
  const pandaLike = typeof spec.species === 'string' && /panda/i.test(spec.species);

  const name = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim() : '';
  const seedNum = num(spec.seed, NaN);
  const seed = Number.isFinite(seedNum)
    ? Math.floor(seedNum) >>> 0
    : name
      ? hashString(name)
      : ((opts.baseSeed ?? 1) * 7919 + ++autoSeed * 104729) >>> 0;
  const rng = new Prng(seed ^ 0x5bd1e995);

  let height = num(spec.height, 360);
  if (!(height >= 20 && height <= 4000)) {
    warn('char-height', `CV.character: height ${String(spec.height)} out of range — using 360.`);
    height = 360;
  }

  const { hair, outfit } = flatFields(spec, species);

  let hairStyle = pick(hair.style, HAIR_STYLES, { none: 'bald', buzz: 'short', braid: 'ponytail', pony: 'ponytail', bob: 'long', wavy: 'curly', punk: 'mohawk' });
  if (hair.style !== undefined && !hairStyle) warn(`char-hair-${String(hair.style)}`, `CV.character: unknown hair style "${String(hair.style)}". Styles: ${HAIR_STYLES.join(', ')}.`);
  if (!hairStyle) {
    if (species === 'human') hairStyle = rng.pick<HairStyle>(['short', 'long', 'bun', 'spiky', 'curly', 'ponytail', 'afro', 'short', 'long', 'ponytail', 'mohawk', 'bald']);
    else hairStyle = 'bald';
  } else rng.next();

  let accessory = pick(outfit.accessory, ACCESSORIES, { sunglasses: 'glasses', specs: 'glasses', tiara: 'crown', beret: 'hat', tophat: 'hat', helmet: 'cap', baseballcap: 'cap', ribbon: 'bow', earphones: 'headphones', headset: 'headphones', cloak: 'cape' });
  if (outfit.accessory !== undefined && !accessory) warn(`char-acc-${String(outfit.accessory)}`, `CV.character: unknown accessory "${String(outfit.accessory)}". Accessories: ${ACCESSORIES.join(', ')}.`);
  accessory = accessory || 'none';

  const color = (v: unknown, fallback: string, label: string): string => {
    if (v === undefined || v === null || v === '') return fallback;
    if (isColor(v)) return v;
    warn(`char-color-${label}-${String(v)}`, `CV.character: invalid ${label} colour "${String(v)}" — using a default.`);
    return fallback;
  };

  // Seeded defaults (always draw the same number of values so explicit fields do not shift others).
  const skinDefault = species === 'human' ? rng.pick(SKIN_TONES) : rng.pick(FUR[species]);
  const hairDefault = rng.chance(0.12) ? rng.pick(HAIR_FUN) : rng.pick(HAIR_COLORS);
  const topDefault = rng.pick(TOPS);
  const bottomDefault = rng.pick(BOTTOMS);
  const shoesDefault = rng.pick(SHOES);
  const accentDefault = rng.pick(ACCENTS);
  const build = 0.95 + rng.next() * 0.11;
  const traits: Traits = {
    eyes: rng.chance(0.4) ? 1 : rng.chance(0.75) ? 2 : 3,
    horns: rng.chance(0.7),
    spots: rng.chance(0.5),
    tail: rng.chance(0.55),
    flopEar: rng.chance(0.35),
    sleeves: rng.chance(0.6) ? 'short' : 'long',
    legwear: species === 'human' && rng.chance(0.18) ? 'skirt' : rng.chance(0.2) ? 'shorts' : 'pants',
    clothed: species === 'human' || species === 'alien' || outfit.top !== undefined || outfit.bottom !== undefined,
    build,
    phase: rng.next() * 10,
  };
  if (style === 'robot' || species === 'robot') traits.clothed = outfit.top !== undefined;

  const skinSpec = spec.skin ?? spec.fur ?? spec.skinColor ?? (species !== 'human' && isColor(spec.color) ? spec.color : undefined);
  const skin = color(skinSpec, pandaLike ? '#f4f2ee' : skinDefault, 'skin');
  const hairColor = color(hair.color, species === 'human' ? hairDefault : mix(skin, '#3b2a2a', 0.35), 'hair');
  const top = color(outfit.top, species === 'alien' ? '#c9d3e0' : topDefault, 'top');
  const bottom = color(outfit.bottom, species === 'alien' ? '#8f9bb0' : bottomDefault, 'bottom');
  const shoes = color(outfit.shoes, species === 'alien' ? '#5d6b8a' : shoesDefault, 'shoes');
  const eyesDefault = species === 'robot' || style === 'robot' ? '#5ef2ff' : species === 'alien' ? '#1c1530' : '#2a2231';
  const eyes = color(spec.eyes, eyesDefault, 'eyes');

  const outlineSpec = isObj(spec.outline) ? spec.outline : undefined;
  // Flat characters get a thin tonal edge (a darker shade of their own colour) so pale ones
  // still read on light backgrounds without looking outlined.
  const flatEdge = style === 'flat' && !hints.outline;
  const outlineColor = color(outlineSpec?.color, hints.outline || (flatEdge ? mix(skin, SHADOW_TONE, 0.5) : DEFAULT_OUTLINE), 'outline');
  const baseOw = style === 'stick' ? 0 : style === 'flat' ? 0.7 : style === 'chibi' ? 1.9 : style === 'blob' ? 1.9 : 1.7;
  let ow = baseOw * hints.outlineScale;
  if (outlineSpec && outlineSpec.width !== undefined) ow = Math.max(0, Math.min(12, (num(outlineSpec.width, 0) * 100) / height));

  const shade = (c: string, amt = 0.24) => mix(c, SHADOW_TONE, amt);
  const metalBase = species === 'robot' ? skin : '#c3cdd9';
  const accessoryColor =
    accessory === 'crown' ? '#ffcf3f'
      : accessory === 'cape' ? (outfit.top !== undefined ? mix(top, '#7a1030', 0.25) : '#d63650')
        : accessory === 'bow' ? '#ff5c8a'
          : accessory === 'glasses' ? '#2b2235'
            : accessory === 'headphones' ? '#2f3040'
              : accessory === 'hat' ? mix(bottom, '#2b2235', 0.35)
                : accessory === 'scarf' ? accentDefault
                  : accessory === 'cap' ? accentDefault
                    : accentDefault;

  const belly = pandaLike ? '#2b2730' : species === 'fox' ? '#fff8ef' : lighten(mix(skin, '#fff1dc', 0.35), 0.38);
  const c: CharPalette = {
    skin,
    skinShade: shade(skin, 0.2),
    skinLight: lighten(skin, 0.28),
    belly,
    hair: hairColor,
    hairShade: shade(hairColor, 0.3),
    hairLight: lighten(hairColor, 0.3),
    top,
    topShade: shade(top),
    bottom,
    bottomShade: shade(bottom, 0.26),
    shoes,
    shoesShade: shade(shoes, 0.28),
    eyes,
    outline: outlineColor,
    brow: species === 'human' && hairStyle !== 'bald' ? mix(hairColor, '#1d1420', 0.35) : mix(skin, '#1d1420', 0.6),
    blush: '#ff7b8a',
    mouth: '#5b2333',
    tongue: '#ff8597',
    accessory: color(isObj(spec.outfit) ? (spec.outfit as Record<string, unknown>).accessoryColor : undefined, accessoryColor, 'accessory'),
    accessoryShade: shade(accessoryColor, 0.28),
    metal: metalBase,
    metalShade: shade(metalBase, 0.3),
    metalLight: lighten(metalBase, 0.45),
    led: luminance(eyes) > 0.25 ? eyes : '#5ef2ff',
    nose: mix(skin, '#b8564f', 0.3),
    farTint: SHADOW_TONE,
  };
  if (luminance(skin) < 0.04 && species !== 'human') c.brow = lighten(skin, 0.35);

  const base = BASE_PROPS[style];
  const p: Proportions = { ...base };
  const widen = (f: number) => {
    p.torsoTopW *= f;
    p.torsoBotW *= f;
  };
  widen(build);
  switch (species) {
    case 'bear':
      widen(1.14);
      p.armW *= 1.15;
      p.legW *= 1.15;
      p.headRx *= 1.06;
      break;
    case 'bird':
      if (style !== 'blob' && style !== 'stick') {
        // plump body on short thin legs (the leg length goes into the body)
        widen(1.24);
        p.torso += p.thigh * 0.42 + p.shin * 0.18;
        p.thigh *= 0.58;
        p.shin *= 0.82;
        p.legW = Math.max(2.4, p.legW * 0.34);
      }
      break;
    case 'rabbit':
    case 'fox':
      widen(0.95);
      break;
    case 'alien':
      if (style !== 'blob') {
        p.headR *= 1.1;
        p.headRx *= 1.04;
        p.armW *= 0.88;
        p.legW *= 0.88;
      }
      break;
    case 'monster':
      widen(1.1);
      p.armW *= 1.08;
      p.legW *= 1.08;
      break;
    case 'cat':
      p.headRx *= 1.05;
      break;
    default:
      break;
  }
  if (species === 'robot' && style !== 'blob' && style !== 'stick') p.headRx = Math.max(p.headRx, 1.1);

  const shadowFlag = spec.shadow === false ? false : true;
  return { style, species, hairStyle, accessory, height, seed, name, ow, p, c, traits, shadow: shadowFlag };
}
