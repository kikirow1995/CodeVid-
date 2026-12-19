/**
 * Low-poly geometry helpers: merge coloured parts into one flat-shaded BufferGeometry (one
 * draw call per instanced kind) and jitter vertices deterministically without cracking
 * shared edges.
 */
import { BufferAttribute, BufferGeometry, Color, Matrix4, Quaternion, Vector3 } from 'three';
import { hash01 } from './util';

export interface Part {
  geo: BufferGeometry;
  color: Color;
  /** Optional transform applied before merging. */
  matrix?: Matrix4;
  /** Keep the source's smooth normals instead of faceting (toon characters). */
  smooth?: boolean;
  /** Colour slot name: recorded in geometry.userData.cvSlots for later recolouring. */
  slot?: string;
}

/** Vertex range of a named colour slot inside a merged geometry. */
export interface SlotRange {
  slot: string;
  start: number;
  count: number;
}

/**
 * Merge parts into a non-indexed geometry with a vertex colour attribute. Normals are flat
 * (low-poly facets) unless a part asks to stay smooth. Source geometries are disposed.
 */
export function mergeParts(parts: Part[]): BufferGeometry {
  const flat = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (p.matrix) g.applyMatrix4(p.matrix);
    if (!p.smooth || !g.attributes.normal) {
      g.deleteAttribute('normal');
      g.computeVertexNormals();
    }
    p.geo.dispose();
    return { g, color: p.color, slot: p.slot };
  });
  const slots: SlotRange[] = [];
  let count = 0;
  for (const f of flat) count += f.g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (const f of flat) {
    const p = f.g.attributes.position.array as Float32Array;
    const n = f.g.attributes.normal.array as Float32Array;
    pos.set(p, o * 3);
    nor.set(n, o * 3);
    const c = f.g.attributes.position.count;
    if (f.slot) slots.push({ slot: f.slot, start: o, count: c });
    for (let i = 0; i < c; i++) {
      col[(o + i) * 3] = f.color.r;
      col[(o + i) * 3 + 1] = f.color.g;
      col[(o + i) * 3 + 2] = f.color.b;
    }
    o += c;
    f.g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setAttribute('normal', new BufferAttribute(nor, 3));
  out.setAttribute('color', new BufferAttribute(col, 3));
  if (slots.length) out.userData.cvSlots = slots;
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/**
 * Displace every vertex by a hash of its (quantised) position, so coincident vertices of
 * different faces move together and the mesh stays watertight.
 */
export function jitter(geo: BufferGeometry, amount: number, seed: number, scale = new Vector3(1, 1, 1)): BufferGeometry {
  const pos = geo.attributes.position as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = Math.round(x * 1000) * 73856093 ^ Math.round(y * 1000) * 19349663 ^ Math.round(z * 1000) * 83492791 ^ seed;
    pos.setXYZ(
      i,
      x + (hash01(key) - 0.5) * amount * scale.x,
      y + (hash01(key + 1) - 0.5) * amount * scale.y,
      z + (hash01(key + 2) - 0.5) * amount * scale.z,
    );
  }
  pos.needsUpdate = true;
  return geo;
}

const m4 = new Matrix4();
const q = new Quaternion();
const s = new Vector3();
const p = new Vector3();
const axis = new Vector3();

/** Matrix from position, rotation (axis-angle around Y then X/Z tilt) and scale. */
export function trs(px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): Matrix4 {
  p.set(px, py, pz);
  q.setFromAxisAngle(axis.set(0, 1, 0), ry);
  if (rx || rz) {
    const qt = new Quaternion().setFromAxisAngle(axis.set(1, 0, 0), rx);
    const qz = new Quaternion().setFromAxisAngle(axis.set(0, 0, 1), rz);
    q.multiply(qt).multiply(qz);
  }
  s.set(sx, sy, sz);
  return m4.clone().compose(p, q, s);
}
