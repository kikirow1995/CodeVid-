/**
 * "Looks": complete lighting + sky + fog setups. The 10 public light presets are looks; sky
 * presets map onto looks too, so a sky and its lighting always agree (a sunset sky gets warm
 * low sun light, a night sky gets moonlight). Colours are sRGB hex, angles in degrees.
 * Azimuth 0 = light from +Z (behind the default camera, i.e. front light), 90 = from +X.
 */
import type { LightPreset } from '../api';

export interface DirDef {
  el: number;
  az: number;
  color: string;
  intensity: number;
}

export interface LookDef {
  sun: DirDef & { softness: number };
  fill?: DirDef;
  rim?: DirDef;
  hemi: { sky: string; ground: string; intensity: number };
  /** Coloured point lights placed around the origin (neon). */
  points?: { color: string; intensity: number; pos: [number, number, number]; distance: number }[];
  env: 'room' | 'sky' | 'neon' | 'studio';
  envIntensity: number;
  sky: {
    top: string;
    horizon: string;
    bottom: string;
    sunDisc: number;
    sunGlow: number;
    stars: number;
    clouds: number;
    cloudColor: string;
    cloudShade: string;
    moon: number;
  };
  /** FogExp2 density used when fog is automatic (outdoor scenes / terrain). */
  fog: number;
  exposure: number;
  /** Default ground colour for ground(). */
  ground: string;
  /** Looks that read as "outdoors" (auto fog, sky env). */
  outdoor: boolean;
}

export type LookName = LightPreset | 'day' | 'dawn' | 'storm' | 'twilight';

const SKY_NONE = { sunDisc: 0, sunGlow: 0, stars: 0, clouds: 0, moon: 0, cloudColor: '#ffffff', cloudShade: '#9aa3b0' };

export const LOOKS: Record<LookName, LookDef> = {
  studio: {
    sun: { el: 42, az: -38, color: '#fff1e2', intensity: 2.6, softness: 4 },
    fill: { el: 18, az: 62, color: '#d7e5ff', intensity: 0.75 },
    rim: { el: 32, az: 165, color: '#ffffff', intensity: 2.2 },
    hemi: { sky: '#f2f5ff', ground: '#3a3d44', intensity: 0.45 },
    env: 'studio',
    envIntensity: 1,
    sky: { ...SKY_NONE, top: '#262b35', horizon: '#4d5664', bottom: '#191c22' },
    fog: 0,
    exposure: 1,
    ground: '#41464f',
    outdoor: false,
  },
  noon: {
    sun: { el: 60, az: -32, color: '#fff5e6', intensity: 3.2, softness: 3 },
    fill: { el: 28, az: 150, color: '#bcd6ff', intensity: 0.35 },
    hemi: { sky: '#bfe0ff', ground: '#6a7158', intensity: 1.05 },
    env: 'sky',
    envIntensity: 0.8,
    sky: { ...SKY_NONE, top: '#2f6fd0', horizon: '#b9daf7', bottom: '#6f8296', sunDisc: 1, sunGlow: 0.6, clouds: 0.32, cloudShade: '#a9b8c9' },
    fog: 0.0035,
    exposure: 1,
    ground: '#6f9150',
    outdoor: true,
  },
  sunset: {
    sun: { el: 7, az: -68, color: '#ff8f4f', intensity: 3.2, softness: 3 },
    fill: { el: 22, az: 112, color: '#7280ff', intensity: 0.45 },
    hemi: { sky: '#ffb592', ground: '#3d2b3e', intensity: 0.8 },
    env: 'sky',
    envIntensity: 0.75,
    sky: { ...SKY_NONE, top: '#253766', horizon: '#ff9a5e', bottom: '#3b2a3c', sunDisc: 1, sunGlow: 1.25, clouds: 0.38, cloudColor: '#ffc29a', cloudShade: '#7d5a78' },
    fog: 0.006,
    exposure: 1,
    ground: '#6b6a4c',
    outdoor: true,
  },
  golden: {
    sun: { el: 15, az: -52, color: '#ffc477', intensity: 3.3, softness: 3 },
    fill: { el: 25, az: 120, color: '#a6b6ff', intensity: 0.35 },
    hemi: { sky: '#ffd9a6', ground: '#5b4632', intensity: 0.85 },
    env: 'sky',
    envIntensity: 0.8,
    sky: { ...SKY_NONE, top: '#4a6db0', horizon: '#ffcf8f', bottom: '#6a5540', sunDisc: 1, sunGlow: 0.95, clouds: 0.26, cloudColor: '#fff0d8', cloudShade: '#b89a86' },
    fog: 0.005,
    exposure: 1,
    ground: '#7d8a4e',
    outdoor: true,
  },
  night: {
    sun: { el: 38, az: 42, color: '#a9bfff', intensity: 0.75, softness: 5 },
    hemi: { sky: '#2a4378', ground: '#06080d', intensity: 0.5 },
    env: 'sky',
    envIntensity: 0.45,
    sky: { ...SKY_NONE, top: '#030817', horizon: '#15264d', bottom: '#04060c', stars: 1, moon: 1, clouds: 0.08, cloudColor: '#3a4a6e', cloudShade: '#121a30' },
    fog: 0.007,
    exposure: 1.1,
    ground: '#2d3a3a',
    outdoor: true,
  },
  twilight: {
    sun: { el: 8, az: -68, color: '#b08cff', intensity: 0.6, softness: 6 },
    hemi: { sky: '#6a5aa8', ground: '#1a1626', intensity: 0.55 },
    env: 'sky',
    envIntensity: 0.5,
    sky: { ...SKY_NONE, top: '#141c45', horizon: '#c46f8a', bottom: '#1c1528', stars: 0.35, sunGlow: 0.6, clouds: 0.2, cloudColor: '#d98fa0', cloudShade: '#3c2f5a' },
    fog: 0.006,
    exposure: 1.05,
    ground: '#3c3f3a',
    outdoor: true,
  },
  overcast: {
    sun: { el: 55, az: -20, color: '#ffffff', intensity: 0.7, softness: 10 },
    hemi: { sky: '#e4e9ef', ground: '#686b6e', intensity: 1.9 },
    env: 'sky',
    envIntensity: 0.9,
    sky: { ...SKY_NONE, top: '#949ea9', horizon: '#cfd5db', bottom: '#7c8289', clouds: 0.85, cloudColor: '#e1e5ea', cloudShade: '#8a929c' },
    fog: 0.009,
    exposure: 1,
    ground: '#6e7f5c',
    outdoor: true,
  },
  storm: {
    sun: { el: 50, az: -20, color: '#c9d3e0', intensity: 0.35, softness: 12 },
    hemi: { sky: '#6c7480', ground: '#2a2d31', intensity: 1.2 },
    env: 'sky',
    envIntensity: 0.6,
    sky: { ...SKY_NONE, top: '#262b33', horizon: '#59616b', bottom: '#202429', clouds: 1, cloudColor: '#6f7782', cloudShade: '#2a2f36' },
    fog: 0.014,
    exposure: 1,
    ground: '#4a5546',
    outdoor: true,
  },
  neon: {
    sun: { el: 48, az: 30, color: '#7a6bff', intensity: 0.4, softness: 6 },
    hemi: { sky: '#3c1f72', ground: '#0b0718', intensity: 0.4 },
    points: [
      { color: '#ff2fd0', intensity: 70, pos: [-7, 4.5, 4], distance: 45 },
      { color: '#21e6ff', intensity: 70, pos: [7, 4, -2], distance: 45 },
      { color: '#8b5cff', intensity: 55, pos: [0, 7, -9], distance: 45 },
    ],
    env: 'neon',
    envIntensity: 0.7,
    sky: { ...SKY_NONE, top: '#06020e', horizon: '#2b0f47', bottom: '#05030a', stars: 0.15 },
    fog: 0.018,
    exposure: 1.05,
    ground: '#17131f',
    outdoor: false,
  },
  moody: {
    sun: { el: 22, az: -78, color: '#ffb27a', intensity: 2.6, softness: 2.5 },
    rim: { el: 26, az: 152, color: '#6aa0ff', intensity: 2.2 },
    hemi: { sky: '#2a3242', ground: '#0c0d10', intensity: 0.22 },
    env: 'studio',
    envIntensity: 0.35,
    sky: { ...SKY_NONE, top: '#0b0d12', horizon: '#1f2530', bottom: '#08090c' },
    fog: 0.025,
    exposure: 1,
    ground: '#23262c',
    outdoor: false,
  },
  space: {
    sun: { el: 16, az: -52, color: '#ffffff', intensity: 3.6, softness: 1.5 },
    rim: { el: 8, az: 140, color: '#4a6cff', intensity: 0.6 },
    hemi: { sky: '#121a30', ground: '#000000', intensity: 0.07 },
    env: 'room',
    envIntensity: 0.1,
    sky: { ...SKY_NONE, top: '#000005', horizon: '#03050f', bottom: '#000000', stars: 1, sunDisc: 0.7, sunGlow: 0.35 },
    fog: 0,
    exposure: 1,
    ground: '#3a3a3e',
    outdoor: false,
  },
  underwater: {
    sun: { el: 74, az: 10, color: '#9be7ff', intensity: 1.8, softness: 6 },
    hemi: { sky: '#4cc2d2', ground: '#052434', intensity: 1.1 },
    env: 'sky',
    envIntensity: 0.6,
    sky: { ...SKY_NONE, top: '#1a8aa3', horizon: '#0b4f6c', bottom: '#03202e', sunGlow: 0.5 },
    fog: 0.045,
    exposure: 1,
    ground: '#c2b280',
    outdoor: true,
  },
  day: undefined as unknown as LookDef,
  dawn: {
    sun: { el: 6, az: 72, color: '#ffb7a1', intensity: 2.3, softness: 3 },
    fill: { el: 22, az: -100, color: '#8f9cff', intensity: 0.4 },
    hemi: { sky: '#cdb8e9', ground: '#4a4256', intensity: 0.8 },
    env: 'sky',
    envIntensity: 0.7,
    sky: { ...SKY_NONE, top: '#5568a8', horizon: '#ffb9a5', bottom: '#554a66', sunDisc: 1, sunGlow: 1, clouds: 0.3, cloudColor: '#ffd6cc', cloudShade: '#8a7a9e' },
    fog: 0.006,
    exposure: 1,
    ground: '#6f7a58',
    outdoor: true,
  },
};
LOOKS.day = LOOKS.noon;

export const LIGHT_PRESETS: readonly LightPreset[] = ['studio', 'sunset', 'night', 'noon', 'overcast', 'neon', 'moody', 'space', 'underwater', 'golden'];

export type SkyPreset = 'day' | 'sunset' | 'dawn' | 'night' | 'space' | 'overcast' | 'storm';
export const SKY_PRESETS: readonly SkyPreset[] = ['day', 'sunset', 'dawn', 'night', 'space', 'overcast', 'storm'];

/** Everyday synonyms accepted (case-insensitively) for light presets, so `lights: 'day'` just works. */
export const LIGHT_ALIASES: Readonly<Record<string, LightPreset>> = {
  day: 'noon', daylight: 'noon', sunny: 'noon', midday: 'noon', clear: 'noon',
  dusk: 'sunset', evening: 'sunset', dawn: 'golden', sunrise: 'golden', morning: 'golden',
  cloudy: 'overcast', gray: 'overcast', grey: 'overcast', rain: 'overcast', rainy: 'overcast',
  dark: 'moody', storm: 'moody', dramatic: 'moody', moon: 'night', midnight: 'night',
  cyberpunk: 'neon', city: 'neon', ocean: 'underwater', sea: 'underwater', product: 'studio',
};

/** Everyday synonyms accepted (case-insensitively) for sky presets. */
export const SKY_ALIASES: Readonly<Record<string, SkyPreset>> = {
  noon: 'day', clear: 'day', sunny: 'day', blue: 'day', golden: 'sunset', dusk: 'sunset',
  evening: 'sunset', sunrise: 'dawn', morning: 'dawn', midnight: 'night', stars: 'night',
  cloudy: 'overcast', gray: 'overcast', grey: 'overcast', rain: 'storm', stormy: 'storm',
};

/** Map a synonym to its preset name; anything else passes through for normal validation. */
export function dealias(v: unknown, aliases: Readonly<Record<string, string>>): unknown {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(aliases, v.toLowerCase()) ? aliases[v.toLowerCase()] : v;
}

/** Unit vector toward a light from elevation/azimuth in degrees. */
export function dirFrom(el: number, az: number, out: { set(x: number, y: number, z: number): unknown }): void {
  const e = (el * Math.PI) / 180;
  const a = (az * Math.PI) / 180;
  out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}
