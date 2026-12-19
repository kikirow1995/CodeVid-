/**
 * Chunk-cached tilemap renderer. The map is split into 8×8-tile chunks that are painted once
 * into offscreen canvases (at a quantized raster scale that follows the camera zoom) and then
 * blitted; only chunks intersecting the visible region are touched each frame. Without camera
 * rotation chunks are snapped to device pixels so neighbouring chunks never show seams.
 * Animated tiles (water, lava) get a cheap per-frame overlay on visible cells only.
 */
import { D, DL, DR, L, R, U, UL, UR, paintAnimated, paintTile, raised, type TileLook, type View } from './tile-paint';

export interface ChunkSource {
  readonly cols: number;
  readonly rows: number;
  readonly tileSize: number;
  /** Look of a drawn cell (null = nothing drawn). */
  lookAt(col: number, row: number): TileLook | null;
  /** Sprite of a cell: undefined = none, null = still loading. */
  spriteAt(col: number, row: number): CanvasImageSource | null | undefined;
  hashAt(col: number, row: number): number;
  readonly view: View;
  readonly pixel: boolean;
  readonly time: number;
}

const CH = 8;
const MAX_CHUNKS = 72;
/** Pixel budget for cached chunk canvases (≈ 48 MB RGBA) — phones run out of canvas memory. */
const BUDGET_PX = 12e6;
/** Pixel budget for the pool of recycled chunk canvases. */
const POOL_PX = 3e6;

interface Chunk {
  cx: number;
  cy: number;
  canvas: HTMLCanvasElement | null;
  dirty: boolean;
  used: number;
  empty: boolean;
  pending: boolean;
  /** Cell indices (row * cols + col) of animated tiles. */
  animated: number[];
}

const NB: readonly (readonly [number, number, number])[] = [
  [0, -1, U], [1, 0, R], [0, 1, D], [-1, 0, L], [-1, -1, UL], [1, -1, UR], [1, 1, DR], [-1, 1, DL],
];

export class ChunkRenderer {
  private readonly chunks = new Map<number, Chunk>();
  private readonly pool: HTMLCanvasElement[] = [];
  private tilePx = 0;
  private pixelMode = false;
  private frame = 0;
  private broken = false;

  constructor(private readonly src: ChunkSource, private readonly onError: (err: unknown) => void) {}

  invalidateAll(): void {
    for (const c of this.chunks.values()) c.dirty = true;
  }

  /** A cell changed: its chunk and neighbours (auto-tiling) need repainting. */
  invalidateCell(col: number, row: number): void {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = this.chunks.get(this.key(Math.floor((col + dx) / CH), Math.floor((row + dy) / CH)));
        if (c) c.dirty = true;
      }
    }
  }

  private key(cx: number, cy: number): number {
    return (cy + 1) * 65536 + (cx + 1);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (this.broken) return;
    const src = this.src;
    const ts = src.tileSize;
    this.frame++;
    // current transform → visible world region and raster scale
    let a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;
    const hasM = typeof ctx.getTransform === 'function';
    if (hasM) {
      const m = ctx.getTransform();
      a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f;
    }
    const det = a * d - b * c;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return;
    const W = ctx.canvas?.width ?? 1920, H = ctx.canvas?.height ?? 1080;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < 4; i++) {
      const sx = i & 1 ? W : 0, sy = i & 2 ? H : 0;
      const wx = (d * (sx - e) - c * (sy - f)) / det;
      const wy = (-b * (sx - e) + a * (sy - f)) / det;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    const c0 = Math.max(0, Math.floor(minX / ts)), c1 = Math.min(src.cols - 1, Math.floor(maxX / ts));
    const r0 = Math.max(0, Math.floor(minY / ts)), r1 = Math.min(src.rows - 1, Math.floor(maxY / ts));
    if (c1 < c0 || r1 < r0) return;
    const scale = Math.max(Math.hypot(a, b), Math.hypot(c, d));
    const pixel = src.pixel;
    let tilePx: number;
    if (pixel) tilePx = 16;
    else {
      const rs = Math.pow(2, Math.ceil(Math.log2(Math.max(1e-3, scale)) * 2) / 2);
      tilePx = Math.max(4, Math.min(256, Math.round(ts * rs)));
    }
    if (tilePx !== this.tilePx || pixel !== this.pixelMode) {
      this.tilePx = tilePx;
      this.pixelMode = pixel;
      this.invalidateAll();
    }
    const cx0 = Math.floor(c0 / CH), cx1 = Math.floor(c1 / CH), cy0 = Math.floor(r0 / CH), cy1 = Math.floor(r1 / CH);
    const snap = Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9 && a > 0 && d > 0;
    ctx.save();
    try {
      ctx.imageSmoothingEnabled = !pixel;
      if (snap) ctx.setTransform(1, 0, 0, 1, 0, 0);
      const span = CH * ts;
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const ch = this.get(cx, cy);
          if (ch.dirty || (ch.pending && this.frame % 20 === 0)) this.render(ch);
          if (ch.empty || !ch.canvas) continue;
          const wx0 = cx * span, wy0 = cy * span;
          if (snap) {
            const x0 = Math.round(a * wx0 + e), x1 = Math.round(a * (wx0 + span) + e);
            const y0 = Math.round(d * wy0 + f), y1 = Math.round(d * (wy0 + span) + f);
            ctx.drawImage(ch.canvas, x0, y0, x1 - x0, y1 - y0);
          } else ctx.drawImage(ch.canvas, wx0, wy0, span, span);
        }
      }
    } catch (err) {
      this.broken = true;
      this.onError(err);
    } finally {
      ctx.restore();
    }
    this.overlays(ctx, cx0, cx1, cy0, cy1, c0, c1, r0, r1);
    const max = this.maxChunks((cx1 - cx0 + 1) * (cy1 - cy0 + 1));
    if (this.chunks.size > max) this.evict(max);
  }

  /** Chunks to keep: the pixel budget at the current raster size, never fewer than visible + 4. */
  private maxChunks(visible: number): number {
    const side = CH * Math.max(1, this.tilePx);
    return Math.max(visible + 4, Math.min(MAX_CHUNKS, Math.floor(BUDGET_PX / (side * side))));
  }

  private overlays(ctx: CanvasRenderingContext2D, cx0: number, cx1: number, cy0: number, cy1: number, c0: number, c1: number, r0: number, r1: number): void {
    const src = this.src, ts = src.tileSize, cols = src.cols, view = src.view, time = src.time;
    let saved = false;
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const ch = this.chunks.get(this.key(cx, cy));
          if (!ch || !ch.animated.length) continue;
          if (!saved) {
            ctx.save();
            saved = true;
          }
          const base = ctx.globalAlpha;
          for (const idx of ch.animated) {
            const col = idx % cols, row = (idx / cols) | 0;
            if (col < c0 - 1 || col > c1 + 1 || row < r0 - 1 || row > r1 + 1) continue;
            const look = src.lookAt(col, row);
            if (!look) continue;
            const above = row > 0 ? src.lookAt(col, row - 1) : look;
            const exposedTop = !above || (above.group !== look.group && !(view === 'side' && above.coll === 1));
            paintAnimated(ctx, look, col * ts, row * ts, ts, col, row, time, exposedTop, view, base);
          }
          ctx.globalAlpha = base;
        }
      }
    } catch (err) {
      this.onError(err);
    } finally {
      if (saved) ctx.restore();
    }
  }

  private get(cx: number, cy: number): Chunk {
    const k = this.key(cx, cy);
    let ch = this.chunks.get(k);
    if (!ch) {
      ch = { cx, cy, canvas: null, dirty: true, used: 0, empty: true, pending: false, animated: [] };
      this.chunks.set(k, ch);
    }
    ch.used = this.frame;
    return ch;
  }

  private render(ch: Chunk): void {
    const src = this.src, tp = this.tilePx, pixel = this.pixelMode, view = src.view;
    ch.dirty = false;
    ch.pending = false;
    ch.animated.length = 0;
    const col0 = ch.cx * CH, row0 = ch.cy * CH;
    let any = false;
    for (let r = row0; r < row0 + CH && r < src.rows && !any; r++) for (let c = col0; c < col0 + CH && c < src.cols; c++) if (src.lookAt(c, r)) { any = true; break; }
    ch.empty = !any;
    if (!any) {
      if (ch.canvas) this.release(ch);
      return;
    }
    const size = CH * tp;
    let cv = ch.canvas;
    if (!cv) cv = ch.canvas = this.pool.pop() ?? document.createElement('canvas');
    if (cv.width !== size || cv.height !== size) {
      cv.width = size;
      cv.height = size;
    }
    const g = cv.getContext('2d');
    if (!g) {
      ch.empty = true;
      return;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);
    g.imageSmoothingEnabled = !pixel;
    for (let r = row0; r < row0 + CH && r < src.rows; r++) {
      for (let c = col0; c < col0 + CH && c < src.cols; c++) {
        const look = src.lookAt(c, r);
        if (!look) continue;
        const x = (c - col0) * tp, y = (r - row0) * tp;
        const sprite = src.spriteAt(c, r);
        if (sprite) {
          try {
            g.drawImage(sprite, x, y, tp, tp);
          } catch {
            ch.pending = true;
          }
          continue;
        }
        if (sprite === null) ch.pending = true;
        let same = 0, solid = 0;
        for (const [dx, dy, bit] of NB) {
          const nc = c + dx, nr = r + dy;
          if (nc < 0 || nr < 0 || nc >= src.cols || nr >= src.rows) {
            same |= bit;
            if (view === 'top' ? raised(look) : look.coll === 1) solid |= bit;
            continue;
          }
          const n = src.lookAt(nc, nr);
          if (!n) continue;
          if (n.group === look.group) same |= bit;
          if (view === 'top' ? raised(n) : n.coll === 1) solid |= bit;
        }
        paintTile(g, x, y, tp, look, same, solid, src.hashAt(c, r), view, pixel);
        if (look.animated) ch.animated.push(r * src.cols + c);
      }
    }
  }

  private release(ch: Chunk): void {
    const side = CH * Math.max(1, this.tilePx);
    const poolMax = Math.max(1, Math.min(12, Math.floor(POOL_PX / (side * side))));
    if (ch.canvas && this.pool.length < poolMax) this.pool.push(ch.canvas);
    else if (ch.canvas) ch.canvas.width = ch.canvas.height = 0; // free the backing store now (iOS)
    ch.canvas = null;
  }

  private evict(max: number): void {
    const list = [...this.chunks.entries()].sort((x, y) => x[1].used - y[1].used);
    let n = this.chunks.size - Math.floor(max * 0.75);
    for (const [k, ch] of list) {
      if (n <= 0 || ch.used === this.frame) break;
      this.release(ch);
      this.chunks.delete(k);
      n--;
    }
  }

  dispose(): void {
    for (const ch of this.chunks.values()) ch.canvas = null;
    this.chunks.clear();
    this.pool.length = 0;
  }
}
