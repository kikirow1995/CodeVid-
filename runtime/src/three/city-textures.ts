/**
 * Procedural city textures (canvas, seeded, cached): facades with lit-window emissive maps,
 * asphalt with lane markings, concrete, a soft light-pool sprite and neon sign panels.
 * One facade tile = FACADE_COLS window columns × FACADE_ROWS floors.
 */
import { CanvasTexture, LinearFilter, type Texture } from 'three';
import { cached, canvasTexture, makeCanvas } from './textures';
import { hash01 } from './util';

export const FACADE_COLS = 8;
export const FACADE_ROWS = 8;
/** World size of one window column / floor. */
export const COL_W = 3;
export const FLOOR_H = 3.4;

export type FacadeStyle = 'glass' | 'office' | 'brick';
export const FACADE_STYLES: readonly FacadeStyle[] = ['glass', 'office', 'brick'];

interface FacadeDef {
  wall: [number, number, number];
  glass: [number, number, number];
  frame: [number, number, number];
  /** Window size as a fraction of the cell. */
  win: [number, number];
  lit: number;
}

const FACADES: Record<FacadeStyle, FacadeDef> = {
  glass: { wall: [38, 52, 66], glass: [70, 102, 132], frame: [24, 32, 40], win: [0.92, 0.8], lit: 0.4 },
  office: { wall: [178, 172, 162], glass: [44, 58, 72], frame: [140, 134, 124], win: [0.6, 0.52], lit: 0.36 },
  brick: { wall: [132, 72, 56], glass: [36, 42, 50], frame: [214, 206, 192], win: [0.42, 0.56], lit: 0.46 },
};

export interface FacadeMaps {
  map: Texture;
  emissive: Texture;
  /** G = roughness, B = metalness (glass is glossy, walls matte). */
  orm: Texture;
}

const rgb = (c: [number, number, number], k = 1): string =>
  `rgb(${Math.min(255, Math.round(c[0] * k))},${Math.min(255, Math.round(c[1] * k))},${Math.min(255, Math.round(c[2] * k))})`;

/** Lit-window colours: warm tungsten, cool LED/TV, a few coloured. */
const LIT = [
  [255, 214, 150], [255, 196, 120], [255, 226, 178], [210, 228, 255], [176, 206, 255], [255, 170, 110], [190, 255, 230],
];

export function facadeMaps(style: FacadeStyle, size: number): FacadeMaps {
  return {
    map: cached(`city:facade:${style}:${size}:map`, () => drawFacade(style, size, 'map')),
    emissive: cached(`city:facade:${style}:${size}:emi`, () => drawFacade(style, size, 'emissive')),
    orm: cached(`city:facade:${style}:${size}:orm`, () => drawFacade(style, size, 'orm')),
  };
}

function drawFacade(style: FacadeStyle, size: number, layer: 'map' | 'emissive' | 'orm'): CanvasTexture {
  const d = FACADES[style];
  const { canvas, ctx } = makeCanvas(size, size);
  const cw = size / FACADE_COLS;
  const ch = size / FACADE_ROWS;
  const seed = style === 'glass' ? 11 : style === 'office' ? 23 : 37;
  const h = (i: number, j: number, k: number): number => hash01(seed * 7919 + i * 131 + j * 977 + k * 15731);

  if (layer === 'map') {
    ctx.fillStyle = rgb(d.wall);
    ctx.fillRect(0, 0, size, size);
    // Wall texture: brick courses, concrete floor bands or glass spandrels.
    if (style === 'brick') {
      ctx.fillStyle = 'rgba(0,0,0,0.10)';
      for (let y = 0; y < size; y += Math.max(2, Math.round(size / 128))) ctx.fillRect(0, y, size, 1);
    }
    for (let j = 0; j < FACADE_ROWS; j++) {
      ctx.fillStyle = style === 'glass' ? 'rgba(10,16,24,0.55)' : 'rgba(0,0,0,0.13)';
      ctx.fillRect(0, j * ch, size, Math.max(1, ch * (style === 'glass' ? 0.12 : 0.06)));
      for (let i = 0; i < FACADE_COLS; i++) {
        const k = 0.9 + 0.2 * h(i, j, 1);
        ctx.fillStyle = `rgba(${d.wall[0] * k | 0},${d.wall[1] * k | 0},${d.wall[2] * k | 0},0.35)`;
        ctx.fillRect(i * cw, j * ch, cw, ch);
      }
    }
  } else {
    ctx.fillStyle = layer === 'emissive' ? '#000' : 'rgb(0,217,0)';
    ctx.fillRect(0, 0, size, size);
  }

  const ww = cw * d.win[0];
  const wh = ch * d.win[1];
  for (let j = 0; j < FACADE_ROWS; j++) {
    for (let i = 0; i < FACADE_COLS; i++) {
      const x = i * cw + (cw - ww) / 2;
      const y = j * ch + (ch - wh) * 0.55;
      if (layer === 'map') {
        ctx.fillStyle = rgb(d.frame);
        ctx.fillRect(x - 1.5, y - 1.5, ww + 3, wh + 3);
        const g = ctx.createLinearGradient(0, y, 0, y + wh);
        const k = 0.8 + 0.4 * h(i, j, 2);
        g.addColorStop(0, rgb(d.glass, 0.75 * k));
        g.addColorStop(1, rgb(d.glass, 1.25 * k));
        ctx.fillStyle = g;
        ctx.fillRect(x, y, ww, wh);
        // Blinds in some windows.
        if (h(i, j, 3) < 0.3) {
          ctx.fillStyle = 'rgba(220,214,200,0.55)';
          ctx.fillRect(x, y, ww, wh * (0.2 + 0.5 * h(i, j, 4)));
        }
        if (style === 'glass') {
          ctx.fillStyle = rgb(d.frame);
          ctx.fillRect(x + ww / 2 - 0.75, y, 1.5, wh);
        }
      } else if (layer === 'emissive') {
        if (h(i, j, 5) < d.lit) {
          const c = LIT[Math.floor(h(i, j, 6) * LIT.length) % LIT.length];
          const k = 0.45 + 0.55 * h(i, j, 7);
          const g = ctx.createLinearGradient(0, y, 0, y + wh);
          g.addColorStop(0, rgb(c as [number, number, number], k * 0.7));
          g.addColorStop(1, rgb(c as [number, number, number], k));
          ctx.fillStyle = g;
          ctx.fillRect(x, y, ww, wh);
          if (h(i, j, 3) < 0.3) {
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(x, y, ww, wh * (0.2 + 0.5 * h(i, j, 4)));
          }
        }
      } else {
        ctx.fillStyle = 'rgb(0,30,150)';
        ctx.fillRect(x, y, ww, wh);
      }
    }
  }
  const tex = canvasTexture(canvas, layer !== 'orm');
  return tex;
}

/** Asphalt tile covering one street pitch: street centre lines on the tile edges. */
export function asphaltTexture(size: number, streetFrac: number): Texture {
  return cached(`city:asphalt:${size}:${streetFrac.toFixed(3)}`, () => {
    const { canvas, ctx } = makeCanvas(size, size);
    ctx.fillStyle = '#2a2c30';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 6; i++) {
      const x = hash01(i * 3 + 1) * size;
      const y = hash01(i * 3 + 2) * size;
      const v = 30 + hash01(i * 3 + 3) * 40;
      ctx.fillStyle = `rgba(${v | 0},${v | 0},${(v + 4) | 0},0.5)`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    const half = (streetFrac * size) / 2;
    // Sidewalk area (hidden under the block slabs, visible at the city edge).
    ctx.fillStyle = '#7d7c78';
    ctx.fillRect(half, half, size - 2 * half, size - 2 * half);
    const line = Math.max(1, size / 256);
    // Dashed centre lines along both street axes.
    ctx.fillStyle = '#d8c46a';
    const dash = size / 18;
    for (let p = half + dash; p < size - half - dash; p += dash * 2) {
      ctx.fillRect(p, -line, dash, line * 2);
      ctx.fillRect(p, size - line, dash, line * 2);
      ctx.fillRect(-line, p, line * 2, dash);
      ctx.fillRect(size - line, p, line * 2, dash);
    }
    // Zebra crossings beside each intersection (tile corners).
    ctx.fillStyle = 'rgba(230,230,225,0.85)';
    const stripe = Math.max(2, size / 90);
    const cross = size * 0.045;
    for (const cx of [0, size]) {
      for (const cy of [0, size]) {
        const sx = cx === 0 ? half + 2 : size - half - 2 - cross;
        const sy = cy === 0 ? half + 2 : size - half - 2 - cross;
        for (let k = -half; k < half; k += stripe * 2) {
          ctx.fillRect(sx, cy + k, cross, stripe);
          ctx.fillRect(cx + k, sy, stripe, cross);
        }
      }
    }
    return canvasTexture(canvas, true);
  });
}

export function concreteTexture(size: number): Texture {
  return cached(`city:concrete:${size}`, () => {
    const { canvas, ctx } = makeCanvas(size, size);
    ctx.fillStyle = '#b4b2ad';
    ctx.fillRect(0, 0, size, size);
    const n = 4;
    const cell = size / n;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const v = 168 + hash01(i * 17 + j * 131 + 5) * 26;
        ctx.fillStyle = `rgb(${v | 0},${(v - 2) | 0},${(v - 6) | 0})`;
        ctx.fillRect(i * cell + 1, j * cell + 1, cell - 2, cell - 2);
      }
    }
    return canvasTexture(canvas, true);
  });
}

/** Radial glow sprite (light pools under street lamps). */
export function glowTexture(): Texture {
  return cached('city:glow', () => {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = canvasTexture(canvas, true, false);
    tex.minFilter = LinearFilter;
    tex.generateMipmaps = false;
    return tex;
  });
}

export const SIGN_WORDS = ['HOTEL', 'BAR', 'RAMEN', 'OPEN', 'CAFE', 'CLUB', 'SUSHI', '24H', 'TAXI', 'JAZZ', 'ARCADE', 'NOODLE', 'KARAOKE', 'NEON', 'PIZZA', 'DINER'];

/** A neon sign panel: dark backing, glowing tube border and lettering (white = full glow). */
export function signTexture(word: string, color: string, vertical: boolean): Texture {
  return cached(`city:sign:${word}:${color}:${vertical ? 'v' : 'h'}`, () => {
    const w = vertical ? 96 : 384;
    const h = vertical ? Math.max(192, word.length * 78 + 40) : 112;
    const { canvas, ctx } = makeCanvas(w, h);
    ctx.fillStyle = 'rgba(8,6,14,0.92)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${vertical ? 62 : 70}px sans-serif`;
    const draw = (fill: boolean): void => {
      if (vertical) {
        const step = (h - 40) / word.length;
        for (let i = 0; i < word.length; i++) {
          if (fill) ctx.fillText(word[i], w / 2, 20 + step * (i + 0.5));
          else ctx.strokeText(word[i], w / 2, 20 + step * (i + 0.5));
        }
      } else if (fill) ctx.fillText(word, w / 2, h / 2 + 3, w - 30);
      else ctx.strokeText(word, w / 2, h / 2 + 3, w - 30);
    };
    // Coloured tube with a soft halo, then a pale core line like real neon.
    ctx.fillStyle = color;
    ctx.shadowBlur = 18;
    draw(true);
    draw(true);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    draw(false);
    const tex = canvasTexture(canvas, true, false);
    return tex;
  });
}
