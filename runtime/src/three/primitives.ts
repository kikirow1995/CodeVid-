/**
 * Quick primitives (auto-added to the scene, shadows on), the ground disc and text3d.
 * Boxes get a subtle bevel so edges catch highlights; text is centred on its origin.
 */
import {
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Material,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  SphereGeometry,
  type BufferGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import type { MaterialPreset } from '../api';
import type { WorldCtx } from './context';
import { displayFont, sanitizeText } from './font';
import { LOOKS, type LookName } from './looks';
import { bool, int, num, toColor, toV3, type V3 } from './util';

interface Common {
  position?: unknown;
  material?: MaterialPreset;
  color?: unknown;
}

function finish(ctx: WorldCtx, geometry: BufferGeometry, opts: Common, name: string): Mesh {
  const mat = ctx.material(opts.material, { color: opts.color });
  const mesh = new Mesh(geometry, mat);
  mesh.name = name;
  const p = toV3(opts.position, [0, 0, 0], ctx.warn, `${name} position`);
  mesh.position.set(p[0], p[1], p[2]);
  return ctx.addObject(mesh);
}

export function box(ctx: WorldCtx, opts: Common & { size?: unknown } = {}): Mesh {
  const s = toV3(opts.size, [1, 1, 1], ctx.warn, 'box size').map((v) => Math.max(0.001, Math.abs(v))) as V3;
  const r = Math.min(s[0], s[1], s[2]) * 0.06;
  const geo = r > 0.004 ? new RoundedBoxGeometry(s[0], s[1], s[2], 2, r) : new RoundedBoxGeometry(s[0], s[1], s[2], 1, 0);
  return finish(ctx, geo, opts, 'box');
}

export function sphere(ctx: WorldCtx, opts: Common & { radius?: number; segments?: number } = {}): Mesh {
  const r = num(opts.radius, 0.5, 0.001);
  const seg = int(opts.segments, 48, 3, 256);
  return finish(ctx, new SphereGeometry(r, seg, Math.max(2, Math.round(seg * 0.66))), opts, 'sphere');
}

export function cylinder(ctx: WorldCtx, opts: Common & { radius?: number; height?: number } = {}): Mesh {
  const r = num(opts.radius, 0.5, 0.001);
  const h = num(opts.height, 1, 0.001);
  return finish(ctx, new CylinderGeometry(r, r, h, 48, 1), opts, 'cylinder');
}

export function plane(ctx: WorldCtx, opts: Common & { size?: unknown; rotation?: unknown } = {}): Mesh {
  const size = Array.isArray(opts.size) ? opts.size : typeof opts.size === 'number' ? [opts.size, opts.size] : [1, 1];
  const w = num(size[0], 1, 0.001);
  const h = num(size[1], w, 0.001);
  const mesh = finish(ctx, new PlaneGeometry(w, h), opts, 'plane');
  const r = toV3(opts.rotation, [0, 0, 0], ctx.warn, 'plane rotation');
  mesh.rotation.copy(new Euler(r[0], r[1], r[2]));
  (mesh.material as Material).side = DoubleSide; // planes are often seen from behind
  return mesh;
}

export function text3d(
  ctx: WorldCtx,
  text: unknown,
  opts: Common & { size?: number; depth?: number } = {},
): Mesh {
  const raw = typeof text === 'string' ? text : text === undefined || text === null ? '' : String(text);
  const { text: clean, replaced } = sanitizeText(raw);
  if (replaced.length) ctx.warn(`text3d:chars:${replaced.join('')}`, `text3d: characters not in the bundled font were replaced: ${replaced.join(' ')}`);
  const size = num(opts.size, 1, 0.001);
  const depth = num(opts.depth, size * 0.25, 0);
  const bevel = Math.min(size * 0.03, depth * 0.3 + size * 0.005);
  const geo = new TextGeometry(clean || ' ', {
    font: displayFont(),
    size,
    depth,
    curveSegments: 7,
    bevelEnabled: bevel > 0.0005,
    bevelThickness: bevel,
    bevelSize: bevel * 0.75,
    bevelSegments: 3,
  });
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (bb) geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  const mesh = finish(ctx, geo, { ...opts, color: opts.color ?? (opts.material ? undefined : '#ffffff') }, 'text3d');
  mesh.userData.text = clean;
  return mesh;
}

/**
 * Ground disc that fades out at its rim (seamless "infinite floor" for studio shots; fog
 * hides it outdoors). Optional anti-aliased grid drawn in the shader.
 */
export function ground(
  ctx: WorldCtx,
  look: LookName,
  opts: { size?: number; color?: unknown; material?: MaterialPreset; grid?: boolean } = {},
): Mesh {
  const outdoor = LOOKS[look]?.outdoor ?? false;
  const size = num(opts.size, outdoor ? 400 : 60, 0.1);
  const color = toColor(opts.color, LOOKS[look]?.ground ?? '#41464f', ctx.warn);
  const mat = ctx.material(opts.material ?? 'matte', { color: '#' + color.getHexString() });
  const grid = bool(opts.grid, false);
  const radius = size / 2;
  const gridColor = color.clone().lerp(new Color(1, 1, 1), 0.3);
  mat.transparent = true;
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uCvRadius = { value: radius };
    shader.uniforms.uCvGrid = { value: grid ? 1 : 0 };
    shader.uniforms.uCvGridColor = { value: gridColor };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCvLocal;\nvarying vec3 vCvWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCvLocal = position;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vCvLocal;\nvarying vec3 vCvWorld;\nuniform float uCvRadius;\nuniform float uCvGrid;\nuniform vec3 uCvGridColor;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uCvGrid > 0.5) {
          vec2 c = vCvWorld.xz;
          vec2 w1 = max(fwidth(c), vec2(1e-4));
          vec2 g1 = abs(fract(c - 0.5) - 0.5) / w1;
          vec2 g5 = abs(fract(c / 5.0 - 0.5) - 0.5) / (w1 / 5.0);
          // Lines fade out where cells get smaller than a few pixels (no moire at grazing angles).
          float f1 = 1.0 - smoothstep(0.08, 0.3, max(w1.x, w1.y));
          float f5 = 1.0 - smoothstep(0.4, 1.5, max(w1.x, w1.y));
          float l1 = (1.0 - min(min(g1.x, g1.y), 1.0)) * f1;
          float l5 = (1.0 - min(min(g5.x, g5.y), 1.0)) * f5;
          diffuseColor.rgb = mix(diffuseColor.rgb, uCvGridColor, max(l1 * 0.16, l5 * 0.38));
        }
        diffuseColor.a *= 1.0 - smoothstep(uCvRadius * 0.55, uCvRadius, length(vCvLocal.xy));`,
      );
  };
  mat.customProgramCacheKey = () => `cv-ground|${prevKey}`;
  const mesh = new Mesh(new CircleGeometry(radius, 96), mat);
  mesh.name = 'ground';
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.cvShadowIgnore = true;
  mesh.renderOrder = -10;
  ctx.addObject(mesh);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  // Transmissive materials (glass, ice) only see OPAQUE objects through them, and this disc is
  // transparent for its rim fade, so glass on the floor rendered black. An opaque copy of the
  // fully opaque centre (same plane, same shading) puts the floor into the transmission pass; the
  // main pass draws the disc over it with identical pixels.
  // Only for plain floors: an additive, see-through or transmissive floor would show the copy.
  const plain = mat.blending === NormalBlending && mat.opacity >= 1 && !((mat as Material & { transmission?: number }).transmission ?? 0);
  if (plain) {
    const coreMat = mat.clone();
    coreMat.transparent = false;
    coreMat.onBeforeCompile = mat.onBeforeCompile;
    coreMat.customProgramCacheKey = mat.customProgramCacheKey;
    const core = new Mesh(new CircleGeometry(radius * 0.55, 96), coreMat);
    core.name = 'ground-core';
    core.userData.cvShadowIgnore = true;
    core.castShadow = false;
    core.receiveShadow = true;
    core.raycast = () => {};
    core.onBeforeRender = () => {
      const src = mesh.material as Material & { color?: Color };
      const dst = coreMat as Material & { color?: Color };
      if (src.color && dst.color) dst.color.copy(src.color);
    };
    mesh.add(core);
  }
  return mesh;
}
