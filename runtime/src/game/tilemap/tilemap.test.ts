import { describe, expect, test } from 'vitest';
import type { ModuleCtx } from '../context';
import { SheetRegistry } from '../sprites/sheet';
import { TilemapImpl } from './tilemap';
import * as gen from './generate';

function fakeMod(warnings: string[]): ModuleCtx {
  return {
    warn: (_key: string, msg: string) => void warnings.push(msg),
    report: (err: unknown) => {
      throw err;
    },
    k: { assets: { imageSync: () => undefined, has: () => false }, log: () => {} },
  } as unknown as ModuleCtx;
}

const make = (opts: ConstructorParameters<typeof TilemapImpl>[2], warnings: string[] = []) =>
  new TilemapImpl(fakeMod(warnings), new SheetRegistry(), opts);

describe('tilemap', () => {
  test('string rows + legend, queries and set()', () => {
    const warnings: string[] = [];
    const map = make(
      { tileSize: 32, data: ['#######', '#..=..#', '#.P..E#', '#######'], legend: { '#': 1, '=': 2, P: 3, E: 4 } },
      warnings,
    );
    expect([map.cols, map.rows]).toEqual([7, 4]);
    expect(map.get(0, 0)).toBe(1);
    expect(map.get(3, 1)).toBe(2);
    expect(map.find(3)).toEqual([{ col: 2, row: 2 }]);
    expect(map.find(4)).toEqual([{ col: 5, row: 2 }]);
    expect(map.isSolid(0, 0)).toBe(true);
    expect(map.isSolid(1, 1)).toBe(false);
    expect(map.isSolid(3, 1)).toBe(true); // one-way platform (side view) counts as solid
    expect(map.isSolid(2, 2)).toBe(false); // markers 3–6 are not solid
    expect(map.solidAt(5, 5)).toBe(true);
    expect(map.solidAt(40, 40)).toBe(false);
    expect(map.toCell(70, 40)).toEqual({ col: 2, row: 1 });
    expect(map.toWorld(2, 1)).toEqual({ x: 80, y: 48 });
    expect(map.width).toBe(224);
    map.set(2, 1, 1);
    expect(map.isSolid(2, 1)).toBe(true);
    expect(map.at(80, 48)).toBe(1);
    expect(warnings).toEqual([]);
  });

  test('number[][] data, outside cells read as empty, bad input warns once and falls back', () => {
    const warnings: string[] = [];
    const map = make({ tileSize: 16, data: [[1, 1, 1], [0, 'x' as unknown as number, 0]] }, warnings);
    expect(map.get(1, 1)).toBe(0);
    expect(map.get(-1, 0)).toBe(0);
    expect(map.isSolid(99, 99)).toBe(false);
    expect(warnings.length).toBe(1);
    const empty = make({ tileSize: 16 } as never, warnings);
    expect([empty.cols, empty.rows]).toEqual([1, 1]);
    const chars = make({ tileSize: 16, data: ['#?#'] }, warnings);
    expect(chars.get(1, 0)).toBe(0);
    expect(warnings.some((w) => w.includes("'#'"))).toBe(true);
  });

  test('A* path goes around walls and ends exactly at the target', () => {
    const map = make({
      tileSize: 10,
      view: 'top',
      data: ['..........', '.########.', '..........', '.########.', '..........'],
      legend: { '#': 1 },
    });
    const to = { x: 13, y: 47 };
    const path = map.path({ x: 5, y: 5 }, to);
    expect(path.length).toBeGreaterThan(1);
    expect(path[path.length - 1]).toEqual(to);
    for (const p of path) expect(map.solidAt(p.x, p.y)).toBe(false);
    // Every straight segment between waypoints stays off the walls.
    let prev = { x: 5, y: 5 };
    for (const p of path) {
      for (let s = 0; s <= 20; s++) {
        const x = prev.x + ((p.x - prev.x) * s) / 20, y = prev.y + ((p.y - prev.y) * s) / 20;
        expect(map.solidAt(x, y)).toBe(false);
      }
      prev = p;
    }
    const walled = make({ tileSize: 10, data: ['.#.', '##.', '...'], legend: { '#': 1 } });
    expect(walled.path({ x: 5, y: 5 }, { x: 25, y: 25 })).toEqual([]);
  });

  test('generated maps: the view follows the generator', () => {
    expect(make({ tileSize: 32, data: gen.platformer(60, 14, { seed: 2 }) }).view).toBe('side');
    expect(make({ tileSize: 32, data: gen.dungeon(40, 30, { seed: 2 }) }).view).toBe('top');
    const m = make({ tileSize: 32, data: gen.maze(21, 21, { seed: 3 }) });
    expect(m.view).toBe('top');
    m.view = 'side';
    expect(m.view).toBe('side');
  });
});
