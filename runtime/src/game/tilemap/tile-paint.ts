/**
 * Procedural tile painting (rasterized once per map chunk, so the detail is free per frame).
 * Tiles are designed on a 16×16 unit grid; at high resolution shapes stay smooth, in pixel-art
 * mode one unit is one texel. Auto-tiling: sides touching a different tile get edges, caps and
 * outlines, fully exposed corners are rounded; top-down walls get a pseudo-3D front face and
 * cast ambient occlusion on neighbouring floor.
 */
import { mix, ramp, withAlpha } from '../util/color';

export type TileStyle = 'flat' | 'brick' | 'grass' | 'stone' | 'water' | 'lava' | 'ice' | 'wood' | 'metal' | 'dirt' | 'sand';
export type TileDeco = 'tree' | 'stairs' | 'door' | 'rune' | 'flowers' | null;
export type View = 'side' | 'top';
type Pal = ReturnType<typeof ramp>;

export const TILE_STYLES: readonly TileStyle[] = ['flat', 'brick', 'grass', 'stone', 'water', 'lava', 'ice', 'wood', 'metal', 'dirt', 'sand'];

export const STYLE_COLORS: Record<TileStyle, string> = {
  flat: '#5c6b8a', brick: '#b5523b', grass: '#5cbf4a', stone: '#7d8597', water: '#2f8fd8', lava: '#ff6a1a',
  ice: '#9ee6ff', wood: '#a86b3c', metal: '#8d99ae', dirt: '#8b5a3c', sand: '#e9c46a',
};

/** Resolved look of one tile value. */
export interface TileLook {
  style: TileStyle;
  color: string;
  /** 0 = passable, 1 = solid, 2 = one-way platform. */
  coll: 0 | 1 | 2;
  deco: TileDeco;
  pal: Pal;
  /** Secondary ramp (dirt under grass, crust of lava, …). */
  pal2: Pal;
  /** Auto-tiling group: neighbours of the same group join seamlessly. */
  group: number;
  animated: boolean;
}

export function makeLook(style: TileStyle, color: string, coll: 0 | 1 | 2, deco: TileDeco, group: number): TileLook {
  const second =
    style === 'grass' ? mix('#8b5a3c', color, 0.08)
    : style === 'lava' ? mix('#7a1d0c', color, 0.15)
    : style === 'water' ? mix('#0d3b66', color, 0.35)
    : style === 'ice' ? '#ffffff'
    : color;
  return { style, color, coll, deco, pal: ramp(color), pal2: ramp(second), group, animated: style === 'water' || style === 'lava' };
}

// neighbour bits
export const U = 1, R = 2, D = 4, L = 8, UL = 16, UR = 32, DR = 64, DL = 128;

/** Is this look drawn as a raised wall in top view? */
export function raised(t: TileLook): boolean {
  return t.coll === 1 && t.style !== 'water' && t.style !== 'lava';
}

/** Tiny painter on the 16-unit tile grid. */
class P {
  g!: CanvasRenderingContext2D;
  x = 0;
  y = 0;
  u = 1;
  pixel = false;
  h = 0;
  /** Deterministic per-tile random in [0,1) for slot i. */
  rnd(i: number): number {
    let v = Math.imul(this.h ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b);
    v ^= v >>> 13;
    v = Math.imul(v, 0xc2b2ae35);
    v ^= v >>> 16;
    return (v >>> 0) / 4294967296;
  }
  X(v: number): number {
    const p = this.x + v * this.u;
    return this.pixel ? Math.round(p) : p;
  }
  Y(v: number): number {
    const p = this.y + v * this.u;
    return this.pixel ? Math.round(p) : p;
  }
  rect(x: number, y: number, w: number, h: number, c: string): void {
    const x0 = this.X(x), y0 = this.Y(y);
    this.g.fillStyle = c;
    this.g.fillRect(x0, y0, this.X(x + w) - x0, this.Y(y + h) - y0);
  }
  rrect(x: number, y: number, w: number, h: number, r: number, c: string): void {
    if (this.pixel || r <= 0) {
      if (this.pixel && r >= 1 && w > 2 && h > 2) {
        this.rect(x + 1, y, w - 2, h, c);
        this.rect(x, y + 1, 1, h - 2, c);
        this.rect(x + w - 1, y + 1, 1, h - 2, c);
      } else this.rect(x, y, w, h, c);
      return;
    }
    const g = this.g, u = this.u;
    const x0 = this.x + x * u, y0 = this.y + y * u, W = w * u, H = h * u;
    const rr = Math.min(r * u, W / 2, H / 2);
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(x0 + rr, y0);
    g.arcTo(x0 + W, y0, x0 + W, y0 + H, rr);
    g.arcTo(x0 + W, y0 + H, x0, y0 + H, rr);
    g.arcTo(x0, y0 + H, x0, y0, rr);
    g.arcTo(x0, y0, x0 + W, y0, rr);
    g.closePath();
    g.fill();
  }
  circle(cx: number, cy: number, r: number, c: string): void {
    if (this.pixel && r < 1.2) {
      this.rect(Math.round(cx - 0.5), Math.round(cy - 0.5), 1, 1, c);
      return;
    }
    const g = this.g;
    g.fillStyle = c;
    g.beginPath();
    g.arc(this.x + cx * this.u, this.y + cy * this.u, r * this.u, 0, Math.PI * 2);
    g.fill();
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string): void {
    const g = this.g;
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(this.x + cx * this.u, this.y + cy * this.u, rx * this.u, ry * this.u, 0, 0, Math.PI * 2);
    g.fill();
  }
  line(x0: number, y0: number, x1: number, y1: number, w: number, c: string): void {
    const g = this.g;
    g.strokeStyle = c;
    g.lineWidth = Math.max(this.pixel ? 1 : 0.5, w * this.u);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(this.x + x0 * this.u, this.y + y0 * this.u);
    g.lineTo(this.x + x1 * this.u, this.y + y1 * this.u);
    g.stroke();
  }
  /** Vertical gradient band (flat bands in pixel mode). */
  vgrad(x: number, y: number, w: number, h: number, c0: string, c1: string): void {
    if (this.pixel) {
      const n = Math.max(1, Math.round(h / 2));
      for (let i = 0; i < n; i++) this.rect(x, y + (h * i) / n, w, h / n + 0.01, mix(c0, c1, n === 1 ? 0 : i / (n - 1)));
      return;
    }
    const g = this.g;
    const gr = g.createLinearGradient(0, this.y + y * this.u, 0, this.y + (y + h) * this.u);
    gr.addColorStop(0, c0);
    gr.addColorStop(1, c1);
    g.fillStyle = gr;
    g.fillRect(this.x + x * this.u, this.y + y * this.u, w * this.u, h * this.u);
  }
  hgrad(x: number, y: number, w: number, h: number, c0: string, c1: string): void {
    if (this.pixel) {
      const n = Math.max(1, Math.round(w / 2));
      for (let i = 0; i < n; i++) this.rect(x + (w * i) / n, y, w / n + 0.01, h, mix(c0, c1, n === 1 ? 0 : i / (n - 1)));
      return;
    }
    const g = this.g;
    const gr = g.createLinearGradient(this.x + x * this.u, 0, this.x + (x + w) * this.u, 0);
    gr.addColorStop(0, c0);
    gr.addColorStop(1, c1);
    g.fillStyle = gr;
    g.fillRect(this.x + x * this.u, this.y + y * this.u, w * this.u, h * this.u);
  }
  /** Clip to the tile with the given corners rounded. */
  clipTile(tl: boolean, tr: boolean, br: boolean, bl: boolean, r: number): void {
    const g = this.g, s = 16 * this.u, x = this.x, y = this.y;
    g.beginPath();
    if (this.pixel) {
      // stepped (staircase) quarter circles keep pixel art crisp
      const k = Math.max(1, Math.round((r * this.u) / 2));
      let first = true, lx = 0, ly = 0;
      const pt = (px: number, py: number) => {
        if (first) g.moveTo(px, py);
        else {
          if (px !== lx && py !== ly) g.lineTo(lx, py);
          g.lineTo(px, py);
        }
        first = false;
        lx = px;
        ly = py;
      };
      const corner = (on: boolean, cx: number, cy: number, ox: number, oy: number, a0: number) => {
        if (!on) {
          pt(cx, cy);
          return;
        }
        const ccx = cx + ox * k, ccy = cy + oy * k;
        for (let i = 0; i <= k; i++) {
          const a = a0 + (i / k) * (Math.PI / 2);
          pt(Math.round(ccx + Math.cos(a) * k), Math.round(ccy + Math.sin(a) * k));
        }
      };
      corner(tl, x, y, 1, 1, Math.PI);
      corner(tr, x + s, y, -1, 1, Math.PI * 1.5);
      corner(br, x + s, y + s, -1, -1, 0);
      corner(bl, x, y + s, 1, -1, Math.PI * 0.5);
    } else {
      const rr = r * this.u;
      const a = tl ? rr : 0, b = tr ? rr : 0, c = br ? rr : 0, d = bl ? rr : 0;
      g.moveTo(x + a, y);
      g.lineTo(x + s - b, y);
      if (b) g.arcTo(x + s, y, x + s, y + b, b);
      g.lineTo(x + s, y + s - c);
      if (c) g.arcTo(x + s, y + s, x + s - c, y + s, c);
      g.lineTo(x + d, y + s);
      if (d) g.arcTo(x, y + s, x, y + s - d, d);
      g.lineTo(x, y + a);
      if (a) g.arcTo(x, y, x + a, y, a);
    }
    g.closePath();
    g.clip();
  }
}

const p = new P();

/**
 * Paint one tile into a chunk canvas.
 * @param same  neighbour bits that belong to the same auto-tiling group
 * @param solid neighbour bits that are raised/solid (caps, AO, shoreline)
 */
export function paintTile(
  g: CanvasRenderingContext2D, x: number, y: number, s: number, t: TileLook,
  same: number, solid: number, hash: number, view: View, pixel: boolean,
): void {
  p.g = g;
  p.x = x;
  p.y = y;
  p.u = s / 16;
  p.pixel = pixel;
  p.h = hash >>> 0;
  g.save();
  try {
    if (view === 'side') paintSide(t, same, solid);
    else paintTop(t, same, solid);
    if (t.deco) paintDeco(t, same, solid, view);
  } finally {
    g.restore();
  }
}

// ───────────────────────────── side view ─────────────────────────────

function paintSide(t: TileLook, same: number, solid: number): void {
  if (t.coll === 2) {
    paintPlatform(t, same);
    return;
  }
  const exU = !(same & U), exR = !(same & R), exD = !(same & D), exL = !(same & L);
  const round = t.style !== 'water' && t.style !== 'lava' && t.coll === 1;
  p.clipTile(round && exU && exL, round && exU && exR, round && exD && exR, round && exD && exL, 3.5);
  const pal = t.pal;
  switch (t.style) {
    case 'grass':
    case 'dirt':
      body(t.style === 'grass' ? t.pal2 : pal, 'dirt');
      break;
    case 'sand':
      body(pal, 'sand');
      break;
    case 'stone':
      stones(pal, 2);
      break;
    case 'brick':
      bricks(pal);
      break;
    case 'metal':
      metal(pal);
      break;
    case 'ice':
      ice(pal);
      break;
    case 'wood':
      planks(pal, false);
      break;
    case 'water':
      p.vgrad(0, 0, 16, 16, pal.base, mix(pal.base, t.pal2.base, 0.35));
      if (exU && !(solid & U)) p.rect(0, 0, 16, 2.2, pal.light);
      for (let i = 0; i < 2; i++) if (p.rnd(i) < 0.45) p.circle(3 + p.rnd(i + 5) * 10, 5 + p.rnd(i + 9) * 9, 0.7 + p.rnd(i + 3) * 0.6, withAlpha(pal.shine, 0.55));
      return;
    case 'lava':
      lava(t, exU);
      return;
    default:
      flat(pal, exU, exD);
  }
  // auto-tile edges
  const capped = t.style === 'grass' || t.style === 'ice';
  if (exU && !capped) p.rect(0, 0, 16, 1.4, pal.light);
  if (exL) p.rect(0, 0, 1, 16, withAlpha(pal.light, 0.5));
  if (exR) p.rect(15, 0, 1, 16, withAlpha(pal.outline, 0.35));
  if (exD) p.rect(0, 14.6, 16, 1.4, withAlpha(pal.outline, 0.55));
  if (t.style === 'grass' && exU) grassCap(t.pal, exL, exR);
  if (t.style === 'ice' && exU) snowCap();
  // outline exposed sides
  const o = pal.outline;
  if (exU) p.rect(0, 0, 16, 0.7, o);
  if (exD) p.rect(0, 15.3, 16, 0.7, o);
  if (exL) p.rect(0, 0, 0.7, 16, o);
  if (exR) p.rect(15.3, 0, 0.7, 16, o);
}

function body(pal: Pal, kind: 'dirt' | 'sand'): void {
  p.rect(0, 0, 16, 16, pal.base);
  if (kind === 'dirt') {
    for (let i = 0; i < 3; i++) {
      const w = 2 + p.rnd(i) * 2, h = 1.4 + p.rnd(i + 10) * 1;
      const px = 1 + p.rnd(i + 20) * (14 - w), py = 2 + p.rnd(i + 30) * (13 - h);
      p.rrect(px, py, w, h, 0.8, pal.dark);
      p.rect(px + 0.5, py, w - 1, 0.5, pal.light);
    }
    for (let i = 0; i < 4; i++) p.rect(Math.floor(p.rnd(i + 40) * 15), Math.floor(p.rnd(i + 50) * 15), 1, 1, i & 1 ? pal.light : pal.dark);
  } else {
    for (let i = 0; i < 2; i++) {
      const yy = 3 + i * 7 + p.rnd(i) * 3;
      p.line(1 + p.rnd(i + 3) * 3, yy, 8 + p.rnd(i + 6) * 6, yy - 0.6, 0.7, pal.light);
    }
    for (let i = 0; i < 4; i++) p.rect(Math.floor(p.rnd(i + 40) * 15), Math.floor(p.rnd(i + 50) * 15), 1, 1, pal.dark);
  }
}

function grassCap(pal: Pal, exL: boolean, exR: boolean): void {
  // body of the cap with a hanging, irregular lower edge
  p.rect(0, 0, 16, 4.2, pal.base);
  for (let i = 0; i < 4; i++) {
    const len = 1 + p.rnd(i + 70) * 2.6;
    p.rrect(i * 4 + 0.4, 3, 3.2, len + 1.2, 1.4, pal.base);
    p.rect(i * 4 + 1.2, 3.6 + len * 0.6, 1.4, 0.8, pal.dark);
  }
  p.rect(0, 0, 16, 1.3, pal.shine);
  p.rect(0, 1.3, 16, 0.6, pal.light);
  // blades
  for (let i = 0; i < 3; i++) p.rect(1.5 + p.rnd(i + 80) * 12, 2.2, 0.8, 1.2, pal.light);
  if (exL) p.rrect(0, 0, 2.2, 6.5, 1, pal.base);
  if (exR) p.rrect(13.8, 0, 2.2, 6.5, 1, pal.base);
  p.rect(0, 0, 16, 0.7, pal.outline);
}

function snowCap(): void {
  p.rect(0, 0, 16, 3, '#ffffff');
  for (let i = 0; i < 3; i++) p.rrect(1 + i * 5 + p.rnd(i) * 2, 2, 3.2, 1.8 + p.rnd(i + 3), 1.2, '#ffffff');
  p.rect(0, 3.4, 16, 0.5, 'rgba(140,190,230,0.45)');
}

function flat(pal: Pal, exU: boolean, exD: boolean): void {
  p.vgrad(0, 0, 16, 16, exU ? pal.light : pal.base, exD ? pal.dark : pal.base);
  p.rrect(2, 2, 12, 12, 2.5, withAlpha(pal.light, 0.18));
}

function stones(pal: Pal, rowsN: number): void {
  p.rect(0, 0, 16, 16, pal.dark);
  const rh = 16 / rowsN;
  for (let r = 0; r < rowsN; r++) {
    const split = 4 + p.rnd(r) * 8;
    const ys = r * rh;
    const parts = [0, split, 16];
    for (let k = 0; k < 2; k++) {
      const x0 = parts[k]!, x1 = parts[k + 1]!;
      const shade = p.rnd(r * 3 + k + 11);
      const c = shade < 0.33 ? mix(pal.base, pal.dark, 0.25) : shade > 0.75 ? mix(pal.base, pal.light, 0.35) : pal.base;
      p.rrect(x0 + 0.5, ys + 0.5, x1 - x0 - 1, rh - 1, 1.6, c);
      p.rect(x0 + 1.2, ys + 0.7, x1 - x0 - 2.4, 0.8, pal.light);
      p.rect(x0 + 1.2, ys + rh - 1.6, x1 - x0 - 2.4, 0.7, withAlpha(pal.outline, 0.35));
      if (p.rnd(r * 5 + k + 31) < 0.25) p.line(x0 + 2, ys + 2.5, x0 + 4, ys + rh - 2.5, 0.45, withAlpha(pal.outline, 0.6));
    }
  }
}

function bricks(pal: Pal): void {
  p.rect(0, 0, 16, 16, pal.dark);
  for (let r = 0; r < 4; r++) {
    const off = r & 1 ? 4 : 0;
    for (let k = -1; k < 2; k++) {
      const x0 = k * 8 + off, x1 = x0 + 8;
      const a = Math.max(0, x0), b = Math.min(16, x1);
      if (b - a < 0.5) continue;
      const v = p.rnd(r * 4 + k + 2);
      const c = v < 0.3 ? mix(pal.base, pal.dark, 0.22) : v > 0.8 ? mix(pal.base, pal.light, 0.3) : pal.base;
      const ia = x0 < a ? a : a + 0.45, ib = x1 > b ? b : b - 0.45;
      p.rect(ia, r * 4 + 0.45, ib - ia, 3.1, c);
      p.rect(ia, r * 4 + 0.45, ib - ia, 0.6, pal.light);
    }
  }
}

function metal(pal: Pal): void {
  p.rect(0, 0, 16, 16, pal.base);
  if (!p.pixel) {
    const g = p.g;
    g.save();
    g.globalAlpha = 0.22;
    g.fillStyle = pal.shine;
    g.beginPath();
    g.moveTo(p.X(3), p.Y(16));
    g.lineTo(p.X(9), p.Y(16));
    g.lineTo(p.X(16), p.Y(9));
    g.lineTo(p.X(16), p.Y(3));
    g.closePath();
    g.fill();
    g.restore();
  } else p.line(5, 15, 15, 5, 2, withAlpha(pal.shine, 0.3));
  p.rect(0, 0, 16, 1, pal.light);
  p.rect(0, 0, 1, 16, pal.light);
  p.rect(0, 15, 16, 1, pal.dark);
  p.rect(15, 0, 1, 16, pal.dark);
  for (const [cx, cy] of [[3, 3], [13, 3], [3, 13], [13, 13]] as const) {
    p.circle(cx, cy, 1, pal.dark);
    p.circle(cx - 0.3, cy - 0.3, 0.45, pal.shine);
  }
}

function ice(pal: Pal): void {
  p.vgrad(0, 0, 16, 16, pal.light, pal.base);
  p.line(2, 14, 9, 3, 1.4, 'rgba(255,255,255,0.45)');
  p.line(6, 15, 13, 5, 0.7, 'rgba(255,255,255,0.35)');
  if (p.rnd(1) < 0.35) {
    p.line(10, 9, 12.5, 11, 0.45, withAlpha(pal.outline, 0.5));
    p.line(12.5, 11, 12, 13.5, 0.45, withAlpha(pal.outline, 0.5));
  }
}

function planks(pal: Pal, vertical: boolean): void {
  p.rect(0, 0, 16, 16, pal.dark);
  const n = 3, w = 16 / n;
  for (let i = 0; i < n; i++) {
    const v = p.rnd(i + 3);
    const c = v < 0.3 ? mix(pal.base, pal.dark, 0.2) : v > 0.75 ? mix(pal.base, pal.light, 0.25) : pal.base;
    if (vertical) {
      p.rect(i * w + 0.4, 0, w - 0.8, 16, c);
      p.line(i * w + w * 0.5, 2 + p.rnd(i) * 3, i * w + w * 0.5, 9 + p.rnd(i + 1) * 5, 0.4, withAlpha(pal.dark, 0.7));
    } else {
      p.rect(0, i * w + 0.4, 16, w - 0.8, c);
      p.rect(0, i * w + 0.4, 16, 0.6, pal.light);
      p.line(2 + p.rnd(i) * 3, i * w + w * 0.55, 9 + p.rnd(i + 1) * 5, i * w + w * 0.55, 0.4, withAlpha(pal.dark, 0.7));
      p.circle(1.6, i * w + w / 2, 0.5, pal.outline);
      p.circle(14.4, i * w + w / 2, 0.5, pal.outline);
    }
  }
}

function lava(t: TileLook, exU: boolean): void {
  const pal = t.pal, crust = t.pal2;
  p.vgrad(0, 0, 16, 16, exU ? pal.shine : pal.light, pal.base);
  for (let i = 0; i < 3; i++) {
    const w = 3 + p.rnd(i) * 4, h = 2 + p.rnd(i + 4) * 2;
    const cx = 1 + p.rnd(i + 8) * (14 - w), cy = (exU ? 4 : 1) + p.rnd(i + 12) * (11 - h);
    p.rrect(cx - 0.6, cy - 0.6, w + 1.2, h + 1.2, 1.8, withAlpha('#ffd166', 0.8));
    p.rrect(cx, cy, w, h, 1.4, crust.base);
    p.rect(cx + 0.8, cy + 0.4, w - 1.6, 0.6, crust.light);
  }
  if (exU) p.rect(0, 0, 16, 1.6, '#fff3b0');
}

function paintPlatform(t: TileLook, same: number): void {
  const pal = t.pal;
  const exL = !(same & L), exR = !(same & R);
  const x0 = exL ? 0.5 : 0, x1 = exR ? 15.5 : 16;
  // soft shadow under the board
  p.rect(x0 + 1, 6.5, x1 - x0 - 2, 1.4, 'rgba(0,0,0,0.18)');
  if (t.style === 'metal' || t.style === 'stone' || t.style === 'brick') {
    p.rrect(x0, 0, x1 - x0, 6.2, exL || exR ? 1.5 : 0, pal.base);
    p.rect(x0, 0, x1 - x0, 1, pal.light);
    p.rect(x0, 5.2, x1 - x0, 1, pal.dark);
    p.circle(4, 3.1, 0.6, pal.dark);
    p.circle(12, 3.1, 0.6, pal.dark);
  } else {
    p.rrect(x0, 0, x1 - x0, 6.2, exL || exR ? 2 : 0, pal.outline);
    p.rrect(x0 + 0.6, 0.6, x1 - x0 - 1.2, 5, exL || exR ? 1.6 : 0, pal.base);
    p.rect(x0 + 0.6, 0.6, x1 - x0 - 1.2, 1, pal.shine);
    p.rect(x0 + 0.6, 4.4, x1 - x0 - 1.2, 1.2, pal.dark);
    p.line(x0 + 2 + p.rnd(1) * 3, 3, x0 + 8 + p.rnd(2) * 4, 3, 0.45, withAlpha(pal.dark, 0.8));
    if (!exL) p.rect(0, 0.6, 0.5, 5, pal.dark);
    if (exL) p.circle(x0 + 2, 3, 0.55, pal.outline);
    if (exR) p.circle(x1 - 2, 3, 0.55, pal.outline);
  }
  // brackets under the free ends
  if (exL) p.rect(2.5, 6.2, 1.2, 2.4, pal.dark);
  if (exR) p.rect(12.3, 6.2, 1.2, 2.4, pal.dark);
}

// ───────────────────────────── top view ─────────────────────────────

function paintTop(t: TileLook, same: number, solid: number): void {
  const pal = t.pal;
  if (raised(t)) {
    const face = !(solid & D);
    const top = face ? 9 : 16;
    // top face: dark, low-contrast "roof" so wall masses read as solid
    const roof = mix(pal.dark, pal.outline, 0.7);
    switch (t.style) {
      case 'grass': {
        const leaf = ramp(mix(pal.base, pal.dark, 0.35));
        p.rect(0, 0, 16, top, leaf.base);
        for (let i = 0; i < 5; i++) p.circle(2 + p.rnd(i) * 12, 2 + p.rnd(i + 7) * Math.max(1, top - 4), 1.6 + p.rnd(i + 3), i & 1 ? leaf.light : leaf.dark);
        p.circle(3 + p.rnd(20) * 9, 2.5 + p.rnd(21) * 2, 0.9, leaf.shine);
        break;
      }
      case 'ice':
        p.vgrad(0, 0, 16, top, '#ffffff', pal.light);
        break;
      case 'metal':
        p.rect(0, 0, 16, top, mix(pal.dark, pal.base, 0.4));
        p.rect(1, 1, 14, top - 2, mix(pal.dark, pal.outline, 0.3));
        p.circle(2.5, 2.5, 0.7, pal.light);
        p.circle(13.5, 2.5, 0.7, pal.light);
        break;
      default:
        p.rect(0, 0, 16, top, roof);
        if (p.rnd(40) < 0.5) p.rect(2 + p.rnd(41) * 11, 2 + p.rnd(42) * Math.max(1, top - 5), 1.6, 0.8, withAlpha(pal.base, 0.22));
        if (p.rnd(43) < 0.3) p.rect(2 + p.rnd(44) * 11, 2 + p.rnd(45) * Math.max(1, top - 5), 0.8, 0.8, withAlpha(pal.light, 0.18));
    }
    if (face) {
      // front face: the wall's material, lit from above
      p.g.save();
      p.g.beginPath();
      p.g.rect(p.X(0), p.Y(top), p.X(16) - p.X(0), p.Y(16) - p.Y(top));
      p.g.clip();
      if (t.style === 'brick') bricks(pal);
      else if (t.style === 'stone' || t.style === 'dirt' || t.style === 'sand') stones(pal, 3);
      else if (t.style === 'grass') {
        p.rect(0, top, 16, 16 - top, pal.dark);
        for (let i = 0; i < 4; i++) p.circle(2 + i * 4 + p.rnd(i + 30), top + 2 + p.rnd(i + 34) * 3, 2, pal.base);
      } else if (t.style === 'wood') planks(pal, true);
      else if (t.style === 'metal') {
        p.vgrad(0, top, 16, 16 - top, pal.light, pal.dark);
        p.circle(3, top + 3.5, 0.7, pal.outline);
        p.circle(13, top + 3.5, 0.7, pal.outline);
      } else p.vgrad(0, top, 16, 16 - top, pal.base, pal.dark);
      p.g.restore();
      p.rect(0, top, 16, 0.9, pal.light);
      p.rect(0, 15.2, 16, 0.8, withAlpha(pal.outline, 0.9));
    }
    // rim: light inner edge + dark outline where the wall meets floor
    const o = withAlpha(pal.outline, 0.9), lit = withAlpha(pal.light, 0.45);
    if (!(solid & U)) {
      p.rect(0, 0, 16, 0.8, o);
      p.rect(0, 0.8, 16, 0.7, lit);
    }
    if (!(solid & L)) {
      p.rect(0, 0, 0.8, top, o);
      p.rect(0.8, 0, 0.7, top, lit);
    }
    if (!(solid & R)) p.rect(15.2, 0, 0.8, top, o);
    return;
  }
  // ground / floor
  switch (t.style) {
    case 'stone':
    case 'brick':
      flagstones(pal);
      break;
    case 'grass': {
      p.rect(0, 0, 16, 16, pal.base);
      for (let i = 0; i < 6; i++) {
        const gx = 1 + p.rnd(i) * 13, gy = 2 + p.rnd(i + 6) * 12;
        p.rect(gx, gy, 0.7, 1.6, i % 3 ? pal.dark : pal.light);
        p.rect(gx + 1.1, gy + 0.4, 0.7, 1.2, i % 3 ? pal.dark : pal.light);
      }
      break;
    }
    case 'water':
      p.rect(0, 0, 16, 16, pal.base);
      for (let i = 0; i < 2; i++) {
        const wx = 1 + p.rnd(i) * 9, wy = 3 + p.rnd(i + 4) * 10;
        p.line(wx, wy, wx + 3 + p.rnd(i + 8) * 2, wy, 0.6, withAlpha(pal.light, 0.8));
      }
      break;
    case 'lava':
      lava(t, false);
      break;
    case 'sand':
      body(pal, 'sand');
      break;
    case 'dirt':
      body(pal, 'dirt');
      break;
    case 'ice':
      ice(pal);
      break;
    case 'wood':
      planks(pal, false);
      break;
    case 'metal':
      metal(pal);
      break;
    default:
      p.rect(0, 0, 16, 16, pal.base);
      p.rect(0.5, 0.5, 15, 15, withAlpha(pal.light, 0.12));
  }
  // shorelines / edges toward other ground
  if (t.style === 'water') {
    const foam = 'rgba(255,255,255,0.55)';
    if (!(same & U) && !(solid & U)) p.rect(0, 0, 16, 1.4, foam);
    if (!(same & D) && !(solid & D)) p.rect(0, 14.6, 16, 1.4, foam);
    if (!(same & L) && !(solid & L)) p.rect(0, 0, 1.4, 16, foam);
    if (!(same & R) && !(solid & R)) p.rect(14.6, 0, 1.4, 16, foam);
  } else {
    const e = withAlpha(pal.dark, 0.45);
    if (!(same & U) && !(solid & U)) p.rect(0, 0, 16, 0.6, e);
    if (!(same & L) && !(solid & L)) p.rect(0, 0, 0.6, 16, e);
  }
  // ambient occlusion from walls
  const sh = 'rgba(0,0,0,0.42)', clear = 'rgba(0,0,0,0)';
  if (solid & U) p.vgrad(0, 0, 16, 5, sh, clear);
  if (solid & L) p.hgrad(0, 0, 3.2, 16, sh, clear);
  if (solid & R) p.hgrad(12.8, 0, 3.2, 16, clear, sh);
  if (solid & D) p.vgrad(0, 14.4, 16, 1.6, clear, 'rgba(0,0,0,0.25)');
  if (!(solid & (U | L)) && solid & UL) p.circle(0, 0, 3.2, 'rgba(0,0,0,0.22)');
  if (!(solid & (U | R)) && solid & UR) p.circle(16, 0, 3.2, 'rgba(0,0,0,0.22)');
}

function flagstones(pal: Pal): void {
  p.rect(0, 0, 16, 16, pal.dark);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const v = p.rnd(r * 2 + c);
      const col = v < 0.3 ? mix(pal.base, pal.dark, 0.3) : v > 0.8 ? mix(pal.base, pal.light, 0.25) : pal.base;
      p.rrect(c * 8 + 0.5, r * 8 + 0.5, 7, 7, 1.2, col);
      p.rect(c * 8 + 1, r * 8 + 0.8, 6, 0.6, withAlpha(pal.light, 0.6));
    }
  }
  if (p.rnd(9) < 0.3) p.line(3, 4, 6, 6, 0.4, withAlpha(pal.outline, 0.6));
}

// ───────────────────────────── decorations ─────────────────────────────

function paintDeco(t: TileLook, _same: number, solid: number, view: View): void {
  switch (t.deco) {
    case 'tree': {
      const ox = (p.rnd(60) - 0.5) * 2, oy = (p.rnd(61) - 0.5) * 2;
      p.ellipse(8.8 + ox, 12.6 + oy, 6, 2.4, 'rgba(0,0,0,0.25)');
      p.rect(7.2 + ox, 9 + oy, 1.8, 4, '#6b4226');
      const leaf = ramp(mix(t.color, '#1f6b35', 0.5));
      p.circle(8 + ox, 7 + oy, 6.2, leaf.outline);
      p.circle(8 + ox, 7 + oy, 5.5, leaf.base);
      p.circle(6.6 + ox, 5.4 + oy, 3, leaf.light);
      p.circle(5.8 + ox, 4.6 + oy, 1.2, leaf.shine);
      break;
    }
    case 'flowers': {
      const cols = ['#ffffff', '#ffd23f', '#ff7eb6', '#b388ff'];
      for (let i = 0; i < 3; i++) {
        if (p.rnd(i + 90) < 0.5) continue;
        const fx = 2 + p.rnd(i + 91) * 12, fy = 2 + p.rnd(i + 92) * 12;
        p.circle(fx, fy, 1, cols[Math.floor(p.rnd(i + 93) * cols.length)]!);
        p.circle(fx, fy, 0.4, '#ffb000');
      }
      break;
    }
    case 'stairs': {
      p.rrect(1.5, 1.5, 13, 13, 1.2, '#1a1424');
      for (let i = 0; i < 4; i++) p.rect(2.5, 2.5 + i * 3, 11, 2.2, mix('#c7b9a6', '#2a2233', i / 4));
      p.rect(1.5, 1.5, 13, 0.8, 'rgba(255,255,255,0.35)');
      break;
    }
    case 'door': {
      const horiz = (solid & L) !== 0 && (solid & R) !== 0;
      const wood = ramp('#9c6233');
      if (horiz || view === 'side') {
        p.rect(0, 5, 16, 6, wood.outline);
        p.rect(0.6, 5.6, 14.8, 4.8, wood.base);
        for (let i = 1; i < 4; i++) p.rect(i * 4, 5.6, 0.5, 4.8, wood.dark);
        p.rect(0.6, 5.6, 14.8, 0.7, wood.light);
        p.circle(12, 8, 0.7, '#ffd23f');
      } else {
        p.rect(5, 0, 6, 16, wood.outline);
        p.rect(5.6, 0.6, 4.8, 14.8, wood.base);
        for (let i = 1; i < 4; i++) p.rect(5.6, i * 4, 4.8, 0.5, wood.dark);
        p.rect(5.6, 0.6, 0.7, 14.8, wood.light);
        p.circle(8, 12, 0.7, '#ffd23f');
      }
      break;
    }
    case 'rune': {
      const g = p.g;
      g.save();
      g.strokeStyle = 'rgba(120,220,255,0.55)';
      g.lineWidth = Math.max(1, 0.7 * p.u);
      g.beginPath();
      g.arc(p.X(8), p.Y(8), 5 * p.u, 0, Math.PI * 2);
      g.moveTo(p.X(8), p.Y(4.5));
      g.lineTo(p.X(11), p.Y(10));
      g.lineTo(p.X(5), p.Y(10));
      g.closePath();
      g.stroke();
      g.restore();
      break;
    }
    default:
  }
}

/**
 * Per-frame animated overlay for water/lava (drawn in world space on visible cells only; uses
 * globalAlpha instead of per-tile color strings so it allocates nothing).
 * `exposedTop` = side-view surface tile. Caller saves/restores ctx state.
 */
export function paintAnimated(
  ctx: CanvasRenderingContext2D, t: TileLook, x: number, y: number, ts: number, col: number, row: number,
  time: number, exposedTop: boolean, view: View, baseAlpha: number,
): void {
  const ph = (((col * 928371 + row * 12377) % 1000) + 1000) % 1000 / 1000;
  if (t.style === 'water') {
    if (view === 'side') {
      if (!exposedTop) return;
      const k = (Math.PI * 2) / ts;
      ctx.globalAlpha = baseAlpha * 0.5;
      ctx.fillStyle = '#ffffff';
      const a = ts * 0.035;
      for (let i = 0; i < 4; i++) {
        const x0 = x + (i / 4) * ts;
        const yy = y + ts * 0.02 + Math.sin(x0 * k * 0.7 + time * 3) * a + a;
        ctx.fillRect(x0, yy, ts / 4 + 0.5, ts * 0.05);
      }
    } else {
      const s = (((time * 0.35 + ph) % 1) + 1) % 1;
      const alpha = Math.sin(s * Math.PI) * 0.45;
      if (alpha <= 0.02) return;
      ctx.globalAlpha = baseAlpha * alpha;
      ctx.fillStyle = '#ffffff';
      const wx = x + ts * (0.15 + 0.5 * ph) + s * ts * 0.25, wy = y + ts * (0.25 + 0.5 * ((ph * 7) % 1));
      ctx.fillRect(wx, wy, ts * 0.24, ts * 0.045);
    }
    return;
  }
  if (t.style === 'lava') {
    ctx.globalAlpha = baseAlpha * (0.12 + 0.1 * Math.sin(time * 2.2 + ph * 6.28));
    ctx.fillStyle = '#ffdc78';
    ctx.fillRect(x, y, ts, ts);
    if (exposedTop || view === 'top') {
      const s = (((time * 0.5 + ph) % 1) + 1) % 1;
      const r = ts * 0.07 * Math.sin(s * Math.PI);
      if (r > 0.5) {
        ctx.globalAlpha = baseAlpha * 0.85;
        ctx.fillStyle = '#fff0b4';
        ctx.beginPath();
        ctx.arc(x + ts * (0.2 + 0.6 * ph), y + (view === 'side' ? ts * 0.12 : ts * (0.3 + 0.4 * ((ph * 3) % 1))), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
