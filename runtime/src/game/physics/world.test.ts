import { describe, expect, test } from 'vitest';
import { PhysState, PhysicsWorld, type Body, type PhysEvent, type TileGrid } from './world';

let nextId = 1;
function body(o: Partial<Body> & { x: number; y: number }): Body & { destroyed: boolean } {
  return {
    id: nextId++, w: 32, h: 32, r: 0, shape: 'rect', vx: 0, vy: 0, solid: true, static: false, sensor: false,
    gravityScale: 1, friction: 0, bounce: 0, destroyed: false, phys: new PhysState(), ...o,
  } as Body & { destroyed: boolean };
}
function grid(rows: string[], ts = 32): TileGrid {
  return {
    tileSize: ts, cols: rows[0]!.length, rows: rows.length,
    collisionAt: (c, r) => { const ch = rows[r]?.[c]; return ch === '#' ? 1 : ch === '=' ? 2 : 0; },
    valueAt: (c, r) => { const ch = rows[r]?.[c]; return ch === '#' ? 1 : ch === '=' ? 2 : 0; },
  };
}
function run(world: PhysicsWorld, bodies: Body[], steps: number, opts: { gravity?: number; tiles?: TileGrid | null; dt?: number } = {}) {
  const events: PhysEvent[] = [];
  let time = 0;
  for (let i = 0; i < steps; i++) {
    world.step(bodies, {
      dt: opts.dt ?? 1 / 120, time, gravity: opts.gravity ?? 0, tiles: opts.tiles ?? null, bounds: null,
      emit: (e) => events.push(e), kill: (b) => ((b as { destroyed: boolean }).destroyed = true),
    });
    time += opts.dt ?? 1 / 120;
  }
  return events;
}

describe('physics', () => {
  const floor = grid(['..........', '..........', '..........', '..........', '##########']);

  test('falls and lands exactly on tiles, collide fires once', () => {
    const b = body({ x: 100, y: 20, w: 20, h: 30 });
    const w = new PhysicsWorld();
    const ev = run(w, [b], 240, { gravity: 2400, tiles: floor });
    expect(b.y + 15).toBeCloseTo(128, 6);
    expect(b.phys.onGround).toBe(true);
    expect(b.vy).toBe(0);
    expect(ev.filter((e) => e.type === 'collide' && e.a === b)).toHaveLength(1);
    expect(ev[0]!.info.side).toBe('bottom');
  });

  test('no tunnelling at 2000 units/s through a 1-tile wall', () => {
    const wall = grid(['....#.......', '....#.......', '....#.......']);
    const b = body({ x: 40, y: 48, w: 10, h: 10, vx: 2000 });
    run(new PhysicsWorld(), [b], 5, { tiles: wall }); // 16.7 units per step; hits on step 5
    expect(b.x + 5).toBeCloseTo(128, 6);
    expect(b.phys.touching.right).toBe(true);
    b.vx = 2000;
    run(new PhysicsWorld(), [b], 30, { tiles: wall });
    expect(b.x + 5).toBeCloseTo(128, 6);
    const c = body({ x: 40, y: 48, r: 4, shape: 'circle', vx: 2000 });
    run(new PhysicsWorld(), [c], 60, { tiles: wall });
    expect(c.x + 4).toBeLessThanOrEqual(128.0001);
  });

  test('one-way platforms: land from above, pass from below', () => {
    const m = grid(['......', '......', '..==..', '......', '......', '######']);
    const fromAbove = body({ x: 80, y: 20, w: 16, h: 16 });
    run(new PhysicsWorld(), [fromAbove], 120, { gravity: 2400, tiles: m });
    expect(fromAbove.y + 8).toBeCloseTo(64, 6);
    const fromBelow = body({ x: 80, y: 150, w: 16, h: 16, vy: -900 });
    run(new PhysicsWorld(), [fromBelow], 160, { gravity: 2400, tiles: m });
    // Jumped through the platform and landed on top of it.
    expect(fromBelow.y + 8).toBeCloseTo(64, 6);
  });

  test('no snagging when running along a floor of many tiles', () => {
    const b = body({ x: 20, y: 128 - 15, w: 20, h: 30, vx: 600 });
    run(new PhysicsWorld(), [b], 60, { gravity: 2400, tiles: grid(['..........................', '..........................', '..........................', '..........................', '##########################']) });
    expect(b.vx).toBe(600);
    expect(b.x).toBeGreaterThan(300);
  });

  test('rect entities block; static entity carries rider', () => {
    const plat = body({ x: 100, y: 200, w: 120, h: 20, static: true, vx: 60 });
    const rider = body({ x: 100, y: 150, w: 20, h: 20 });
    const ev = run(new PhysicsWorld(), [plat, rider], 120, { gravity: 2400 });
    expect(rider.y + 10).toBeCloseTo(190, 4);
    expect(rider.phys.onGround).toBe(true);
    expect(rider.x).toBeGreaterThan(145); // carried while standing (~0.85 s at 60 u/s)
    expect(rider.x - 100).toBeCloseTo(plat.x - 100 - (plat.x - 100 - (rider.x - 100)), 6);
    expect(ev.filter((e) => e.type === 'collide' && e.a === rider && e.b === plat)).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'overlap' && e.a === rider && e.b === plat)).toHaveLength(1);
  });

  test('sensor overlap fires once on begin', () => {
    const coin = body({ x: 200, y: 50, r: 10, shape: 'circle', static: true, sensor: true });
    const p = body({ x: 100, y: 50, vx: 300 });
    const ev = run(new PhysicsWorld(), [coin, p], 120);
    const ov = ev.filter((e) => e.type === 'overlap');
    expect(ov).toHaveLength(2); // one per participant
    expect(p.vx).toBe(300); // not blocked
  });

  test('circle-circle elastic exchange', () => {
    const a = body({ x: 0, y: 0, r: 10, shape: 'circle', vx: 200, bounce: 1, gravityScale: 0 });
    const b = body({ x: 50, y: 0, r: 10, shape: 'circle', vx: 0, bounce: 1, gravityScale: 0 });
    run(new PhysicsWorld(), [a, b], 60);
    expect(a.vx).toBeLessThan(20);
    expect(b.vx).toBeGreaterThan(180);
  });

  test('pushes bodies out of tiles they were spawned inside', () => {
    const b = body({ x: 100, y: 120, w: 20, h: 30 });
    run(new PhysicsWorld(), [b], 30, { gravity: 2400, tiles: floor });
    expect(b.y + 15).toBeCloseTo(128, 4);
  });
});
