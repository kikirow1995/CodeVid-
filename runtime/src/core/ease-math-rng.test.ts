import { describe, expect, it } from 'vitest';
import { EASES, EASE_NAMES, bezier, createEaseApi, parseEase, resolveEase, spring, steps } from './ease';
import { math } from './math';
import { SeededRng, hashString } from './rng';
import { createNoise } from './noise';

describe('ease', () => {
  it('every named ease maps 0→0 and 1→1', () => {
    expect(EASE_NAMES.length).toBe(31);
    for (const n of EASE_NAMES) {
      expect(EASES[n](0)).toBeCloseTo(0, 6);
      expect(EASES[n](1)).toBeCloseTo(1, 6);
    }
  });

  it('parses names written for other libraries', () => {
    const p = (s: string) => parseEase(s)!;
    expect(p('power2.out')(0.3)).toBeCloseTo(EASES.outCubic(0.3), 9);
    expect(p('power1.inOut')(0.3)).toBeCloseTo(EASES.inOutQuad(0.3), 9);
    expect(p('easeInOutCubic')(0.7)).toBeCloseTo(EASES.inOutCubic(0.7), 9);
    expect(p('Quadratic.InOut')(0.2)).toBeCloseTo(EASES.inOutQuad(0.2), 9);
    expect(p('sine.in')(0.5)).toBeCloseTo(EASES.inSine(0.5), 9);
    expect(p('ease-in-out')(0.5)).toBeCloseTo(0.5, 2);
    expect(p('cubic-bezier(0.25, 0.1, 0.25, 1)')(1)).toBeCloseTo(1, 6);
    expect(p('back.out(1.7)')(1)).toBeCloseTo(1, 6);
    expect(p('elastic.out(1, 0.3)')(1)).toBeCloseTo(1, 6);
    expect(p('steps(4)')(0.3)).toBeCloseTo(0.25, 9);
    expect(parseEase('definitelyNotAnEase')).toBeNull();
  });

  it('resolveEase warns once-per-name and falls back', () => {
    const warned: string[] = [];
    const fn = resolveEase('nope' as never, EASES.linear, (k) => warned.push(k));
    expect(fn(0.25)).toBe(0.25);
    expect(warned).toEqual(['ease:nope']);
    expect(resolveEase((t: number) => t * t, EASES.linear)(0.5)).toBe(0.25);
  });

  it('spring, steps and bezier are normalized', () => {
    const s = spring(100, 10);
    expect(s(0)).toBeCloseTo(0, 6);
    expect(s(1)).toBeCloseTo(1, 6);
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => s(i / 49)))).toBeGreaterThan(1); // overshoots
    expect(steps(5)(0.99)).toBeCloseTo(0.8, 9);
    expect(steps(5)(1)).toBe(1);
    const b = bezier(0.42, 0, 0.58, 1);
    expect(b(0.5)).toBeCloseTo(0.5, 4);
    expect(b(0.2)).toBeLessThan(0.2);
  });

  it('CV.ease api exposes names and helpers', () => {
    const api = createEaseApi(() => EASES.outCubic, () => {});
    expect(typeof api.outBounce).toBe('function');
    expect(api.easeOutBounce).toBe(api.outBounce); // the name most other libraries use
    expect(api.get(undefined)(0.5)).toBeCloseTo(EASES.outCubic(0.5), 9);
    expect(api.get('inQuad')(0.5)).toBeCloseTo(0.25, 9);
    expect(api.steps(2)(0.6)).toBe(0.5);
  });
});

describe('math', () => {
  it('basic helpers', () => {
    expect(math.lerp(0, 10, 0.25)).toBe(2.5);
    expect(math.clamp(5, 0, 1)).toBe(1);
    expect(math.clamp(-1)).toBe(0);
    expect(math.map(5, 0, 10, 100, 200)).toBe(150);
    expect(math.map(20, 0, 10, 0, 1, true)).toBe(1);
    expect(math.mod(-1, 5)).toBe(4);
    expect(math.wrap(12, 0, 10)).toBe(2);
    expect(math.pingpong(3, 2)).toBe(1);
    expect(math.fract(2.75)).toBeCloseTo(0.75);
    expect(math.smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(math.approach(0, 10, 3)).toBe(3);
    expect(math.approach(9, 10, 3)).toBe(10);
    expect(math.dist(0, 0, 3, 4)).toBe(5);
    expect(math.deg(Math.PI)).toBeCloseTo(180);
  });

  it('damp is frame-rate independent', () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = math.damp(a, 1, 5, 1 / 60);
    let b = 0;
    for (let i = 0; i < 30; i++) b = math.damp(b, 1, 5, 1 / 30);
    expect(a).toBeCloseTo(b, 9);
  });

  it('splines pass through their end points', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 20, y: 0 },
    ];
    expect(math.spline(pts, 0)).toEqual({ x: 0, y: 0 });
    const end = math.spline(pts, 1);
    expect(end.x).toBeCloseTo(20);
    expect(end.y).toBeCloseTo(0);
    expect(math.bezier({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }, 0.5).y).toBeCloseTo(0.75);
  });
});

describe('rng', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const c = new SeededRng(43);
    const sa = Array.from({ length: 8 }, () => a.next());
    expect(Array.from({ length: 8 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 8 }, () => c.next())).not.toEqual(sa);
    expect(new SeededRng('hello').next()).toBe(new SeededRng('hello').next());
    expect(hashString('a')).not.toEqual(hashString('b'));
  });

  it('ranges are respected', () => {
    const r = new SeededRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const n = r.int(1, 6);
      expect(Number.isInteger(n)).toBe(true);
      seen.add(n);
      const f = r.float(-2, 3);
      expect(f).toBeGreaterThanOrEqual(-2);
      expect(f).toBeLessThan(3);
      const p = r.inCircle(10);
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(10);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.pick([] as number[])).toBeUndefined();
    const arr = [1, 2, 3, 4, 5];
    expect(r.shuffle(arr).slice().sort()).toEqual([1, 2, 3, 4, 5]);
    let sum = 0;
    for (let i = 0; i < 4000; i++) sum += r.gaussian(10, 2);
    expect(sum / 4000).toBeCloseTo(10, 0);
  });
});

describe('noise', () => {
  it('is seeded, bounded and smooth', () => {
    const n1 = createNoise(1);
    const n2 = createNoise(1);
    const n3 = createNoise(2);
    let diff = 0;
    for (let i = 0; i < 500; i++) {
      const x = i * 0.137;
      const y = i * 0.071;
      const v = n1.simplex2(x, y);
      expect(v).toBe(n2.simplex2(x, y));
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(n1.simplex3(x, y, 0.5))).toBeLessThanOrEqual(1);
      expect(Math.abs(n1.fbm2(x, y))).toBeLessThanOrEqual(1);
      const r = n1.ridged2(x, y);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
      const w = n1.worley2(x, y);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      diff += Math.abs(v - n3.simplex2(x, y));
    }
    expect(diff).toBeGreaterThan(1);
    // continuity: tiny steps give tiny changes
    expect(Math.abs(n1.simplex2(1.5, 2.5) - n1.simplex2(1.5001, 2.5))).toBeLessThan(0.01);
    n1.seed(2);
    expect(n1.simplex2(0.3, 0.7)).toBe(n3.simplex2(0.3, 0.7));
  });

  it('curl2 is divergence-free (numerically)', () => {
    const n = createNoise(5);
    const e = 1e-3;
    for (const [x, y] of [
      [0.3, 0.4],
      [2.1, -1.7],
      [10.5, 3.3],
    ]) {
      const dx = (n.curl2(x + e, y).x - n.curl2(x - e, y).x) / (2 * e);
      const dy = (n.curl2(x, y + e).y - n.curl2(x, y - e).y) / (2 * e);
      expect(Math.abs(dx + dy)).toBeLessThan(0.05);
    }
  });
});
