/**
 * Procedural water: a flat plane whose normals are perturbed by a sum of directional waves +
 * noise in the shader (no textures to download). Lighting, sun glints, sky reflections and
 * fog come from THREE's standard material; over a terrain it also gets depth tint, shore
 * transparency and animated foam from the terrain's height texture.
 */
import { Color, Mesh, MeshStandardMaterial, PlaneGeometry, Vector2, type DataTexture } from 'three';
import type { WorldCtx } from './context';
import { GLSL_NOISE } from './glsl';
import { num, toColor } from './util';

interface TerrainLike {
  size: number;
  segments: number;
  heightTexture: DataTexture;
  minHeight: number;
  maxHeight: number;
}

export interface WaterOptions {
  size?: number;
  level?: number;
  color?: unknown;
  waves?: number;
  /** Internal: lava lake instead of water. */
  lava?: boolean;
  /** Internal: terrain for depth/foam. */
  terrain?: TerrainLike;
}

export function createWater(ctx: WorldCtx, opts: WaterOptions): Mesh {
  const size = num(opts.size, ctx.terrainInfo ? ctx.terrainInfo.size * 4 : 400, 1);
  const level = num(opts.level, ctx.terrainInfo?.waterLevel ?? 0);
  const geo = new PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);

  if (opts.lava) {
    const mat = ctx.material('lava');
    mat.userData.cvScale = 0.12;
    const mesh = new Mesh(geo, mat);
    mesh.name = 'lava-lake';
    mesh.position.y = level;
    mesh.userData.cvShadowIgnore = true;
    ctx.addObject(mesh);
    mesh.castShadow = false;
    return mesh;
  }

  const deep = toColor(opts.color, '#1f6f8b', ctx.warn);
  const shallow = deep.clone().lerp(new Color('#7fe3d6'), 0.55);
  const waves = num(opts.waves, 1, 0, 5);
  const terrain = opts.terrain ?? null;

  const mat = new MeshStandardMaterial({
    color: deep.clone().multiplyScalar(0.55),
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.94,
    envMapIntensity: 1.25,
  });
  const uniforms = {
    uTime: ctx.time,
    uWaves: { value: waves },
    uDeep: { value: deep.clone().multiplyScalar(0.5) },
    uShallow: { value: shallow },
    uLevel: { value: level },
    uHasTerrain: { value: terrain ? 1 : 0 },
    uHeightTex: { value: terrain ? terrain.heightTexture : null },
    uTerrainSize: { value: terrain ? terrain.size : 1 },
    uSeg: { value: terrain ? terrain.segments : 1 },
    uHRange: { value: new Vector2(terrain ? terrain.minHeight : 0, terrain ? terrain.maxHeight - terrain.minHeight : 1) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCvWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCvWorld;
        uniform float uTime;
        uniform float uWaves;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform float uLevel;
        uniform float uHasTerrain;
        uniform sampler2D uHeightTex;
        uniform float uTerrainSize;
        uniform float uSeg;
        uniform vec2 uHRange;
        ${GLSL_NOISE}
        float cvWaterDepth() {
          if (uHasTerrain < 0.5) return 40.0;
          vec2 tuv = vCvWorld.xz / uTerrainSize + 0.5;
          if (tuv.x < 0.0 || tuv.y < 0.0 || tuv.x > 1.0 || tuv.y > 1.0) return 40.0;
          float th = texture2D(uHeightTex, (tuv * uSeg + 0.5) / (uSeg + 1.0)).r * uHRange.y + uHRange.x;
          return max(uLevel - th, 0.0);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float cvDepth = cvWaterDepth();
        float cvShallow = exp(-cvDepth * 0.55);
        diffuseColor.rgb = mix(uDeep, uShallow, cvShallow * 0.85);
        float cvFoam = 0.0;
        if (uHasTerrain > 0.5) {
          float wob = cvNoise(vCvWorld.xz * 0.9 + uTime * 0.25);
          float ripple = 0.5 + 0.5 * sin(cvDepth * 9.0 - uTime * 2.2 + wob * 5.0);
          cvFoam = smoothstep(0.55, 0.0, cvDepth) * (0.55 + 0.45 * ripple);
          cvFoam *= smoothstep(0.25, 0.6, cvNoise(vCvWorld.xz * 2.3 - uTime * 0.3) + 0.35);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.98, 1.0), clamp(cvFoam, 0.0, 1.0) * 0.85);
          diffuseColor.a *= mix(1.0, 0.35, smoothstep(0.6, 0.0, cvDepth));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.6, clamp(cvFoam, 0.0, 1.0));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vCvWorld.xz;
          vec2 g = vec2(0.0);
          float t = uTime;
          vec2 d1 = vec2(0.80, 0.60), d2 = vec2(-0.55, 0.83), d3 = vec2(0.20, -0.98), d4 = vec2(-0.93, -0.36);
          g += d1 * 0.42 * 0.060 * cos(dot(d1, p) * 0.42 + t * 0.9);
          g += d2 * 0.75 * 0.040 * cos(dot(d2, p) * 0.75 + t * 1.3);
          g += d3 * 1.60 * 0.022 * cos(dot(d3, p) * 1.60 + t * 2.1);
          g += d4 * 2.90 * 0.012 * cos(dot(d4, p) * 2.90 + t * 2.9);
          float e = 0.07;
          vec2 q = p * 1.7 + vec2(t * 0.35, -t * 0.22);
          float n0 = cvNoise(q), nx = cvNoise(q + vec2(e, 0.0)), nz = cvNoise(q + vec2(0.0, e));
          g += vec2(nx - n0, nz - n0) / e * 0.05;
          g *= uWaves;
          float fade = 1.0 / (1.0 + length(vCvWorld - cameraPosition) * 0.012);
          vec3 nW = normalize(vec3(-g.x * fade, 1.0, -g.y * fade));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'cv-water';
  const mesh = new Mesh(geo, mat);
  mesh.name = 'water';
  mesh.position.y = level;
  mesh.renderOrder = 1;
  mesh.userData.cvShadowIgnore = true;
  mesh.userData.cvNoShadow = true;
  ctx.addObject(mesh);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}
