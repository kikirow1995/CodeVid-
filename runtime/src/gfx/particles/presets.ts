import type { ParticleOptions, ParticlePreset } from '../../api';
import type { SpriteShape } from './sprites';

/**
 * Particle presets, tuned at 1920×1080 design units. A preset is one or more particle systems
 * (explosion = flash + fireball + sparks + smoke + shockwave) plus placement rules:
 *   screen  ambient presets fill the stage when no x/y/area is given ('top' falls from above the
 *           frame, 'bottom' rises from below, 'fill' spawns anywhere, 'center' radiates outward)
 *   ambient ambient presets default to the 'fx' layer; positional ones to 'world' in games
 *           (camera space) and 'fx' otherwise (so they draw above CV.onDraw backgrounds)
 */

export interface ParticleExtras {
  /** Fraction of life spent fading in / out (0–1). */
  fadeIn: number;
  fadeOut: number;
  /** Alpha flicker amount 0–1 and its speed in Hz. */
  twinkle: number;
  twinkleSpeed: number;
  /** ± fraction of random size variation per particle. */
  sizeVar: number;
  /** 'life' = colors are a ramp over life; 'particle' = each particle picks one color. */
  colorBy: 'life' | 'particle';
  /** 0–1 tumbling flip (confetti, leaves, coins). */
  flutter: number;
  /** Streak length = speed × stretch seconds (spark/line shapes). */
  stretch: number;
  /** Sprite height/width (confetti rectangles < 1). */
  aspect: number;
  /** 0–1 parallax depth: far particles are smaller, slower and fainter. */
  depth: number;
  /** Speed growth per second (warp). */
  accel: number;
  /** Seconds simulated at creation so ambient effects start full. */
  prewarm: number;
  /** Scale-pop when spawning. */
  popIn: boolean;
  /** Seconds after start() before this system's burst fires. */
  delay: number;
  seed?: number;
}

export type FullOptions = Omit<ParticleOptions, 'shape'> & { shape: SpriteShape } & ParticleExtras;

export type ScreenMode = 'top' | 'bottom' | 'fill' | 'center' | null;

export interface PresetDef {
  /** Systems in draw order (back to front). */
  systems: Partial<FullOptions>[];
  /** Index of the system exposed as Emitter.options (receives user overrides). Default 0. */
  primary?: number;
  screen: ScreenMode;
  ambient: boolean;
  /** Emission area when an ambient preset is placed explicitly at x/y. */
  localArea?: { w?: number; h?: number; r?: number };
}

export const BASE_OPTIONS: FullOptions = {
  rate: 30,
  burst: 0,
  max: 400,
  life: [1, 2],
  speed: [60, 160],
  angle: -90,
  spread: 50,
  gravity: { x: 0, y: 0 },
  drag: 0.2,
  size: [14, 2],
  colors: ['#ffffff', '#8ec5ff'],
  alpha: [1, 0],
  shape: 'circle',
  blend: 'lighter',
  turbulence: 0,
  spin: [0, 0],
  sway: 0,
  fadeIn: 0.05,
  fadeOut: 0,
  twinkle: 0,
  twinkleSpeed: 4,
  sizeVar: 0.2,
  colorBy: 'life',
  flutter: 0,
  stretch: 0.03,
  aspect: 1,
  depth: 0,
  accel: 0,
  prewarm: 0,
  popIn: false,
  delay: 0,
};

const P: Record<ParticlePreset, PresetDef> = {
  fire: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 150, max: 400, life: [0.75, 1.35], speed: [160, 280], angle: -90, spread: 8, gravity: { x: 0, y: -210 }, drag: 0.4,
        size: [96, 12], aspect: 1.9, colors: ['#ffd77a', '#ffa838', '#ff6f1e', '#d93a14', '#8a1a0c', '#2a0c06'], alpha: [0.42, 0],
        shape: 'circle', blend: 'lighter', area: { w: 104, h: 10 }, turbulence: 34, sway: 14, fadeIn: 0.2, sizeVar: 0.25, prewarm: 1.4,
      },
      {
        rate: 12, max: 48, life: [0.9, 1.8], speed: [200, 380], angle: -90, spread: 30, gravity: { x: 0, y: -120 }, drag: 0.35,
        size: [8, 3], colors: ['#fff3c4', '#ffb347', '#ff5a1a'], alpha: [1, 0], shape: 'spark', blend: 'lighter',
        area: { w: 70 }, turbulence: 160, stretch: 0.03, fadeIn: 0, sizeVar: 0.3, prewarm: 1.4,
      },
    ],
  },
  smoke: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 20, max: 140, life: [2.8, 4.8], speed: [40, 90], angle: -90, spread: 24, gravity: { x: 0, y: -30 }, drag: 0.35,
        size: [80, 380], colors: ['#c2c3c9', '#94959c', '#64656c'], alpha: [0.26, 0], shape: 'puff', blend: 'source-over',
        area: { w: 60 }, turbulence: 55, spin: [-0.35, 0.35], fadeIn: 0.18, sizeVar: 0.3, prewarm: 4,
      },
    ],
  },
  sparks: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 110, max: 420, life: [0.7, 1.4], speed: [520, 1100], angle: -90, spread: 60, gravity: { x: 0, y: 1300 }, drag: 0.35,
        size: [10, 3], colors: ['#ffffff', '#fff1a8', '#ffc14d', '#ff7a1a'], alpha: [1, 0.2], shape: 'spark', blend: 'lighter',
        area: { r: 6 }, stretch: 0.05, fadeIn: 0, sizeVar: 0.3, prewarm: 0.8,
      },
    ],
  },
  rain: {
    screen: 'top',
    ambient: true,
    localArea: { w: 600 },
    systems: [
      {
        rate: 520, max: 1100, life: [1.2, 1.4], speed: [1900, 2500], angle: 100, spread: 3, gravity: { x: 0, y: 0 }, drag: 0,
        size: [2.8, 2.8], colors: ['#d4e6f7'], alpha: [0.45, 0.45], shape: 'line', blend: 'source-over', stretch: 0.022,
        depth: 0.55, fadeIn: 0, sizeVar: 0.2, prewarm: 1,
      },
    ],
  },
  snow: {
    screen: 'fill',
    ambient: true,
    localArea: { w: 600 },
    systems: [
      {
        rate: 70, max: 900, life: [9, 14], speed: [60, 110], angle: 92, spread: 16, gravity: { x: 0, y: 13 }, drag: 0.15,
        size: [9, 9], colors: ['#ffffff'], alpha: [0.95, 0.95], shape: 'dot', blend: 'source-over', turbulence: 18, sway: 28,
        depth: 0.7, sizeVar: 0.35, fadeIn: 0.1, fadeOut: 0.12, prewarm: 12,
      },
    ],
  },
  confetti: {
    screen: 'top',
    ambient: true,
    localArea: { w: 300 },
    systems: [
      {
        rate: 70, max: 520, life: [6, 9], speed: [80, 220], angle: 95, spread: 30, gravity: { x: 0, y: 260 }, drag: 1.4,
        size: [17, 17], colors: ['#ff3b6b', '#ffd23f', '#3bceac', '#4d8cff', '#b45bff', '#ff8a3b', '#ffffff'], colorBy: 'particle',
        alpha: [1, 1], fadeOut: 0.08, fadeIn: 0, shape: 'square', aspect: 0.55, blend: 'source-over', spin: [-6, 6], sway: 50,
        flutter: 1, sizeVar: 0.3, prewarm: 7,
      },
    ],
  },
  magic: {
    screen: null,
    ambient: false,
    primary: 1,
    systems: [
      {
        rate: 40, max: 200, life: [0.9, 1.8], speed: [20, 90], angle: -90, spread: 360, gravity: { x: 0, y: -70 }, drag: 0.6,
        size: [64, 0], colors: ['#d98cff', '#8a5cff', '#36c9ff'], alpha: [0.55, 0], shape: 'glow', blend: 'lighter', area: { r: 70 },
        turbulence: 90, sizeVar: 0.4, prewarm: 1,
      },
      {
        rate: 50, max: 260, life: [0.7, 1.6], speed: [50, 210], angle: -90, spread: 360, gravity: { x: 0, y: -60 }, drag: 0.9,
        size: [38, 4], colors: ['#ffffff', '#f4a8ff', '#b68cff', '#6fe3ff', '#ffe27a'], colorBy: 'particle', alpha: [1, 0],
        shape: 'sparkle', blend: 'lighter',
        area: { r: 60 }, turbulence: 70, spin: [-2.5, 2.5], twinkle: 0.6, twinkleSpeed: 6, sizeVar: 0.5, prewarm: 1,
      },
    ],
  },
  dust: {
    screen: 'fill',
    ambient: true,
    localArea: { w: 500, h: 400 },
    systems: [
      {
        rate: 20, max: 300, life: [8, 14], speed: [4, 22], angle: 0, spread: 360, gravity: { x: 0, y: -2 }, drag: 0.1,
        size: [24, 24], colors: ['#fff1d6'], alpha: [0.8, 0.8], fadeIn: 0.25, fadeOut: 0.3, shape: 'glow', blend: 'lighter',
        turbulence: 22, depth: 0.7, sizeVar: 0.6, twinkle: 0.3, twinkleSpeed: 0.8, prewarm: 11,
      },
    ],
  },
  explosion: {
    screen: null,
    ambient: false,
    primary: 2,
    systems: [
      {
        rate: 0, burst: 18, max: 30, life: [1.6, 3.2], speed: [60, 260], angle: 0, spread: 360, gravity: { x: 0, y: -40 }, drag: 2.2,
        size: [110, 300], colors: ['#5b4b45', '#2e2a2a', '#1c1b1d'], alpha: [0.55, 0], shape: 'puff', blend: 'source-over',
        area: { r: 40 }, turbulence: 30, spin: [-0.6, 0.6], fadeIn: 0.12, sizeVar: 0.3, delay: 0.04,
      },
      {
        rate: 0, burst: 26, max: 40, life: [0.45, 0.9], speed: [120, 520], angle: 0, spread: 360, gravity: { x: 0, y: -60 }, drag: 3.5,
        size: [90, 220], colors: ['#fff6d5', '#ffc547', '#ff7a1a', '#c2290e', '#3a120a'], alpha: [0.95, 0], shape: 'circle',
        blend: 'lighter', area: { r: 30 }, turbulence: 80, fadeIn: 0.04, sizeVar: 0.3,
      },
      {
        rate: 0, burst: 60, max: 90, life: [0.5, 1.3], speed: [500, 1400], angle: 0, spread: 360, gravity: { x: 0, y: 900 }, drag: 1.6,
        size: [7, 2], colors: ['#ffffff', '#ffe08a', '#ff9a3c'], alpha: [1, 0], shape: 'spark', blend: 'lighter', area: { r: 20 },
        stretch: 0.04, fadeIn: 0, sizeVar: 0.4,
      },
      {
        rate: 0, burst: 1, max: 2, life: [0.42, 0.42], speed: [0, 0], angle: 0, spread: 0, gravity: { x: 0, y: 0 }, drag: 0,
        size: [60, 760], colors: ['#ffe9c2'], alpha: [0.75, 0], shape: 'ring', blend: 'lighter', fadeIn: 0, sizeVar: 0,
      },
      {
        rate: 0, burst: 1, max: 2, life: [0.2, 0.2], speed: [0, 0], angle: 0, spread: 0, gravity: { x: 0, y: 0 }, drag: 0,
        size: [420, 560], colors: ['#ffffff', '#ffd27a'], alpha: [1, 0], shape: 'circle', blend: 'lighter', fadeIn: 0, sizeVar: 0,
      },
    ],
  },
  bubbles: {
    screen: 'bottom',
    ambient: true,
    localArea: { w: 160 },
    systems: [
      {
        rate: 7, max: 90, life: [7, 11], speed: [70, 150], angle: -90, spread: 10, gravity: { x: 0, y: -20 }, drag: 0.2,
        size: [22, 40], colors: ['#d6f6ff'], alpha: [0.9, 0.9], fadeIn: 0.06, fadeOut: 0.08, shape: 'bubble', blend: 'source-over',
        sway: 26, depth: 0.5, sizeVar: 0.5, prewarm: 9,
      },
    ],
  },
  stars: {
    screen: 'fill',
    ambient: true,
    localArea: { w: 600, h: 400 },
    systems: [
      {
        rate: 26, max: 460, life: [12, 22], speed: [0, 3], angle: 0, spread: 360, gravity: { x: 0, y: 0 }, drag: 0,
        size: [3.2, 3.2], colors: ['#ffffff', '#cfe0ff', '#fff2d6', '#ffd9e8'], colorBy: 'particle', alpha: [0.95, 0.95],
        fadeIn: 0.12, fadeOut: 0.12, shape: 'dot', blend: 'lighter', twinkle: 0.55, twinkleSpeed: 1.4, depth: 0.6, sizeVar: 0.6,
        prewarm: 20,
      },
      {
        rate: 1.2, max: 30, life: [8, 14], speed: [0, 2], angle: 0, spread: 360, gravity: { x: 0, y: 0 }, drag: 0,
        size: [26, 26], colors: ['#ffffff', '#dfe9ff'], colorBy: 'particle', alpha: [1, 1], fadeIn: 0.15, fadeOut: 0.15,
        shape: 'sparkle', blend: 'lighter', twinkle: 0.7, twinkleSpeed: 0.9, sizeVar: 0.4, prewarm: 20,
      },
    ],
  },
  fireflies: {
    screen: 'fill',
    ambient: true,
    localArea: { w: 500, h: 300 },
    systems: [
      {
        rate: 3.5, max: 70, life: [7, 12], speed: [10, 40], angle: 0, spread: 360, gravity: { x: 0, y: 0 }, drag: 0.4,
        size: [40, 40], colors: ['#fbff9e', '#d7ff6a', '#ffe36a'], colorBy: 'particle', alpha: [1, 1], fadeIn: 0.2, fadeOut: 0.3,
        shape: 'glow', blend: 'lighter', turbulence: 55, twinkle: 0.8, twinkleSpeed: 0.6, sizeVar: 0.35, prewarm: 10,
      },
    ],
  },
  leaves: {
    screen: 'top',
    ambient: true,
    localArea: { w: 400 },
    systems: [
      {
        rate: 4.5, max: 70, life: [14, 20], speed: [70, 150], angle: 105, spread: 20, gravity: { x: 0, y: 40 }, drag: 0.4,
        size: [34, 34], colors: ['#d9541e', '#e8892c', '#b8321b', '#f2b13a', '#8f3b12', '#c9a227'], colorBy: 'particle',
        alpha: [1, 1], fadeIn: 0, fadeOut: 0.06, shape: 'leaf', blend: 'source-over', spin: [-1.6, 1.6], sway: 70, flutter: 0.8,
        turbulence: 25, sizeVar: 0.35, depth: 0.4, prewarm: 12,
      },
    ],
  },
  embers: {
    screen: 'bottom',
    ambient: true,
    localArea: { w: 240 },
    systems: [
      {
        rate: 28, max: 300, life: [3.5, 6], speed: [90, 210], angle: -90, spread: 40, gravity: { x: 0, y: -45 }, drag: 0.3,
        size: [40, 12], colors: ['#fff4c2', '#ffc75a', '#ff7a2a', '#e0360f'], alpha: [1, 0.15], fadeIn: 0.08, shape: 'glow',
        blend: 'lighter', turbulence: 80, twinkle: 0.35, twinkleSpeed: 5, depth: 0.35, sizeVar: 0.5, prewarm: 4.5,
      },
    ],
  },
  steam: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 16, max: 120, life: [2.2, 3.6], speed: [70, 130], angle: -90, spread: 16, gravity: { x: 0, y: -50 }, drag: 0.3,
        size: [60, 300], colors: ['#ffffff', '#eef3f8'], alpha: [0.17, 0], fadeIn: 0.28, shape: 'puff', blend: 'source-over',
        area: { w: 60 }, turbulence: 55, spin: [-0.5, 0.5], sizeVar: 0.3, prewarm: 3,
      },
    ],
  },
  hearts: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 3.5, max: 40, life: [2.2, 3.6], speed: [90, 170], angle: -90, spread: 34, gravity: { x: 0, y: -20 }, drag: 0.3,
        size: [46, 62], colors: ['#ff4d6d', '#ff85a1', '#ff2e63', '#ffb3c6'], colorBy: 'particle', alpha: [1, 0.85], fadeIn: 0.18,
        fadeOut: 0.2, popIn: true, shape: 'heart', blend: 'source-over', area: { r: 30 }, sway: 30, spin: [-0.6, 0.6],
        sizeVar: 0.3, prewarm: 1.5,
      },
    ],
  },
  coins: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 0, burst: 26, max: 80, life: [1.3, 2.0], speed: [550, 1000], angle: -90, spread: 70, gravity: { x: 0, y: 2000 }, drag: 0.2,
        size: [40, 40], colors: ['#ffd23f'], alpha: [1, 1], fadeIn: 0, fadeOut: 0.25, shape: 'coin', blend: 'source-over',
        area: { r: 10 }, flutter: 1, sizeVar: 0.12,
      },
      {
        rate: 0, burst: 14, max: 30, life: [0.4, 0.9], speed: [80, 360], angle: -90, spread: 360, gravity: { x: 0, y: 200 }, drag: 2,
        size: [22, 0], colors: ['#ffffff', '#ffe58a'], alpha: [1, 0], fadeIn: 0, shape: 'sparkle', blend: 'lighter', area: { r: 20 },
        sizeVar: 0.4,
      },
    ],
  },
  warp: {
    screen: 'center',
    ambient: true,
    localArea: { r: 30 },
    systems: [
      {
        rate: 170, max: 520, life: [1.6, 2.6], speed: [70, 220], angle: 0, spread: 360, gravity: { x: 0, y: 0 }, drag: 0,
        accel: 2.4, size: [1.6, 5], colors: ['#ffffff', '#bfe3ff', '#8fb8ff'], alpha: [0.15, 1], fadeIn: 0.25, shape: 'line',
        stretch: 0.07, blend: 'lighter', area: { r: 40 }, sizeVar: 0.3, prewarm: 2.5,
      },
    ],
  },
  petals: {
    screen: 'top',
    ambient: true,
    localArea: { w: 400 },
    systems: [
      {
        rate: 7, max: 90, life: [14, 20], speed: [60, 130], angle: 110, spread: 25, gravity: { x: 0, y: 44 }, drag: 0.4,
        size: [32, 32], colors: ['#ffd1dc', '#ffb7c5', '#ffc4d6', '#fff0f5', '#f7a1b8'], colorBy: 'particle', alpha: [0.95, 0.95],
        fadeIn: 0, fadeOut: 0.06, shape: 'petal', blend: 'source-over', spin: [-2, 2], sway: 60, flutter: 0.9, turbulence: 30,
        sizeVar: 0.35, depth: 0.4, prewarm: 12,
      },
    ],
  },
  glitter: {
    screen: 'fill',
    ambient: true,
    localArea: { w: 300 },
    systems: [
      {
        rate: 70, max: 520, life: [4, 7], speed: [20, 60], angle: 92, spread: 30, gravity: { x: 0, y: 24 }, drag: 0.5,
        size: [16, 16], colors: ['#fff6c9', '#ffd86b', '#ffffff', '#f5c2ff', '#c9f1ff'], colorBy: 'particle', alpha: [1, 1],
        fadeIn: 0.15, fadeOut: 0.25, shape: 'sparkle', blend: 'lighter', spin: [-3, 3], sway: 20, twinkle: 0.9, twinkleSpeed: 7,
        sizeVar: 0.6, prewarm: 6,
      },
    ],
  },
  debris: {
    screen: null,
    ambient: false,
    primary: 1,
    systems: [
      {
        rate: 0, burst: 8, max: 16, life: [0.8, 1.6], speed: [60, 220], angle: -90, spread: 160, gravity: { x: 0, y: -20 }, drag: 2,
        size: [80, 260], colors: ['#8d8378', '#6b625a'], alpha: [0.5, 0], shape: 'puff', blend: 'source-over', area: { r: 20 },
        turbulence: 30, fadeIn: 0.1, sizeVar: 0.3,
      },
      {
        rate: 0, burst: 36, max: 80, life: [1.1, 1.9], speed: [500, 1100], angle: -90, spread: 110, gravity: { x: 0, y: 2200 }, drag: 0.3,
        size: [26, 26], colors: ['#7a6a5a', '#5a4d42', '#9a8774', '#3e3530'], colorBy: 'particle', alpha: [1, 1], fadeIn: 0,
        fadeOut: 0.25, shape: 'shard', blend: 'source-over', area: { r: 12 }, spin: [-12, 12], sizeVar: 0.55,
      },
    ],
  },
  splash: {
    screen: null,
    ambient: false,
    primary: 1,
    systems: [
      {
        rate: 0, burst: 6, max: 12, life: [0.5, 1.0], speed: [40, 160], angle: -90, spread: 140, gravity: { x: 0, y: 0 }, drag: 2,
        size: [50, 170], colors: ['#ffffff'], alpha: [0.3, 0], shape: 'puff', blend: 'source-over', area: { w: 40 }, sizeVar: 0.3,
      },
      {
        rate: 0, burst: 56, max: 110, life: [0.55, 1.05], speed: [360, 820], angle: -90, spread: 100, gravity: { x: 0, y: 2400 }, drag: 0.4,
        size: [13, 5], colors: ['#ffffff', '#cdeeff', '#7cc8ff'], alpha: [0.95, 0], fadeIn: 0, shape: 'spark', stretch: 0.035,
        blend: 'source-over', area: { w: 30 }, sizeVar: 0.4,
      },
    ],
  },
  trail: {
    screen: null,
    ambient: false,
    systems: [
      {
        rate: 130, max: 360, life: [0.35, 0.75], speed: [0, 30], angle: 0, spread: 360, gravity: { x: 0, y: 0 }, drag: 1,
        size: [44, 0], colors: ['#ffffff', '#a8d8ff', '#7b6cff'], alpha: [0.9, 0], fadeIn: 0, shape: 'glow', blend: 'lighter',
        sizeVar: 0.2,
      },
    ],
  },
};

export const PRESETS: Readonly<Record<ParticlePreset, PresetDef>> = P;

export const PRESET_NAMES = Object.keys(P) as ParticlePreset[];

export function isPreset(v: unknown): v is ParticlePreset {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(P, v);
}
