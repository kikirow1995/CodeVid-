/**
 * Specs of every CV.sprites.make kind: grid size, frames, animations and a builder that paints
 * one frame into a PixelGrid. All art faces right (or up for top-down vehicles: they point
 * right, i.e. rotation 0).
 */
import type { SpriteKind } from '../../api';
import type { Rand } from '../util/rng';
import { humanoid } from './humanoid';
import { PixelGrid, T_BASE, T_DARK, T_LIGHT, T_OUT, T_SHINE } from './pixel';

export interface BuildCtx {
  g: PixelGrid;
  /** Frame index. */
  f: number;
  /** Ramp of the main color / accent color. */
  main: number;
  acc: number;
  /** Fresh per frame, same seed every frame (stable random shapes). */
  rnd: Rand;
  ramp(css: string): number;
  flat(css: string): number;
}

export interface KindSpec {
  w: number;
  h: number;
  frames: number;
  animations: Record<string, number[]>;
  fps: Record<string, number>;
  color: string;
  accent: string;
  outline?: boolean;
  draw(c: BuildCtx): void;
}

const CHAR_ANIMS = { idle: [0, 1], run: [2, 3, 4, 5], walk: [2, 3, 4, 5], jump: [6], fall: [7], hurt: [8] };
const CHAR_FPS = { idle: 2.5, run: 11, walk: 8, jump: 1, fall: 1, hurt: 1 };
const loop = (n: number) => Array.from({ length: n }, (_, i) => i);

function character(kind: 'hero' | 'knight' | 'wizard' | 'robot' | 'skeleton' | 'zombie', color: string, accent: string): KindSpec {
  return { w: 16, h: 20, frames: 9, animations: CHAR_ANIMS, fps: CHAR_FPS, color, accent, draw: (c) => humanoid(c, kind) };
}

export const KINDS: Record<SpriteKind, KindSpec> = {
  hero: character('hero', '#2f80ed', '#7a4a2a'),
  knight: character('knight', '#3a5fcd', '#e63946'),
  wizard: character('wizard', '#6a4cc2', '#ffd23f'),
  robot: character('robot', '#aab4c6', '#38e1ff'),
  skeleton: character('skeleton', '#ece6d6', '#ff5d73'),
  zombie: character('zombie', '#6d597a', '#8cbf6a'),

  slime: {
    w: 16, h: 14, frames: 6, animations: { idle: [0, 1, 2, 1], move: [3, 4, 5, 4], jump: [5], fall: [3] }, fps: { idle: 5, move: 9 },
    color: '#5ad16a', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      const sq = [0, 1, 2, -1, -2, 1][c.f]!;
      const w = 6 + sq * 0.5, h = 5 - sq * 0.5;
      g.p = 1;
      g.ellipse(8, 13 - h, w, h, c.main);
      g.rect(8 - w + 0.5, 12, w * 2 - 1, 1, c.main);
      g.bevel(1);
      const ey = Math.round(12 - h * 1.1);
      const eye = c.flat('#1d1b2e');
      g.rect(9, ey, 1, 2, eye);
      g.rect(12, ey, 1, 2, eye);
      g.px(9, ey, c.acc, T_SHINE);
      g.px(12, ey, c.acc, T_SHINE);
      g.rect(10, ey + 2, 2, 1, c.main, T_DARK);
    },
  },
  bat: {
    w: 18, h: 12, frames: 4, animations: { fly: [0, 1, 2, 1], idle: [0, 1, 2, 1] }, fps: { fly: 12, idle: 8 },
    color: '#5b3f8c', accent: '#ffd23f',
    draw(c) {
      const g = c.g;
      const wing = [-3, 0, 3, 0][c.f]!;
      g.p = 2;
      g.poly([8, 6, 1, 4 + wing, 2, 7 + wing * 0.5, 4, 6 + wing * 0.3, 6, 8], c.main, T_DARK);
      g.poly([10, 6, 17, 4 + wing, 16, 7 + wing * 0.5, 14, 6 + wing * 0.3, 12, 8], c.main, T_DARK);
      g.p = 1;
      g.ellipse(9, 6.5, 3, 3, c.main);
      g.px(7, 3, c.main);
      g.px(11, 3, c.main);
      g.bevel(1);
      g.px(8, 6, c.acc, T_SHINE);
      g.px(10, 6, c.acc, T_SHINE);
      g.px(9, 8, c.flat('#ffffff'));
    },
  },
  ghost: {
    w: 14, h: 16, frames: 4, animations: { float: [0, 1, 2, 3], idle: [0, 1, 2, 3] }, fps: { float: 6, idle: 6 },
    color: '#e8f0ff', accent: '#2b2d42',
    draw(c) {
      const g = c.g;
      const by = [0, -1, -1, 0][c.f]!;
      g.p = 1;
      g.ellipse(7, 6 + by, 5.5, 5.5, c.main);
      g.rect(2, 6 + by, 11, 6, c.main);
      for (let i = 0; i < 4; i++) {
        const x = 2 + i * 3 + ((c.f % 2) ? 1 : 0);
        g.rect(x, 12 + by, 2, 1 + ((i + c.f) % 2), c.main);
      }
      g.bevel(1);
      const eye = c.flat('#2b2d42');
      g.rect(7, 5 + by, 1, 2, eye);
      g.rect(10, 5 + by, 1, 2, eye);
      g.rect(8, 8 + by, 2, 1 + (c.f % 2), eye);
      g.px(9, 7 + by, c.ramp('#ff9eb5'), T_BASE);
    },
  },
  bird: {
    w: 16, h: 12, frames: 4, animations: { fly: [0, 1, 2, 1], idle: [0, 1, 2, 1] }, fps: { fly: 12, idle: 8 },
    color: '#ffd23f', accent: '#ff8c42',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.ellipse(7, 6.5, 5, 4, c.main);
      g.rect(1, 5, 2, 2, c.main);
      g.bevel(1);
      g.p = 2;
      g.rect(1, 6, 2, 1, c.main, T_DARK);
      g.poly([12, 5, 15, 6, 12, 7.5], c.acc);
      g.p = 3;
      const wy = [-2, 0, 2, 0][c.f]!;
      g.ellipse(5.5, 7 + wy * 0.6, 3, 1.6 + Math.abs(wy) * 0.3, c.main, T_LIGHT);
      g.px(10, 5, c.flat('#1d1b2e'));
      g.px(10, 4, c.flat('#ffffff'));
      g.px(9, 8, c.ramp('#ff8fa3'), T_BASE);
    },
  },
  fish: {
    w: 16, h: 12, frames: 4, animations: { swim: [0, 1, 2, 1], idle: [0, 1, 2, 1] }, fps: { swim: 8, idle: 5 },
    color: '#ff8c42', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      const t = [-1, 0, 1, 0][c.f]!;
      g.p = 2;
      g.poly([4, 6, 0, 2 + t, 1, 6, 0, 10 + t], c.main, T_DARK);
      g.p = 1;
      g.ellipse(8.5, 6, 6, 4, c.main);
      g.bevel(1);
      g.rect(7, 3, 1, 6, c.acc, T_BASE);
      g.p = 3;
      g.poly([7, 2, 10, 1, 11, 3], c.main, T_DARK);
      g.px(12, 5, c.flat('#1d1b2e'));
      g.px(12, 4, c.flat('#ffffff'));
      g.px(14, 7, c.main, T_DARK);
    },
  },
  cat: {
    w: 18, h: 14, frames: 6, animations: { idle: [0, 1], run: [2, 3, 4, 5], walk: [2, 3, 4, 5] }, fps: { idle: 2, run: 11, walk: 8 },
    color: '#f4a261', accent: '#c46a2b',
    draw(c) {
      const g = c.g;
      const run = c.f >= 2;
      const ph = c.f - 2;
      const bob = run && ph % 2 === 1 ? -1 : 0;
      // tail curling up behind
      g.p = 4;
      const tw = c.f === 1 ? 1 : 0;
      g.rect(2, 8 + bob, 2, 1, c.main);
      g.rect(1, 4 + tw + bob, 1, 4 - tw, c.main);
      g.px(2, 3 + tw + bob, c.main);
      // legs
      g.p = 3;
      const legs = run ? [[4 + (ph % 2 ? 1 : -1), 0], [6, ph % 2], [11 + (ph % 2 ? -1 : 1), 0], [13, (ph + 1) % 2]] : [[4, 0], [6, 0], [11, 0], [13, 0]];
      for (const [lx, lift] of legs) g.rect(lx!, 11 - lift!, 1, 2, c.main, T_DARK);
      // body
      g.p = 1;
      g.ellipse(8.5, 9 + bob, 6, 2.6, c.main);
      g.bevel(1);
      g.px(6, 7 + bob, c.acc, T_BASE);
      g.px(8, 7 + bob, c.acc, T_BASE);
      g.px(10, 7 + bob, c.acc, T_BASE);
      // head with pointy ears
      g.p = 2;
      g.ellipse(14.5, 6.5 + bob, 3, 2.6, c.main);
      g.poly([12, 5 + bob, 12.5, 1.5 + bob, 14.5, 4 + bob], c.main);
      g.poly([15, 4 + bob, 16.8, 1.5 + bob, 17.2, 5 + bob], c.main);
      g.bevel(2);
      g.px(13, 3 + bob, c.ramp('#ff9eb5'), T_BASE);
      g.px(16, 6 + bob, c.flat('#1d1b2e'));
      g.px(14, 6 + bob, c.flat('#1d1b2e'));
      g.px(15, 7 + bob, c.ramp('#ff8fa3'), T_BASE);
    },
  },
  dog: {
    w: 18, h: 14, frames: 6, animations: { idle: [0, 1], run: [2, 3, 4, 5], walk: [2, 3, 4, 5] }, fps: { idle: 3, run: 11, walk: 8 },
    color: '#c68642', accent: '#5b3a29',
    draw(c) {
      const g = c.g;
      const run = c.f >= 2;
      const ph = c.f - 2;
      const bob = run && ph % 2 === 1 ? -1 : 0;
      g.p = 4;
      const wag = c.f % 2;
      g.rect(1, 5 - wag + bob, 1, 3, c.main, T_DARK);
      g.px(2, 7 + bob, c.main, T_DARK);
      g.p = 3;
      const legs = run ? [[4 + (ph % 2 ? 1 : -1), 0], [6, ph % 2], [11 + (ph % 2 ? -1 : 1), 0], [13, (ph + 1) % 2]] : [[4, 0], [6, 0], [11, 0], [13, 0]];
      for (const [lx, lift] of legs) g.rect(lx!, 11 - lift!, 2, 2, c.main, T_DARK);
      g.p = 1;
      g.ellipse(8.5, 8.5 + bob, 6, 3, c.main);
      g.bevel(1);
      g.rect(6, 8 + bob, 4, 2, c.acc, T_BASE);
      g.p = 2;
      g.ellipse(14, 5.5 + bob, 3, 3, c.main);
      g.rect(15, 6 + bob, 3, 2, c.main);
      g.bevel(2);
      g.rect(12, 4 + bob, 2, 3, c.acc, T_DARK);
      g.px(12, 7 + bob, c.acc, T_DARK);
      g.px(15, 4 + bob, c.flat('#1d1b2e'));
      g.px(17, 6 + bob, c.flat('#1d1b2e'));
      if (run) g.px(16, 8 + bob, c.ramp('#ff6b81'), T_BASE);
    },
  },

  coin: {
    w: 12, h: 12, frames: 6, animations: { spin: loop(6), idle: loop(6) }, fps: { spin: 10, idle: 10 },
    color: '#ffd23f', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      const wv = [5, 4, 2.2, 0.8, 2.2, 4][c.f]!;
      g.p = 1;
      g.ellipse(6, 6, wv, 5, c.main);
      g.bevel(1, false);
      if (wv > 3) {
        g.ellipse(6, 6, wv - 2, 3, c.main, T_DARK);
        g.rect(6 - Math.round((wv - 2) * 0.4), 4, 1, 4, c.main, T_LIGHT);
        g.px(4, 3, c.main, T_SHINE);
      } else if (wv > 1) g.rect(6, 3, 1, 6, c.main, T_LIGHT);
    },
  },
  gem: {
    w: 12, h: 12, frames: 4, animations: { shine: [0, 1, 2, 3], idle: [0, 1, 2, 3] }, fps: { shine: 6, idle: 6 },
    color: '#4ee6c8', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.poly([3, 2, 9, 2, 11.5, 5, 6, 11.5, 0.5, 5], c.main);
      g.rect(1, 5, 10, 1, c.main, T_LIGHT);
      g.poly([3, 2, 6, 2, 4.5, 5], c.main, T_SHINE);
      g.poly([6, 6, 9, 6, 6, 10.5], c.main, T_DARK);
      const sp = [[3, 3], [5, 7], [8, 4], [9, 6]][c.f]!;
      g.px(sp[0]!, sp[1]!, c.acc, T_SHINE);
    },
  },
  heart: {
    w: 12, h: 11, frames: 4, animations: { beat: [0, 1, 0, 2], idle: [0, 1, 0, 2] }, fps: { beat: 6, idle: 4 },
    color: '#ff4d6d', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      const s = [0, 0.6, -0.3, 0][c.f]!;
      g.p = 1;
      g.circle(3.6, 4, 2.6 + s * 0.5, c.main);
      g.circle(8.4, 4, 2.6 + s * 0.5, c.main);
      g.poly([0.6 - s, 4.6, 11.4 + s, 4.6, 6, 10.4 + s * 0.5], c.main);
      g.bevel(1);
      g.px(3, 3, c.acc, T_SHINE);
    },
  },
  key: {
    w: 14, h: 8, frames: 2, animations: { idle: [0, 1], shine: [0, 1] }, fps: { idle: 3, shine: 3 },
    color: '#ffd23f', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.circle(3.5, 4, 3, c.main);
      g.rect(6, 3, 7, 2, c.main);
      g.rect(10, 5, 1, 2, c.main);
      g.rect(12, 5, 1, 2, c.main);
      g.bevel(1);
      g.rect(3, 3, 1, 2, c.main, T_OUT);
      if (c.f === 1) g.px(8, 3, c.acc, T_SHINE);
    },
  },
  chest: {
    w: 16, h: 14, frames: 3, animations: { idle: [0], open: [0, 1, 2] }, fps: { idle: 1, open: 6 },
    color: '#a0673a', accent: '#ffd23f',
    draw(c) {
      const g = c.g;
      const lid = [0, 2, 4][c.f]!;
      g.p = 1;
      g.rect(1, 7, 14, 6, c.main);
      g.bevel(1);
      g.rect(1, 9, 14, 1, c.main, T_DARK);
      if (c.f > 0) {
        g.p = 4;
        g.rect(2, 6, 12, 2, c.acc, T_SHINE);
        g.px(5, 5, c.acc, T_SHINE);
        g.px(10, 4, c.flat('#ffffff'));
      }
      g.p = 2;
      g.rrect(1, 3 - lid, 14, 4, c.main);
      g.bevel(2);
      g.p = 3;
      g.rect(1, 6 - lid, 14, 1, c.acc, T_DARK);
      g.rect(3, 3 - lid, 1, 10 + lid, c.acc);
      g.rect(12, 3 - lid, 1, 10 + lid, c.acc);
      g.rect(7, 6 - lid, 2, 3, c.acc, T_LIGHT);
      g.px(7, 7, c.flat('#2b2d42'));
    },
  },
  potion: {
    w: 12, h: 14, frames: 4, animations: { idle: [0, 1, 2, 3], bubble: [0, 1, 2, 3] }, fps: { idle: 5, bubble: 5 },
    color: '#ff4d9d', accent: '#cfe9ff',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.circle(6, 9, 4.5, c.acc, T_LIGHT);
      g.rect(4, 2, 4, 4, c.acc, T_LIGHT);
      g.p = 2;
      g.ellipse(6, 9.7, 3.6, 3.3, c.main);
      g.rect(2.5, 8, 7, 1, c.main, T_LIGHT);
      g.bevel(2, false);
      g.p = 3;
      g.rect(4, 1, 4, 2, c.ramp('#8b5a2b'));
      g.px(3, 7, c.acc, T_SHINE);
      g.px(3, 8, c.acc, T_SHINE);
      const by = 11 - ((c.f * 2) % 6);
      g.px(7, by, c.main, T_SHINE);
      if (c.f % 2) g.px(5, by + 2, c.main, T_SHINE);
    },
  },
  sword: {
    w: 14, h: 14, frames: 4, animations: { idle: [0, 1, 2, 3], shine: [0, 1, 2, 3] }, fps: { idle: 6, shine: 6 },
    color: '#d9e2ec', accent: '#8b5a2b',
    draw(c) {
      const g = c.g;
      g.p = 1;
      for (let i = 0; i < 9; i++) {
        g.px(4 + i, 9 - i, c.main, T_LIGHT);
        g.px(5 + i, 9 - i, c.main, T_BASE);
        g.px(5 + i, 10 - i, c.main, T_DARK);
      }
      g.px(13, 0, c.main, T_LIGHT);
      g.p = 2;
      g.line(2, 8, 6, 12, c.ramp('#ffd23f'));
      g.line(1, 13, 3, 11, c.acc);
      g.line(2, 13, 4, 11, c.acc, T_DARK);
      const s = c.f * 2;
      g.px(5 + s, 8 - s, c.flat('#ffffff'));
    },
  },
  star: {
    w: 14, h: 14, frames: 4, animations: { twinkle: [0, 1, 2, 1], idle: [0, 1, 2, 1], spin: [0, 1, 2, 1] }, fps: { twinkle: 6, idle: 5, spin: 6 },
    color: '#ffd23f', accent: '#ffffff',
    draw(c) {
      const g = c.g;
      const s = [0, 0.4, 0.8, 0.4][c.f]!;
      const pts: number[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 2.6 + s * 0.3 : 6 + s;
        pts.push(7 + Math.cos(a) * r, 7.4 + Math.sin(a) * r);
      }
      g.p = 1;
      g.poly(pts, c.main);
      g.bevel(1);
      g.px(6, 6, c.flat('#1d1b2e'));
      g.px(8, 6, c.flat('#1d1b2e'));
      if (c.f === 2) g.px(3, 3, c.acc, T_SHINE);
    },
  },
  mushroom: {
    w: 14, h: 14, frames: 2, animations: { idle: [0, 1] }, fps: { idle: 2 },
    color: '#e63946', accent: '#fff4e6',
    draw(c) {
      const g = c.g;
      const b = c.f;
      g.p = 2;
      g.rrect(4, 7, 6, 6, c.acc);
      g.bevel(2, false);
      g.px(6, 9, c.flat('#1d1b2e'));
      g.px(8, 9, c.flat('#1d1b2e'));
      g.px(7, 11, c.ramp('#ff8fa3'), T_BASE);
      g.p = 1;
      g.ellipse(7, 5 - b * 0.5, 6.5, 4, c.main);
      g.rect(0.5, 5 - b, 13, 2, c.main);
      g.bevel(1);
      g.circle(4, 3.5 - b, 1.1, c.acc, T_LIGHT);
      g.circle(9.5, 3 - b, 1.3, c.acc, T_LIGHT);
      g.px(12, 5 - b, c.acc, T_LIGHT);
      g.px(2, 5 - b, c.acc, T_LIGHT);
    },
  },

  tree: {
    w: 20, h: 26, frames: 2, animations: { idle: [0, 1], wave: [0, 1] }, fps: { idle: 1.5, wave: 1.5 },
    color: '#3f9b4a', accent: '#7a4a2a',
    draw(c) {
      const g = c.g;
      const sway = c.f;
      g.p = 2;
      g.rect(8, 15, 4, 10, c.acc);
      g.rect(7, 24, 6, 1, c.acc);
      g.bevel(2, false);
      g.p = 1;
      g.circle(10 + sway * 0.5, 9, 7.5, c.main);
      g.circle(5 + sway * 0.5, 12.5, 4.5, c.main);
      g.circle(15 + sway * 0.5, 12.5, 4.5, c.main);
      g.circle(10 + sway * 0.5, 14, 4, c.main);
      g.bevel(1);
      for (let i = 0; i < 5; i++) g.px(5 + c.rnd.int(0, 10) + sway, 5 + c.rnd.int(0, 8), c.main, i % 2 ? T_LIGHT : T_DARK);
    },
  },
  rock: {
    w: 16, h: 12, frames: 1, animations: { idle: [0] }, fps: { idle: 1 },
    color: '#8d8f9c', accent: '#6c6f7d',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.ellipse(8, 7.5, 7, 4.5, c.main);
      g.ellipse(6, 6, 4, 4, c.main);
      g.rect(1, 9, 14, 2, c.main);
      g.bevel(1);
      g.line(8, 4, 10, 7, c.main, T_DARK);
      g.px(4, 5, c.main, T_SHINE);
      g.px(12, 9, c.acc, T_DARK);
    },
  },
  bush: {
    w: 16, h: 11, frames: 2, animations: { idle: [0, 1] }, fps: { idle: 1.5 },
    color: '#4caf50', accent: '#ff4d6d',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.circle(5, 6.5, 4, c.main);
      g.circle(10.5, 6, 4.5, c.main);
      g.circle(8, 4.5 + c.f * 0.3, 3.5, c.main);
      g.rect(1, 8, 14, 2, c.main);
      g.bevel(1);
      g.px(5, 6, c.acc, T_LIGHT);
      g.px(11, 7, c.acc, T_LIGHT);
      g.px(8, 4, c.acc, T_LIGHT);
    },
  },
  flower: {
    w: 10, h: 14, frames: 2, animations: { idle: [0, 1] }, fps: { idle: 1.5 },
    color: '#ff7eb6', accent: '#ffd23f',
    draw(c) {
      const g = c.g;
      const s = c.f;
      g.p = 2;
      g.line(5, 13, 5 + s, 6, c.ramp('#4caf50'));
      g.px(4, 10, c.ramp('#4caf50'), T_LIGHT);
      g.px(3, 9, c.ramp('#4caf50'), T_LIGHT);
      g.p = 1;
      const cx = 5 + s, cy = 4;
      g.circle(cx - 2, cy, 1.6, c.main);
      g.circle(cx + 2, cy, 1.6, c.main);
      g.circle(cx, cy - 2, 1.6, c.main);
      g.circle(cx, cy + 2, 1.6, c.main);
      g.bevel(1, false);
      g.px(cx, cy, c.acc, T_LIGHT);
      g.px(cx - 1, cy, c.acc, T_BASE);
    },
  },
  door: {
    w: 14, h: 22, frames: 2, animations: { idle: [0], open: [0, 1] }, fps: { idle: 1, open: 4 },
    color: '#9c6233', accent: '#ffd23f',
    draw(c) {
      const g = c.g;
      const frame = c.ramp('#6b7280');
      g.p = 3;
      g.rect(1, 2, 12, 19, frame);
      g.ellipse(7, 4, 6, 3, frame);
      g.bevel(3, false);
      if (c.f === 1) {
        g.p = 4;
        g.rect(3, 4, 8, 17, c.flat('#14101e'));
        g.p = 1;
        g.rect(3, 4, 2, 17, c.main);
        g.bevel(1, false);
        return;
      }
      g.p = 1;
      g.rect(3, 4, 8, 17, c.main);
      g.ellipse(7, 5, 4, 2, c.main);
      g.bevel(1);
      g.rect(7, 4, 1, 17, c.main, T_DARK);
      g.px(9, 13, c.acc, T_SHINE);
      g.px(9, 14, c.acc, T_LIGHT);
    },
  },
  crate: {
    w: 14, h: 14, frames: 1, animations: { idle: [0] }, fps: { idle: 1 },
    color: '#c98b4f', accent: '#8b5a2b',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.rect(1, 1, 12, 12, c.main);
      g.bevel(1);
      g.p = 2;
      g.rect(1, 1, 12, 2, c.acc);
      g.rect(1, 11, 12, 2, c.acc);
      g.rect(1, 1, 2, 12, c.acc);
      g.rect(11, 1, 2, 12, c.acc);
      g.line(3, 10, 10, 3, c.acc);
      g.line(3, 11, 11, 3, c.acc, T_DARK);
      g.px(2, 2, c.flat('#2b2d42'));
      g.px(11, 2, c.flat('#2b2d42'));
      g.px(2, 11, c.flat('#2b2d42'));
      g.px(11, 11, c.flat('#2b2d42'));
    },
  },
  spike: {
    w: 16, h: 9, frames: 1, animations: { idle: [0] }, fps: { idle: 1 },
    color: '#c3cad8', accent: '#6c7489',
    draw(c) {
      const g = c.g;
      g.p = 1;
      for (let i = 0; i < 3; i++) {
        const x = 1 + i * 5;
        g.poly([x, 8, x + 4.5, 8, x + 2.25, 0.5], c.main);
        g.line(x + 2, 1, x + 1, 7, c.main, T_LIGHT);
        g.line(x + 3, 3, x + 3.5, 7, c.main, T_DARK);
      }
      g.rect(0, 8, 16, 1, c.acc);
    },
  },
  flag: {
    w: 16, h: 24, frames: 4, animations: { wave: [0, 1, 2, 3], idle: [0, 1, 2, 3] }, fps: { wave: 6, idle: 6 },
    color: '#ff4d6d', accent: '#e0e6ee',
    draw(c) {
      const g = c.g;
      g.p = 2;
      g.rect(2, 2, 2, 21, c.acc);
      g.bevel(2, false);
      g.circle(3, 2, 1.5, c.ramp('#ffd23f'));
      g.p = 1;
      const pts: number[] = [];
      for (let i = 0; i <= 5; i++) pts.push(4 + i * 2.2, 3.5 + Math.sin(c.f * 1.57 + i * 0.9) * 1.1);
      for (let i = 5; i >= 0; i--) pts.push(4 + i * 2.2, 11 + Math.sin(c.f * 1.57 + i * 0.9) * 1.1);
      g.poly(pts, c.main);
      g.bevel(1);
      g.rect(1, 22, 4, 1, c.acc, T_DARK);
    },
  },
  cloud: {
    w: 24, h: 12, frames: 1, animations: { idle: [0] }, fps: { idle: 1 },
    color: '#ffffff', accent: '#c9d6ea',
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.circle(7, 7, 4.5, c.main);
      g.circle(12.5, 5, 5, c.main);
      g.circle(18, 7, 4.2, c.main);
      g.rect(3, 7, 18, 4, c.main);
      g.p = 2;
      g.rect(4, 10, 16, 1, c.acc);
      g.px(9, 3, c.main);
    },
  },

  ship: {
    w: 16, h: 14, frames: 3, animations: { idle: [0], thrust: [1, 2] }, fps: { idle: 1, thrust: 14 },
    color: '#e0e6ee', accent: '#4cc9f0',
    draw(c) {
      const g = c.g;
      if (c.f > 0) {
        g.p = 5;
        const len = c.f === 1 ? 3 : 4;
        g.poly([3, 5.5, 3, 8.5, 3 - len, 7], c.ramp('#ff9f1c'), T_LIGHT);
        g.px(2, 7, c.ramp('#fff3b0'), T_SHINE);
      }
      g.p = 2;
      g.poly([4, 1, 9, 5, 9, 9, 4, 13, 6, 7], c.ramp('#ff4d6d'));
      g.bevel(2, false);
      g.p = 1;
      g.poly([3, 5, 10, 5, 15, 7, 10, 9, 3, 9], c.main);
      g.bevel(1);
      g.p = 3;
      g.rect(8, 6, 3, 2, c.acc, T_LIGHT);
      g.px(9, 6, c.acc, T_SHINE);
    },
  },
  ufo: {
    w: 18, h: 12, frames: 4, animations: { idle: [0, 1, 2, 3], fly: [0, 1, 2, 3] }, fps: { idle: 6, fly: 8 },
    color: '#9aa5b8', accent: '#7bd389',
    draw(c) {
      const g = c.g;
      g.p = 2;
      g.ellipse(9, 4.5, 4, 3.5, c.acc, T_LIGHT);
      g.px(8, 3, c.acc, T_SHINE);
      g.p = 1;
      g.ellipse(9, 7.5, 8.5, 2.8, c.main);
      g.bevel(1);
      const lights = c.ramp('#ffd23f');
      for (let i = 0; i < 4; i++) g.px(3 + i * 4, 8, lights, (i + c.f) % 4 === 0 ? T_SHINE : T_DARK);
      g.p = 3;
      g.rect(6, 10, 6, 1, c.main, T_DARK);
    },
  },
  asteroid: {
    w: 16, h: 16, frames: 1, animations: { idle: [0] }, fps: { idle: 1 },
    color: '#9a8f86', accent: '#6f655d',
    draw(c) {
      const g = c.g;
      const pts: number[] = [];
      const n = 9;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = 5.6 + c.rnd.float(-1.2, 1.4);
        pts.push(8 + Math.cos(a) * r, 8 + Math.sin(a) * r);
      }
      g.p = 1;
      g.poly(pts, c.main);
      g.bevel(1);
      for (let i = 0; i < 3; i++) {
        const cx = 8 + c.rnd.float(-3, 3), cy = 8 + c.rnd.float(-3, 3);
        g.circle(cx, cy, c.rnd.float(0.8, 1.5), c.acc, T_DARK);
        g.px(Math.round(cx - 0.6), Math.round(cy - 0.6), c.acc, T_OUT);
      }
    },
  },
  bullet: {
    w: 8, h: 6, frames: 2, animations: { idle: [0, 1], fly: [0, 1] }, fps: { idle: 14, fly: 14 },
    color: '#ffe66d', accent: '#ffffff', outline: false,
    draw(c) {
      const g = c.g;
      g.p = 1;
      g.rrect(1, 1, 6, 4, c.main, T_LIGHT);
      g.rect(3, 2, 4, 2, c.acc, T_SHINE);
      if (c.f) g.px(0, 2, c.main, T_DARK);
      else g.px(0, 3, c.main, T_DARK);
    },
  },
  missile: {
    w: 16, h: 8, frames: 2, animations: { idle: [0, 1], fly: [0, 1] }, fps: { idle: 14, fly: 14 },
    color: '#e0e6ee', accent: '#ff4d6d',
    draw(c) {
      const g = c.g;
      g.p = 4;
      g.poly([4, 3, 4, 5, c.f ? 0 : 1, 4], c.ramp('#ff9f1c'), T_LIGHT);
      g.p = 2;
      g.poly([4, 0.5, 7, 3, 4, 3], c.acc);
      g.poly([4, 7.5, 7, 5, 4, 5], c.acc);
      g.p = 1;
      g.rect(4, 3, 8, 2, c.main);
      g.bevel(1, false);
      g.poly([12, 2.5, 15.5, 4, 12, 5.5], c.acc);
    },
  },
  car: {
    w: 22, h: 14, frames: 2, animations: { idle: [0], drive: [0, 1] }, fps: { idle: 1, drive: 10 },
    color: '#ff4d6d', accent: '#cfe9ff',
    draw(c) {
      const g = c.g;
      const tire = c.ramp('#2b2d42');
      g.p = 3;
      for (const [x, y] of [[4, 1], [15, 1], [4, 11], [15, 11]] as const) g.rect(x, y, 4, 2, tire, c.f && x === 4 ? T_LIGHT : T_BASE);
      g.p = 1;
      g.rrect(1, 2, 20, 10, c.main);
      g.bevel(1);
      g.p = 2;
      g.rrect(11, 3, 4, 8, c.acc);
      g.rect(6, 4, 4, 6, c.main, T_DARK);
      g.rect(5, 3, 1, 8, c.acc, T_DARK);
      g.px(20, 3, c.ramp('#fff3b0'), T_SHINE);
      g.px(20, 10, c.ramp('#fff3b0'), T_SHINE);
      g.px(1, 3, c.ramp('#ff3b3b'), T_LIGHT);
      g.px(1, 10, c.ramp('#ff3b3b'), T_LIGHT);
    },
  },
};
