/**
 * Grid A* (8-way, no corner cutting) with line-of-sight smoothing. Pure: works on a
 * `blocked(col,row)` predicate so it is testable without a tilemap.
 */

export interface Cell {
  col: number;
  row: number;
}

/** Binary min-heap of node indices keyed by f-score (no allocations per push after growth). */
class Heap {
  private items: number[] = [];
  constructor(private readonly score: Float64Array) {}
  get size(): number {
    return this.items.length;
  }
  push(i: number): void {
    const a = this.items;
    a.push(i);
    let n = a.length - 1;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (this.score[a[p]!]! <= this.score[i]!) break;
      a[n] = a[p]!;
      n = p;
    }
    a[n] = i;
  }
  pop(): number {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      let n = 0;
      const len = a.length;
      for (;;) {
        const l = 2 * n + 1, r = l + 1;
        let m = n;
        let ms = this.score[last]!;
        if (l < len && this.score[a[l]!]! < ms) { m = l; ms = this.score[a[l]!]!; }
        if (r < len && this.score[a[r]!]! < ms) m = r;
        if (m === n) break;
        a[n] = a[m]!;
        n = m;
      }
      a[n] = last;
    }
    return top;
  }
}

/** Nearest open cell to `c` within `radius` rings (or null). */
export function nearestOpen(c: Cell, cols: number, rows: number, blocked: (col: number, row: number) => boolean, radius = 4): Cell | null {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows;
  if (inside(c.col, c.row) && !blocked(c.col, c.row)) return c;
  for (let rad = 1; rad <= radius; rad++) {
    let best: Cell | null = null, bd = Infinity;
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
        const x = c.col + dx, y = c.row + dy;
        if (!inside(x, y) || blocked(x, y)) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = { col: x, row: y }; }
      }
    }
    if (best) return best;
  }
  return null;
}

/** Supercover line walk: true when no blocked cell lies between a and b. */
export function lineOfSight(a: Cell, b: Cell, blocked: (col: number, row: number) => boolean): boolean {
  let x = a.col, y = a.row;
  const dx = Math.abs(b.col - a.col), dy = Math.abs(b.row - a.row);
  const sx = Math.sign(b.col - a.col), sy = Math.sign(b.row - a.row);
  let ix = 0, iy = 0;
  while (ix < dx || iy < dy) {
    const t = (0.5 + ix) * dy - (0.5 + iy) * dx;
    if (t === 0) {
      // Exactly through a corner: both neighbours must be open (no squeezing through walls).
      if (blocked(x + sx, y) || blocked(x, y + sy)) return false;
      x += sx; y += sy; ix++; iy++;
    } else if (t < 0) {
      x += sx; ix++;
    } else {
      y += sy; iy++;
    }
    if (blocked(x, y)) return false;
  }
  return true;
}

/**
 * Find a path of cells from `from` to `to`. Returns [] when unreachable (or start/goal are
 * enclosed). `maxNodes` bounds the work so a bad request can never stall a frame.
 */
export function findPath(
  from: Cell,
  to: Cell,
  cols: number,
  rows: number,
  blocked: (col: number, row: number) => boolean,
  opts: { maxNodes?: number; smooth?: boolean } = {},
): Cell[] {
  const s = nearestOpen(from, cols, rows, blocked, 2);
  const g = nearestOpen(to, cols, rows, blocked, 4);
  if (!s || !g) return [];
  const N = cols * rows;
  const start = s.row * cols + s.col, goal = g.row * cols + g.col;
  if (start === goal) return [g];
  const gScore = new Float64Array(N).fill(Infinity);
  const fScore = new Float64Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new Heap(fScore);
  const h = (i: number) => {
    const dx = Math.abs((i % cols) - g.col), dy = Math.abs(((i / cols) | 0) - g.row);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
  };
  gScore[start] = 0;
  fScore[start] = h(start);
  heap.push(start);
  const maxNodes = opts.maxNodes ?? 12000;
  let expanded = 0;
  let found = false;
  while (heap.size) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    if (cur === goal) { found = true; break; }
    closed[cur] = 1;
    if (++expanded > maxNodes) break;
    const cx = cur % cols, cy = (cur / cols) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || blocked(nx, ny)) continue;
        if (dx && dy && (blocked(cx + dx, cy) || blocked(cx, cy + dy))) continue;
        const ni = ny * cols + nx;
        if (closed[ni]) continue;
        const ng = gScore[cur]! + (dx && dy ? Math.SQRT2 : 1);
        if (ng < gScore[ni]!) {
          gScore[ni] = ng;
          fScore[ni] = ng + h(ni);
          came[ni] = cur;
          heap.push(ni);
        }
      }
    }
  }
  if (!found) return [];
  const cells: Cell[] = [];
  for (let i = goal; i !== -1; i = came[i]!) cells.push({ col: i % cols, row: (i / cols) | 0 });
  cells.reverse();
  if (opts.smooth === false || cells.length < 3) return cells;
  // String-pulling: drop waypoints visible from the last kept one.
  const out: Cell[] = [cells[0]!];
  let anchor = cells[0]!;
  for (let i = 2; i < cells.length; i++) {
    if (!lineOfSight(anchor, cells[i]!, blocked)) {
      anchor = cells[i - 1]!;
      out.push(anchor);
    }
  }
  out.push(cells[cells.length - 1]!);
  return out;
}
