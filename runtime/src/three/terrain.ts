/**
 * Seeded fbm heightfield terrains with biome shaping and vertex colours by height/slope.
 * heightAt() samples the same grid bilinearly, so props placed with it sit exactly on the
 * rendered surface.
 */
import {
  BufferAttribute,
  Color,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RedFormat,
  UnsignedByteType,
} from 'three';
import type { Terrain } from '../api';
import type { GroundInfo, WorldCtx } from './context';
import { makeNoise, type Noise2 } from './random';
import { bool, clamp, int, num, oneOf, smoothstep } from './util';
import { createWater } from './water';

export type Biome = 'grassland' | 'desert' | 'snow' | 'alien' | 'volcanic' | 'islands' | 'canyon';
export const BIOMES: readonly Biome[] = ['grassland', 'desert', 'snow', 'alien', 'volcanic', 'islands', 'canyon'];

export interface TerrainImpl extends Terrain, GroundInfo {
  readonly mesh: Mesh;
  /** Grid resolution (cells per side). */
  readonly segments: number;
  /** Normalised heights texture (R8) + range, for water shorelines. */
  readonly heightTexture: DataTexture;
  readonly minHeight: number;
  readonly maxHeight: number;
}

interface BiomeDef {
  height: number;
  water: boolean;
  /** Water level as a fraction of the height range. */
  waterAt: number;
  shape(n: Noise2, x: number, z: number): number;
  paint(h: number, slope: number, v: number, out: Color): void;
}

const C = (hex: string): Color => new Color(hex);
const PAL = {
  sand: C('#d8c48f'), grass: C('#6c9a43'), grass2: C('#8fb553'), forest: C('#45702f'),
  rock: C('#7a746b'), rockDark: C('#5a5650'), snow: C('#f1f4f8'), snowShade: C('#c9d6e6'),
  dune: C('#e4b974'), dune2: C('#cf9a56'), duneRock: C('#a2623a'),
  alien: C('#4b2a7d'), alien2: C('#7b3fa8'), alienGlow: C('#25d9b8'), alienPeak: C('#ff6fae'),
  basalt: C('#2a2624'), ash: C('#5d5752'), ember: C('#6a2a16'),
  canyon1: C('#b45a30'), canyon2: C('#d37b45'), canyon3: C('#e7a86c'), canyonTop: C('#9a7a48'),
  wetSand: C('#b9a774'),
};

const tmp = new Color();
const mixInto = (out: Color, a: Color, b: Color, t: number): Color => out.copy(a).lerp(b, clamp(t, 0, 1));

const BIOME_DEFS: Record<Biome, BiomeDef> = {
  grassland: {
    height: 14,
    water: false,
    waterAt: 0.22,
    shape(n, x, z) {
      const r = Math.max(Math.abs(x), Math.abs(z));
      let h = n.fbm(x * 3, z * 3, 5) * 0.55 + n.fbm(x * 9, z * 9, 3) * 0.12 + 0.3;
      h += smoothstep(0.28, 0.5, r) * (0.55 + n.ridged(x * 4, z * 4, 4) * 0.7);
      const c = Math.hypot(x, z);
      return h * (0.35 + 0.65 * smoothstep(0.03, 0.14, c));
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.grass, PAL.grass2, v);
      out.lerp(PAL.forest, smoothstep(0.35, 0.7, h) * 0.6);
      out.lerp(PAL.sand, smoothstep(0.12, 0.04, h));
      out.lerp(mixInto(tmp, PAL.rock, PAL.rockDark, v), smoothstep(0.32, 0.55, slope));
      out.lerp(PAL.snow, smoothstep(0.78, 0.9, h) * (1 - smoothstep(0.5, 0.7, slope)));
    },
  },
  desert: {
    height: 10,
    water: false,
    waterAt: 0.1,
    shape(n, x, z) {
      const warp = n.fbm(x * 2, z * 2, 3) * 3;
      const dir = x * 0.8 + z * 0.6;
      const dune = 1 - Math.abs(Math.sin(dir * 16 + warp));
      const r = Math.max(Math.abs(x), Math.abs(z));
      return Math.pow(dune, 1.6) * 0.32 + (n.fbm(x * 3, z * 3, 4) * 0.5 + 0.5) * 0.45 + smoothstep(0.3, 0.5, r) * n.ridged(x * 5, z * 5, 4) * 0.6;
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.dune, PAL.dune2, v * 0.7 + h * 0.3);
      out.lerp(PAL.duneRock, smoothstep(0.35, 0.6, slope));
    },
  },
  snow: {
    height: 42,
    water: false,
    waterAt: 0.08,
    shape(n, x, z) {
      const c = Math.hypot(x, z);
      const peaks = Math.pow(n.ridged(x * 2.6, z * 2.6, 6), 1.5);
      return peaks * (0.25 + 0.75 * smoothstep(0.05, 0.3, c)) + n.fbm(x * 6, z * 6, 3) * 0.05;
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.snow, PAL.snowShade, v * 0.6 + slope * 0.6);
      out.lerp(mixInto(tmp, PAL.rock, PAL.rockDark, v), smoothstep(0.42, 0.62, slope));
    },
  },
  alien: {
    height: 20,
    water: false,
    waterAt: 0.18,
    shape(n, x, z) {
      const base = n.fbm(x * 3, z * 3, 5) * 0.5 + 0.5;
      const steps = Math.floor(base * 7) / 7;
      const spikes = Math.pow(n.ridged(x * 7, z * 7, 3), 4) * 0.5;
      const c = Math.hypot(x, z);
      return (base * 0.4 + steps * 0.6 + spikes) * (0.4 + 0.6 * smoothstep(0.04, 0.16, c));
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.alien, PAL.alien2, v);
      out.lerp(PAL.alienGlow, smoothstep(0.55, 0.85, slope) * 0.8);
      out.lerp(PAL.alienPeak, smoothstep(0.7, 0.95, h) * 0.7);
    },
  },
  volcanic: {
    height: 38,
    water: false,
    waterAt: 0.06,
    shape(n, x, z) {
      const r = Math.hypot(x + 0.05, z + 0.12);
      const cone = Math.pow(Math.max(0, 1 - r * 3.2), 1.35);
      const crater = smoothstep(0.075, 0.0, r) * 0.42;
      return cone - crater + (n.fbm(x * 5, z * 5, 5) * 0.5 + 0.5) * 0.16 + n.ridged(x * 3, z * 3, 4) * 0.08;
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.basalt, PAL.ash, v * 0.8);
      out.lerp(PAL.ember, smoothstep(0.6, 0.9, slope) * 0.35);
      out.lerp(PAL.ash, smoothstep(0.75, 0.95, h) * 0.5);
    },
  },
  islands: {
    height: 16,
    water: true,
    waterAt: 0.36,
    shape(n, x, z) {
      const r = Math.hypot(x, z);
      return n.fbm(x * 3.4, z * 3.4, 5) * 0.62 + 0.42 - r * 1.25 + n.fbm(x * 10, z * 10, 2) * 0.05;
    },
    paint(h, slope, v, out) {
      mixInto(out, PAL.grass, PAL.grass2, v);
      out.lerp(PAL.forest, smoothstep(0.55, 0.8, h) * 0.5);
      out.lerp(PAL.sand, smoothstep(0.45, 0.4, h));
      out.lerp(PAL.wetSand, smoothstep(0.38, 0.34, h));
      out.lerp(mixInto(tmp, PAL.rock, PAL.rockDark, v), smoothstep(0.4, 0.6, slope));
    },
  },
  canyon: {
    height: 30,
    water: false,
    waterAt: 0.08,
    shape(n, x, z) {
      const path = Math.sin(z * 6.5) * 0.14 + n.fbm(z * 2, 1.7, 3) * 0.08;
      const d = Math.abs(x - path);
      const valley = smoothstep(0.025, 0.2, d);
      const plateau = 0.72 + n.fbm(x * 4, z * 4, 4) * 0.12;
      let h = 0.06 + valley * plateau;
      const steps = 6;
      const s = Math.floor(h * steps) / steps;
      h = h * 0.35 + s * 0.65;
      return h + n.fbm(x * 14, z * 14, 2) * 0.015;
    },
    paint(h, slope, v, out) {
      const band = (Math.sin(h * 46 + v * 2) * 0.5 + 0.5) * 0.8 + v * 0.2;
      mixInto(out, PAL.canyon1, PAL.canyon2, band);
      out.lerp(PAL.canyon3, smoothstep(0.55, 0.9, band) * 0.5);
      out.lerp(PAL.canyonTop, smoothstep(0.35, 0.15, slope) * smoothstep(0.6, 0.75, h));
    },
  },
};

export function createTerrain(ctx: WorldCtx, opts: { size?: number; segments?: number; height?: number; seed?: number; biome?: string; water?: boolean }): TerrainImpl {
  const biome = oneOf(opts.biome, BIOMES, 'grassland', ctx.warn, 'biome');
  const def = BIOME_DEFS[biome];
  const size = num(opts.size, 200, 4, 5000);
  const seg = int(opts.segments, ctx.mobile ? 128 : 176, 8, 400);
  const H = num(opts.height, def.height, 0, 1000);
  const rand = ctx.random('terrain', opts.seed);
  const noise = makeNoise(rand);
  const variation = makeNoise(ctx.random('terrain-color', opts.seed === undefined ? undefined : `${String(opts.seed)}:c`));

  const n1 = seg + 1;
  const heights = new Float32Array(n1 * n1);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let j = 0; j < n1; j++) {
    for (let i = 0; i < n1; i++) {
      const x = i / seg - 0.5;
      const z = j / seg - 0.5;
      const h = def.shape(noise, x, z) * H;
      heights[j * n1 + i] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  if (!(maxH > minH)) maxH = minH + 1;
  const range = maxH - minH;

  const geo = new PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as BufferAttribute;
  // PlaneGeometry rows run from +y (top) to -y; after rotateX(-90°) that is -z → +z.
  for (let v = 0; v < pos.count; v++) {
    const i = v % n1;
    const j = Math.floor(v / n1);
    pos.setY(v, heights[j * n1 + i]);
  }
  geo.computeVertexNormals();
  const normals = geo.attributes.normal as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const col = new Color();
  for (let v = 0; v < pos.count; v++) {
    const h01 = (pos.getY(v) - minH) / range;
    const slope = clamp(1 - normals.getY(v), 0, 1) * 2.2;
    const x = pos.getX(v);
    const z = pos.getZ(v);
    const vv = variation.fbm(x * 0.05, z * 0.05, 3) * 0.5 + 0.5;
    def.paint(h01, clamp(slope, 0, 1), vv, col);
    const shade = 0.92 + variation.simplex(x * 0.6, z * 0.6) * 0.08;
    colors[v * 3] = col.r * shade;
    colors[v * 3 + 1] = col.g * shade;
    colors[v * 3 + 2] = col.b * shade;
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.computeBoundingSphere();

  const mat = new MeshStandardMaterial({
    vertexColors: true,
    roughness: biome === 'snow' ? 0.75 : 0.95,
    metalness: 0,
    flatShading: !!ctx.style?.flat,
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = `terrain:${biome}`;
  mesh.userData.cvShadowIgnore = true;

  // Height texture for water shorelines (normalised R8).
  const tex = new Uint8Array(n1 * n1);
  for (let k = 0; k < tex.length; k++) tex[k] = Math.round(((heights[k] - minH) / range) * 255);
  const heightTexture = new DataTexture(tex, n1, n1, RedFormat, UnsignedByteType);
  heightTexture.magFilter = heightTexture.minFilter = LinearFilter;
  heightTexture.needsUpdate = true;

  const cell = size / seg;
  const heightAt = (x: number, z: number): number => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const fx = clamp((x + size / 2) / cell, 0, seg - 1e-6);
    const fz = clamp((z + size / 2) / cell, 0, seg - 1e-6);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const a = heights[j * n1 + i];
    const b = heights[j * n1 + i + 1];
    const c = heights[(j + 1) * n1 + i];
    const d = heights[(j + 1) * n1 + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  const slopeAt = (x: number, z: number): number => {
    const e = cell;
    const dx = heightAt(x + e, z) - heightAt(x - e, z);
    const dz = heightAt(x, z + e) - heightAt(x, z - e);
    const ny = (2 * e) / Math.hypot(dx, 2 * e, dz);
    return Math.min(1, clamp(1 - ny, 0, 1) * 2.2);
  };

  const wantWater = bool(opts.water, def.water);
  const waterLevel = wantWater ? minH + range * def.waterAt : null;
  const terrain: TerrainImpl = {
    mesh,
    size,
    biome,
    heightAt,
    slopeAt,
    waterLevel,
    heightTexture,
    segments: seg,
    minHeight: minH,
    maxHeight: maxH,
  };
  ctx.addObject(mesh);
  mesh.castShadow = biome === 'snow' || biome === 'canyon' || biome === 'volcanic';
  mesh.receiveShadow = true;
  ctx.terrainInfo = terrain;

  if (waterLevel !== null) {
    createWater(ctx, {
      size: size * 4,
      level: waterLevel,
      color: biome === 'islands' ? '#1e8fa8' : biome === 'volcanic' ? undefined : '#1f6f8b',
      lava: biome === 'volcanic',
      terrain,
    });
  }
  return terrain;
}
