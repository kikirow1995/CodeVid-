/**
 * Instanced grass: thousands of tapered, curved blades in one draw call. Normals point up so
 * the field shades softly like the ground; a travelling gust wave + per-blade flutter is
 * computed in the vertex shader from the clock uniform.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
} from 'three';
import type { WorldCtx } from './context';
import { int, num, toColor } from './util';

function bladeGeometry(): BufferGeometry {
  const segs = 4;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const v = i / segs;
    const w = 0.055 * (1 - v * 0.92);
    const bend = v * v * 0.22;
    if (i < segs) {
      pos.push(-w / 2, v, bend, w / 2, v, bend);
      uv.push(0, v, 1, v);
      nor.push(0, 1, 0, 0, 1, 0);
    } else {
      pos.push(0, v, bend);
      uv.push(0.5, v);
      nor.push(0, 1, 0);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const last = (segs - 1) * 2;
  idx.push(last, last + 1, segs * 2);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  return g;
}

export function createGrass(ctx: WorldCtx, opts: { count?: number; area?: number; color?: unknown; on?: unknown; height?: number }): InstancedMesh {
  const ground =
    opts.on && typeof opts.on === 'object' && typeof (opts.on as { heightAt?: unknown }).heightAt === 'function'
      ? (opts.on as { heightAt(x: number, z: number): number; slopeAt?(x: number, z: number): number; waterLevel?: number | null; size?: number })
      : ctx.terrainInfo;
  const count = int(opts.count, ctx.mobile ? 5000 : 9000, 0, 200000);
  const area = num(opts.area, 26, 0.5);
  const base = toColor(opts.color, '#6aa84f', ctx.warn);
  /** Extra: mean blade height in world units (0.45 ≈ meadow; 0.2 ≈ lawn). */
  const height = num(opts.height, 0.45, 0.02, 20);
  const rand = ctx.random('grass');
  const geo = bladeGeometry();
  // Darker at the root (soft occlusion), sun-bleached towards the tip.
  const root = base.clone().multiplyScalar(0.6);
  const tip = base.clone().lerp(new Color('#e8f0a0'), 0.3).multiplyScalar(1.1);

  const mat = new MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0, side: DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ctx.time;
    shader.uniforms.uWind = ctx.wind;
    shader.uniforms.uRoot = { value: root };
    shader.uniforms.uTip = { value: tip };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;\nvarying float vCvH;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vCvH = uv.y;
          #ifdef USE_INSTANCING
            vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          #else
            vec2 ip = vec2(0.0);
          #endif
          float gust = sin(dot(ip, vec2(0.21, 0.13)) - uTime * 1.6) * 0.5 + 0.5;
          float flutter = sin(uTime * 4.0 + ip.x * 3.1 + ip.y * 2.3) * 0.25;
          float bend = (gust * 0.55 + flutter * 0.4 + 0.15) * uWind * uv.y * uv.y;
          transformed.z += bend * 0.5;
          transformed.x += bend * 0.22;
          transformed.y -= bend * bend * 0.25;
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRoot;\nuniform vec3 uTip;\nvarying float vCvH;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(uRoot, uTip, smoothstep(0.0, 1.0, vCvH));')
      // Both faces keep the upward normal: DoubleSide would flip it on back faces, turning
      // half of the blades almost black.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );\nnonPerturbedNormal = normal;');
  };
  mat.customProgramCacheKey = () => 'cv-grass-2';

  const inst = new InstancedMesh(geo, mat, count);
  const dummy = new Object3D();
  const tint = new Color();
  const half = area / 2;
  let n = 0;
  for (let attempt = 0; attempt < count * 3 && n < count; attempt++) {
    const x = rand.float(-half, half);
    const z = rand.float(-half, half);
    let y = 0;
    if (ground) {
      y = ground.heightAt(x, z);
      if (ground.waterLevel !== null && ground.waterLevel !== undefined && y < ground.waterLevel + 0.15) continue;
      if (ground.slopeAt && ground.slopeAt(x, z) > 0.6) continue;
    }
    // Patchy density: thin out towards the edge and in noise gaps.
    const edge = Math.max(Math.abs(x), Math.abs(z)) / half;
    if (rand.next() < edge * edge * 0.6) continue;
    const h = height * rand.float(0.65, 1.35) * (rand.chance(0.08) ? 1.5 : 1);
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set(rand.float(-0.15, 0.15), rand.float(0, Math.PI * 2), rand.float(-0.15, 0.15));
    dummy.scale.set(rand.float(0.8, 1.4), h, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(n, dummy.matrix);
    const tone = rand.float(0.78, 1.12);
    inst.setColorAt(n, tint.setRGB(tone, tone * rand.float(0.95, 1.05), tone * 0.95));
    n++;
  }
  inst.count = n;
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.name = 'grass';
  inst.userData.cvNoShadow = true;
  inst.userData.cvShadowIgnore = true;
  inst.castShadow = false;
  inst.receiveShadow = true;
  ctx.addObject(inst);
  return inst;
}
