/**
 * Procedural city: a street grid with raised sidewalk blocks, buildings in three facade
 * styles (glass towers near the centre, offices, brick walk-ups), street lamps with light
 * pools, shader-driven traffic, rooftop clutter, and optional neon signs / edge strips.
 *
 * Draw calls stay ~25 regardless of size: walls are merged per facade style, concrete parts
 * (sidewalks, roofs, rooftop boxes) share one vertex-coloured mesh, lamps and cars are
 * instanced, and cars move entirely in the vertex shader (clock uniform, no CPU work).
 * A street intersection is always at the origin.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  SphereGeometry,
  type Material,
} from 'three';
import {
  asphaltTexture,
  COL_W,
  concreteTexture,
  FACADE_COLS,
  FACADE_ROWS,
  FACADE_STYLES,
  facadeMaps,
  FLOOR_H,
  glowTexture,
  SIGN_WORDS,
  signTexture,
  type FacadeStyle,
} from './city-textures';
import type { WorldCtx } from './context';
import type { Random } from './random';
import { bool, hash01, int } from './util';

const PITCH = 36;
const STREET = 10;
const SLAB_H = 0.18;
const SIDEWALK = 2.2;
const NEON = ['#ff2bd6', '#21e6ff', '#8b5cff', '#ff9f1c', '#a6ff00', '#ff3b5c', '#ff6ad5'];

/** A w×h plane with a front face (+Z) and a back face (−Z), each textured left-to-right. */
function twoFacedPlane(w: number, h: number): BufferGeometry {
  const x = w / 2;
  const y = h / 2;
  const e = 0.015;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-x, -y, e, x, -y, e, x, y, e, -x, y, e, x, -y, -e, -x, -y, -e, -x, y, -e, x, y, -e]), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

/** Accumulates triangles (position, normal, uv, colour, glow) for one merged mesh. */
class GeoBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly glow: number[] = [];

  /** Quad BL, BR, TR, TL (counter-clockwise seen from the front). */
  quad(v: number[][], n: number[], uv: number[][], c: Color = WHITE, g = 0): void {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(v[i][0], v[i][1], v[i][2]);
      this.nor.push(n[0], n[1], n[2]);
      this.uv.push(uv[i][0], uv[i][1]);
      this.col.push(c.r, c.g, c.b);
      this.glow.push(g);
    }
  }

  /** Axis-aligned box; `uvScale` maps world units to texture repeats. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: Color, uvScale = 0.25, g = 0, bottom = false): void {
    const s = uvScale;
    this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], [[x0 * s, -z1 * s], [x1 * s, -z1 * s], [x1 * s, -z0 * s], [x0 * s, -z0 * s]], c, g);
    if (bottom) this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], c, g);
    this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], [[x0 * s, y0 * s], [x1 * s, y0 * s], [x1 * s, y1 * s], [x0 * s, y1 * s]], c, g);
    this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], [[-x1 * s, y0 * s], [-x0 * s, y0 * s], [-x0 * s, y1 * s], [-x1 * s, y1 * s]], c, g);
    this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], [[-z1 * s, y0 * s], [-z0 * s, y0 * s], [-z0 * s, y1 * s], [-z1 * s, y1 * s]], c, g);
    this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], [[z0 * s, y0 * s], [z1 * s, y0 * s], [z1 * s, y1 * s], [z0 * s, y1 * s]], c, g);
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  build(withColor: boolean, withGlow = false): BufferGeometry {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    if (withColor) geo.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    if (withGlow) geo.setAttribute('aGlow', new BufferAttribute(new Float32Array(this.glow), 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

const WHITE = new Color(1, 1, 1);

/** Outer walls of a building tier, UV-mapped to whole window columns and floors. */
function walls(b: GeoBuilder, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, uOff: number, vOff: number): void {
  const U = COL_W * FACADE_COLS;
  const V = FLOOR_H * FACADE_ROWS;
  const v0 = vOff + (y0 - SLAB_H) / V;
  const v1 = vOff + (y1 - SLAB_H) / V;
  const face = (bl: number[], br: number[], tr: number[], tl: number[], n: number[], width: number): void => {
    const u1 = uOff + width / U;
    b.quad([bl, br, tr, tl], n, [[uOff, v0], [u1, v0], [u1, v1], [uOff, v1]]);
  };
  face([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], x1 - x0);
  face([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], x1 - x0);
  face([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], z1 - z0);
  face([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], z1 - z0);
}

interface StreetFace {
  x: number;
  z: number;
  nx: number;
  nz: number;
  width: number;
  top: number;
}

export interface CityOptions {
  blocks?: number;
  seed?: number;
  night?: boolean;
  neon?: boolean;
}

export function createCity(ctx: WorldCtx, opts: CityOptions): Group {
  const n = int(opts.blocks, ctx.mobile ? 5 : 6, 1, 14);
  const night = bool(opts.night, false);
  const neon = bool(opts.neon, night);
  const rand = ctx.random('city', opts.seed);
  const texSize = ctx.mobile ? 256 : 512;
  const group = new Group();
  group.name = 'city';

  // Block i spans [i·PITCH + STREET/2, (i+1)·PITCH − STREET/2]; streets lie on multiples of PITCH.
  const i0 = -Math.floor(n / 2);
  const i1 = i0 + n - 1;
  const minC = i0 * PITCH;
  const maxC = (i1 + 1) * PITCH;
  const centre = (minC + maxC) / 2;
  const extent = maxC - minC;
  const radius = extent / 2;

  const concrete = new GeoBuilder();
  const wallB: Record<FacadeStyle, GeoBuilder> = { glass: new GeoBuilder(), office: new GeoBuilder(), brick: new GeoBuilder() };
  const neonB = new Map<string, GeoBuilder>();
  const faces: StreetFace[] = [];
  const beacons: number[][] = [];
  const lamps: { x: number; z: number; yaw: number }[] = [];
  const cSlab = new Color('#c4c2bd');
  const cCurb = new Color('#9a9893');
  const cRoof = new Color('#6f6e6c');
  const cRoofDark = new Color('#55565a');
  const cProp = new Color('#8d8f93');
  const cMast = new Color('#3a3c40');

  for (let bi = i0; bi <= i1; bi++) {
    for (let bj = i0; bj <= i1; bj++) {
      const bx0 = bi * PITCH + STREET / 2;
      const bx1 = (bi + 1) * PITCH - STREET / 2;
      const bz0 = bj * PITCH + STREET / 2;
      const bz1 = (bj + 1) * PITCH - STREET / 2;
      concrete.box(bx0, 0, bz0, bx1, SLAB_H, bz1, cSlab, 0.25);
      // Curb faces darker: re-colour the four side quads just added (last 24 vertices).
      tintLast(concrete, 24, cCurb);
      const bcx = (bx0 + bx1) / 2;
      const bcz = (bz0 + bz1) / 2;
      lampsForBlock(bx0, bx1, bz0, bz1, lamps);
      for (const lot of splitLots(rand, bx0 + SIDEWALK, bx1 - SIDEWALK, bz0 + SIDEWALK, bz1 - SIDEWALK)) {
        building(lot, bcx, bcz);
      }
    }
  }

  function building(lot: { x0: number; x1: number; z0: number; z1: number }, bcx: number, bcz: number): void {
    const cx = (lot.x0 + lot.x1) / 2;
    const cz = (lot.z0 + lot.z1) / 2;
    const d = Math.min(1, Math.hypot(cx - centre, cz - centre) / (radius + 1));
    const r = rand.next();
    const style: FacadeStyle = r < 0.15 + 0.6 * (1 - d) ? 'glass' : r < 0.75 ? 'office' : 'brick';
    // Footprint snapped to whole window columns so windows meet the corners cleanly.
    const cols = (len: number): number => Math.max(2, Math.floor((len - rand.float(0, 2.5)) / COL_W));
    const w = cols(lot.x1 - lot.x0) * COL_W;
    const dz = cols(lot.z1 - lot.z0) * COL_W;
    const floors =
      style === 'glass' ? Math.round(rand.float(12, 18) + 22 * Math.pow(1 - d, 1.6) * rand.float(0.6, 1.25))
        : style === 'office' ? rand.int(6, 13) : rand.int(3, 7);
    let x0 = cx - w / 2;
    let x1 = cx + w / 2;
    let z0 = cz - dz / 2;
    let z1 = cz + dz / 2;
    let y0 = SLAB_H;
    const total = floors * FLOOR_H;
    const tiers = style === 'glass' && floors > 16 && rand.chance(0.6) ? rand.int(2, 3) : 1;
    const uOff = rand.int(0, FACADE_COLS - 1) / FACADE_COLS;
    const vOff = rand.int(0, FACADE_ROWS - 1) / FACADE_ROWS;
    const neonColor = neon && rand.chance(style === 'glass' ? 0.35 : 0.12) ? NEON[rand.int(0, NEON.length - 1)] : null;
    for (let t = 0; t < tiers; t++) {
      const share = tiers === 1 ? 1 : t === 0 ? 0.6 : t === 1 ? (tiers === 2 ? 0.4 : 0.28) : 0.12;
      const y1 = t === tiers - 1 ? SLAB_H + total : y0 + Math.round((total * share) / FLOOR_H) * FLOOR_H;
      walls(wallB[style], x0, x1, z0, z1, y0, y1, uOff, vOff);
      // Parapet + roof.
      concrete.box(x0 - 0.15, y1, z0 - 0.15, x1 + 0.15, y1 + 0.5, z1 + 0.15, cRoofDark, 0.2);
      concrete.quad([[x0, y1 + 0.3, z1], [x1, y1 + 0.3, z1], [x1, y1 + 0.3, z0], [x0, y1 + 0.3, z0]], [0, 1, 0], [[x0 / 6, -z1 / 6], [x1 / 6, -z1 / 6], [x1 / 6, -z0 / 6], [x0 / 6, -z0 / 6]], cRoof);
      if (neonColor) neonEdges(neonColor, x0, x1, z0, z1, y0 + 3, y1, t === 0);
      if (t === 0) recordFaces(x0, x1, z0, z1, bcx, bcz, y1);
      if (t < tiers - 1) {
        const ix = Math.max(1, Math.round(((x1 - x0) * rand.float(0.12, 0.22)) / COL_W)) * COL_W;
        const iz = Math.max(1, Math.round(((z1 - z0) * rand.float(0.12, 0.22)) / COL_W)) * COL_W;
        if (x1 - x0 - ix * 2 >= COL_W * 2) {
          x0 += ix;
          x1 -= ix;
        }
        if (z1 - z0 - iz * 2 >= COL_W * 2) {
          z0 += iz;
          z1 -= iz;
        }
      }
      y0 = y1;
    }
    // Rooftop clutter: AC units / stair housings; masts with beacons on tall towers.
    const top = SLAB_H + total + 0.3;
    const props = rand.int(1, 3);
    for (let k = 0; k < props; k++) {
      const pw = rand.float(1.2, 3.2);
      const pd = rand.float(1.2, 3.2);
      const px = rand.float(x0 + pw / 2 + 0.6, Math.max(x0 + pw / 2 + 0.6, x1 - pw / 2 - 0.6));
      const pz = rand.float(z0 + pd / 2 + 0.6, Math.max(z0 + pd / 2 + 0.6, z1 - pd / 2 - 0.6));
      concrete.box(px - pw / 2, top, pz - pd / 2, px + pw / 2, top + rand.float(0.8, 2.6), pz + pd / 2, cProp, 0.3);
    }
    if (total > 70) {
      const mh = rand.float(6, 14);
      const mx = (x0 + x1) / 2;
      const mz = (z0 + z1) / 2;
      concrete.box(mx - 0.18, top, mz - 0.18, mx + 0.18, top + mh, mz + 0.18, cMast, 0.3);
      beacons.push([mx, top + mh + 0.2, mz]);
    }
  }

  function neonEdges(color: string, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, corners: boolean): void {
    let b = neonB.get(color);
    if (!b) neonB.set(color, (b = new GeoBuilder()));
    const t = 0.09;
    if (corners) {
      for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) b.box(x - t, y0, z - t, x + t, y1, z + t, WHITE);
    }
    b.box(x0 - t, y1 - t, z1 - t, x1 + t, y1 + t, z1 + t, WHITE);
    b.box(x0 - t, y1 - t, z0 - t, x1 + t, y1 + t, z0 + t, WHITE);
    b.box(x0 - t, y1 - t, z0 - t, x0 + t, y1 + t, z1 + t, WHITE);
    b.box(x1 - t, y1 - t, z0 - t, x1 + t, y1 + t, z1 + t, WHITE);
  }

  /** Remember facades that face a street (neon sign anchors). */
  function recordFaces(x0: number, x1: number, z0: number, z1: number, bcx: number, bcz: number, top: number): void {
    const cand: StreetFace[] = [
      { x: (x0 + x1) / 2, z: z1, nx: 0, nz: 1, width: x1 - x0, top },
      { x: (x0 + x1) / 2, z: z0, nx: 0, nz: -1, width: x1 - x0, top },
      { x: x1, z: (z0 + z1) / 2, nx: 1, nz: 0, width: z1 - z0, top },
      { x: x0, z: (z0 + z1) / 2, nx: -1, nz: 0, width: z1 - z0, top },
    ];
    for (const f of cand) {
      const out = (f.x - bcx) * f.nx + (f.z - bcz) * f.nz;
      if (out > PITCH / 2 - STREET / 2 - SIDEWALK - 6) faces.push(f);
    }
  }

  // ── Meshes ──────────────────────────────────────────────────────────────
  const concreteMat = new MeshStandardMaterial({ map: concreteTexture(ctx.mobile ? 128 : 256), vertexColors: true, roughness: 0.92, metalness: 0 });
  addMesh(concrete.build(true), concreteMat, 'city:concrete');

  for (const style of FACADE_STYLES) {
    const b = wallB[style];
    if (b.empty) continue;
    const maps = facadeMaps(style, texSize);
    const mat = new MeshStandardMaterial({
      map: maps.map,
      emissiveMap: maps.emissive,
      emissive: new Color(1, 1, 1),
      emissiveIntensity: night ? 1.35 : 0,
      roughnessMap: maps.orm,
      metalnessMap: maps.orm,
      roughness: 1,
      metalness: 1,
      envMapIntensity: 1.2,
    });
    addMesh(b.build(false), mat, `city:walls:${style}`);
  }

  // Streets: one plane with a tiled asphalt texture (wet and glossy at night). UVs are in
  // street pitches so every tile corner is an intersection.
  const ground = new PlaneGeometry(extent + PITCH * 4, extent + PITCH * 4);
  ground.rotateX(-Math.PI / 2);
  ground.translate(centre, 0, centre);
  const uv = ground.getAttribute('uv') as BufferAttribute;
  const pos = ground.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / PITCH, -pos.getZ(i) / PITCH);
  const streetMat = new MeshStandardMaterial({ map: asphaltTexture(texSize, STREET / PITCH), roughness: night ? 0.42 : 0.88, metalness: night ? 0.15 : 0 });
  const street = addMesh(ground, streetMat, 'city:streets');
  street.userData.cvNoShadow = true;
  street.receiveShadow = true;
  street.userData.cvShadowIgnore = true;

  // Storefronts: a neon strip over about half of the street-facing ground floors; at night
  // each one also spills a soft pool of its colour onto the sidewalk.
  const spill: { x: number; z: number; yaw: number; len: number; color: string }[] = [];
  if (neon) {
    for (const f of faces) {
      if (!rand.chance(0.5)) continue;
      const color = NEON[rand.int(0, NEON.length - 1)];
      const half = f.width * rand.float(0.22, 0.4);
      const along = rand.float(-1, 1) * (f.width / 2 - half);
      const tx = -f.nz;
      const tz = f.nx;
      const cx = f.x + tx * along;
      const cz = f.z + tz * along;
      const ax = cx - tx * half + f.nx * 0.02;
      const az = cz - tz * half + f.nz * 0.02;
      const bx = cx + tx * half + f.nx * 0.16;
      const bz = cz + tz * half + f.nz * 0.16;
      let b = neonB.get(color);
      if (!b) neonB.set(color, (b = new GeoBuilder()));
      b.box(Math.min(ax, bx), 3.0, Math.min(az, bz), Math.max(ax, bx), 3.13, Math.max(az, bz), WHITE);
      if (night) spill.push({ x: cx + f.nx * 2.2, z: cz + f.nz * 2.2, yaw: Math.atan2(f.nx, f.nz), len: half * 2 + 3, color });
    }
  }
  if (spill.length) {
    const g = new PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending });
    const inst = new InstancedMesh(g, m, spill.length);
    const d = new Object3D();
    const c = new Color();
    spill.forEach((p, i) => {
      d.position.set(p.x, SLAB_H + 0.04, p.z);
      d.rotation.set(0, p.yaw, 0);
      d.scale.set(p.len, 1, 6);
      d.updateMatrix();
      inst.setMatrixAt(i, d.matrix);
      inst.setColorAt(i, c.set(p.color).multiplyScalar(0.5));
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.name = 'city:neon-spill';
    inst.userData.cvNoShadow = true;
    inst.renderOrder = 5;
    group.add(inst);
  }

  for (const [color, b] of neonB) {
    const m = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(night ? 3 : 1.6) });
    const mesh = addMesh(b.build(false), m, 'city:neon');
    mesh.castShadow = false;
    mesh.userData.cvNoShadow = true;
  }

  // ── Street lamps: poles (instanced), bulbs and light pools ─────────────
  const lampB = new GeoBuilder();
  const cPole = new Color('#3b3e44');
  lampB.box(-0.09, SLAB_H, -0.09, 0.09, 6.2, 0.09, cPole);
  lampB.box(-0.06, 6.05, 0, 0.06, 6.17, 1.7, cPole);
  lampB.box(-0.25, 5.95, 1.15, 0.25, 6.12, 1.95, cPole);
  const lampMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.6 });
  const lampGeo = lampB.build(true);
  const bulbB = new GeoBuilder();
  bulbB.box(-0.2, 5.9, 1.2, 0.2, 5.95, 1.9, WHITE, 1, 0, true);
  const bulbMat = new MeshBasicMaterial({ color: night ? new Color('#ffd9a0').multiplyScalar(5) : new Color('#9a9a92') });
  const poolMat = new MeshBasicMaterial({ map: glowTexture(), color: new Color('#ffb66b').multiplyScalar(0.45), transparent: true, depthWrite: false, blending: AdditiveBlending });
  const poolGeo = new PlaneGeometry(10, 10);
  poolGeo.rotateX(-Math.PI / 2);
  poolGeo.translate(0, 0.22, 1.6);
  const poles = new InstancedMesh(lampGeo, lampMat, lamps.length);
  const bulbs = new InstancedMesh(bulbB.build(false), bulbMat, lamps.length);
  const pools = night ? new InstancedMesh(poolGeo, poolMat, lamps.length) : null;
  const dummy = new Object3D();
  lamps.forEach((l, i) => {
    dummy.position.set(l.x, 0, l.z);
    dummy.rotation.set(0, l.yaw, 0);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    bulbs.setMatrixAt(i, dummy.matrix);
    pools?.setMatrixAt(i, dummy.matrix);
  });
  for (const m of [poles, bulbs, pools]) {
    if (!m) continue;
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    group.add(m);
  }
  poles.name = 'city:lamps';
  bulbs.userData.cvNoShadow = true;
  if (pools) {
    pools.userData.cvNoShadow = true;
    pools.renderOrder = 5;
  }

  // ── Traffic ────────────────────────────────────────────────────────────
  const cars = traffic(ctx, rand, i0, i1, centre, extent, night);
  group.add(cars);

  // ── Neon signs on street-facing facades ────────────────────────────────
  const flicker: { mat: MeshBasicMaterial; base: Color; seed: number }[] = [];
  if (neon && faces.length) {
    const count = Math.min(faces.length, ctx.mobile ? 18 : 32);
    // Favour facades on the two main avenues through the origin (where cameras usually go),
    // with enough jitter that side streets get some too.
    const pickFaces = faces
      .map((f) => ({ f, score: Math.abs(f.nx !== 0 ? f.x : f.z) + rand.float(0, 30) }))
      .sort((a, b) => a.score - b.score)
      .map((e) => e.f);
    for (let k = 0; k < count; k++) {
      const f = pickFaces[k % pickFaces.length];
      const word = SIGN_WORDS[rand.int(0, SIGN_WORDS.length - 1)];
      const color = NEON[rand.int(0, NEON.length - 1)];
      const vertical = rand.chance(0.6);
      const tex = signTexture(word, color, vertical);
      const img = tex.image as HTMLCanvasElement;
      const h = vertical ? Math.min(10, (img.height / img.width) * 1.9) : 1.9;
      const w = vertical ? 1.9 : Math.min(f.width * 0.8, (img.width / img.height) * 1.9);
      const mat = new MeshBasicMaterial({ map: tex, color: new Color(1, 1, 1).multiplyScalar(night ? 2.4 : 1.3), transparent: true, depthWrite: true });
      // Blade signs are seen from both directions: two back-to-back faces so neither reads mirrored.
      const sign = new Mesh(vertical ? twoFacedPlane(w, h) : new PlaneGeometry(w, h), mat);
      const along = rand.float(-0.35, 0.35) * f.width;
      const tx = -f.nz;
      const tz = f.nx;
      const y = Math.max(h / 2 + 3.4, Math.min(f.top - h / 2 - 1, rand.float(3.6, 10) + h / 2));
      if (vertical) {
        sign.position.set(f.x + tx * along + f.nx * (w / 2 + 0.35), y, f.z + tz * along + f.nz * (w / 2 + 0.35));
        sign.rotation.y = Math.atan2(tx, tz);
      } else {
        sign.position.set(f.x + tx * along + f.nx * 0.2, y, f.z + tz * along + f.nz * 0.2);
        sign.rotation.y = Math.atan2(f.nx, f.nz);
      }
      sign.name = `city:sign:${word}`;
      sign.userData.cvNoShadow = true;
      group.add(sign);
      if (rand.chance(0.25)) flicker.push({ mat, base: mat.color.clone(), seed: k * 97 + 13 });
    }
  }

  // Aircraft beacons on the tallest towers (blink together).
  let beaconMat: MeshBasicMaterial | null = null;
  if (beacons.length) {
    beaconMat = new MeshBasicMaterial({ color: new Color('#ff2a2a').multiplyScalar(4) });
    const inst = new InstancedMesh(new SphereGeometry(0.35, 10, 8), beaconMat, beacons.length);
    beacons.forEach((p, i) => {
      dummy.position.set(p[0], p[1], p[2]);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.userData.cvNoShadow = true;
    group.add(inst);
  }

  const beaconBase = new Color('#ff2a2a');
  const off = ctx.addTicker((_dt, t) => {
    for (const f of flicker) {
      const k = Math.floor(t * 12);
      const burst = hash01(f.seed + Math.floor(t * 0.5) * 31) < 0.3;
      const on = !burst || hash01(f.seed * 7 + k) > 0.35;
      f.mat.color.copy(f.base).multiplyScalar(on ? 1 : 0.12);
    }
    if (beaconMat) beaconMat.color.copy(beaconBase).multiplyScalar(t % 1.6 < 0.3 ? 5 : 0.25);
  });
  group.userData.cvOnRemove = off;

  if (night) {
    ctx.suggestLook('night');
    ctx.suggestBloom();
  } else if (neon) ctx.suggestBloom();

  ctx.addObject(group);
  return group;

  function addMesh(geo: BufferGeometry, mat: Material, name: string): Mesh {
    const m = new Mesh(geo, mat);
    m.name = name;
    group.add(m);
    return m;
  }
}

/** Recolour the last `count` vertices of a builder (curb sides of a slab). */
function tintLast(b: GeoBuilder, count: number, c: Color): void {
  const start = b.col.length - count * 3;
  for (let i = start; i < b.col.length; i += 3) {
    b.col[i] = c.r;
    b.col[i + 1] = c.g;
    b.col[i + 2] = c.b;
  }
}

/** Split a block into 1, 2 or 4 lots (with gaps between them). */
function splitLots(rand: Random, x0: number, x1: number, z0: number, z1: number): { x0: number; x1: number; z0: number; z1: number }[] {
  const gap = 1.4;
  const r = rand.next();
  if (r < 0.28) return [{ x0, x1, z0, z1 }];
  const mx = x0 + (x1 - x0) * rand.float(0.4, 0.6);
  const mz = z0 + (z1 - z0) * rand.float(0.4, 0.6);
  if (r < 0.7) {
    return rand.chance(0.5)
      ? [{ x0, x1: mx - gap / 2, z0, z1 }, { x0: mx + gap / 2, x1, z0, z1 }]
      : [{ x0, x1, z0, z1: mz - gap / 2 }, { x0, x1, z0: mz + gap / 2, z1 }];
  }
  return [
    { x0, x1: mx - gap / 2, z0, z1: mz - gap / 2 },
    { x0: mx + gap / 2, x1, z0, z1: mz - gap / 2 },
    { x0, x1: mx - gap / 2, z0: mz + gap / 2, z1 },
    { x0: mx + gap / 2, x1, z0: mz + gap / 2, z1 },
  ];
}

/** Lamps along the four curbs of a block, arms reaching over the street. */
function lampsForBlock(x0: number, x1: number, z0: number, z1: number, out: { x: number; z: number; yaw: number }[]): void {
  const spacing = 13;
  const inset = 0.5;
  const along = (a0: number, a1: number, place: (a: number) => void): void => {
    const len = a1 - a0;
    const k = Math.max(1, Math.round(len / spacing));
    for (let i = 0; i < k; i++) place(a0 + (len * (i + 0.5)) / k);
  };
  along(x0, x1, (x) => out.push({ x, z: z1 - inset, yaw: 0 }));
  along(x0, x1, (x) => out.push({ x, z: z0 + inset, yaw: Math.PI }));
  along(z0, z1, (z) => out.push({ x: x1 - inset, z, yaw: Math.PI / 2 }));
  along(z0, z1, (z) => out.push({ x: x0 + inset, z, yaw: -Math.PI / 2 }));
}

/** Cars on every street line; motion is computed in the vertex shader from the clock. */
function traffic(ctx: WorldCtx, rand: Random, i0: number, i1: number, centre: number, extent: number, night: boolean): InstancedMesh {
  const b = new GeoBuilder();
  const body = WHITE;
  const glass = new Color('#1b232c');
  const tyre = new Color('#141414');
  b.box(-0.92, 0.32, -2.1, 0.92, 0.95, 2.1, body, 1, 0, true);
  b.box(-0.8, 0.95, -1.25, 0.8, 1.45, 0.75, glass, 1, 0);
  for (const [x, z] of [[-0.95, 1.3], [0.95, 1.3], [-0.95, -1.3], [0.95, -1.3]]) b.box(x - 0.12, 0, z - 0.36, x + 0.12, 0.62, z + 0.36, tyre, 1, 0);
  const head = new Color('#fff4dc');
  const tail = new Color('#ff2020');
  for (const x of [-0.6, 0.6]) {
    b.box(x - 0.2, 0.62, 2.1, x + 0.2, 0.78, 2.14, head, 1, 1);
    b.box(x - 0.22, 0.66, -2.14, x + 0.22, 0.8, -2.1, tail, 1, 1);
  }
  const geo = b.build(true, true);
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.45 });
  const uNight = { value: night ? 1 : 0.15 };
  const L = extent + PITCH * 2;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ctx.time;
    shader.uniforms.uNight = uNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aGlow;\nattribute vec4 aCar;\nuniform float uTime;\nvarying vec4 vGlow;',
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3( position );
        {
          float L = aCar.z;
          float travel = mod(aCar.x * L + aCar.y * uTime, L) - 0.5 * L;
          transformed *= smoothstep(0.5 * L, 0.5 * L - 10.0, abs(travel));
          transformed.z += travel;
          vGlow = vec4(color * aGlow, aGlow);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec4 vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow.rgb * uNight * 6.0;');
  };
  mat.customProgramCacheKey = () => 'cv-city-car';

  const perLane = ctx.mobile ? 2 : 3;
  const lines = i1 - i0 + 2;
  const count = lines * 2 * 2 * perLane;
  const inst = new InstancedMesh(geo, mat, count);
  const car = new Float32Array(count * 4);
  const dummy = new Object3D();
  const palette = ['#d8d8d8', '#1d1f24', '#a31621', '#1f4e8c', '#e0b10e', '#f2f2f2', '#5a5f66', '#2e6b3f'].map((c) => new Color(c));
  let k = 0;
  for (let li = 0; li < lines; li++) {
    const line = (i0 + li) * PITCH;
    for (const axis of [0, 1]) {
      for (const dir of [1, -1]) {
        for (let c = 0; c < perLane; c++) {
          const lane = line + dir * 2.4;
          if (axis === 0) {
            dummy.position.set(centre, 0, lane);
            dummy.rotation.set(0, dir > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
          } else {
            dummy.position.set(lane, 0, centre);
            dummy.rotation.set(0, dir > 0 ? Math.PI : 0, 0);
          }
          dummy.updateMatrix();
          inst.setMatrixAt(k, dummy.matrix);
          inst.setColorAt(k, palette[rand.int(0, palette.length - 1)]);
          car[k * 4] = (c + rand.float(0, 0.6)) / perLane;
          car[k * 4 + 1] = rand.float(7, 12);
          car[k * 4 + 2] = L;
          k++;
        }
      }
    }
  }
  geo.setAttribute('aCar', new InstancedBufferAttribute(car, 4));
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = false;
  inst.name = 'city:traffic';
  inst.userData.cvNoShadow = true;
  return inst;
}
