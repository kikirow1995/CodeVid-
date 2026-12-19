/**
 * CV.sprites.make(kind, opts): procedural pixel-art sprite sheets. Frames are laid out
 * horizontally; the result plugs into game entities ({ sprite }) and CV.sprite(...). Sheets are
 * cached by (kind, colors, pixel size, seed), so calling make() in setup() on every restart is free.
 */
import type { Color, SpriteKind, SpritesApi } from '../../api';
import type { ModuleCtx } from '../context';
import { parseColor } from '../util/color';
import { Rand, hashSeed } from '../util/rng';
import { describe, isObj, num } from '../util/guard';
import { KINDS, type BuildCtx } from './kinds';
import { PixelGrid } from './pixel';
import type { SheetMeta, SheetRegistry } from './sheet';

export interface MadeSheet {
  canvas: HTMLCanvasElement;
  frameWidth: number;
  frameHeight: number;
  animations: Record<string, number[]>;
  /** Extras: frame count, per-animation fps and the opaque box of the art. */
  frames: number;
  fps: Record<string, number>;
  box: { x: number; y: number; w: number; h: number };
}

const ALIASES: Record<string, SpriteKind> = {
  player: 'hero', man: 'hero', girl: 'hero', boy: 'hero', person: 'hero', warrior: 'knight', mage: 'wizard', witch: 'wizard',
  enemy: 'slime', monster: 'slime', blob: 'slime', undead: 'zombie', skull: 'skeleton', spaceship: 'ship', rocket: 'ship',
  alien: 'ufo', meteor: 'asteroid', laser: 'bullet', projectile: 'bullet', vehicle: 'car', kitty: 'cat', puppy: 'dog',
  diamond: 'gem', crystal: 'gem', life: 'heart', box: 'crate', spikes: 'spike', goal: 'flag', plant: 'flower', stone: 'rock',
};

export class SpriteFactory {
  private readonly cache = new Map<string, MadeSheet>();
  private cachedPx = 0;
  readonly api: SpritesApi;

  constructor(private readonly mod: ModuleCtx, private readonly sheets: SheetRegistry) {
    this.api = { make: (kind, opts) => this.make(kind, opts) };
  }

  make(kindIn: SpriteKind, optsIn?: { color?: Color; accent?: Color; size?: number; seed?: number; pixel?: number }): MadeSheet {
    const warn = this.mod.warn;
    let kind = kindIn as string;
    if (typeof kind !== 'string' || !(kind in KINDS)) {
      const alias = typeof kind === 'string' ? ALIASES[kind.toLowerCase()] ?? (kind.toLowerCase() in KINDS ? (kind.toLowerCase() as SpriteKind) : undefined) : undefined;
      warn('sprite-kind:' + String(kind), `CV.sprites.make('${String(kind)}'): unknown kind — using '${alias ?? 'hero'}'. Kinds: ${Object.keys(KINDS).join(', ')}`);
      kind = alias ?? 'hero';
    }
    const spec = KINDS[kind as SpriteKind];
    const o = isObj(optsIn) ? optsIn : {};
    if (optsIn !== undefined && !isObj(optsIn)) warn('sprite-opts', `CV.sprites.make(kind, opts): opts must be an object (got ${describe(optsIn)})`);
    const color = typeof o.color === 'string' && parseColor(o.color) ? o.color : spec.color;
    if (o.color !== undefined && color !== o.color) warn('sprite-color:' + String(o.color), `CV.sprites.make: color ${describe(o.color)} is not a CSS color`);
    const accent = typeof o.accent === 'string' && parseColor(o.accent) ? o.accent : spec.accent;
    const base = Math.max(spec.w, spec.h);
    const size = num(o.size, 64, 4, 1024);
    const pixel = Math.max(1, Math.min(32, Math.round(o.pixel !== undefined ? num(o.pixel, 4, 1, 32) : Math.max(1, Math.round(size / base)))));
    const seed = o.seed === undefined ? 1 : hashSeed(o.seed);
    const key = `${kind}|${color}|${accent}|${pixel}|${seed}`;
    const hit = this.cache.get(key);
    if (hit) return this.copy(hit);
    const sheet = this.build(kind as SpriteKind, color, accent, pixel, seed);
    // Bound the cache by count and by canvas pixels (phones have little canvas memory). Cleared
    // sheets stay valid for whoever holds them; only re-requests rebuild.
    const area = sheet.canvas.width * sheet.canvas.height;
    if (this.cache.size >= 200 || this.cachedPx + area > 24e6) {
      this.cache.clear();
      this.cachedPx = 0;
    }
    this.cache.set(key, sheet);
    this.cachedPx += area;
    return this.copy(sheet);
  }

  private copy(s: MadeSheet): MadeSheet {
    const animations: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(s.animations)) animations[k] = v.slice();
    return { canvas: s.canvas, frameWidth: s.frameWidth, frameHeight: s.frameHeight, animations, frames: s.frames, fps: { ...s.fps }, box: { ...s.box } };
  }

  private build(kind: SpriteKind, color: string, accent: string, pixel: number, seed: number): MadeSheet {
    const spec = KINDS[kind];
    const W = spec.w, H = spec.h;
    const fw = W * pixel, fh = H * pixel;
    const canvas = document.createElement('canvas');
    canvas.width = fw * spec.frames;
    canvas.height = fh;
    const out = canvas.getContext('2d');
    const scratch = document.createElement('canvas');
    scratch.width = W;
    scratch.height = H;
    const sg = scratch.getContext('2d');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (out && sg) {
      out.imageSmoothingEnabled = false;
      const img = sg.createImageData(W, H);
      for (let f = 0; f < spec.frames; f++) {
        const g = new PixelGrid(W, H);
        const ramps = new Map<string, number>();
        const flats = new Map<string, number>();
        const ctx: BuildCtx = {
          g, f,
          main: g.addRamp(color),
          acc: g.addRamp(accent),
          rnd: new Rand(seed * 31 + kind.length),
          ramp: (css) => {
            let r = ramps.get(css);
            if (r === undefined) ramps.set(css, (r = g.addRamp(css)));
            return r;
          },
          flat: (css) => {
            let r = flats.get(css);
            if (r === undefined) flats.set(css, (r = g.addFlat(css)));
            return r;
          },
        };
        try {
          spec.draw(ctx);
        } catch (err) {
          this.mod.report(err, `CV.sprites.make('${kind}')`);
        }
        if (spec.outline !== false) g.outline();
        const b = g.bounds();
        if (b) {
          x0 = Math.min(x0, b.x0);
          y0 = Math.min(y0, b.y0);
          x1 = Math.max(x1, b.x1);
          y1 = Math.max(y1, b.y1);
        }
        g.write(img);
        sg.putImageData(img, 0, 0);
        out.drawImage(scratch, 0, 0, W, H, f * fw, 0, fw, fh);
      }
    }
    if (x0 === Infinity) {
      x0 = 0;
      y0 = 0;
      x1 = W - 1;
      y1 = H - 1;
    }
    const box = { x: x0 * pixel, y: y0 * pixel, w: (x1 - x0 + 1) * pixel, h: (y1 - y0 + 1) * pixel };
    const animations: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(spec.animations)) animations[k] = v.slice();
    const meta: SheetMeta = { kind, frameWidth: fw, frameHeight: fh, frames: spec.frames, animations, fps: { ...spec.fps }, box, pixelated: true };
    this.sheets.set(canvas, meta);
    return { canvas, frameWidth: fw, frameHeight: fh, animations, frames: spec.frames, fps: { ...spec.fps }, box };
  }
}
