/**
 * Seeded level generators (CV.tilemap.generate.*). Pure functions: same arguments ⇒ same grid.
 * Grids are number[][] indexed [row][col]. Each result carries a hidden (non-enumerable)
 * `__cvGen` tag so CV.tilemap.create() can choose fitting default tile looks when the project
 * passes no `tiles` table.
 */
import { Rand, hashSeed } from '../util/rng';
import { createNoise2, fbm } from '../util/noise';

export type GenKind = 'caves' | 'dungeon' | 'platformer' | 'maze' | 'overworld';
export type Grid = number[][];

export const GEN_TAG = '__cvGen';

function tag(grid: Grid, kind: GenKind): Grid {
  Object.defineProperty(grid, GEN_TAG, { value: kind, enumerable: false, configurable: true });
  return grid;
}

export function genKindOf(data: unknown): GenKind | undefined {
  return data && typeof data === 'object' ? ((data as Record<string, unknown>)[GEN_TAG] as GenKind | undefined) : undefined;
}

function dim(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : def;
  return Math.max(min, Math.min(max, n));
}

function fill(cols: number, rows: number, v: number): Grid {
  const g: Grid = [];
  for (let r = 0; r < rows; r++) g.push(new Array<number>(cols).fill(v));
  return g;
}

/** Flood-fill regions of cells matching `pass`; returns region index per cell (-1 = none) and sizes. */
function regions(g: Grid, pass: (v: number) => boolean): { id: Int32Array; sizes: number[] } {
  const rows = g.length, cols = g[0]!.length;
  const id = new Int32Array(rows * cols).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < rows * cols; start++) {
    if (id[start] !== -1 || !pass(g[(start / cols) | 0]![start % cols]!)) continue;
    const rid = sizes.length;
    let size = 0;
    id[start] = rid;
    stack.push(start);
    while (stack.length) {
      const cur = stack.pop()!;
      size++;
      const r = (cur / cols) | 0, c = cur % cols;
      const nb = [cur - 1, cur + 1, cur - cols, cur + cols];
      const ok = [c > 0, c < cols - 1, r > 0, r < rows - 1];
      for (let k = 0; k < 4; k++) {
        const n = nb[k]!;
        if (!ok[k] || id[n] !== -1 || !pass(g[(n / cols) | 0]![n % cols]!)) continue;
        id[n] = rid;
        stack.push(n);
      }
    }
    sizes.push(size);
  }
  return { id, sizes };
}

// ───────────────────────────── caves ─────────────────────────────

export function caves(colsIn: number, rowsIn: number, opts: { fill?: number; steps?: number; seed?: number } = {}): Grid {
  const cols = dim(colsIn, 60, 8, 1024), rows = dim(rowsIn, 40, 8, 1024);
  const p = Math.max(0.3, Math.min(0.65, typeof opts.fill === 'number' && Number.isFinite(opts.fill) ? opts.fill : 0.45));
  const steps = dim(opts.steps, 4, 0, 12);
  const rng = new Rand(['caves', opts.seed ?? 1, cols, rows].join(':'));
  let best: Grid | null = null;
  let bestSize = -1;
  for (let attempt = 0; attempt < 6; attempt++) {
    let g = fill(cols, rows, 1);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) g[r]![c] = rng.next() < p ? 1 : 0;
    for (let s = 0; s < steps; s++) {
      const next = fill(cols, rows, 1);
      for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < cols - 1; c++) {
          let n = 0;
          for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && g[r + dr]![c + dc] === 1) n++;
          // 4-5 rule smooths noise into caverns; early passes also break up large open areas.
          next[r]![c] = n > 4 ? 1 : n < 4 ? 0 : g[r]![c]!;
          if (s < 2 && n === 0 && rng.next() < 0.35) next[r]![c] = 1;
        }
      }
      g = next;
    }
    const { id, sizes } = regions(g, (v) => v === 0);
    let big = -1;
    for (let i = 0; i < sizes.length; i++) if (big < 0 || sizes[i]! > sizes[big]!) big = i;
    if (big < 0) continue;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (g[r]![c] === 0 && id[r * cols + c] !== big) g[r]![c] = 1;
    const size = sizes[big]!;
    if (size > bestSize) {
      best = g;
      bestSize = size;
    }
    if (size >= (cols - 2) * (rows - 2) * 0.28) break;
  }
  if (!best || bestSize <= 0) {
    // Pathological input: carve a simple open chamber so callers always get a playable space.
    best = fill(cols, rows, 1);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) best[r]![c] = 0;
  }
  return tag(best, 'caves');
}

// ───────────────────────────── maze ─────────────────────────────

export function maze(colsIn: number, rowsIn: number, opts: { seed?: number } = {}): Grid {
  const cols = dim(colsIn, 31, 5, 1024), rows = dim(rowsIn, 21, 5, 1024);
  const rng = new Rand(['maze', opts.seed ?? 1, cols, rows].join(':'));
  const g = fill(cols, rows, 1);
  const cw = Math.floor((cols - 1) / 2), ch = Math.floor((rows - 1) / 2);
  const seen = new Uint8Array(cw * ch);
  const stack: number[] = [0];
  seen[0] = 1;
  g[1]![1] = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  while (stack.length) {
    const cur = stack[stack.length - 1]!;
    const cx = cur % cw, cy = (cur / cw) | 0;
    const options: number[] = [];
    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d]![0], ny = cy + dirs[d]![1];
      if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && !seen[ny * cw + nx]) options.push(d);
    }
    if (!options.length) {
      stack.pop();
      continue;
    }
    const d = rng.pick(options);
    const nx = cx + dirs[d]![0], ny = cy + dirs[d]![1];
    seen[ny * cw + nx] = 1;
    g[1 + cy * 2 + dirs[d]![1]]![1 + cx * 2 + dirs[d]![0]] = 0;
    g[1 + ny * 2]![1 + nx * 2] = 0;
    stack.push(ny * cw + nx);
  }
  return tag(g, 'maze');
}

// ───────────────────────────── dungeon ─────────────────────────────

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
}

const center = (r: Room) => ({ c: r.x + (r.w >> 1), r: r.y + (r.h >> 1) });

export function dungeon(colsIn: number, rowsIn: number, opts: { rooms?: number; seed?: number } = {}): Grid {
  const cols = dim(colsIn, 48, 16, 1024), rows = dim(rowsIn, 32, 12, 1024);
  const want = dim(opts.rooms, Math.max(4, Math.min(24, Math.round((cols * rows) / 150))), 2, 80);
  const rng = new Rand(['dungeon', opts.seed ?? 1, cols, rows, want].join(':'));
  const g = fill(cols, rows, 1);
  const rooms: Room[] = [];
  const maxW = Math.max(5, Math.min(13, Math.floor(cols / 3.5)));
  const maxH = Math.max(4, Math.min(10, Math.floor(rows / 3)));
  for (let attempt = 0; attempt < want * 30 && rooms.length < want; attempt++) {
    const w = rng.int(4, maxW), h = rng.int(4, maxH);
    const x = rng.int(1, cols - w - 1), y = rng.int(1, rows - h - 1);
    const clash = rooms.some((o) => x - 1 < o.x + o.w && x + w + 1 > o.x && y - 1 < o.y + o.h && y + h + 1 > o.y);
    if (!clash) rooms.push({ x, y, w, h });
  }
  if (rooms.length < 2) {
    rooms.length = 0;
    rooms.push({ x: 1, y: 1, w: Math.max(3, (cols >> 1) - 2), h: rows - 2 }, { x: (cols >> 1) + 1, y: 1, w: Math.max(3, (cols >> 1) - 2), h: rows - 2 });
  }
  const inRoom = new Uint8Array(cols * rows);
  for (const rm of rooms) {
    for (let r = rm.y; r < rm.y + rm.h; r++) for (let c = rm.x; c < rm.x + rm.w; c++) {
      g[r]![c] = 0;
      inRoom[r * cols + c] = 1;
    }
  }
  // Prim's MST over room centers (natural layout), plus a few loops so chases are fun.
  const edges: [number, number][] = [];
  const linked = [0];
  const rest = rooms.map((_, i) => i).slice(1);
  while (rest.length) {
    let bi = 0, bj = 0, bd = Infinity;
    for (const i of linked) {
      for (let j = 0; j < rest.length; j++) {
        const a = center(rooms[i]!), b = center(rooms[rest[j]!]!);
        const d = Math.abs(a.c - b.c) + Math.abs(a.r - b.r);
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    }
    edges.push([bi, rest[bj]!]);
    linked.push(rest[bj]!);
    rest.splice(bj, 1);
  }
  const extra = Math.max(1, Math.round(rooms.length * 0.2));
  for (let n = 0; n < extra && rooms.length > 3; n++) {
    const a = rng.int(0, rooms.length - 1), b = rng.int(0, rooms.length - 1);
    if (a !== b) edges.push([a, b]);
  }
  const carve = (c: number, r: number) => {
    if (c > 0 && r > 0 && c < cols - 1 && r < rows - 1) g[r]![c] = 0;
  };
  for (const [ia, ib] of edges) {
    const a = center(rooms[ia]!), b = center(rooms[ib]!);
    const horizFirst = rng.chance(0.5);
    let c = a.c, r = a.r;
    const stepC = () => { while (c !== b.c) { c += Math.sign(b.c - c); carve(c, r); } };
    const stepR = () => { while (r !== b.r) { r += Math.sign(b.r - r); carve(c, r); } };
    if (horizFirst) { stepC(); stepR(); } else { stepR(); stepC(); }
  }
  // Doors: corridor cells entering a room through a one-tile opening.
  const isFloor = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && g[r]![c] !== 1;
  const wallAt = (c: number, r: number) => !isFloor(c, r);
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (g[r]![c] !== 0 || inRoom[r * cols + c]) continue;
      const roomH = inRoom[r * cols + c - 1] || inRoom[r * cols + c + 1];
      const roomV = inRoom[(r - 1) * cols + c] || inRoom[(r + 1) * cols + c];
      const doorH = roomH && wallAt(c, r - 1) && wallAt(c, r + 1);
      const doorV = roomV && wallAt(c - 1, r) && wallAt(c + 1, r);
      if ((doorH || doorV) && g[r - 1]![c] !== 2 && g[r]![c - 1] !== 2) g[r]![c] = 2;
    }
  }
  // Start in the first room; exit in the room farthest away (BFS over walkable cells).
  const s = center(rooms[0]!);
  const dist = new Int32Array(cols * rows).fill(-1);
  const q: number[] = [s.r * cols + s.c];
  dist[q[0]!] = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const cur = q[qi]!;
    const r = (cur / cols) | 0, c = cur % cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = c + dc, nr = r + dr;
      if (!isFloor(nc, nr) || dist[nr * cols + nc] !== -1) continue;
      dist[nr * cols + nc] = dist[cur]! + 1;
      q.push(nr * cols + nc);
    }
  }
  let exitRoom = rooms.length - 1, far = -1;
  for (let i = 1; i < rooms.length; i++) {
    const ce = center(rooms[i]!);
    const d = dist[ce.r * cols + ce.c]!;
    if (d > far) { far = d; exitRoom = i; }
  }
  const e = center(rooms[exitRoom]!);
  g[s.r]![s.c] = 3;
  g[e.r]![e.c] = 4;
  return tag(g, 'dungeon');
}

// ───────────────────────────── platformer ─────────────────────────────

/**
 * Jump envelope (in tiles) the generator guarantees for the default platformer controller
 * (jump height ≈ 4.2 tiles, run ≈ 8 tiles/s): rise ≤ 3 and a horizontal reach by rise.
 */
export function canJump(dc: number, rise: number): boolean {
  const adc = Math.abs(dc);
  if (rise > 3) return false;
  if (rise === 3) return adc <= 3;
  if (rise === 2) return adc <= 4;
  if (rise >= 0) return adc <= 5;
  return adc <= 5 + Math.min(2, -rise);
}

/** Standable cells: empty (or marker) with ground/platform directly below. */
function standable(g: Grid, c: number, r: number): boolean {
  const rows = g.length;
  if (r < 0 || r >= rows - 1 || c < 0 || c >= g[0]!.length) return false;
  const v = g[r]![c]!, below = g[r + 1]![c]!;
  return v !== 1 && v !== 2 && (below === 1 || below === 2);
}

/** BFS over standable cells with the jump envelope; true when `to` is reachable from `from`. */
export function platformerReachable(g: Grid, from: { col: number; row: number }, to: { col: number; row: number }): boolean {
  const rows = g.length, cols = g[0]!.length;
  const key = (c: number, r: number) => r * cols + c;
  const seen = new Uint8Array(rows * cols);
  const q: [number, number][] = [[from.col, from.row]];
  seen[key(from.col, from.row)] = 1;
  for (let qi = 0; qi < q.length; qi++) {
    const [c, r] = q[qi]!;
    if (c === to.col && Math.abs(r - to.row) <= 1) return true;
    for (let dc = -7; dc <= 7; dc++) {
      for (let nr = Math.max(0, r - 3); nr < rows - 1; nr++) {
        const nc = c + dc;
        if (nc < 0 || nc >= cols || seen[key(nc, nr)] || !standable(g, nc, nr)) continue;
        if (!canJump(dc, r - nr)) continue;
        seen[key(nc, nr)] = 1;
        q.push([nc, nr]);
      }
    }
  }
  return false;
}

export function platformer(colsIn: number, rowsIn: number, opts: { seed?: number; difficulty?: number } = {}): Grid {
  const cols = dim(colsIn, 120, 24, 4000), rows = dim(rowsIn, 18, 10, 256);
  const d = Math.max(0, Math.min(1, typeof opts.difficulty === 'number' && Number.isFinite(opts.difficulty) ? opts.difficulty : 0.5));
  const rng = new Rand(['platformer', opts.seed ?? 1, cols, rows, d].join(':'));
  const minH = 2, maxH = Math.max(minH, rows - 7);
  const h = new Array<number>(cols).fill(0);
  const platforms: { c: number; len: number; row: number }[] = [];
  const coins: [number, number][] = [];
  const flats: { c0: number; c1: number }[] = [];
  let cur = Math.max(minH, Math.min(maxH, Math.round(rows * 0.3)));
  let c = 0;
  const ground = (len: number, height: number) => {
    const c0 = c;
    for (let i = 0; i < len && c < cols; i++) h[c++] = height;
    if (c - c0 >= 4) flats.push({ c0, c1: c - 1 });
  };
  const top = (height: number) => rows - height; // row index of the topmost ground tile
  ground(7, cur);
  const endStart = cols - 11;
  while (c < endStart) {
    if (endStart - c < 18) {
      ground(endStart - c, cur);
      break;
    }
    const roll = rng.next();
    const wGap = 0.16 + 0.1 * d, wPlat = 0.1 + 0.06 * d;
    if (roll < 0.26) {
      ground(rng.int(3, 7), cur);
      if (rng.chance(0.45)) {
        const cc = c - 2 - rng.int(0, 1);
        for (let i = 0; i < 3; i++) coins.push([cc - i, top(cur) - 2]);
      }
    } else if (roll < 0.42) {
      const nh = Math.min(maxH, cur + rng.int(1, 2));
      cur = nh;
      ground(rng.int(3, 6), cur);
    } else if (roll < 0.55) {
      cur = Math.max(minH, cur - rng.int(1, 3));
      ground(rng.int(3, 6), cur);
    } else if (roll < 0.55 + wGap) {
      const landing = Math.max(minH, Math.min(maxH, cur + rng.int(-2, 1)));
      const maxGap = landing > cur ? 3 : 2 + Math.round(2 * d);
      const w = rng.int(2, Math.max(2, maxGap));
      const g0 = c;
      c = Math.min(cols, c + w);
      const arcTop = top(Math.max(cur, landing)) - 3;
      coins.push([g0 + ((w - 1) >> 1), arcTop], [g0 + ((w - 1) >> 1) - 1, arcTop + 1], [g0 + ((w - 1) >> 1) + 1, arcTop + 1]);
      cur = landing;
      ground(rng.int(3, 6), cur);
    } else if (roll < 0.55 + wGap + wPlat) {
      // Long pit crossed on one-way platforms (≤ 2-tile hops, ≤ 2 rows up).
      const w = rng.int(6, 8 + Math.round(2 * d));
      const p0 = c;
      c = Math.min(cols, c + w);
      const prow = top(cur) - rng.int(1, 2);
      for (let x = p0 + 1; x + 1 < p0 + w; x += 4) {
        const len = Math.min(2, p0 + w - 1 - x);
        platforms.push({ c: x, len, row: prow });
        coins.push([x, prow - 1]);
      }
      ground(rng.int(4, 6), cur);
    } else {
      // Bonus shelf: one-way platforms stacked 3 rows apart above flat ground, with coins.
      const len = rng.int(7, 10);
      const g0 = c;
      ground(len, cur);
      const row1 = top(cur) - 3;
      const pl = rng.int(3, 4), px = g0 + rng.int(1, 2);
      platforms.push({ c: px, len: pl, row: row1 });
      for (let i = 0; i < pl; i++) coins.push([px + i, row1 - 1]);
      if (row1 - 3 >= 3 && rng.chance(0.5)) {
        const px2 = Math.min(g0 + len - 3, px + pl);
        platforms.push({ c: px2, len: 3, row: row1 - 3 });
        coins.push([px2 + 1, row1 - 4]);
      }
    }
  }
  while (c < cols) h[c++] = cur;
  flats.push({ c0: Math.max(0, cols - 11), c1: cols - 1 });

  const g = fill(cols, rows, 0);
  for (let x = 0; x < cols; x++) for (let r = rows - h[x]!; r < rows; r++) if (h[x]! > 0) g[r]![x] = 1;
  for (const p of platforms) for (let i = 0; i < p.len; i++) if (p.row > 1 && g[p.row]?.[p.c + i] === 0) g[p.row]![p.c + i] = 2;
  const startCol = 2, goalCol = cols - 4;
  const start = { col: startCol, row: top(h[startCol]!) - 1 };
  const goal = { col: goalCol, row: top(h[goalCol]!) - 1 };
  // Safety net: if the constructive rules ever produce an unreachable goal, fill pits until it is
  // (the end stretch is always solid ground, so start/goal rows never change).
  for (let guard = 0; guard < cols && !platformerReachable(g, start, goal); guard++) {
    let fixed = false;
    for (let x = 1; x < cols - 1 && !fixed; x++) {
      if (h[x] === 0) {
        h[x] = Math.max(minH, Math.min(h[x - 1]!, h[x + 1]! || h[x - 1]!));
        for (let r = rows - h[x]!; r < rows; r++) g[r]![x] = 1;
        fixed = true;
      }
    }
    if (!fixed) break;
  }
  g[start.row]![start.col] = 3;
  g[goal.row]![goal.col] = 4;
  for (const [cc, rr] of coins) if (rr > 0 && rr < rows && cc > 0 && cc < cols && g[rr]![cc] === 0 && (g[rr + 1]?.[cc] ?? 0) !== 1) g[rr]![cc] = 5;
  // Enemies patrol flat stretches away from the start and from ledges.
  const enemyP = 0.3 + 0.55 * d;
  for (const f of flats) {
    if (f.c0 < 14 || f.c1 > cols - 9 || f.c1 - f.c0 < 4) continue;
    if (!rng.chance(enemyP)) continue;
    const x = rng.int(f.c0 + 1, f.c1 - 1);
    const r = top(h[x]!) - 1;
    if (r > 0 && g[r]![x] === 0) g[r]![x] = 6;
  }
  return tag(g, 'platformer');
}

// ───────────────────────────── overworld ─────────────────────────────

export function overworld(colsIn: number, rowsIn: number, opts: { seed?: number; scale?: number } = {}): Grid {
  const cols = dim(colsIn, 64, 8, 2048), rows = dim(rowsIn, 40, 8, 2048);
  const scale = typeof opts.scale === 'number' && Number.isFinite(opts.scale) && opts.scale > 0 ? Math.min(8, opts.scale) : 1;
  const seed = hashSeed(['overworld', opts.seed ?? 1].join(':'));
  const elev = createNoise2(seed), moist = createNoise2(seed ^ 0x5bd1e995);
  const f = scale / 22;
  const g = fill(cols, rows, 0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const nx = (c / (cols - 1)) * 2 - 1, ny = (r / (rows - 1)) * 2 - 1;
      // Gentle island falloff keeps the map framed by water without forcing a single blob.
      const edge = Math.max(Math.abs(nx), Math.abs(ny));
      let e = (fbm(elev, c * f, r * f, 5) + 1) / 2;
      e = e * 1.08 - Math.pow(edge, 3) * 0.42 + 0.05;
      const m = (fbm(moist, c * f * 1.3 + 31.7, r * f * 1.3 - 12.1, 3) + 1) / 2;
      let v: number;
      if (e < 0.36) v = 0;
      else if (e < 0.41) v = 1;
      else if (e < 0.64) v = m > 0.54 ? 3 : 2;
      else if (e < 0.78) v = 4;
      else v = 5;
      g[r]![c] = v;
    }
  }
  return tag(g, 'overworld');
}
