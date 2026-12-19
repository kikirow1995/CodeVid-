/**
 * The 18 material presets. Each call returns a NEW material (safe to tween per object);
 * procedural textures and the toon ramp are shared. Animated presets (hologram, lava, water)
 * read the world's clock uniform, so they are deterministic and export frame-exactly.
 */
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Material,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MeshToonMaterial,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three';
import type { MaterialPreset, StyleDef } from '../api';
import type { MaterialOptions } from './context';
import { GLSL_NOISE } from './glsl';
import { softBump, stoneTextures, toonRamp, weaveBump, woodTextures } from './textures';
import { num, oneOf, toColor, type WarnFn } from './util';

export const MATERIAL_PRESETS: readonly MaterialPreset[] = [
  'toon', 'clay', 'plastic', 'metal', 'chrome', 'gold', 'glass', 'emissive', 'neon',
  'matte', 'wood', 'stone', 'water', 'hologram', 'ice', 'lava', 'fabric', 'rubber',
];

/** Default base colours (sRGB) per preset. */
const DEFAULT_COLOR: Record<MaterialPreset, string> = {
  toon: '#ff8a5c', clay: '#e3835f', plastic: '#3d7eff', metal: '#b9bec7', chrome: '#ffffff',
  gold: '#ffd27a', glass: '#ffffff', emissive: '#ffd166', neon: '#ff2bd6', matte: '#c9cdd4',
  wood: '#ffffff', stone: '#ffffff', water: '#1d6f8f', hologram: '#3ad8ff', ice: '#d8f4ff',
  lava: '#ff5a1a', fabric: '#7d5bd6', rubber: '#2c2f35',
};

export interface MaterialEnv {
  time: { value: number };
  warn: WarnFn;
  style: StyleDef['render3d'] | null;
}

/** Resolve the preset to use when the caller gave none (style hints may pick one). */
export function defaultPreset(env: MaterialEnv, fallback: MaterialPreset): MaterialPreset {
  const s = env.style;
  if (s) {
    if (s.toon) return 'toon';
    const hint = (s.materials || '').toLowerCase();
    const hit = MATERIAL_PRESETS.find((p) => hint.includes(p));
    if (hit) return hit;
  }
  return fallback;
}

export function createMaterial(env: MaterialEnv, presetIn: unknown, opts: MaterialOptions = {}): Material {
  const preset = presetIn === undefined || presetIn === null
    ? defaultPreset(env, 'plastic')
    : oneOf(presetIn, MATERIAL_PRESETS, 'plastic', env.warn, 'material preset');
  const color = toColor(opts.color, DEFAULT_COLOR[preset], env.warn);
  const mat = build(env, preset, color, opts);
  applyCommon(env, mat, opts, preset);
  mat.name = `cv:${preset}`;
  mat.userData.cvPreset = preset;
  return mat;
}

function build(env: MaterialEnv, preset: MaterialPreset, color: Color, opts: MaterialOptions): Material {
  switch (preset) {
    case 'toon':
      return new MeshToonMaterial({ color, gradientMap: toonRamp() });
    case 'clay':
      return new MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, bumpMap: softBump(), bumpScale: 0.35 });
    case 'plastic':
      return new MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.12 });
    case 'metal':
      return new MeshStandardMaterial({ color, roughness: 0.3, metalness: 1 });
    case 'chrome':
      return new MeshStandardMaterial({ color, roughness: 0.04, metalness: 1 });
    case 'gold':
      return new MeshStandardMaterial({ color, roughness: 0.17, metalness: 1 });
    case 'glass':
      return new MeshPhysicalMaterial({
        color, roughness: 0.03, metalness: 0, transmission: 1, thickness: 0.6, ior: 1.5,
        specularIntensity: 1, attenuationColor: color.clone().lerp(new Color(1, 1, 1), 0.4), attenuationDistance: 2.5,
      });
    case 'emissive':
      return new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2, roughness: 0.45 });
    case 'neon': {
      // Unlit HDR colour: white-hot core after tone mapping, saturated halo under bloom.
      const m = new MeshBasicMaterial({ color: color.clone().multiplyScalar(num(opts.emissiveIntensity, 4, 0, 50)) });
      m.userData.cvNeonBase = color.clone();
      return m;
    }
    case 'matte':
      return new MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
    case 'wood': {
      const t = woodTextures();
      return new MeshStandardMaterial({ color, map: t.map, bumpMap: t.bump, bumpScale: 0.6, roughness: 0.62, metalness: 0 });
    }
    case 'stone': {
      const t = stoneTextures();
      return new MeshStandardMaterial({ color, map: t.map, bumpMap: t.bump, bumpScale: 1.2, roughness: 0.88, metalness: 0 });
    }
    case 'water':
      return waterLike(env, color);
    case 'hologram':
      return hologram(env, color);
    case 'ice':
      return new MeshPhysicalMaterial({
        color, roughness: 0.14, metalness: 0, transmission: 0.82, thickness: 1.2, ior: 1.31,
        attenuationColor: new Color('#7cc8ff'), attenuationDistance: 1.6, clearcoat: 0.6, clearcoatRoughness: 0.2,
        bumpMap: softBump(), bumpScale: 0.25,
      });
    case 'lava':
      return lava(env, color);
    case 'fabric':
      return new MeshPhysicalMaterial({
        color, roughness: 0.92, metalness: 0, sheen: 1, sheenRoughness: 0.55,
        sheenColor: color.clone().lerp(new Color(1, 1, 1), 0.45), bumpMap: weaveBump(), bumpScale: 0.4,
      });
    case 'rubber':
      return new MeshStandardMaterial({ color, roughness: 0.72, metalness: 0 });
  }
}

function applyCommon(env: MaterialEnv, mat: Material, opts: MaterialOptions, preset: MaterialPreset): void {
  const m = mat as MeshStandardMaterial;
  if (opts.roughness !== undefined && 'roughness' in m) m.roughness = num(opts.roughness, m.roughness, 0, 1);
  if (opts.metalness !== undefined && 'metalness' in m) m.metalness = num(opts.metalness, m.metalness, 0, 1);
  if (opts.emissive !== undefined && 'emissive' in m && m.emissive) {
    m.emissive.copy(toColor(opts.emissive, '#000000', env.warn));
    if (opts.emissiveIntensity === undefined && m.emissiveIntensity < 1) m.emissiveIntensity = 1;
  }
  if (opts.emissiveIntensity !== undefined && 'emissiveIntensity' in m && preset !== 'neon') {
    m.emissiveIntensity = num(opts.emissiveIntensity, m.emissiveIntensity, 0, 100);
  }
  if (opts.opacity !== undefined) {
    const o = num(opts.opacity, 1, 0, 1);
    if (o < 1) {
      mat.transparent = true;
      mat.opacity = o;
      mat.depthWrite = o > 0.6;
    }
  }
  if (env.style?.flat && 'flatShading' in m && preset !== 'glass' && preset !== 'water') m.flatShading = true;
}

// ───────────────────────────── animated presets ─────────────────────────────

/** Physical water surface for arbitrary meshes: animated micro-normals + transmission. */
function waterLike(env: MaterialEnv, color: Color): Material {
  const m = new MeshPhysicalMaterial({
    color, roughness: 0.06, metalness: 0, transmission: 0.55, thickness: 1.5, ior: 1.333,
    attenuationColor: color, attenuationDistance: 1.2, specularIntensity: 1,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = env.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCvWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vCvWorld;\n${GLSL_NOISE}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vCvWorld.xz * 2.2 + vCvWorld.y;
          float e = 0.05;
          float h0 = cvNoise(p + uTime * 0.6) + 0.5 * cvNoise(p * 2.3 - uTime * 0.8);
          float hx = cvNoise(p + vec2(e, 0.0) + uTime * 0.6) + 0.5 * cvNoise((p + vec2(e, 0.0)) * 2.3 - uTime * 0.8);
          float hy = cvNoise(p + vec2(0.0, e) + uTime * 0.6) + 0.5 * cvNoise((p + vec2(0.0, e)) * 2.3 - uTime * 0.8);
          vec3 bump = vec3(h0 - hx, h0 - hy, 0.0) * 0.6;
          normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, bump.y, 0.0)).xyz);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'cv-water-like';
  return m;
}

/** Glowing crust: dark rock with animated emissive cracks (object-space noise, no UVs needed). */
function lava(env: MaterialEnv, color: Color): Material {
  const m = new MeshStandardMaterial({ color: '#1c1210', roughness: 0.92, metalness: 0, emissive: color, emissiveIntensity: 2.6 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = env.time;
    // userData.cvScale shrinks the pattern for large surfaces (lava lakes).
    shader.uniforms.uScale = { value: typeof m.userData.cvScale === 'number' ? m.userData.cvScale : 1 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCvPos;\nuniform float uScale;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCvPos = position * uScale;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vCvPos;\n${GLSL_NOISE}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 q = vCvPos * 1.6;
          vec2 p = q.xz + q.y * 0.7 + vec2(uTime * 0.05, -uTime * 0.03);
          float n = cvFbm(p * 1.4);
          float cracks = 1.0 - smoothstep(0.02, 0.09, abs(n - 0.5));
          float pools = smoothstep(0.62, 0.78, cvFbm(p * 0.6 + 7.0));
          float pulse = 0.75 + 0.25 * sin(uTime * 1.7 + n * 12.0);
          float glow = clamp(max(cracks, pools) * pulse, 0.0, 1.0);
          totalEmissiveRadiance *= glow;
          diffuseColor.rgb *= 1.0 - glow * 0.85;
        }`,
      );
  };
  m.customProgramCacheKey = () => 'cv-lava';
  return m;
}

/** Additive sci-fi hologram: fresnel rim, scrolling scanlines and flicker. */
function hologram(env: MaterialEnv, color: Color): Material {
  const uniforms = UniformsUtils.merge([UniformsLib.fog, { uColor: { value: color }, uOpacity: { value: 0.85 } }]);
  uniforms.uTime = env.time;
  const m = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vY = wp.y;
        vec4 mvPosition = viewMatrix * wp;
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      #include <fog_pars_fragment>
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float scan = 0.55 + 0.45 * sin(vY * 60.0 - uTime * 6.0);
        float band = smoothstep(0.0, 0.08, fract(vY * 0.6 - uTime * 0.35)) * 0.6 + 0.4;
        float flicker = 0.92 + 0.08 * sin(uTime * 37.0) * sin(uTime * 13.0);
        float a = clamp((0.12 + f * 1.25) * scan * band * flicker * uOpacity, 0.0, 1.0);
        // Additive blending multiplies rgb by alpha once.
        gl_FragColor = vec4(uColor * (1.0 + f * 1.5), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  // Lets applyCommon/tweens use material.color like any other preset.
  (m as unknown as { color: Color }).color = color;
  return m;
}
