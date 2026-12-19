/**
 * Instanced low-poly trees and rocks. Each kind is one merged, vertex-coloured geometry
 * drawn as a single InstancedMesh; trees sway in a clock-driven wind (shader only).
 * Placement is seeded and follows the terrain (skips water and cliffs).
 */
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Material,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  type BufferGeometry,
} from 'three';
import type { GroundInfo, WorldCtx } from './context';
import { jitter, mergeParts, trs, type Part } from './geometry';
import type { Random } from './random';
import { int, num, oneOf } from './util';

export type TreeKind = 'pine' | 'oak' | 'palm' | 'birch' | 'cactus' | 'alien' | 'sakura';
const TREE_KINDS: readonly TreeKind[] = ['pine', 'oak', 'palm', 'birch', 'cactus', 'alien', 'sakura'];

const BIOME_TREE: Record<string, TreeKind> = {
  grassland: 'pine', desert: 'cactus', snow: 'pine', alien: 'alien', volcanic: 'pine', islands: 'palm', canyon: 'cactus',
};

const col = (hex: string): Color => new Color(hex);

/** Base height (world units) per kind; geometry is built ~1 unit tall. */
const TREE_HEIGHT: Record<TreeKind, number> = { pine: 6.5, oak: 5.2, palm: 7, birch: 6, cactus: 3.4, alien: 5.5, sakura: 4.6 };

interface TreeModel {
  geo: BufferGeometry;
  /** Optional emissive part (alien orbs). */
  glow?: BufferGeometry;
}

function treeModel(kind: TreeKind, variant: number): TreeModel {
  const parts: Part[] = [];
  const v = variant * 101;
  switch (kind) {
    case 'pine': {
      parts.push({ geo: new CylinderGeometry(0.045, 0.07, 0.32, 6), color: col('#6b4a2f'), matrix: trs(0, 0.16, 0) });
      const tiers = 4;
      for (let i = 0; i < tiers; i++) {
        const r = 0.42 - i * 0.085;
        const h = 0.42 - i * 0.04;
        const g = jitter(new ConeGeometry(r, h, 8, 1), 0.06, v + i);
        parts.push({ geo: g, color: col(i % 2 ? '#2f6b3a' : '#2a5f35'), matrix: trs(0, 0.36 + i * 0.17 + h / 2, 0, 0, i * 0.5) });
      }
      break;
    }
    case 'oak': {
      parts.push({ geo: new CylinderGeometry(0.06, 0.1, 0.55, 7), color: col('#6a4a31'), matrix: trs(0, 0.27, 0) });
      parts.push({ geo: new CylinderGeometry(0.025, 0.04, 0.3, 5), color: col('#6a4a31'), matrix: trs(0.1, 0.5, 0, 0, 0, -0.7) });
      const blobs: [number, number, number, number][] = [[0, 0.78, 0, 0.36], [0.22, 0.66, 0.08, 0.25], [-0.2, 0.68, -0.06, 0.27], [0.04, 0.68, -0.22, 0.24], [-0.05, 0.95, 0.06, 0.22]];
      blobs.forEach(([x, y, z, r], i) => {
        parts.push({ geo: jitter(new IcosahedronGeometry(r, 1), r * 0.25, v + i), color: col(i % 2 ? '#4f8a3a' : '#5c9a42'), matrix: trs(x, y, z) });
      });
      break;
    }
    case 'palm': {
      const segs = 7;
      let x = 0;
      for (let i = 0; i < segs; i++) {
        const y = i * 0.12;
        const nx = Math.pow((i + 1) / segs, 2) * 0.22;
        parts.push({
          geo: new CylinderGeometry(0.05 - i * 0.003, 0.06 - i * 0.003, 0.13, 6),
          color: col(i % 2 ? '#a48256' : '#8f6d45'),
          matrix: trs((x + nx) / 2, y + 0.065, 0, 0, 0, -(nx - x) * 2.5),
        });
        x = nx;
      }
      const top = segs * 0.12;
      for (let f = 0; f < 8; f++) {
        const a = (f / 8) * Math.PI * 2;
        const frond = new ConeGeometry(0.09, 0.62, 4, 1);
        frond.scale(1, 1, 0.25);
        parts.push({ geo: frond, color: col(f % 2 ? '#3f8a3a' : '#4c9a42'), matrix: trs(x + Math.sin(a) * 0.25, top - 0.06, Math.cos(a) * 0.25, 0, a, 0).multiply(new Matrix4().makeRotationX(1.9)) });
      }
      for (let c = 0; c < 3; c++) {
        const a = c * 2.1;
        parts.push({ geo: new SphereGeometry(0.045, 6, 4), color: col('#5a3b22'), matrix: trs(x + Math.sin(a) * 0.06, top - 0.07, Math.cos(a) * 0.06) });
      }
      break;
    }
    case 'birch': {
      for (let i = 0; i < 5; i++) {
        parts.push({ geo: new CylinderGeometry(0.035, 0.04, 0.14, 6), color: col(i % 2 ? '#e9e6dc' : '#3b3632'), matrix: trs(0, 0.07 + i * 0.14, 0) });
        if (i % 2 === 0) parts.push({ geo: new CylinderGeometry(0.036, 0.041, 0.1, 6), color: col('#f2efe6'), matrix: trs(0, 0.07 + i * 0.14, 0) });
      }
      const blobs: [number, number, number, number][] = [[0, 0.82, 0, 0.2], [0.12, 0.7, 0.05, 0.16], [-0.1, 0.72, -0.05, 0.17], [0, 0.98, 0.02, 0.14]];
      blobs.forEach(([x, y, z, r], i) => {
        parts.push({ geo: jitter(new IcosahedronGeometry(r, 0), r * 0.3, v + i), color: col(i % 2 ? '#b5c94a' : '#9cbd3f'), matrix: trs(x, y, z) });
      });
      break;
    }
    case 'cactus': {
      const green = col('#4f8f4a');
      const dark = col('#3f7a3c');
      parts.push({ geo: new CylinderGeometry(0.11, 0.12, 0.85, 8), color: green, matrix: trs(0, 0.425, 0) });
      parts.push({ geo: new SphereGeometry(0.11, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), color: green, matrix: trs(0, 0.85, 0) });
      const arm = (side: number, y: number, h: number): void => {
        parts.push({ geo: new CylinderGeometry(0.06, 0.06, 0.2, 7), color: dark, matrix: trs(side * 0.17, y, 0, 0, 0, Math.PI / 2) });
        parts.push({ geo: new CylinderGeometry(0.065, 0.07, h, 7), color: dark, matrix: trs(side * 0.26, y + h / 2 - 0.03, 0) });
        parts.push({ geo: new SphereGeometry(0.065, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2), color: dark, matrix: trs(side * 0.26, y + h - 0.03, 0) });
      };
      arm(1, 0.38 + (variant % 2) * 0.08, 0.28);
      if (variant !== 1) arm(-1, 0.5, 0.2);
      break;
    }
    case 'alien': {
      let x = 0;
      let z = 0;
      for (let i = 0; i < 6; i++) {
        const nx = Math.sin(i * 0.9 + variant) * 0.07;
        const nz = Math.cos(i * 0.7 + variant) * 0.07;
        parts.push({ geo: new CylinderGeometry(0.035, 0.05, 0.16, 5), color: col(i % 2 ? '#5b2a86' : '#6e35a0'), matrix: trs((x + nx) / 2, 0.08 + i * 0.15, (z + nz) / 2, (nz - z) * 2, 0, -(nx - x) * 2) });
        x = nx;
        z = nz;
      }
      parts.push({ geo: jitter(new IcosahedronGeometry(0.2, 1), 0.06, v), color: col('#2a1550'), matrix: trs(x, 0.98, z) });
      const glow = mergeParts([
        { geo: new IcosahedronGeometry(0.11, 1), color: col('#ffffff'), matrix: trs(x, 1.0, z) },
        { geo: new IcosahedronGeometry(0.05, 0), color: col('#ffffff'), matrix: trs(x + 0.18, 0.7, z) },
        { geo: new IcosahedronGeometry(0.04, 0), color: col('#ffffff'), matrix: trs(x - 0.15, 0.55, z + 0.05) },
      ]);
      return { geo: mergeParts(parts), glow };
    }
    case 'sakura': {
      parts.push({ geo: new CylinderGeometry(0.05, 0.09, 0.5, 7), color: col('#4a3328'), matrix: trs(0, 0.25, 0) });
      parts.push({ geo: new CylinderGeometry(0.025, 0.04, 0.35, 5), color: col('#4a3328'), matrix: trs(-0.12, 0.52, 0.02, 0, 0, 0.8) });
      parts.push({ geo: new CylinderGeometry(0.025, 0.04, 0.3, 5), color: col('#4a3328'), matrix: trs(0.12, 0.5, -0.03, 0, 0, -0.7) });
      const blobs: [number, number, number, number][] = [[0, 0.75, 0, 0.32], [0.26, 0.66, 0.06, 0.24], [-0.27, 0.68, -0.04, 0.25], [0.05, 0.7, 0.24, 0.22], [-0.04, 0.68, -0.24, 0.22], [0, 0.92, 0.02, 0.2]];
      blobs.forEach(([x, y, z, r], i) => {
        parts.push({ geo: jitter(new IcosahedronGeometry(r, 1), r * 0.25, v + i), color: col(['#f7a8c8', '#ffc3da', '#f28bb7'][i % 3]), matrix: trs(x, y, z) });
      });
      break;
    }
  }
  return { geo: mergeParts(parts) };
}

/** Shared material for vertex-coloured vegetation with shader wind sway. */
function vegetationMaterial(ctx: WorldCtx, sway: number, emissive = false): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.85,
    metalness: 0,
    ...(emissive ? { emissive: new Color('#38f5d0'), emissiveIntensity: 2.4, color: new Color('#bffff0') } : {}),
  });
  if (sway > 0) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = ctx.time;
      shader.uniforms.uWind = ctx.wind;
      shader.uniforms.uSway = { value: sway };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;\nuniform float uSway;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            #ifdef USE_INSTANCING
              vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
            #else
              vec2 ip = vec2(0.0);
            #endif
            float h = max(transformed.y, 0.0);
            float s = sin(uTime * 1.3 + ip.x * 0.37 + ip.y * 0.21) * 0.6 + sin(uTime * 2.9 + ip.x * 0.13 - ip.y * 0.3) * 0.25;
            transformed.x += s * uWind * uSway * h * h;
            transformed.z += s * uWind * uSway * 0.6 * h * h;
          }`,
        );
    };
    m.customProgramCacheKey = () => `cv-sway-${sway}`;
  }
  return m;
}

interface Placement {
  x: number;
  y: number;
  z: number;
  slope: number;
}

/** Seeded scatter over an area, following the ground and avoiding water / steep slopes. */
function scatter(rand: Random, count: number, area: number, ground: GroundInfo | null, opts: { maxSlope: number; clearRadius: number; waterMargin: number }): Placement[] {
  const out: Placement[] = [];
  const half = area / 2;
  const limit = ground ? ground.size / 2 - 1 : Infinity;
  let attempts = 0;
  while (out.length < count && attempts < count * 6) {
    attempts++;
    const x = rand.float(-half, half);
    const z = rand.float(-half, half);
    if (Math.hypot(x, z) < opts.clearRadius) continue;
    if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
    let y = 0;
    let slope = 0;
    if (ground) {
      y = ground.heightAt(x, z);
      slope = ground.slopeAt(x, z);
      if (slope > opts.maxSlope) continue;
      if (ground.waterLevel !== null && y < ground.waterLevel + opts.waterMargin) continue;
    }
    out.push({ x, y, z, slope });
  }
  return out;
}

function groundFor(ctx: WorldCtx, on: unknown): GroundInfo | null {
  if (on && typeof on === 'object' && typeof (on as GroundInfo).heightAt === 'function') {
    const g = on as Partial<GroundInfo> & { heightAt(x: number, z: number): number; size: number };
    return {
      size: g.size ?? 1000,
      heightAt: (x, z) => g.heightAt(x, z),
      slopeAt: typeof g.slopeAt === 'function' ? (x, z) => (g.slopeAt as (x: number, z: number) => number)(x, z) : () => 0,
      waterLevel: g.waterLevel ?? null,
      biome: g.biome ?? 'grassland',
    };
  }
  return ctx.terrainInfo;
}

export function createTrees(ctx: WorldCtx, opts: { count?: number; area?: number; kind?: string; seed?: number; on?: unknown; clear?: number }): Group {
  const ground = groundFor(ctx, opts.on);
  const kind = oneOf(opts.kind, TREE_KINDS, BIOME_TREE[ground?.biome ?? ''] ?? 'pine', ctx.warn, 'tree kind');
  const count = int(opts.count, ctx.mobile ? 60 : 90, 0, 20000);
  const area = num(opts.area, ground ? ground.size * 0.85 : 40, 1);
  const rand = ctx.random('trees', opts.seed);
  // `clear` (extra): radius kept free around the origin, where the action usually is.
  const clear = num(opts.clear, area > 30 ? 5 : 0, 0);
  const spots = scatter(rand, count, area, ground, { maxSlope: kind === 'cactus' ? 0.4 : 0.5, clearRadius: clear, waterMargin: 0.4 });

  const group = new Group();
  group.name = `trees:${kind}`;
  const variants = kind === 'cactus' || kind === 'alien' ? 3 : 2;
  const models = Array.from({ length: variants }, (_, i) => treeModel(kind, i));
  const sway = kind === 'cactus' ? 0 : kind === 'palm' ? 0.05 : 0.035;
  const mat = vegetationMaterial(ctx, sway);
  const glowMat = kind === 'alien' ? vegetationMaterial(ctx, sway, true) : null;
  const dummy = new Object3D();
  const tint = new Color();
  const buckets: Placement[][] = models.map(() => []);
  spots.forEach((s, i) => buckets[i % variants].push(s));
  const base = TREE_HEIGHT[kind];
  buckets.forEach((list, vi) => {
    if (!list.length) return;
    const model = models[vi];
    const meshes: [BufferGeometry, Material][] = [[model.geo, mat]];
    if (model.glow && glowMat) meshes.push([model.glow, glowMat]);
    const rr = ctx.random('trees-xf', `${String(opts.seed ?? 'auto')}:${kind}:${vi}`);
    const xf = list.map((s) => {
      const sc = base * rr.float(0.75, 1.3);
      return { s, sc, ry: rr.float(0, Math.PI * 2), tilt: rr.float(-0.06, 0.06), tone: rr.float(0.82, 1.12), hue: rr.float(-0.03, 0.03) };
    });
    for (const [geo, material] of meshes) {
      const inst = new InstancedMesh(geo, material, list.length);
      xf.forEach(({ s, sc, ry, tilt, tone, hue }, i) => {
        dummy.position.set(s.x, s.y - 0.05 * sc, s.z);
        dummy.rotation.set(tilt, ry, -tilt * 0.7);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        tint.setRGB(tone, tone, tone).offsetHSL(hue, 0, 0);
        inst.setColorAt(i, tint);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      if (material === glowMat) inst.userData.cvNoShadow = true;
      group.add(inst);
    }
  });
  ctx.addObject(group);
  return group;
}

export function createRocks(ctx: WorldCtx, opts: { count?: number; area?: number; seed?: number; on?: unknown; clear?: number }): Group {
  const ground = groundFor(ctx, opts.on);
  const count = int(opts.count, 40, 0, 20000);
  const area = num(opts.area, ground ? ground.size * 0.8 : 30, 1);
  const rand = ctx.random('rocks', opts.seed);
  const spots = scatter(rand, count, area, ground, { maxSlope: 0.9, clearRadius: num(opts.clear, area > 30 ? 3 : 0, 0), waterMargin: -2 });
  const biome = ground?.biome ?? 'grassland';
  const palette: Record<string, string[]> = {
    desert: ['#b7764a', '#a0643c', '#c98d5c'],
    canyon: ['#a85a35', '#bf7448', '#94502e'],
    volcanic: ['#2f2b29', '#3d3734', '#26221f'],
    alien: ['#3b2163', '#4d2a7a', '#2a6f7a'],
    snow: ['#6d737c', '#808790', '#5c626a'],
  };
  const colors = palette[biome] ?? ['#7d7a74', '#8d8a83', '#6b6863'];
  const group = new Group();
  group.name = 'rocks';
  const mat = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 });
  const variants = 3;
  const dummy = new Object3D();
  const tint = new Color();
  for (let vi = 0; vi < variants; vi++) {
    const list = spots.filter((_, i) => i % variants === vi);
    if (!list.length) continue;
    const g = vi === 1 ? new DodecahedronGeometry(1, 0) : new IcosahedronGeometry(1, vi === 2 ? 0 : 1);
    jitter(g, 0.55, 977 + vi * 31);
    g.scale(1, 0.62, 0.9);
    const geo = mergeParts([{ geo: g, color: new Color(colors[vi % colors.length]) }]);
    const inst = new InstancedMesh(geo, mat, list.length);
    list.forEach((s, i) => {
      const r = rand.next();
      const sc = 0.25 + Math.pow(r, 2.2) * 1.9;
      dummy.position.set(s.x, s.y + sc * 0.12, s.z);
      dummy.rotation.set(rand.float(-0.3, 0.3), rand.float(0, Math.PI * 2), rand.float(-0.3, 0.3));
      dummy.scale.set(sc * rand.float(0.8, 1.3), sc, sc * rand.float(0.8, 1.2));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      const tone = rand.float(0.8, 1.15);
      inst.setColorAt(i, tint.setRGB(tone, tone, tone));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }
  ctx.addObject(group);
  return group;
}
