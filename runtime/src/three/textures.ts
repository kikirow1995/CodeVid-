/**
 * Procedural textures drawn on canvases (no downloads). All tileable, seeded and cached per
 * module: generating a 512² texture costs a few ms, so every material shares one instance.
 */
import {
  CanvasTexture,
  DataTexture,
  LinearMipmapLinearFilter,
  NearestFilter,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
} from 'three';
import { markShared } from './util';

const cache = new Map<string, Texture>();

export function cached<T extends Texture>(key: string, make: () => T): T {
  const hit = cache.get(key);
  if (hit) return hit as T;
  const tex = markShared(make());
  cache.set(key, tex);
  return tex;
}

export function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return { canvas, ctx };
}

export function canvasTexture(canvas: HTMLCanvasElement, srgb: boolean, repeat = true): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  if (srgb) tex.colorSpace = SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.anisotropy = 4;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

/** Tileable value-noise fbm sampler on a [0,1)² torus. */
function tileNoise(seed: number, period: number): (u: number, v: number, octaves?: number) => number {
  const size = 256;
  const lattice = new Float32Array(size * size);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < lattice.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    lattice[i] = (s >>> 0) / 4294967296;
  }
  const value = (x: number, y: number, p: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % p) + p) % p;
    const y0 = ((yi % p) + p) % p;
    const x1 = (x0 + 1) % p;
    const y1 = (y0 + 1) % p;
    const a = lattice[(y0 & 255) * size + (x0 & 255)];
    const b = lattice[(y0 & 255) * size + (x1 & 255)];
    const c = lattice[(y1 & 255) * size + (x0 & 255)];
    const d = lattice[(y1 & 255) * size + (x1 & 255)];
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  return (u, v, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    let p = period;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * value(u * p, v * p, p);
      norm += amp;
      amp *= 0.5;
      p *= 2;
    }
    return sum / norm;
  };
}

/** 4-step ramp for MeshToonMaterial (crisp cel bands). */
export function toonRamp(): DataTexture {
  return cached('toon', () => {
    const data = new Uint8Array([70, 140, 210, 255]);
    const tex = new DataTexture(data, 4, 1, RedFormat, UnsignedByteType);
    tex.minFilter = tex.magFilter = NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  });
}

type Rgb = [number, number, number];
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function paint(size: number, fn: (u: number, v: number) => Rgb): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = fn(x / size, y / size);
      const i = (y * size + x) * 4;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const pairs = new Map<string, { map: Texture; bump: Texture }>();

/** Colour map + bump map sharing one painted canvas. */
function pair(key: string, draw: () => HTMLCanvasElement): { map: Texture; bump: Texture } {
  let hit = pairs.get(key);
  if (!hit) {
    const canvas = draw();
    hit = { map: markShared(canvasTexture(canvas, true)), bump: markShared(canvasTexture(canvas, false)) };
    pairs.set(key, hit);
  }
  return hit;
}

/** Wood grain (colour map + matching bump), grain running along V. */
export function woodTextures(): { map: Texture; bump: Texture } {
  return pair('wood', () => {
    const n = tileNoise(9137, 4);
    const fine = tileNoise(331, 32);
    const light: Rgb = [206, 152, 96];
    const dark: Rgb = [128, 78, 42];
    return paint(512, (u, v) => {
      const warp = n(u * 0.5, v, 4) * 2.2;
      const ring = (u * 6 + warp * 1.5) % 1;
      const band = Math.pow(Math.abs(Math.sin(ring * Math.PI)), 3);
      const grain = fine(u * 4, v * 0.25, 3);
      const t = Math.min(1, band * 0.75 + grain * 0.35);
      return mixRgb(light, dark, t);
    });
  });
}

/** Speckled stone with darker crevices. */
export function stoneTextures(): { map: Texture; bump: Texture } {
  return pair('stone', () => {
    const base = tileNoise(4411, 3);
    const mid = tileNoise(887, 12);
    const fine = tileNoise(73, 64);
    const a: Rgb = [146, 144, 138];
    const b: Rgb = [96, 95, 92];
    const c: Rgb = [176, 170, 160];
    return paint(512, (u, v) => {
      const m = base(u, v, 4);
      const crev = Math.abs(mid(u, v, 3) - 0.5) < 0.035 ? 0.55 : 0;
      const speck = fine(u, v, 2);
      let col = mixRgb(b, a, m);
      col = mixRgb(col, c, Math.max(0, speck - 0.62) * 2.5);
      return mixRgb(col, [60, 58, 56], crev);
    });
  });
}

/** Soft organic bumps (clay fingerprints, frosted ice). */
export function softBump(): Texture {
  return cached('soft-bump', () => {
    const n = tileNoise(2203, 6);
    const f = tileNoise(19, 40);
    const canvas = paint(256, (u, v) => {
      const g = 255 * (0.65 * n(u, v, 3) + 0.35 * f(u, v, 2));
      return [g, g, g];
    });
    return canvasTexture(canvas, false);
  });
}

/** Woven fabric bump. */
export function weaveBump(): Texture {
  return cached('weave', () => {
    const canvas = paint(128, (u, v) => {
      const cu = Math.sin(u * Math.PI * 32);
      const cv = Math.sin(v * Math.PI * 32);
      const over = (Math.floor(u * 16) + Math.floor(v * 16)) % 2 === 0;
      const g = 128 + 100 * (over ? Math.abs(cv) * 0.9 : Math.abs(cu) * 0.9) - 40;
      return [g, g, g];
    });
    const tex = canvasTexture(canvas, false);
    tex.repeat.set(4, 4);
    return tex;
  });
}
