import { describe, expect, test } from 'vitest';
import { caves, dungeon, maze, overworld, platformer, platformerReachable, genKindOf } from './generate';
import { findPath } from './path';

function count(g: number[][], v: number): number {
  let n = 0;
  for (const row of g) for (const x of row) if (x === v) n++;
  return n;
}
function cellsOf(g: number[][], v: number): { col: number; row: number }[] {
  const out: { col: number; row: number }[] = [];
  g.forEach((row, r) => row.forEach((x, c) => x === v && out.push({ col: c, row: r })));
  return out;
}
function connected(g: number[][], open: (v: number) => boolean): boolean {
  const rows = g.length, cols = g[0]!.length;
  const all = [] as number[];
  g.forEach((row, r) => row.forEach((x, c) => open(x) && all.push(r * cols + c)));
  if (!all.length) return false;
  const seen = new Set([all[0]!]);
  const q = [all[0]!];
  while (q.length) {
    const cur = q.pop()!;
    const r = Math.floor(cur / cols), c = cur % cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc!, nr = r + dr!;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || !open(g[nr]![nc]!)) continue;
      const k = nr * cols + nc;
      if (!seen.has(k)) { seen.add(k); q.push(k); }
    }
  }
  return seen.size === all.length;
}

describe('generators', () => {
  test('deterministic per seed, different across seeds', () => {
    expect(JSON.stringify(caves(40, 30, { seed: 3 }))).toBe(JSON.stringify(caves(40, 30, { seed: 3 })));
    expect(JSON.stringify(caves(40, 30, { seed: 3 }))).not.toBe(JSON.stringify(caves(40, 30, { seed: 4 })));
    expect(JSON.stringify(platformer(100, 18, { seed: 9 }))).toBe(JSON.stringify(platformer(100, 18, { seed: 9 })));
    expect(genKindOf(maze(21, 21))).toBe('maze');
    expect(Object.keys(maze(21, 21))).toHaveLength(21);
  });

  test('caves are connected with borders', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const g = caves(50, 34, { seed });
      expect(g).toHaveLength(34);
      expect(g[0]!.every((v) => v === 1)).toBe(true);
      expect(connected(g, (v) => v === 0)).toBe(true);
      expect(count(g, 0)).toBeGreaterThan(50 * 34 * 0.2);
    }
  });

  test('maze is a perfect connected maze', () => {
    const g = maze(31, 21, { seed: 5 });
    expect(connected(g, (v) => v === 0)).toBe(true);
    // perfect maze on 15x10 cells: open cells = 2*cells - 1
    expect(count(g, 0)).toBe(2 * 15 * 10 - 1);
  });

  test('dungeon has one start, one exit, connected floors', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const g = dungeon(56, 36, { seed, rooms: 9 });
      expect(count(g, 3)).toBe(1);
      expect(count(g, 4)).toBe(1);
      expect(connected(g, (v) => v !== 1)).toBe(true);
      const s = cellsOf(g, 3)[0]!, e = cellsOf(g, 4)[0]!;
      expect(Math.abs(s.col - e.col) + Math.abs(s.row - e.row)).toBeGreaterThan(8);
    }
  });

  test('platformer: start → goal reachable, has coins and enemies', () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (const difficulty of [0, 0.5, 1]) {
        const g = platformer(140, 18, { seed, difficulty });
        const s = cellsOf(g, 3), e = cellsOf(g, 4);
        expect(s).toHaveLength(1);
        expect(e).toHaveLength(1);
        expect(platformerReachable(g, s[0]!, e[0]!)).toBe(true);
        expect(count(g, 5)).toBeGreaterThan(5);
      }
    }
    const g = platformer(160, 18, { seed: 2, difficulty: 0.8 });
    expect(count(g, 6)).toBeGreaterThan(0);
  });

  test('overworld uses all biomes on a big map', () => {
    const g = overworld(96, 64, { seed: 7 });
    const seen = new Set(g.flat());
    for (const v of [0, 1, 2, 3, 4]) expect(seen.has(v)).toBe(true);
  });
});

describe('A*', () => {
  test('finds a path through a maze and respects walls', () => {
    const g = maze(21, 21, { seed: 2 });
    const blocked = (c: number, r: number) => g[r]?.[c] !== 0;
    const p = findPath({ col: 1, row: 1 }, { col: 19, row: 19 }, 21, 21, blocked, { smooth: false });
    expect(p.length).toBeGreaterThan(10);
    expect(p[0]).toEqual({ col: 1, row: 1 });
    expect(p[p.length - 1]).toEqual({ col: 19, row: 19 });
    for (const c of p) expect(blocked(c.col, c.row)).toBe(false);
    for (let i = 1; i < p.length; i++) {
      expect(Math.abs(p[i]!.col - p[i - 1]!.col) + Math.abs(p[i]!.row - p[i - 1]!.row)).toBe(1);
    }
  });
  test('returns [] when enclosed', () => {
    const g = [
      [0, 1, 0],
      [1, 1, 0],
      [0, 0, 0],
    ];
    const blocked = (c: number, r: number) => g[r]?.[c] !== 0;
    expect(findPath({ col: 0, row: 0 }, { col: 2, row: 2 }, 3, 3, blocked)).toEqual([]);
  });
  test('smoothing removes intermediate waypoints in open space', () => {
    const blocked = () => false;
    const p = findPath({ col: 0, row: 0 }, { col: 9, row: 3 }, 10, 10, blocked);
    expect(p).toEqual([{ col: 0, row: 0 }, { col: 9, row: 3 }]);
  });
});
