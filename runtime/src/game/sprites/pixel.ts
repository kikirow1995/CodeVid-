/**
 * Indexed pixel raster used to build procedural pixel-art sprites. Each pixel stores a ramp
 * (5 tones: outline, dark, base, light, shine), a tone and a part id; shading and outlining
 * work on those, and the result is written to an ImageData in one pass.
 */
import { parseColor, ramp } from '../util/color';

type RGBA = [number, number, number, number];

export const T_OUT = 0, T_DARK = 1, T_BASE = 2, T_LIGHT = 3, T_SHINE = 4;

function rgba(css: string): RGBA {
  const c = parseColor(css) ?? { r: 255, g: 0, b: 255, a: 1 };
  return [Math.round(c.r), Math.round(c.g), Math.round(c.b), Math.round(c.a * 255)];
}

export class PixelGrid {
  readonly ramp: Int16Array;
  readonly tone: Uint8Array;
  readonly part: Uint8Array;
  private readonly ramps: RGBA[][] = [];
  /** Current pen. */
  r = 0;
  t = T_BASE;
  p = 1;

  constructor(readonly w: number, readonly h: number) {
    this.ramp = new Int16Array(w * h).fill(-1);
    this.tone = new Uint8Array(w * h);
    this.part = new Uint8Array(w * h);
  }

  /** Register a color ramp (from one base color) and return its index. */
  addRamp(base: string): number {
    const r = ramp(base);
    this.ramps.push([rgba(r.outline), rgba(r.dark), rgba(r.base), rgba(r.light), rgba(r.shine)]);
    return this.ramps.length - 1;
  }

  /** Register a flat color (all tones identical except the outline). */
  addFlat(color: string, outline?: string): number {
    const c = rgba(color);
    this.ramps.push([outline ? rgba(outline) : rgba(ramp(color).outline), c, c, c, c]);
    return this.ramps.length - 1;
  }

  clear(): void {
    this.ramp.fill(-1);
    this.tone.fill(0);
    this.part.fill(0);
  }

  pen(r: number, t = T_BASE, p = this.p): this {
    this.r = r;
    this.t = t;
    this.p = p;
    return this;
  }

  px(x: number, y: number, r = this.r, t = this.t): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = y * this.w + x;
    this.ramp[i] = r;
    this.tone[i] = t;
    this.part[i] = this.p;
  }

  erase(x: number, y: number): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.ramp[y * this.w + x] = -1;
  }

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return -1;
    return this.ramp[y * this.w + x]!;
  }

  rect(x: number, y: number, w: number, h: number, r = this.r, t = this.t): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, r, t);
  }

  /** Rectangle with the four corner pixels removed. */
  rrect(x: number, y: number, w: number, h: number, r = this.r, t = this.t): void {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const corner = (i === 0 || i === w - 1) && (j === 0 || j === h - 1);
        if (!corner || w < 3 || h < 3) this.px(x + i, y + j, r, t);
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, r = this.r, t = this.t): void {
    const x0 = Math.floor(cx - rx - 1), x1 = Math.ceil(cx + rx + 1), y0 = Math.floor(cy - ry - 1), y1 = Math.ceil(cy + ry + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / Math.max(0.01, rx), dy = (y + 0.5 - cy) / Math.max(0.01, ry);
        if (dx * dx + dy * dy <= 1) this.px(x, y, r, t);
      }
    }
  }

  circle(cx: number, cy: number, rad: number, r = this.r, t = this.t): void {
    this.ellipse(cx, cy, rad, rad, r, t);
  }

  line(x0: number, y0: number, x1: number, y1: number, r = this.r, t = this.t): void {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 256; n++) {
      this.px(x0, y0, r, t);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  /** Filled polygon (even-odd scanline at pixel centres). */
  poly(pts: readonly number[], r = this.r, t = this.t): void {
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < pts.length; i += 2) {
      minY = Math.min(minY, pts[i]!);
      maxY = Math.max(maxY, pts[i]!);
    }
    const n = pts.length / 2;
    const xs: number[] = [];
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const ax = pts[i * 2]!, ay = pts[i * 2 + 1]!, bx = pts[((i + 1) % n) * 2]!, by = pts[((i + 1) % n) * 2 + 1]!;
        if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k]! - 0.5); x <= Math.floor(xs[k + 1]! - 0.5); x++) this.px(x, y, r, t);
      }
    }
  }

  /**
   * Bevel-shade every pixel of part `p` (light from the top-left): edges facing up/left get the
   * light tone, edges facing down/right the dark tone, plus an optional shine pixel.
   */
  bevel(p: number, shine = true): void {
    const { w, h } = this;
    const inPart = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && this.part[y * w + x] === p && this.ramp[y * w + x]! >= 0;
    let shineI = -1;
    const tones = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (this.part[i] !== p || this.ramp[i]! < 0) continue;
        if (this.tone[i] !== T_BASE) {
          tones[i] = this.tone[i]!;
          continue;
        }
        const up = inPart(x, y - 1), left = inPart(x - 1, y), down = inPart(x, y + 1), right = inPart(x + 1, y);
        let t = T_BASE;
        if (!down || (!right && down && !inPart(x + 1, y + 1))) t = T_DARK;
        if (!up || !left) t = T_LIGHT;
        if (!down && !up) t = T_BASE;
        tones[i] = t;
        if (shine && shineI < 0 && up && left && inPart(x, y - 2) === false && inPart(x - 1, y - 1)) shineI = i;
      }
    }
    for (let i = 0; i < w * h; i++) if (this.part[i] === p && this.ramp[i]! >= 0) this.tone[i] = tones[i]!;
    if (shineI >= 0) this.tone[shineI] = T_SHINE;
  }

  /** Dark outline around everything (uses the outline tone of the neighbouring pixel's ramp). */
  outline(diagonal = false): void {
    const { w, h } = this;
    const src = this.ramp.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (src[y * w + x]! >= 0) continue;
        let best = -1;
        const check = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
          const r = src[ny * w + nx]!;
          if (r >= 0 && best < 0) best = r;
        };
        check(x, y - 1);
        check(x - 1, y);
        check(x + 1, y);
        check(x, y + 1);
        if (diagonal) {
          check(x - 1, y - 1);
          check(x + 1, y - 1);
          check(x - 1, y + 1);
          check(x + 1, y + 1);
        }
        if (best >= 0) {
          const i = y * w + x;
          this.ramp[i] = best;
          this.tone[i] = T_OUT;
          this.part[i] = 255;
        }
      }
    }
  }

  /** Bounding box of opaque pixels (null when empty). */
  bounds(): { x0: number; y0: number; x1: number; y1: number } | null {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.ramp[y * this.w + x]! < 0) continue;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }

  write(img: ImageData): void {
    const d = img.data;
    for (let i = 0; i < this.w * this.h; i++) {
      const r = this.ramp[i]!;
      const o = i * 4;
      if (r < 0) {
        d[o] = d[o + 1] = d[o + 2] = d[o + 3] = 0;
        continue;
      }
      const c = this.ramps[r]![this.tone[i]!]!;
      d[o] = c[0];
      d[o + 1] = c[1];
      d[o + 2] = c[2];
      d[o + 3] = c[3];
    }
  }
}
