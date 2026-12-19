/**
 * CV.tilemap: grid maps for collision, drawing, path finding and spawn points.
 *
 * Values without a TileDef get sensible looks: maps made by CV.tilemap.generate.* use looks
 * that fit their legend; other maps use 0 = empty, 1 = ground/wall, 2 = one-way platform (side
 * view) or brick wall (top view), 3–6 = invisible markers (start, goal, coin, enemy — read them
 * with find()), 7+ = solid blocks in assorted styles.
 */
import type { TileDef, Tilemap, TilemapApi, Vec2 } from '../../api';
import type { ModuleCtx } from '../context';
import type { TileGrid } from '../physics/world';
import type { SheetRegistry } from '../sprites/sheet';
import { isDescriptor } from '../sprites/sheet';
import { describe, isObj, numW } from '../util/guard';
import { parseColor } from '../util/color';
import { hash2 } from '../util/rng';
import { findPath } from './path';
import * as gen from './generate';
import { ChunkRenderer, type ChunkSource } from './render';
import { STYLE_COLORS, TILE_STYLES, makeLook, type TileDeco, type TileLook, type TileStyle, type View } from './tile-paint';

/** What a tilemap needs from the game it is attached to. */
export interface TilemapHost {
  readonly gravity: number;
  readonly pixelArt: boolean;
  kinds(): Set<string>;
}

interface Resolved {
  look: TileLook | null;
  coll: 0 | 1 | 2;
  sprite: unknown;
}

interface DefaultDef {
  style: TileStyle;
  color?: string;
  coll: 0 | 1 | 2;
  deco?: TileDeco;
}

const MARKER: DefaultDef | null = null;
const CYCLE: TileStyle[] = ['brick', 'stone', 'metal', 'ice', 'wood', 'dirt', 'sand', 'flat', 'water', 'lava'];

function genDefault(kind: gen.GenKind, v: number): DefaultDef | null {
  switch (kind) {
    case 'platformer':
      return v === 1 ? { style: 'grass', coll: 1 } : v === 2 ? { style: 'wood', coll: 2 } : MARKER;
    case 'dungeon': {
      const floor: DefaultDef = { style: 'stone', color: '#676c8e', coll: 0 };
      if (v === 1) return { style: 'brick', color: '#9a7f86', coll: 1 };
      if (v === 0) return floor;
      if (v === 2) return { ...floor, deco: 'door' };
      if (v === 3) return { ...floor, deco: 'rune' };
      if (v === 4) return { ...floor, deco: 'stairs' };
      return null;
    }
    case 'caves':
      return v === 1 ? { style: 'stone', color: '#7a6f7d', coll: 1 } : v === 0 ? { style: 'dirt', color: '#5a4438', coll: 0 } : null;
    case 'maze':
      return v === 1 ? { style: 'grass', color: '#3f9b4a', coll: 1 } : v === 0 ? { style: 'sand', color: '#e2c290', coll: 0 } : null;
    case 'overworld':
      switch (v) {
        case 0: return { style: 'water', color: '#2f8fd8', coll: 1 };
        case 1: return { style: 'sand', color: '#ecd193', coll: 0 };
        case 2: return { style: 'grass', color: '#62b84f', coll: 0, deco: 'flowers' };
        case 3: return { style: 'grass', color: '#3f8f45', coll: 0, deco: 'tree' };
        case 4: return { style: 'stone', color: '#8b8f9c', coll: 1 };
        case 5: return { style: 'sand', color: '#eef3fb', coll: 0 };
        default: return null;
      }
  }
}

function genericDefault(v: number, view: View): DefaultDef | null {
  if (v <= 0) return null;
  if (v === 1) return view === 'side' ? { style: 'grass', coll: 1 } : { style: 'stone', coll: 1 };
  if (v === 2) return view === 'side' ? { style: 'wood', coll: 2 } : { style: 'brick', coll: 1 };
  if (v >= 3 && v <= 6) return MARKER;
  return { style: CYCLE[(v - 7) % CYCLE.length]!, coll: 1 };
}

export interface TilemapCreateOptions {
  tileSize: number;
  cols?: number;
  rows?: number;
  data?: number[][] | string[] | string;
  legend?: Record<string, number>;
  tiles?: Record<number, TileDef>;
  /** Extra: force 'side' (platformer look) or 'top' (top-down look). Default: inferred. */
  view?: View;
}

export class TilemapImpl implements Tilemap, TileGrid, ChunkSource {
  readonly cols: number;
  readonly rows: number;
  readonly tileSize: number;
  private readonly grid: Int32Array;
  private readonly coll: Uint8Array;
  private readonly defs = new Map<number, TileDef>();
  private readonly resolved = new Map<number, Resolved>();
  private readonly groups = new Map<string, number>();
  private readonly kind: gen.GenKind | undefined;
  private viewOpt: View | undefined;
  private lastView: View | undefined;
  private host: TilemapHost | null = null;
  private readonly renderer: ChunkRenderer;
  private readonly hashSeed: number;

  constructor(private readonly mod: ModuleCtx, private readonly sheets: SheetRegistry, optsIn: TilemapCreateOptions) {
    const warn = mod.warn;
    const opts = (isObj(optsIn) ? optsIn : {}) as TilemapCreateOptions;
    if (!isObj(optsIn)) warn('tilemap-opts', `CV.tilemap.create(options): expected { tileSize, data | cols & rows } (got ${describe(optsIn)})`);
    this.tileSize = numW(warn, 'tileSize', opts.tileSize, 64, 2, 2048);
    if (opts.view !== undefined) {
      if (opts.view === 'side' || opts.view === 'top') this.viewOpt = opts.view;
      else warn('tilemap-view', `tilemap view must be 'side' or 'top' (got ${describe(opts.view)})`);
    }
    const rowsData = this.parse(opts);
    this.kind = gen.genKindOf(opts.data);
    let cols = 0;
    for (const r of rowsData) cols = Math.max(cols, r.length);
    cols = Math.max(cols, Math.round(numW(warn, 'tilemap.cols', opts.cols, 0, 0, 4096)));
    let rows = Math.max(rowsData.length, Math.round(numW(warn, 'tilemap.rows', opts.rows, 0, 0, 4096)));
    if (cols * rows > 1_000_000) {
      warn('tilemap-size', `tilemap ${cols}×${rows} is too large — capped to 1,000,000 cells`);
      rows = Math.max(1, Math.floor(1_000_000 / Math.max(1, cols)));
    }
    if (!cols || !rows) {
      warn('tilemap-empty', 'CV.tilemap.create(): no data and no cols/rows — creating an empty 1×1 map');
      cols = Math.max(1, cols);
      rows = Math.max(1, rows);
    }
    this.cols = cols;
    this.rows = rows;
    this.grid = new Int32Array(cols * rows);
    for (let r = 0; r < rows && r < rowsData.length; r++) {
      const row = rowsData[r]!;
      for (let c = 0; c < row.length && c < cols; c++) this.grid[r * cols + c] = row[c]!;
    }
    this.coll = new Uint8Array(cols * rows);
    if (opts.tiles !== undefined) {
      if (!isObj(opts.tiles)) warn('tiles-type', 'tilemap tiles must be an object { 1: { style: "grass" }, 2: { platform: true }, … }');
      else {
        for (const [k, def] of Object.entries(opts.tiles)) {
          const v = Number(k);
          if (!Number.isInteger(v)) {
            warn('tiles-key:' + k, `tilemap tiles key '${k}' is not an integer tile value`);
            continue;
          }
          if (!isObj(def)) {
            warn('tiles-def:' + k, `tilemap tiles[${k}] must be an object like { style: 'brick' }`);
            continue;
          }
          this.defs.set(v, def as TileDef);
        }
      }
    }
    this.hashSeed = 7919;
    this.renderer = new ChunkRenderer(this, (err) => this.mod.report(err, 'tilemap draw'));
    this.lastView = this.view;
    this.rebuildCollision();
  }

  // ───────────── parsing ─────────────

  private parse(opts: TilemapCreateOptions): number[][] {
    const warn = this.mod.warn;
    let data: unknown = opts.data;
    if (data === undefined || data === null) return [];
    if (typeof data === 'string') {
      const lines = data.split(/\r?\n/);
      while (lines.length && !lines[0]!.trim()) lines.shift();
      while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
      data = lines;
    }
    if (!Array.isArray(data)) {
      warn('tilemap-data', `tilemap data must be number[][] or string[] (got ${describe(data)})`);
      return [];
    }
    const legend = isObj(opts.legend) ? (opts.legend as Record<string, unknown>) : {};
    if (opts.legend !== undefined && !isObj(opts.legend)) warn('tilemap-legend', "tilemap legend must be an object like { '#': 1, '=': 2 }");
    const out: number[][] = [];
    for (const row of data as unknown[]) {
      if (typeof row === 'string') {
        const r: number[] = [];
        for (const ch of row) {
          const lv = legend[ch];
          if (typeof lv === 'number' && Number.isFinite(lv)) r.push(Math.round(lv));
          else if (ch >= '0' && ch <= '9') r.push(ch.charCodeAt(0) - 48);
          else if (ch === ' ' || ch === '.' || ch === '_') r.push(0);
          else {
            warn('legend-char:' + ch, `tilemap: character '${ch}' is not in the legend — treated as empty (add legend: { '${ch}': 1 })`);
            r.push(0);
          }
        }
        out.push(r);
      } else if (Array.isArray(row)) {
        const r: number[] = [];
        for (const v of row as unknown[]) {
          if (typeof v === 'number' && Number.isFinite(v)) r.push(Math.round(v));
          else if (typeof v === 'string' && typeof legend[v] === 'number') r.push(Math.round(legend[v] as number));
          else {
            if (v !== null && v !== undefined) warn('tilemap-cell', `tilemap data contains ${describe(v)} — cells must be numbers (treated as 0)`);
            r.push(0);
          }
        }
        out.push(r);
      } else {
        warn('tilemap-row', `tilemap data rows must be arrays or strings (got ${describe(row)})`);
        out.push([]);
      }
    }
    return out;
  }

  // ───────────── looks ─────────────

  get view(): View {
    if (this.viewOpt) return this.viewOpt;
    if (this.kind) return this.kind === 'platformer' ? 'side' : 'top';
    const h = this.host;
    if (h) {
      const k = h.kinds();
      if (k.has('platformer') || k.has('runner') || k.has('flappy')) return 'side';
      if (k.has('topdown') || k.has('car') || k.has('ship')) return 'top';
      return h.gravity > 0 ? 'side' : 'top';
    }
    return 'side';
  }
  set view(v: View) {
    if (v !== 'side' && v !== 'top') {
      this.mod.warn('tilemap-view', `tilemap view must be 'side' or 'top' (got ${describe(v)})`);
      return;
    }
    this.viewOpt = v;
    this.sync();
  }

  get pixel(): boolean {
    return this.host?.pixelArt ?? false;
  }

  get time(): number {
    return this.mod.time;
  }

  /** Re-resolve looks when the inferred view changed (e.g. controllers were attached). */
  sync(): void {
    const v = this.view;
    if (v === this.lastView) return;
    this.lastView = v;
    this.resolved.clear();
    this.rebuildCollision();
    this.renderer.invalidateAll();
  }

  private groupOf(key: string): number {
    let g = this.groups.get(key);
    if (g === undefined) {
      g = this.groups.size + 1;
      this.groups.set(key, g);
    }
    return g;
  }

  private resolve(v: number): Resolved {
    let r = this.resolved.get(v);
    if (r) return r;
    const view = this.lastView ?? this.view;
    const user = this.defs.get(v);
    const base = this.kind ? genDefault(this.kind, v) : genericDefault(v, view);
    if (user) {
      const warn = this.mod.warn;
      let style: TileStyle;
      if (user.style !== undefined && !TILE_STYLES.includes(user.style)) {
        warn('tile-style:' + String(user.style), `tile style '${String(user.style)}' unknown — use one of ${TILE_STYLES.join(', ')}`);
      }
      if (user.style !== undefined && TILE_STYLES.includes(user.style)) style = user.style;
      else if (user.color !== undefined) style = 'flat';
      else style = base?.style ?? 'flat';
      let color = user.color !== undefined && parseColor(user.color) ? (user.color as string) : undefined;
      if (user.color !== undefined && !color) warn('tile-color:' + String(user.color), `tile color ${describe(user.color)} is not a CSS color`);
      if (!color) color = base && base.style === style && base.color ? base.color : STYLE_COLORS[style];
      const coll: 0 | 1 | 2 = user.platform ? 2 : user.solid === false ? 0 : user.solid === true ? 1 : base ? base.coll : v === 0 ? 0 : 1;
      const deco = user.style === undefined && user.color === undefined ? base?.deco ?? null : null;
      const sprite = user.sprite;
      const look = makeLook(style, color, coll, deco, this.groupOf(`${style}|${coll}|${color}|${typeof sprite === 'string' ? sprite : sprite ? 'img' + v : ''}`));
      r = { look, coll, sprite };
    } else if (base) {
      const color = base.color ?? STYLE_COLORS[base.style];
      r = { look: makeLook(base.style, color, base.coll, base.deco ?? null, this.groupOf(`${base.style}|${base.coll}|${color}|`)), coll: base.coll, sprite: undefined };
    } else r = { look: null, coll: 0, sprite: undefined };
    this.resolved.set(v, r);
    return r;
  }

  private rebuildCollision(): void {
    const g = this.grid, c = this.coll;
    for (let i = 0; i < g.length; i++) c[i] = this.resolve(g[i]!).coll;
  }

  // ───────────── ChunkSource ─────────────

  lookAt(col: number, row: number): TileLook | null {
    return this.resolve(this.grid[row * this.cols + col]!).look;
  }

  spriteAt(col: number, row: number): CanvasImageSource | null | undefined {
    const s = this.resolve(this.grid[row * this.cols + col]!).sprite;
    if (s === undefined || s === null || s === '') return undefined;
    if (typeof s === 'string') {
      try {
        const k = this.mod.k;
        if (!k.assets.has(s)) {
          this.mod.warn('tile-sprite:' + s, `tile sprite '${s}' is not a project asset — drawing the procedural style instead`);
          return undefined;
        }
        return (k.assets.imageSync(s) as CanvasImageSource | null) ?? null;
      } catch {
        return undefined;
      }
    }
    if (isDescriptor(s)) return s.canvas;
    if (typeof s === 'object') return s as CanvasImageSource;
    return undefined;
  }

  hashAt(col: number, row: number): number {
    return Math.floor(hash2(col, row, this.hashSeed) * 4294967296);
  }

  // ───────────── TileGrid (physics) ─────────────

  collisionAt(col: number, row: number): number {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return 0;
    return this.coll[row * this.cols + col]!;
  }

  valueAt(col: number, row: number): number {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return 0;
    return this.grid[row * this.cols + col]!;
  }

  // ───────────── public API ─────────────

  get width(): number {
    return this.cols * this.tileSize;
  }

  get height(): number {
    return this.rows * this.tileSize;
  }

  private cellArgs(where: string, col: number, row: number): boolean {
    if (typeof col !== 'number' || typeof row !== 'number' || !Number.isFinite(col) || !Number.isFinite(row)) {
      this.mod.warn('cell-args:' + where, `tilemap.${where}(col, row): col/row must be numbers (got ${describe(col)}, ${describe(row)})`);
      return false;
    }
    return true;
  }

  get(col: number, row: number): number {
    if (!this.cellArgs('get', col, row)) return 0;
    return this.valueAt(Math.floor(col), Math.floor(row));
  }

  set(col: number, row: number, v: number): void {
    if (!this.cellArgs('set', col, row)) return;
    const c = Math.floor(col), r = Math.floor(row);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) {
      this.mod.warn('set-out', `tilemap.set(${c}, ${r}): outside the ${this.cols}×${this.rows} map — ignored`);
      return;
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.mod.warn('set-value', `tilemap.set(col, row, value): value must be a number (got ${describe(v)})`);
      return;
    }
    const i = r * this.cols + c, nv = Math.round(v);
    if (this.grid[i] === nv) return;
    this.grid[i] = nv;
    this.coll[i] = this.resolve(nv).coll;
    this.renderer.invalidateCell(c, r);
  }

  /** Blocks movement in any way (solid or one-way platform). */
  isSolid(col: number, row: number): boolean {
    if (!this.cellArgs('isSolid', col, row)) return false;
    return this.collisionAt(Math.floor(col), Math.floor(row)) !== 0;
  }

  solidAt(x: number, y: number): boolean {
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      this.mod.warn('solidAt-args', `tilemap.solidAt(x, y): x/y must be numbers (got ${describe(x)}, ${describe(y)})`);
      return false;
    }
    return this.collisionAt(Math.floor(x / this.tileSize), Math.floor(y / this.tileSize)) !== 0;
  }

  /** Tile value at a world position (extra). */
  at(x: number, y: number): number {
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    return this.valueAt(Math.floor(x / this.tileSize), Math.floor(y / this.tileSize));
  }

  toCell(x: number, y: number): { col: number; row: number } {
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      this.mod.warn('toCell-args', `tilemap.toCell(x, y): x/y must be numbers (got ${describe(x)}, ${describe(y)})`);
      return { col: 0, row: 0 };
    }
    return { col: Math.floor(x / this.tileSize), row: Math.floor(y / this.tileSize) };
  }

  /** Center of a cell in world units. */
  toWorld(col: number, row: number): Vec2 {
    if (!this.cellArgs('toWorld', col, row)) return { x: 0, y: 0 };
    return { x: (Math.floor(col) + 0.5) * this.tileSize, y: (Math.floor(row) + 0.5) * this.tileSize };
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!ctx || typeof ctx.drawImage !== 'function') {
      this.mod.warn('tilemap-draw-ctx', 'tilemap.draw(ctx): ctx must be a CanvasRenderingContext2D');
      return;
    }
    this.sync();
    this.renderer.draw(ctx);
  }

  path(from: Vec2, to: Vec2): Vec2[] {
    const ok = (v: Vec2) => isObj(v) && Number.isFinite(v.x) && Number.isFinite(v.y);
    if (!ok(from) || !ok(to)) {
      this.mod.warn('path-args', 'tilemap.path(from, to): pass points like { x, y } (entities work too)');
      return [];
    }
    const ts = this.tileSize, cols = this.cols, rows = this.rows;
    const clampC = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(v / ts)));
    const a = { col: clampC(from.x, cols), row: clampC(from.y, rows) };
    const b = { col: clampC(to.x, cols), row: clampC(to.y, rows) };
    const coll = this.coll;
    const cells = findPath(a, b, cols, rows, (c, r) => coll[r * cols + c] === 1, { smooth: true });
    if (!cells.length) return [];
    const out: Vec2[] = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (i === 0 && cells.length > 1 && c.col === a.col && c.row === a.row) continue;
      out.push({ x: (c.col + 0.5) * ts, y: (c.row + 0.5) * ts });
    }
    const last = cells[cells.length - 1]!;
    if (last.col === b.col && last.row === b.row && out.length) out[out.length - 1] = { x: to.x, y: to.y };
    return out;
  }

  find(value: number): { col: number; row: number }[] {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.mod.warn('find-value', `tilemap.find(value): value must be a number (got ${describe(value)})`);
      return [];
    }
    const out: { col: number; row: number }[] = [];
    const g = this.grid, cols = this.cols, v = Math.round(value);
    for (let i = 0; i < g.length; i++) if (g[i] === v) out.push({ col: i % cols, row: (i / cols) | 0 });
    return out;
  }

  attach(host: TilemapHost): void {
    this.host = host;
    this.sync();
  }

  detach(host: TilemapHost): void {
    if (this.host === host) this.host = null;
  }

  /** Unused-for-now hook so sprite sheets registered later can be used as tiles. */
  get registry(): SheetRegistry {
    return this.sheets;
  }
}

export function createTilemapApi(mod: ModuleCtx, sheets: SheetRegistry): TilemapApi {
  const guardGen = <A extends unknown[]>(name: string, fn: (...a: A) => number[][]) => (...args: A): number[][] => {
    try {
      return fn(...args);
    } catch (err) {
      mod.report(err, `CV.tilemap.generate.${name}`);
      return [[0]];
    }
  };
  return {
    create: (opts) => new TilemapImpl(mod, sheets, opts as TilemapCreateOptions),
    generate: {
      caves: guardGen('caves', (cols: number, rows: number, opts?: { fill?: number; steps?: number; seed?: number }) => gen.caves(cols, rows, isObj(opts) ? opts : {})),
      dungeon: guardGen('dungeon', (cols: number, rows: number, opts?: { rooms?: number; seed?: number }) => gen.dungeon(cols, rows, isObj(opts) ? opts : {})),
      platformer: guardGen('platformer', (cols: number, rows: number, opts?: { seed?: number; difficulty?: number }) => gen.platformer(cols, rows, isObj(opts) ? opts : {})),
      maze: guardGen('maze', (cols: number, rows: number, opts?: { seed?: number }) => gen.maze(cols, rows, isObj(opts) ? opts : {})),
      overworld: guardGen('overworld', (cols: number, rows: number, opts?: { seed?: number; scale?: number }) => gen.overworld(cols, rows, isObj(opts) ? opts : {})),
    },
  };
}
