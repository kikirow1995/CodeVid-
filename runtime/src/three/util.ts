/**
 * Small shared helpers for the 3D kit: tolerant argument coercion (AI-written code passes
 * colours as numbers, positions as objects…), warn-once logging and GPU resource disposal.
 */
import { Color, Material, Mesh, Object3D, Texture, Vector3 } from 'three';
import type { Kernel } from '../kernel';

export type V3 = [number, number, number];

export type WarnFn = (key: string, message?: string) => void;

/** Warn once per distinct key through the kernel log (never throws). */
export function makeWarn(k: Kernel | null): WarnFn {
  const seen = new Set<string>();
  return (key, message) => {
    if (seen.has(key)) return;
    seen.add(key);
    const text = `[CV.three] ${message ?? key}`;
    try {
      if (k) k.log('warn', text);
      else console.warn(text);
    } catch {
      /* logging must never break a frame */
    }
  };
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const DEG = Math.PI / 180;

/** Finite number or fallback. */
export function num(v: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? clamp(n, min, max) : fallback;
}

/** Positive integer (rounded) or fallback. */
export function int(v: unknown, fallback: number, min = 0, max = 1e7): number {
  return Math.round(num(v, fallback, min, max));
}

export function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : v === undefined || v === null ? fallback : !!v;
}

/**
 * Accepts CSS strings, 0xRRGGBB numbers, THREE.Color and {r,g,b} (0–1 or 0–255). Invalid
 * input warns once and yields the fallback. Returns a NEW Color (linear working space).
 */
export function toColor(v: unknown, fallback: string | number, warn?: WarnFn): Color {
  const out = new Color();
  if (v === undefined || v === null || v === '') return out.set(fallback);
  try {
    if (v instanceof Color) return out.copy(v);
    if (typeof v === 'number' && Number.isFinite(v)) return out.setHex(v);
    if (typeof v === 'string') {
      const s = stripHexAlpha(v.trim());
      if (isCssColor(s)) return out.setStyle(s);
    } else if (typeof v === 'object') {
      const o = v as { r?: unknown; g?: unknown; b?: unknown };
      if (typeof o.r === 'number' && typeof o.g === 'number' && typeof o.b === 'number') {
        const s = o.r > 1 || o.g > 1 || o.b > 1 ? 1 / 255 : 1;
        return out.setRGB(o.r * s, o.g * s, o.b * s, 'srgb');
      }
    }
  } catch {
    /* fall through */
  }
  warn?.(`color:${String(v)}`, `invalid color ${JSON.stringify(v)} — using ${String(fallback)}`);
  return out.set(fallback);
}

/** True when THREE can parse the string as a CSS color without logging a warning. */
function isCssColor(s: string): boolean {
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return true;
  if (/^(rgb|rgba|hsl|hsla)\(\s*[-\d.]/i.test(s)) return true;
  if (/^[a-z]+$/i.test(s)) return s.toLowerCase() in (Color.NAMES as Record<string, number>);
  return false;
}

/** '#rrggbbaa' / '#rgba' → '#rrggbb' (THREE has no alpha in Color). */
export function stripHexAlpha(s: string): string {
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7);
  if (/^#[0-9a-f]{4}$/i.test(s)) return s.slice(0, 4);
  return s;
}

/**
 * Accepts [x,y,z], {x,y,z}, THREE.Vector3 or a single number (uniform). Missing / invalid
 * components take the fallback's.
 */
export function toV3(v: unknown, fallback: V3, warn?: WarnFn, what = 'vector'): V3 {
  if (v === undefined || v === null) return [fallback[0], fallback[1], fallback[2]];
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v, v];
  if (Array.isArray(v)) return [num(v[0], fallback[0]), num(v[1], fallback[1]), num(v[2], fallback[2])];
  if (typeof v === 'object') {
    const o = v as { x?: unknown; y?: unknown; z?: unknown };
    if ('x' in o || 'y' in o || 'z' in o) return [num(o.x, fallback[0]), num(o.y, fallback[1]), num(o.z, fallback[2])];
  }
  warn?.(`v3:${what}`, `invalid ${what} ${JSON.stringify(v)} — expected [x, y, z]`);
  return [fallback[0], fallback[1], fallback[2]];
}

export function vec3(v: unknown, fallback: V3, warn?: WarnFn, what?: string): Vector3 {
  const a = toV3(v, fallback, warn, what);
  return new Vector3(a[0], a[1], a[2]);
}

/** Validate a string against a list; warn once and fall back when unknown. */
export function oneOf<T extends string>(v: unknown, list: readonly T[], fallback: T, warn: WarnFn, what: string): T {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'string') {
    if ((list as readonly string[]).includes(v)) return v as T;
    const lower = v.toLowerCase();
    const hit = list.find((x) => x.toLowerCase() === lower);
    if (hit) return hit;
  }
  warn(`${what}:${String(v)}`, `unknown ${what} "${String(v)}" — using "${fallback}" (options: ${list.join(', ')})`);
  return fallback;
}

/** Stable 32-bit hash of a string (FNV-1a). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Integer hash → [0,1). */
export function hash01(n: number): number {
  let x = (n | 0) + 0x6d2b79f5;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

/** Resources tagged shared (cached textures/geometries/materials) survive dispose. */
export function markShared<T extends { userData: Record<string, unknown> }>(o: T): T {
  o.userData.cvShared = true;
  return o;
}

function disposeMaterial(m: Material): void {
  if (m.userData.cvShared) return;
  for (const value of Object.values(m)) {
    if (value instanceof Texture && !value.userData.cvShared) value.dispose();
  }
  const uniforms = (m as unknown as { uniforms?: Record<string, { value: unknown }> }).uniforms;
  if (uniforms) {
    for (const u of Object.values(uniforms)) {
      if (u && u.value instanceof Texture && !u.value.userData.cvShared) u.value.dispose();
    }
  }
  m.dispose();
}

/** Free GPU resources of an object tree (skipping shared ones). */
export function disposeObject(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.geometry && !mesh.geometry.userData.cvShared) mesh.geometry.dispose();
    const mat = mesh.material as Material | Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
    const disposable = o as unknown as { dispose?: () => void; isInstancedMesh?: boolean };
    if (disposable.isInstancedMesh && typeof disposable.dispose === 'function') disposable.dispose();
  });
}

export function isObject3D(v: unknown): v is Object3D {
  return !!v && typeof v === 'object' && (v as { isObject3D?: boolean }).isObject3D === true;
}
