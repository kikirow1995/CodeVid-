/**
 * Puffy low-poly clouds (instanced clusters drifting with the clock, lit by the sun so they
 * glow at sunset) and a twinkling star field of GPU points that stays at infinity.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  Points,
  ShaderMaterial,
  Vector2,
} from 'three';
import type { WorldCtx } from './context';
import { jitter, mergeParts, trs, type Part } from './geometry';
import { int, num } from './util';

function cloudGeometry(seed: number, rand: () => number): BufferGeometry {
  const parts: Part[] = [];
  const blobs = 6 + Math.floor(rand() * 4);
  for (let i = 0; i < blobs; i++) {
    const x = (i / (blobs - 1) - 0.5) * 2.6 + (rand() - 0.5) * 0.5;
    const r = 0.55 + rand() * 0.55 - Math.abs(x) * 0.18;
    const y = r * 0.35 + rand() * 0.15;
    const z = (rand() - 0.5) * 0.7;
    const g = jitter(new IcosahedronGeometry(r, 1), r * 0.12, seed + i);
    parts.push({ geo: g, color: new Color(1, 1, 1), matrix: trs(x, y, z, 0, rand() * 6, 0, 1, 0.78, 1) });
  }
  const geo = mergeParts(parts);
  // Flatten the underside and shade it a little darker.
  const pos = geo.attributes.position as BufferAttribute;
  const colAttr = geo.attributes.color as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0) pos.setY(i, y * 0.25);
    const shade = 0.78 + Math.min(1, Math.max(0, (y + 0.2) / 1.2)) * 0.22;
    colAttr.setXYZ(i, shade, shade, shade * 1.02);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createClouds(ctx: WorldCtx, opts: { count?: number; height?: number; area?: number }): Group {
  const count = int(opts.count, 14, 0, 500);
  const height = num(opts.height, 45);
  const area = num(opts.area, 320, 10);
  const rand = ctx.random('clouds');
  const next = (): number => rand.next();
  const variants = 3;
  const group = new Group();
  group.name = 'clouds';
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, emissive: new Color('#ffffff'), emissiveIntensity: 0.08 });
  const items: { mesh: InstancedMesh; index: number; x: number; y: number; z: number; s: number; speed: number; ry: number }[] = [];
  for (let v = 0; v < variants; v++) {
    const n = Math.ceil((count - v) / variants);
    if (n <= 0) continue;
    const mesh = new InstancedMesh(cloudGeometry(311 + v * 17, next), mat, n);
    mesh.userData.cvNoShadow = true;
    mesh.userData.cvShadowIgnore = true;
    mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) {
      items.push({
        mesh,
        index: i,
        x: rand.float(-area / 2, area / 2),
        y: height + rand.float(-0.15, 0.25) * height * 0.4,
        z: rand.float(-area / 2, area / 2),
        s: rand.float(4, 9) * (area / 320) ** 0.5,
        speed: rand.float(0.6, 1.4),
        ry: rand.float(-0.3, 0.3),
      });
    }
    group.add(mesh);
  }
  const dummy = new Object3D();
  const place = (t: number): void => {
    for (const c of items) {
      const x = (((c.x + t * c.speed + area / 2) % area) + area) % area - area / 2;
      dummy.position.set(x, c.y, c.z);
      dummy.rotation.set(0, c.ry, 0);
      dummy.scale.set(c.s, c.s * 0.8, c.s * 0.7);
      dummy.updateMatrix();
      c.mesh.setMatrixAt(c.index, dummy.matrix);
    }
    for (const m of group.children) (m as InstancedMesh).instanceMatrix.needsUpdate = true;
  };
  place(ctx.time.value);
  const off = ctx.addTicker((_dt, t) => place(t));
  group.userData.cvOnRemove = off;
  ctx.addObject(group);
  return group;
}

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uTime;
uniform float uScale;
varying vec3 vColor;
varying float vTw;
void main() {
  vColor = aColor;
  vTw = 0.7 + 0.3 * sin(uTime * (1.0 + aPhase * 3.0) + aPhase * 40.0);
  // Stars live at infinity: rotate with the camera but never translate.
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
  gl_PointSize = aSize * uScale;
}`;

const STAR_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vTw;
uniform float uOpacity;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float core = smoothstep(0.5, 0.0, d);
  float a = core * core * vTw * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * a, a);
}`;

export function createStars(ctx: WorldCtx, opts: { count?: number; radius?: number }): Points {
  const count = int(opts.count, 2500, 1, 50000);
  const radius = num(opts.radius, 400, 1);
  const rand = ctx.random('stars');
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const color = new Float32Array(count * 3);
  const tints = [new Color('#ffffff'), new Color('#cfe0ff'), new Color('#fff1d6'), new Color('#ffd9c0'), new Color('#b8ccff')];
  for (let i = 0; i < count; i++) {
    // Uniform on the sphere, biased slightly upward (more stars above the horizon).
    const u = rand.next() * 2 - 1;
    const y = u < -0.4 ? -u - 0.4 : u;
    const a = rand.next() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = Math.cos(a) * r * radius;
    pos[i * 3 + 1] = y * radius;
    pos[i * 3 + 2] = Math.sin(a) * r * radius;
    const big = rand.next();
    size[i] = 1 + Math.pow(big, 6) * 4.5;
    phase[i] = rand.next();
    const c = tints[Math.floor(rand.next() * tints.length)];
    const b = 0.5 + Math.pow(rand.next(), 2) * 0.9;
    color[i * 3] = c.r * b;
    color[i * 3 + 1] = c.g * b;
    color[i * 3 + 2] = c.b * b;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new BufferAttribute(phase, 1));
  geo.setAttribute('aColor', new BufferAttribute(color, 3));
  const scale = { value: 1 };
  const mat = new ShaderMaterial({
    uniforms: { uTime: ctx.time, uScale: scale, uOpacity: { value: 1 } },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const pts = new Points(geo, mat);
  pts.name = 'stars';
  pts.frustumCulled = false;
  pts.renderOrder = -999;
  pts.userData.cvNoShadow = true;
  pts.onBeforeRender = (renderer) => {
    // Point sizes are in pixels: scale with the render height so stars look the same at any resolution.
    const h = renderer.getDrawingBufferSize(tmpSize).y;
    scale.value = Math.max(1, h / 540);
  };
  ctx.addObject(pts);
  return pts;
}

const tmpSize = new Vector2();
