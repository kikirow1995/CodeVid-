/**
 * GPU particles: one THREE.Points per system with a custom soft-sprite shader. Particles
 * are stateless — every position is a pure function of (per-particle random seeds, clock
 * time) evaluated in the vertex shader — so there is no per-frame CPU work, frames are
 * deterministic and seeking/fast-forward costs nothing.
 *
 * Ambient presets (snow, rain, dust, leaves) live in a box that wraps around the camera, so
 * they fill any scene size; local presets (fireflies, sparks, embers, bubbles, stars) sit at
 * the object's position (move the returned Points to place them).
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type Camera,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import type { WorldCtx } from './context';
import { clamp, int, num, toColor, toV3 } from './util';

export const PARTICLE_PRESETS = ['snow', 'rain', 'fireflies', 'sparks', 'dust', 'stars', 'embers', 'bubbles', 'leaves'] as const;
export type ParticlePresetName = (typeof PARTICLE_PRESETS)[number];

interface PresetDef {
  /** Default particle count [desktop, phone]. */
  count: [number, number];
  /** Horizontal extent of the volume (world units). */
  area: number;
  /** Vertical extent. */
  height: number;
  /** Sprite size in world units (rain: streak length). */
  size: number;
  colors: [string, string, string];
  additive: boolean;
  /** Volume wraps around the camera (weather-like). */
  ambient: boolean;
  /** Multiplied by the scene light level (dark at night). */
  lit: boolean;
}

const DEFS: Record<ParticlePresetName, PresetDef> = {
  snow: { count: [5000, 2600], area: 44, height: 22, size: 0.12, colors: ['#ffffff', '#f2f6ff', '#ffffff'], additive: false, ambient: true, lit: true },
  rain: { count: [6000, 3000], area: 36, height: 24, size: 0.8, colors: ['#c4d2e4', '#b8c8dc', '#d0dcea'], additive: false, ambient: true, lit: true },
  fireflies: { count: [140, 90], area: 24, height: 4, size: 0.11, colors: ['#d8ff6e', '#ffe873', '#b6ff8a'], additive: true, ambient: false, lit: false },
  sparks: { count: [500, 300], area: 2.4, height: 6, size: 0.05, colors: ['#ff8a2a', '#ffb347', '#ff6a1a'], additive: true, ambient: false, lit: false },
  dust: { count: [700, 400], area: 18, height: 8, size: 0.035, colors: ['#fff1d6', '#ffe6c2', '#ffffff'], additive: true, ambient: true, lit: true },
  stars: { count: [260, 160], area: 10, height: 6, size: 0.24, colors: ['#fff6c8', '#cfe8ff', '#ffe0f4'], additive: true, ambient: false, lit: false },
  embers: { count: [320, 200], area: 8, height: 9, size: 0.06, colors: ['#ff6a1a', '#ff4a12', '#ff9a3a'], additive: true, ambient: false, lit: false },
  bubbles: { count: [140, 90], area: 6, height: 7, size: 0.26, colors: ['#d4f1ff', '#e8f8ff', '#c7e9ff'], additive: false, ambient: false, lit: true },
  leaves: { count: [260, 160], area: 36, height: 16, size: 0.24, colors: ['#d9772b', '#b8401f', '#e3b23c'], additive: false, ambient: true, lit: true },
};

const VERT = /* glsl */ `
uniform float uTime;
uniform float uDrift;
uniform float uSpeed;
uniform float uSize;
uniform float uScale;
uniform float uMaxPx;
uniform float uOpacity;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform vec3 uLight;
attribute vec4 aRand;
varying vec4 vData;   // x alpha, y seed, z angle, w size in px
varying vec3 vColor;
#include <fog_pars_vertex>

const float TAU = 6.2831853;

void main() {
  vec3 r0 = position;
  vec4 r1 = aRand;
  float alpha = 1.0;
  float size = uSize;
  float angle = 0.0;
  vec3 col = mix(mix(uColor, uColor2, step(0.55, r1.w)), uColor3, step(0.85, r1.w));
  float t = uTime * uSpeed;
  vec3 p;

#if defined(P_SNOW) || defined(P_RAIN) || defined(P_DUST) || defined(P_LEAVES)
  p = r0 * uBox;
  #ifdef P_SNOW
    p.y -= t * mix(0.7, 1.4, r1.x);
    p.x += sin(t * (0.5 + r1.y) + r1.z * TAU) * 0.7 + uDrift * 0.8;
    p.z += cos(t * (0.4 + r1.w * 0.7) + r1.y * TAU) * 0.7;
    size *= mix(0.6, 1.4, r1.z);
    alpha = 0.92;
  #endif
  #ifdef P_RAIN
    p.y -= t * mix(15.0, 21.0, r1.x);
    p.x += uDrift * 3.0;
    size *= mix(0.7, 1.2, r1.y);
  #endif
  #ifdef P_DUST
    p += vec3(sin(t * 0.13 + r1.x * TAU), sin(t * 0.09 + r1.y * TAU) * 0.6, cos(t * 0.11 + r1.z * TAU)) * 1.5;
    p.x += uDrift * 0.15;
    alpha = 0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * (0.7 + r1.w) + r1.x * TAU));
    size *= mix(0.5, 1.5, r1.w);
  #endif
  #ifdef P_LEAVES
    p.y -= t * mix(0.9, 1.6, r1.x);
    p.x += sin(t * (0.9 + r1.y * 0.8) + r1.z * TAU) * 1.2 + uDrift * 1.2;
    p.z += cos(t * (0.7 + r1.w * 0.6) + r1.x * TAU) * 1.0;
    angle = t * (1.0 + r1.w * 2.0) * (r1.z > 0.5 ? 1.0 : -1.0) + r1.y * TAU;
    size *= mix(0.7, 1.3, r1.w);
    col *= mix(0.8, 1.1, r1.z);
  #endif
  // Wrap the infinite field into a box around the camera and fade at its faces.
  vec3 lo = uCenter - uBox * 0.5;
  p = mod(p - lo, uBox) + lo;
  vec3 rel = (p - uCenter) / uBox;
  alpha *= 1.0 - smoothstep(0.34, 0.5, max(abs(rel.x), abs(rel.z)));
  alpha *= 1.0 - smoothstep(0.36, 0.5, abs(rel.y));
#endif

#ifdef P_FIREFLIES
  p = vec3((r0.x - 0.5) * uBox.x, mix(0.3, uBox.y, r0.y), (r0.z - 0.5) * uBox.z);
  p += vec3(sin(t * (0.21 + r1.x * 0.2) + r1.y * TAU) * 1.6,
            sin(t * (0.33 + r1.y * 0.3) + r1.z * TAU) * 0.5,
            cos(t * (0.19 + r1.z * 0.2) + r1.w * TAU) * 1.6);
  float blink = smoothstep(0.2, 1.0, sin(t * (0.9 + r1.w * 1.1) + r1.x * TAU));
  alpha = 0.06 + 0.94 * blink;
  col *= 1.0 + 2.5 * blink;
  size *= 0.7 + 0.6 * blink;
#endif

#ifdef P_SPARKS
  float life = mix(0.6, 1.3, r1.x);
  float age = mod(t + r1.y * life, life);
  float u = age / life;
  float ang = r0.x * TAU;
  float outw = (0.25 + r0.z) * uBox.x * 0.6;
  float up = mix(3.5, 6.5, r0.y) * uBox.y / 6.0;
  p = vec3(cos(ang) * outw, up, sin(ang) * outw) * age + vec3(0.0, -4.9, 0.0) * age * age;
  col = mix(vec3(1.0, 0.92, 0.75) * 4.0, col * 2.2, smoothstep(0.0, 0.55, u));
  alpha = 1.0 - smoothstep(0.55, 1.0, u);
  size *= mix(1.25, 0.45, u);
#endif

#ifdef P_EMBERS
  float life = mix(3.0, 6.0, r1.x);
  float age = mod(t + r1.y * life, life);
  float u = age / life;
  float rad = sqrt(r0.x) * uBox.x * 0.5;
  float a0 = r0.z * TAU;
  p = vec3(cos(a0) * rad, age * uBox.y / life * mix(0.6, 1.3, r1.z), sin(a0) * rad);
  p.x += sin(age * 1.7 + r1.w * TAU) * 0.6 * u + uDrift * 0.05 * u;
  p.z += cos(age * 1.3 + r1.z * TAU) * 0.6 * u;
  float flick = 0.6 + 0.4 * sin(uTime * (9.0 + r1.w * 8.0) + r1.x * TAU);
  alpha = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.55, 1.0, u)) * flick;
  col *= 1.5 + 2.5 * flick * (1.0 - u);
  size *= mix(1.0, 0.4, u);
#endif

#ifdef P_BUBBLES
  float life = mix(4.0, 8.0, r1.x);
  float age = mod(t + r1.y * life, life);
  float u = age / life;
  float rad = sqrt(r0.x) * uBox.x * 0.5;
  float a0 = r0.z * TAU;
  p = vec3(cos(a0) * rad, age * uBox.y / life * mix(0.7, 1.2, r1.z), sin(a0) * rad);
  p.x += sin(age * 2.2 + r1.w * TAU) * 0.15;
  p.z += cos(age * 1.9 + r1.x * TAU) * 0.15;
  alpha = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.85, 1.0, u));
  size *= mix(0.4, 1.2, r0.y) * (0.85 + 0.3 * u);
#endif

#ifdef P_STARS
  vec3 d = normalize(r0 * 2.0 - 1.0 + vec3(1e-4));
  p = d * pow(r1.x, 0.33) * uBox.x * 0.5;
  p.y = p.y * (uBox.y / uBox.x) + uBox.y * 0.5;
  float ca = cos(t * 0.08), sa = sin(t * 0.08);
  p.xz = mat2(ca, -sa, sa, ca) * p.xz;
  p.y += sin(t * 0.5 + r1.y * TAU) * 0.15;
  float tw = 0.5 + 0.5 * sin(t * (1.5 + r1.z * 3.0) + r1.w * TAU);
  tw = tw * tw * tw;
  alpha = 0.1 + 0.9 * tw;
  col *= 0.8 + 3.0 * tw;
  size *= 0.5 + 0.9 * tw;
  angle = r1.y * 0.6;
#endif

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  float dist = -mvPosition.z;
  float px = size * uScale / max(dist, 0.01);
  alpha *= smoothstep(0.25, 1.2, dist);
  // Sub-pixel sprites keep a minimum size and fade instead (no shimmering).
  if (px < 1.5) { alpha *= px / 1.5; px = 1.5; }
  px = min(px, uMaxPx);
  alpha *= uOpacity;
#ifdef CV_LIT
  col *= uLight;
#endif
  vColor = col;
  vData = vec4(alpha, r1.w, angle, px);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = px;
  if (alpha < 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform float uSlant;
varying vec4 vData;
varying vec3 vColor;
#include <fog_pars_fragment>

void main() {
  vec2 c = gl_PointCoord - 0.5;
  vec3 col = vColor;
  float a;
#if defined(P_RAIN)
  float px = vData.w;
  float x = (c.x - c.y * uSlant) * px;
  float w = clamp(px * 0.03, 0.7, 2.2);
  a = (1.0 - smoothstep(w * 0.5, w * 0.5 + 0.8, abs(x))) * (1.0 - smoothstep(0.15, 0.5, abs(c.y)));
  a *= 0.5;
#elif defined(P_LEAVES)
  float ca = cos(vData.z), sa = sin(vData.z);
  vec2 q = mat2(ca, -sa, sa, ca) * c * 2.0;
  q.x /= max(0.2, abs(cos(vData.z * 0.7 + vData.y * 6.283)));
  float lens = max(length(q - vec2(0.55, 0.0)), length(q + vec2(0.55, 0.0)));
  a = 1.0 - smoothstep(0.9, 1.0, lens);
  col *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.07, abs(q.x)));
  col *= 0.85 + 0.3 * (q.y * 0.5 + 0.5);
#elif defined(P_BUBBLES)
  float d = length(c) * 2.0;
  float ring = smoothstep(0.68, 0.92, d) * (1.0 - smoothstep(0.92, 1.0, d));
  float hi = 1.0 - smoothstep(0.0, 0.2, length(c - vec2(-0.17, -0.19)));
  a = ring * 0.75 + hi * 0.9 + (1.0 - d) * 0.06;
  a *= 1.0 - smoothstep(0.96, 1.0, d);
#elif defined(P_STARS)
  float ca = cos(vData.z), sa = sin(vData.z);
  vec2 q = mat2(ca, -sa, sa, ca) * c * 2.0;
  float d = length(q);
  float rays = exp(-abs(q.x) * 26.0) * exp(-abs(q.y) * 2.8) + exp(-abs(q.y) * 26.0) * exp(-abs(q.x) * 2.8);
  a = exp(-d * d * 16.0) + rays * 0.7;
  a *= 1.0 - smoothstep(0.85, 1.0, d);
#elif defined(P_SNOW)
  float d = length(c) * 2.0;
  a = 1.0 - smoothstep(0.3, 1.0, d);
#else
  float d = length(c) * 2.0;
  a = exp(-d * d * 7.0) + 0.22 * exp(-d * d * 1.8);
  a *= 1.0 - smoothstep(0.75, 1.0, d);
#endif
  a = clamp(a, 0.0, 1.0) * vData.x;
  if (a < 0.004) discard;
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogF = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float fogF = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  #ifdef CV_ADDITIVE
    col *= 1.0 - fogF;
  #else
    col = mix(col, fogColor, fogF);
  #endif
#endif
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface ParticleOptions {
  count?: number;
  area?: number;
  color?: unknown;
  /** Extras (not in the public contract): */
  height?: number;
  size?: number;
  speed?: number;
  position?: unknown;
  opacity?: number;
}

/** Points with the uniforms weather/fx code animates. */
export type ParticleSystem = Points<BufferGeometry, ShaderMaterial> & { userData: { cvPreset: ParticlePresetName } };

const maxPointSize = new WeakMap<WebGLRenderer, number>();
const tmpSize = new Vector2();
const tmpV = new Vector3();
const tmpDir = new Vector3();

export function createParticles(ctx: WorldCtx, preset: ParticlePresetName, opts: ParticleOptions): ParticleSystem {
  const def = DEFS[preset];
  const count = int(opts.count, def.count[ctx.mobile ? 1 : 0], 1, 200000);
  const area = num(opts.area, def.area, 0.1, 5000);
  const height = num(opts.height, def.ambient ? Math.max(def.height, area * 0.5) : def.height * (area / def.area) ** 0.5, 0.1, 5000);
  const rand = ctx.random(`particles:${preset}`);

  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count * 3; i++) pos[i] = rand.next();
  for (let i = 0; i < count * 4; i++) seeds[i] = rand.next();
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aRand', new BufferAttribute(seeds, 4));

  const colors = def.colors.map((c) => new Color(c));
  if (opts.color !== undefined && opts.color !== null) {
    const user = toColor(opts.color, def.colors[0], ctx.warn);
    colors[0].copy(user);
    colors[1].copy(user).multiplyScalar(0.85);
    colors[2].copy(user).lerp(new Color(1, 1, 1), 0.25);
  }

  const uniforms = {
    ...UniformsUtils.clone(UniformsLib.fog),
    uTime: ctx.time,
    uDrift: ctx.windDrift,
    uLight: ctx.lightLevel,
    uSpeed: { value: num(opts.speed, 1, 0, 100) },
    uSize: { value: num(opts.size, def.size, 0.001, 100) },
    uScale: { value: 500 },
    uMaxPx: { value: 128 },
    uOpacity: { value: num(opts.opacity, 1, 0, 1) },
    uCenter: { value: new Vector3() },
    uBox: { value: new Vector3(area, height, area) },
    uColor: { value: colors[0] },
    uColor2: { value: colors[1] },
    uColor3: { value: colors[2] },
    uSlant: { value: 0 },
  };
  const defines: Record<string, string> = { [`P_${preset.toUpperCase()}`]: '' };
  if (def.additive) defines.CV_ADDITIVE = '';
  if (def.lit) defines.CV_LIT = '';
  const mat = new ShaderMaterial({
    uniforms,
    defines,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: def.additive ? AdditiveBlending : NormalBlending,
    fog: true,
  });
  mat.name = `cv:particles:${preset}`;

  const pts = new Points(geo, mat) as ParticleSystem;
  pts.name = `particles:${preset}`;
  pts.frustumCulled = false;
  pts.renderOrder = def.additive ? 20 : 10;
  pts.userData.cvPreset = preset;
  pts.userData.cvNoShadow = true;
  if (opts.position !== undefined) {
    const p = toV3(opts.position, [0, 0, 0], ctx.warn, 'particles position');
    pts.position.set(p[0], p[1], p[2]);
  } else if (!def.ambient && ctx.terrainInfo) {
    pts.position.y = ctx.terrainInfo.heightAt(0, 0);
  }

  pts.onBeforeRender = (renderer: WebGLRenderer, _scene, camera: Camera) => {
    const cam = camera as PerspectiveCamera;
    const rt = renderer.getRenderTarget();
    const h = rt ? rt.height : renderer.getDrawingBufferSize(tmpSize).y;
    const fov = cam.isPerspectiveCamera ? cam.getEffectiveFOV() : 50; // includes zoom (portrait framing)
    uniforms.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
    uniforms.uMaxPx.value = Math.min(pointLimit(renderer), Math.max(24, h * 0.12));
    if (def.ambient) {
      // Centre the wrap box a little in front of the camera, in the object's local space.
      cam.getWorldDirection(tmpDir);
      tmpV.copy(cam.position).addScaledVector(tmpDir, area * 0.18);
      pts.worldToLocal(uniforms.uCenter.value.copy(tmpV));
    }
    if (preset === 'rain') {
      // Screen-space lean of the streaks: wind velocity seen from this camera.
      tmpV.set(3 * ctx.wind.value, -18, 0).transformDirection(cam.matrixWorldInverse);
      uniforms.uSlant.value = clamp(tmpV.x / Math.max(0.05, -tmpV.y), -1.5, 1.5);
    }
  };
  ctx.addObject(pts);
  return pts;
}

/** Largest gl_PointSize this GPU supports (cached per renderer). */
function pointLimit(renderer: WebGLRenderer): number {
  let v = maxPointSize.get(renderer);
  if (v === undefined) {
    v = 256;
    try {
      const gl = renderer.getContext();
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
      if (range && range[1] > 0) v = range[1];
    } catch {
      /* keep default */
    }
    maxPointSize.set(renderer, v);
  }
  return v;
}
