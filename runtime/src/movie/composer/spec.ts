/**
 * Movie spec normalisation: turns whatever the project wrote into a clean, fully-defaulted
 * structure. Unknown fields and invalid entries are skipped with one warning each; nothing
 * here throws.
 */
import type {
  AmbienceName,
  CaptionStyle,
  EaseFn,
  FxPassSpec,
  LayerName,
  MusicOptions,
  StyleId,
  TransitionName,
} from '../../api';
import { easeFn } from '../util/ease';
import { isColor } from '../util/color';
import { isObj, num, numIn, pick, str, toNum, type Warn } from '../util/validate';
import { groundOf } from './ground';

export const TRANSITIONS: readonly TransitionName[] = [
  'cut', 'fade', 'fadeWhite', 'crossfade', 'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circleIn', 'circleOut',
  'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'glitch', 'dissolve', 'blinds', 'pixelate', 'flash', 'spin',
];
const TRANSITION_ALIASES: Record<string, TransitionName> = {
  none: 'cut', hard: 'cut', xfade: 'crossfade', cross: 'crossfade', mix: 'crossfade', fadeblack: 'fade', black: 'fade',
  dip: 'fade', fadetoblack: 'fade', white: 'fadeWhite', fadetowhite: 'fadeWhite', wipe: 'wipeLeft', slide: 'slideLeft',
  push: 'slideLeft', iris: 'circleIn', circle: 'circleIn', zoom: 'zoomIn', whip: 'slideLeft',
};

export const SKIES = ['day', 'sunset', 'night', 'space', 'storm', 'dawn', 'underwater'] as const;
export type SkyName = (typeof SKIES)[number];
export const PATTERNS = ['dots', 'grid', 'stripes', 'noise', 'waves'] as const;
export type PatternName = (typeof PATTERNS)[number];

const AMBIENCES: readonly AmbienceName[] = [
  'rain', 'storm', 'wind', 'ocean', 'forest', 'night', 'city', 'fire', 'space', 'cave', 'underwater', 'crowd', 'cafe',
  'river', 'birds', 'room-tone',
];

export const ELEMENT_TYPES = ['text', 'title', 'lowerThird', 'image', 'video', 'shape', 'character', 'particles', 'bars', 'counter', 'custom'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];
const ELEMENT_ALIASES: Record<string, ElementType> = {
  heading: 'title', headline: 'title', titlecard: 'title', caption: 'text', label: 'text', paragraph: 'text', body: 'text',
  lowerthird: 'lowerThird', namecard: 'lowerThird', nametag: 'lowerThird', img: 'image', picture: 'image', photo: 'image',
  sprite: 'image', clip: 'video', movie: 'video', chart: 'bars', barchart: 'bars', bar: 'bars', graph: 'bars',
  number: 'counter', stat: 'counter', count: 'counter', emitter: 'particles', particle: 'particles', effect: 'particles',
  char: 'character', person: 'character', actor: 'character', avatar: 'character', draw: 'custom', canvas: 'custom',
  rect: 'shape', roundrect: 'shape', circle: 'shape', ellipse: 'shape', star: 'shape', ngon: 'shape', line: 'shape',
  polygon: 'shape', path: 'shape',
};
const SHAPE_TYPE_ALIASES = new Set(['rect', 'roundrect', 'circle', 'ellipse', 'star', 'ngon', 'line', 'polygon', 'path']);

const LAYERS: readonly LayerName[] = ['background', 'world', 'fx', 'ui'];

export interface NTransition {
  type: TransitionName;
  duration: number;
}

export interface KenBurnsPoint {
  scale: number;
  x: number;
  y: number;
}

export type NBackground = (
  | { kind: 'color'; color: string }
  | { kind: 'gradient'; colors: string[]; angle: number }
  | { kind: 'image'; asset: string; from: KenBurnsPoint; to: KenBurnsPoint }
  | { kind: 'video'; asset: string; loop: boolean; volume: number }
  | { kind: 'sky'; sky: SkyName }
  | { kind: 'pattern'; pattern: PatternName; colors: string[] }
  | { kind: 'none' }
) & {
  /** Ground colour for outdoor scenes (far hills + the band characters stand on). */
  ground?: string;
};

export interface CamKey {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}

/** null = default gentle drift, false = locked camera. */
export type NCamera = { from: CamKey; to: CamKey; ease: EaseFn; shake: number } | null | false;

export interface NAnim {
  at: number;
  duration: number;
  ease: EaseFn;
  keys: string[];
  values: (number | string)[];
}

export interface NElement {
  index: number;
  id: string;
  type: ElementType;
  in: number;
  /** undefined = stays until the scene ends. */
  out: number | undefined;
  z: number;
  layer: LayerName | undefined;
  animate: NAnim[];
  /** The element object as written (type-specific fields are validated by the element itself). */
  raw: Record<string, unknown>;
}

export interface NVoice {
  text: string;
  asset?: string;
  voice?: string;
  rate?: number;
  /** Explicit scene-relative start, when written. */
  at?: number;
  speaker?: string;
  bubble: boolean;
  /** Filled by the layout: scene-relative start and spoken length. */
  start: number;
  duration: number;
}

export interface NSfx {
  name: string;
  at: number;
  volume: number;
}

export interface NScene {
  index: number;
  id: string;
  explicitDuration: number | undefined;
  background: NBackground | null;
  transition: NTransition | null;
  camera: NCamera;
  elements: NElement[];
  voice: NVoice[];
  sfx: NSfx[];
  fx: FxPassSpec[] | undefined;
  ambience: AmbienceName | null | undefined;
  onDraw?: (ctx: CanvasRenderingContext2D, t: number, sceneTime: number) => void;
  onEnter?: () => void;
  /** Layout results. */
  duration: number;
  start: number;
  end: number;
  /** Transition INTO this scene, clamped by the layout (null = hard cut / first scene). */
  tIn: NTransition | null;
}

export type NMusic = { kind: 'procedural'; opts: MusicOptions } | { kind: 'asset'; asset: string; volume: number; loop: boolean } | null;

export interface NMovie {
  title: string;
  style: StyleId | undefined;
  music: NMusic;
  ambience: AmbienceName | undefined;
  captions: boolean;
  captionStyle: CaptionStyle | undefined;
  transition: NTransition;
  /** Default background for scenes that do not set one (extension). */
  background: NBackground | null;
  scenes: NScene[];
}

const MOVIE_KEYS = new Set(['title', 'style', 'music', 'ambience', 'captions', 'transition', 'scenes', 'background', 'seed', 'duration', 'fps', 'aspect']);
const SCENE_KEYS = new Set(['id', 'name', 'duration', 'background', 'transition', 'camera', 'elements', 'voice', 'sfx', 'fx', 'ambience', 'onDraw', 'onEnter', 'notes']);
const SCENE_ALIASES: Record<string, string> = {
  bg: 'background', dur: 'duration', length: 'duration', seconds: 'duration', lines: 'voice', dialogue: 'voice', dialog: 'voice',
  narration: 'voice', voiceover: 'voice', items: 'elements', layers: 'elements', children: 'elements', sounds: 'sfx', effects: 'fx',
  draw: 'onDraw', enter: 'onEnter',
};

function transitionOf(v: unknown, warn: Warn, where: string, fallbackDur: number): NTransition | null {
  if (v === undefined || v === null) return null;
  const o = isObj(v) ? v : { type: v };
  const type = pick(o.type ?? o.name, TRANSITIONS, TRANSITION_ALIASES);
  if (!type) {
    warn(`tr-${String(o.type ?? o.name)}`, `${where}: unknown transition "${String(o.type ?? o.name)}" — using crossfade. Transitions: ${TRANSITIONS.join(', ')}.`);
  }
  return { type: type || 'crossfade', duration: numIn(o.duration, fallbackDur, 0, 4) };
}

function kenBurnsPoint(v: unknown, def: KenBurnsPoint): KenBurnsPoint {
  const o = isObj(v) ? v : {};
  return { scale: numIn(o.scale ?? o.zoom, def.scale, 0.2, 6), x: num(o.x, def.x), y: num(o.y, def.y) };
}

/** Background spec → normalised background (undefined input → null = use the default). */
export function backgroundOf(v: unknown, warn: Warn, where: string): NBackground | null {
  const bg = baseBackground(v, warn, where);
  if (bg && bg.kind !== 'none' && bg.kind !== 'video' && isObj(v) && v.ground !== undefined) {
    const g = groundOf(v.ground, bg.kind === 'sky' ? bg.sky : undefined, warn, where);
    if (g) bg.ground = g;
  }
  return bg;
}

function baseBackground(v: unknown, warn: Warn, where: string): NBackground | null {
  if (v === undefined || v === null) return null;
  if (v === false || v === 'none' || v === 'transparent') return { kind: 'none' };
  if (typeof v === 'string') {
    if (isColor(v)) return { kind: 'color', color: v };
    const sky = pick(v, SKIES);
    if (sky) return { kind: 'sky', sky };
    const pattern = pick(v, PATTERNS);
    if (pattern) return { kind: 'pattern', pattern, colors: [] };
    warn(`bg-${v}`, `${where}: background "${v}" is not a colour — use a colour, {gradient:[...]}, {image:'name.png'}, {video}, {sky} or {pattern}.`);
    return null;
  }
  if (Array.isArray(v)) {
    const colors = v.filter(isColor);
    if (colors.length >= 2) return { kind: 'gradient', colors, angle: Math.PI / 2 };
    if (colors.length === 1) return { kind: 'color', color: colors[0] };
    return null;
  }
  if (!isObj(v)) return null;
  if (v.gradient !== undefined) {
    const colors = Array.isArray(v.gradient) ? v.gradient.filter(isColor) : [];
    if (colors.length === 0) {
      warn('bg-gradient', `${where}: background.gradient needs an array of colours.`);
      return null;
    }
    if (colors.length === 1) return { kind: 'color', color: colors[0] };
    let angle = num(v.angle, Math.PI / 2);
    // Angles are radians; values beyond a full turn were clearly meant as degrees.
    if (Math.abs(angle) > Math.PI * 2 + 0.01) angle = (angle * Math.PI) / 180;
    return { kind: 'gradient', colors, angle };
  }
  if (typeof v.image === 'string' || typeof v.asset === 'string') {
    const kb = isObj(v.kenBurns) ? v.kenBurns : v.kenBurns === false ? null : {};
    const from = kenBurnsPoint(kb ? kb.from : undefined, { scale: kb ? 1.0 : 1, x: 0, y: 0 });
    const to = kenBurnsPoint(kb ? kb.to : undefined, { scale: kb ? 1.12 : 1, x: 0, y: 0 });
    return { kind: 'image', asset: String(v.image ?? v.asset), from, to };
  }
  if (typeof v.video === 'string') return { kind: 'video', asset: v.video, loop: v.loop !== false, volume: numIn(v.volume, 0, 0, 1) };
  if (v.sky !== undefined) {
    const sky = pick(v.sky, SKIES, { sunrise: 'dawn', morning: 'dawn', evening: 'sunset', dusk: 'sunset', stars: 'night', galaxy: 'space', nebula: 'space', ocean: 'underwater', sea: 'underwater', rain: 'storm', clouds: 'day', noon: 'day' });
    if (!sky) warn(`bg-sky-${String(v.sky)}`, `${where}: unknown sky "${String(v.sky)}" — using "day". Skies: ${SKIES.join(', ')}.`);
    return { kind: 'sky', sky: sky || 'day' };
  }
  if (v.pattern !== undefined) {
    const pattern = pick(v.pattern, PATTERNS, { dot: 'dots', lines: 'stripes', stripe: 'stripes', wave: 'waves', checker: 'grid', grain: 'noise' });
    if (!pattern) warn(`bg-pattern-${String(v.pattern)}`, `${where}: unknown pattern "${String(v.pattern)}" — using "dots". Patterns: ${PATTERNS.join(', ')}.`);
    const colors = Array.isArray(v.colors) ? v.colors.filter(isColor) : [];
    return { kind: 'pattern', pattern: pattern || 'dots', colors };
  }
  if (isColor(v.color)) return { kind: 'color', color: v.color as string };
  warn(`bg-obj-${Object.keys(v).join(',')}`, `${where}: background object not understood (keys: ${Object.keys(v).join(', ') || 'none'}).`);
  return null;
}

function camKey(v: unknown, def: CamKey, warn: Warn, where: string): CamKey {
  const o = isObj(v) ? v : {};
  let rotation = num(o.rotation ?? o.rotate, def.rotation);
  if (Math.abs(rotation) > Math.PI / 2) {
    warn('cam-rot-deg', `${where}: camera rotation is in radians — ${rotation} looks like degrees and was converted.`);
    rotation = (rotation * Math.PI) / 180;
  }
  return { x: num(o.x, def.x), y: num(o.y, def.y), zoom: numIn(o.zoom ?? o.scale, def.zoom, 0.1, 10), rotation };
}

function cameraOf(v: unknown, warn: Warn, where: string): NCamera {
  if (v === undefined || v === null || v === true) return null;
  if (v === false || v === 'none' || v === 'static' || v === 'locked') return false;
  if (!isObj(v)) return null;
  const from = camKey(v.from, { x: 0, y: 0, zoom: 1, rotation: 0 }, warn, where);
  const to = camKey(v.to, from, warn, where);
  return { from, to, ease: easeFn(v.ease, 'inOutSine'), shake: numIn(v.shake, 0, 0, 200) };
}

const ANIM_META = new Set(['at', 'time', 'start', 'duration', 'dur', 'ease', 'to', 'from', 'delay']);

function animsOf(v: unknown, warn: Warn, where: string): NAnim[] {
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) ? v : [v];
  const out: NAnim[] = [];
  for (const a of list) {
    if (!isObj(a)) {
      warn(`anim-${where}`, `${where}: animate entries look like {at: 1, duration: 0.8, to: {x: 400}, ease: 'outCubic'} — skipped one.`);
      continue;
    }
    // Flat entries ({at: 2, x: 400, action: 'wave'}) are read as if the values were in `to`.
    const to: Record<string, unknown> = isObj(a.to) ? a.to : {};
    if (!isObj(a.to)) for (const key of Object.keys(a)) if (!ANIM_META.has(key)) to[key] = a[key];
    const keys: string[] = [];
    const values: (number | string)[] = [];
    for (const key of Object.keys(to)) {
      const val = to[key];
      const n = toNum(val);
      if (typeof val === 'number' && n !== undefined) values.push(n);
      else if (typeof val === 'string') values.push(n !== undefined && /^\s*-?[\d.]+\s*$/.test(val) ? n : val);
      else continue;
      keys.push(key === 'opacity' ? 'alpha' : key === 'rotate' || key === 'angle' ? 'rotation' : key);
    }
    if (!keys.length) {
      warn(`anim-${where}`, `${where}: animate entries look like {at: 1, duration: 0.8, to: {x: 400}, ease: 'outCubic'} — skipped one.`);
      continue;
    }
    out.push({ at: Math.max(0, num(a.at ?? a.time ?? a.start ?? a.delay, 0)), duration: numIn(a.duration ?? a.dur, 0.6, 0, 120), ease: easeFn(a.ease, 'inOutCubic'), keys, values });
  }
  out.sort((x, y) => x.at - y.at);
  return out;
}

/** Text style written on the element itself ({type:'text', size: 80, color:'#fff'}) → its `style`. */
const TEXT_STYLE_KEYS: Record<string, string> = {
  font: 'font', fontFamily: 'font', size: 'size', fontSize: 'size', weight: 'weight', fontWeight: 'weight',
  italic: 'italic', color: 'color', align: 'align', textAlign: 'align', baseline: 'baseline', lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing', uppercase: 'uppercase', maxWidth: 'maxWidth', stroke: 'stroke', shadow: 'shadow',
  glow: 'glow', effect: 'effect', by: 'by', stagger: 'stagger', idle: 'idle',
};

function liftTextStyle(raw: Record<string, unknown>): void {
  const style: Record<string, unknown> = isObj(raw.style) ? { ...raw.style } : {};
  let lifted = false;
  for (const key of Object.keys(raw)) {
    const to = TEXT_STYLE_KEYS[key];
    if (to === undefined) continue;
    if (style[to] === undefined) style[to] = raw[key];
    lifted = true;
  }
  // Inside `style` too: the CSS-ish names map onto ours.
  for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'textAlign']) {
    if (style[key] !== undefined && style[TEXT_STYLE_KEYS[key]] === undefined) style[TEXT_STYLE_KEYS[key]] = style[key];
  }
  if (lifted || isObj(raw.style)) raw.style = style;
}

function elementOf(v: unknown, index: number, sceneId: string, warn: Warn): NElement | null {
  const where = `movie scene "${sceneId}" element ${index + 1}`;
  if (!isObj(v)) {
    warn(`el-obj-${sceneId}-${index}`, `${where}: elements must be objects like {type:'title', text:'Hello'} — skipped.`);
    return null;
  }
  const rawType = typeof v.type === 'string' ? v.type : typeof v.kind === 'string' ? v.kind : undefined;
  let type = pick(rawType, ELEMENT_TYPES, ELEMENT_ALIASES);
  if (!type) {
    // Guess from the fields that are present.
    if (typeof v.name === 'string' && (v.role !== undefined || v.accent !== undefined)) type = 'lowerThird';
    else if (isObj(v.character)) type = 'character';
    else if (Array.isArray(v.data)) type = 'bars';
    else if (typeof v.preset === 'string') type = 'particles';
    else if (typeof v.draw === 'function') type = 'custom';
    else if (typeof v.asset === 'string') type = /\.(mp4|webm|mov|m4v)$/i.test(v.asset) ? 'video' : 'image';
    else if (typeof v.text === 'string') type = 'text';
    if (type) warn(`el-type-${rawType}-${type}`, `${where}: unknown or missing type "${String(rawType)}" — treated as "${type}".`);
  }
  if (!type) {
    warn(`el-type-${String(rawType)}`, `${where}: unknown element type "${String(rawType)}" — skipped. Types: ${ELEMENT_TYPES.join(', ')}.`);
    return null;
  }
  const raw: Record<string, unknown> = { ...v };
  if (type === 'text' || type === 'title' || type === 'counter') liftTextStyle(raw);
  // {type:'circle', r: 40} → shape element of kind circle.
  if (type === 'shape' && rawType && SHAPE_TYPE_ALIASES.has(rawType.replace(/[\s_-]/g, '').toLowerCase()) && raw.shape === undefined) raw.shape = rawType;
  let layer: LayerName | undefined = pick(v.layer, LAYERS);
  if (v.layer !== undefined && !layer) {
    warn(`el-layer-${String(v.layer)}`, `${where}: unknown layer "${String(v.layer)}" — layers: ${LAYERS.join(', ')}.`);
    layer = undefined;
  }
  const inT = Math.max(-5, num(v.in ?? v.start ?? v.at, NaN));
  const outRaw = toNum(v.out ?? v.end);
  return {
    index,
    id: typeof v.id === 'string' && v.id ? v.id : typeof v.name === 'string' && type === 'character' ? v.name : `${type}${index + 1}`,
    type,
    in: Number.isFinite(inT) ? inT : NaN,
    out: outRaw,
    z: num(v.z, 0),
    layer,
    animate: animsOf(v.animate ?? v.animations ?? v.keyframes, warn, where),
    raw,
  };
}

function voiceOf(v: unknown, index: number, sceneId: string, warn: Warn): NVoice | null {
  const where = `movie scene "${sceneId}" voice ${index + 1}`;
  const o = typeof v === 'string' ? { text: v } : isObj(v) ? v : null;
  if (!o) {
    warn(`voice-obj-${sceneId}`, `${where}: voice lines look like {text:'Hello', speaker:'hero'} — skipped.`);
    return null;
  }
  const text = str(o.text ?? o.line ?? o.say, '').trim();
  if (!text) {
    warn(`voice-text-${sceneId}`, `${where}: missing text — skipped.`);
    return null;
  }
  const at = toNum(o.at);
  const rate = toNum(o.rate);
  return {
    text,
    asset: typeof o.asset === 'string' && o.asset ? o.asset : undefined,
    voice: typeof o.voice === 'string' && o.voice ? o.voice : undefined,
    rate: rate !== undefined && rate > 0.2 && rate < 5 ? rate : undefined,
    at: at !== undefined ? Math.max(0, at) : undefined,
    speaker: typeof o.speaker === 'string' && o.speaker ? o.speaker : undefined,
    bubble: o.bubble === true,
    start: 0,
    duration: 0,
  };
}

function sfxOf(v: unknown, sceneId: string, warn: Warn): NSfx | null {
  const o = typeof v === 'string' ? { name: v, at: 0 } : isObj(v) ? v : null;
  const name = o ? str(o.name ?? o.sfx ?? o.sound ?? o.asset, '') : '';
  if (!o || !name) {
    warn(`sfx-${sceneId}`, `movie scene "${sceneId}": sfx entries look like {name:'whoosh', at:0.5} — skipped one.`);
    return null;
  }
  return { name, at: Math.max(0, num(o.at, 0)), volume: numIn(o.volume, 1, 0, 2) };
}

function ambienceOf(v: unknown, warn: Warn, where: string): AmbienceName | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === false || v === 'none') return null;
  const a = pick(v, AMBIENCES, { roomtone: 'room-tone', room: 'room-tone', waves: 'ocean', sea: 'ocean', beach: 'ocean', woods: 'forest', street: 'city', traffic: 'city', thunder: 'storm', fireplace: 'fire', campfire: 'fire', stream: 'river', water: 'river', people: 'crowd', restaurant: 'cafe', coffee: 'cafe' });
  if (!a) warn(`amb-${String(v)}`, `${where}: unknown ambience "${String(v)}" — ambiences: ${AMBIENCES.join(', ')}.`);
  return a;
}

function fxOf(v: unknown, warn: Warn, where: string): FxPassSpec[] | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === false) return [];
  const list = Array.isArray(v) ? v : [v];
  const out: FxPassSpec[] = [];
  for (const p of list) {
    if (typeof p === 'string' || (isObj(p) && typeof p.name === 'string')) out.push(p as FxPassSpec);
    else warn(`fx-${where}`, `${where}: fx entries are pass names or {name, ...params} — skipped one.`);
  }
  return out;
}

function sceneOf(v: unknown, index: number, warn: Warn, defaultTransition: NTransition): NScene | null {
  if (!isObj(v)) {
    warn(`scene-obj-${index}`, `CV.movie: scene ${index + 1} is not an object — skipped.`);
    return null;
  }
  const s: Record<string, unknown> = {};
  for (const key of Object.keys(v)) {
    const k = SCENE_KEYS.has(key) ? key : SCENE_ALIASES[key.toLowerCase()];
    if (!k) {
      warn(`scene-key-${key}`, `CV.movie: unknown scene field "${key}" — ignored. Fields: ${[...SCENE_KEYS].join(', ')}.`);
      continue;
    }
    if (s[k] === undefined) s[k] = v[key];
  }
  const id = typeof s.id === 'string' && s.id ? s.id : typeof s.name === 'string' && s.name ? s.name : `scene${index + 1}`;
  const where = `movie scene "${id}"`;
  const dur = toNum(s.duration);
  if (s.duration !== undefined && !(dur !== undefined && dur > 0)) warn(`scene-dur-${id}`, `${where}: duration must be seconds > 0 — timing it from its voice lines instead.`);
  const elementsRaw = s.elements === undefined ? [] : Array.isArray(s.elements) ? s.elements : [s.elements];
  const elements: NElement[] = [];
  elementsRaw.forEach((e, i) => {
    const el = elementOf(e, i, id, warn);
    if (el) elements.push(el);
  });
  const voiceRaw = s.voice === undefined ? [] : Array.isArray(s.voice) ? s.voice : [s.voice];
  const voice: NVoice[] = [];
  voiceRaw.forEach((x, i) => {
    const l = voiceOf(x, i, id, warn);
    if (l) voice.push(l);
  });
  const sfxRaw = s.sfx === undefined ? [] : Array.isArray(s.sfx) ? s.sfx : [s.sfx];
  const sfx: NSfx[] = [];
  for (const x of sfxRaw) {
    const e = sfxOf(x, id, warn);
    if (e) sfx.push(e);
  }
  if (s.onDraw !== undefined && typeof s.onDraw !== 'function') warn(`scene-ondraw-${id}`, `${where}: onDraw must be a function (ctx, t, sceneTime).`);
  if (s.onEnter !== undefined && typeof s.onEnter !== 'function') warn(`scene-onenter-${id}`, `${where}: onEnter must be a function.`);
  return {
    index,
    id,
    explicitDuration: dur !== undefined && dur > 0 ? Math.min(dur, 3600) : undefined,
    background: backgroundOf(s.background, warn, where),
    transition: transitionOf(s.transition, warn, where, defaultTransition.duration),
    camera: cameraOf(s.camera, warn, where),
    elements,
    voice,
    sfx,
    fx: fxOf(s.fx, warn, where),
    ambience: ambienceOf(s.ambience, warn, where),
    onDraw: typeof s.onDraw === 'function' ? (s.onDraw as NScene['onDraw']) : undefined,
    onEnter: typeof s.onEnter === 'function' ? (s.onEnter as NScene['onEnter']) : undefined,
    duration: 0,
    start: 0,
    end: 0,
    tIn: null,
  };
}

function musicOf(v: unknown, warn: Warn): NMusic {
  if (v === undefined || v === null || v === false) return null;
  if (v === true) return { kind: 'procedural', opts: {} };
  if (typeof v === 'string') {
    // A bare string is an asset name when it looks like a file, else a mood.
    if (/\.[a-z0-9]{2,4}$/i.test(v)) return { kind: 'asset', asset: v, volume: 0.8, loop: true };
    return { kind: 'procedural', opts: { mood: v as MusicOptions['mood'] } };
  }
  if (!isObj(v)) {
    warn('music', 'CV.movie: music should be {mood, genre, bpm, ...} or {asset:"song.mp3"}.');
    return null;
  }
  if (typeof v.asset === 'string' && v.asset) return { kind: 'asset', asset: v.asset, volume: numIn(v.volume, 0.8, 0, 2), loop: v.loop !== false };
  return { kind: 'procedural', opts: { ...(v as MusicOptions) } };
}

export function normalizeMovie(spec: unknown, warn: Warn): NMovie {
  const s: Record<string, unknown> = isObj(spec) ? spec : {};
  if (!isObj(spec)) warn('movie-spec', 'CV.movie(spec): spec must be an object like {scenes:[...]}.');
  for (const key of Object.keys(s)) {
    if (!MOVIE_KEYS.has(key)) warn(`movie-key-${key}`, `CV.movie: unknown field "${key}" — ignored.`);
  }
  const transition = transitionOf(s.transition, warn, 'CV.movie', 0.6) || { type: 'crossfade', duration: 0.6 };
  let captions = true;
  let captionStyle: CaptionStyle | undefined;
  if (s.captions === false || s.captions === 'off' || s.captions === 'none') captions = false;
  else if (isObj(s.captions)) {
    captionStyle = s.captions as CaptionStyle;
    if ((s.captions as Record<string, unknown>).enabled === false) captions = false;
  }
  const scenesRaw = Array.isArray(s.scenes) ? s.scenes : s.scenes !== undefined ? [s.scenes] : [];
  const scenes: NScene[] = [];
  scenesRaw.forEach((x, i) => {
    if (!isObj(x)) {
      warn(`scene-obj-${i}`, `CV.movie: scenes[${i}] is not an object like {elements:[...], voice:[...]} — skipped.`);
      return;
    }
    const sc = sceneOf(x, scenes.length, warn, transition);
    if (sc) {
      sc.index = scenes.length;
      scenes.push(sc);
    }
  });
  const title = str(s.title, '');
  if (!scenes.length) {
    warn('movie-scenes', 'CV.movie: no valid scenes — add scenes:[{elements:[...], voice:[...]}]. Showing a title card.');
    scenes.push({
      index: 0,
      id: 'scene1',
      explicitDuration: 4,
      background: null,
      transition: null,
      camera: null,
      elements: title ? [{ index: 0, id: 'title1', type: 'title', in: NaN, out: undefined, z: 0, layer: undefined, animate: [], raw: { type: 'title', text: title } }] : [],
      voice: [],
      sfx: [],
      fx: undefined,
      ambience: undefined,
      duration: 0,
      start: 0,
      end: 0,
      tIn: null,
    });
  }
  // Ids must be unique for on('scene') / get(); suffix duplicates.
  const seen = new Set<string>();
  for (const sc of scenes) {
    let id = sc.id;
    for (let n = 2; seen.has(id); n++) id = `${sc.id}-${n}`;
    if (id !== sc.id) warn(`scene-dup-${sc.id}`, `CV.movie: duplicate scene id "${sc.id}" renamed to "${id}".`);
    sc.id = id;
    seen.add(id);
  }
  const style = typeof s.style === 'string' && s.style ? (s.style as StyleId) : undefined;
  return {
    title,
    style,
    music: musicOf(s.music, warn),
    ambience: ambienceOf(s.ambience, warn, 'CV.movie') || undefined,
    captions,
    captionStyle,
    transition,
    background: backgroundOf(s.background, warn, 'CV.movie'),
    scenes,
  };
}
