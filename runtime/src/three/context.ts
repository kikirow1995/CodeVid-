/**
 * Internal contract between World3D and its feature modules (terrain, city, characters…).
 * Feature modules depend on this interface only, never on world.ts, so they stay small and
 * free of import cycles.
 */
import type { Color, Material, Object3D, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { MaterialPreset, StyleDef } from '../api';
import type { Kernel } from '../kernel';
import type { LookName } from './looks';
import type { Random } from './random';
import type { WarnFn } from './util';

export type Ticker = (dt: number, t: number) => void;

export interface MaterialOptions {
  color?: unknown;
  emissive?: unknown;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

/** What placement helpers need from a terrain. */
export interface GroundInfo {
  readonly size: number;
  heightAt(x: number, z: number): number;
  /** 0 = flat … 1 = vertical. */
  slopeAt(x: number, z: number): number;
  /** Water surface height, or null when the terrain has no water. */
  readonly waterLevel: number | null;
  readonly biome: string;
}

export interface WorldCtx {
  readonly k: Kernel;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** null when WebGL is unavailable (the scene graph still works, nothing is drawn). */
  readonly renderer: WebGLRenderer | null;
  /** Shared shader uniform: CV clock seconds. */
  readonly time: { value: number };
  readonly warn: WarnFn;
  /** True on touch devices: lighter defaults (counts, shadow map size). */
  readonly mobile: boolean;
  readonly interactive: boolean;
  /** Deterministic random source for a feature; `seed` overrides the derived one. */
  random(feature: string, seed?: unknown): Random;
  /** Most recent terrain (automatic placement target). */
  terrainInfo: GroundInfo | null;
  /** Internal per-frame update (before camera moves and user onFrame callbacks). */
  addTicker(fn: Ticker): () => void;
  /** Create a material preset (respects style hints). */
  material(preset: MaterialPreset | undefined, opts?: MaterialOptions): Material;
  /** Style hints (render3d) when the world was created with a style. */
  readonly style: StyleDef['render3d'] | null;
  /** Add to the scene with default shadow flags. */
  addObject<T extends Object3D>(obj: T): T;
  /** Unit vector toward the sun (live; updated by lights/sky/dayNight). */
  readonly sunDirection: Vector3;
  /** Wind strength multiplier for vegetation shaders (weather raises it). */
  readonly wind: { value: number };
  /** ∫ wind dt (world units): drift offset for particles, continuous when the wind changes. */
  readonly windDrift: { value: number };
  /** Approximate scene illumination (linear RGB, ~0–1) for unlit sprites (snow, leaves…). */
  readonly lightLevel: { value: Color };
  /** Clock time now (k.clock.time) — for calls made from user code (timers, onUpdate). */
  now(): number;
  /** Switch to a light look unless the user chose lights or a sky explicitly. */
  suggestLook(name: LookName): void;
  /** Add bloom unless the user configured post-processing explicitly (neon cities…). */
  suggestBloom(): void;
}
