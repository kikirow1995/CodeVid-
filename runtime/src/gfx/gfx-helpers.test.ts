import { describe, expect, it } from 'vitest';
import { splitTimes, wordSchedule } from './captions';
import { parseSvgPath, type PathSink } from './draw/svgpath';
import { PRESETS, PRESET_NAMES, isPreset } from './particles/presets';
import { TEXT_EFFECTS, entrance, exitMotion, isEffect, makeFx, scrambleChar, type FxEnv } from './text/effects';
import { css, darken, lighten, parseColor } from './util/color';
import { inOutCubic, outBack, outBounce, outCubic, outElastic, outExpo } from './util/ease';
import { Lru } from './util/lru';
import { clamp, num, range, smoothstep } from './util/num';
import { hash3, hashString, mulberry32, noise1 } from './util/rng';

describe('gfx util', () => {
  it('num/clamp/range/smoothstep tolerate junk', () => {
    expect(num('12', 3)).toBe(3);
    expect(num(NaN, 3)).toBe(3);
    expect(num(Infinity, 3)).toBe(3);
    expect(num(5, 3)).toBe(5);
    expect(clamp(5, 0, 1)).toBe(1);
    expect(range(4, [1, 2])).toEqual([4, 4]);
    expect(range([1, 'x'], [7, 8])).toEqual([1, 1]);
    expect(range('nope', [7, 8])).toEqual([7, 8]);
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
  });

  it('seeded rng is deterministic and in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const sa = Array.from({ length: 50 }, a);
    expect(Array.from({ length: 50 }, b)).toEqual(sa);
    expect(Array.from({ length: 50 }, c)).not.toEqual(sa);
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    expect(hash3(1, 2, 3)).toBe(hash3(1, 2, 3));
    expect(hash3(1, 2, 3)).not.toBe(hash3(3, 2, 1));
    expect(hashString('abc')).toBe(hashString('abc'));
    for (let x = 0; x < 20; x += 0.37) {
      const n = noise1(x, 7);
      expect(n).toBeGreaterThanOrEqual(-1);
      expect(n).toBeLessThanOrEqual(1);
      expect(noise1(x, 7)).toBe(n);
    }
  });

  it('eases hit their endpoints', () => {
    for (const e of [outCubic, inOutCubic, outExpo, outBounce, outElastic, (t: number) => outBack(t)]) {
      expect(e(0)).toBeCloseTo(0, 6);
      expect(e(1)).toBeCloseTo(1, 6);
    }
  });

  it('parses colors and rejects junk', () => {
    expect(parseColor('#ff0000')).toMatchObject({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('#0f08')).toMatchObject({ r: 0, g: 255, b: 0 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toMatchObject({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('white')).toMatchObject({ r: 255, g: 255, b: 255 });
    expect(parseColor('not a color')).toBeNull();
    expect(parseColor(42)).toBeNull();
    const red = parseColor('#ff0000')!;
    expect(css(red)).toMatch(/255/);
    const w = lighten(red, 1);
    const k = darken(red, 1);
    expect([w.r, w.g, w.b].map(Math.round)).toEqual([255, 255, 255]);
    expect([k.r, k.g, k.b].map(Math.round)).toEqual([0, 0, 0]);
  });

  it('lru evicts the least recently used entry', () => {
    const l = new Lru<string, number>(2);
    l.set('a', 1);
    l.set('b', 2);
    expect(l.get('a')).toBe(1);
    l.set('c', 3);
    expect(l.get('b')).toBeUndefined();
    expect(l.get('a')).toBe(1);
    expect(l.get('c')).toBe(3);
  });
});

describe('svg path parser', () => {
  function record(d: string): { ok: boolean; ops: string[] } {
    const ops: string[] = [];
    const f = (v: number) => Math.round(v * 100) / 100;
    const sink: PathSink = {
      moveTo: (x, y) => ops.push(`M${f(x)},${f(y)}`),
      lineTo: (x, y) => ops.push(`L${f(x)},${f(y)}`),
      bezierCurveTo: (_a, _b, _c, _d, x, y) => ops.push(`C${f(x)},${f(y)}`),
      quadraticCurveTo: (_a, _b, x, y) => ops.push(`Q${f(x)},${f(y)}`),
      closePath: () => ops.push('Z'),
    };
    return { ok: parseSvgPath(d, sink), ops };
  }

  it('handles absolute, relative and implicit commands', () => {
    expect(record('M0 0 L10 0 L10 10 Z').ops).toEqual(['M0,0', 'L10,0', 'L10,10', 'Z']);
    expect(record('m5 5 l10 0 0 10 h-10 v-10z').ops).toEqual(['M5,5', 'L15,5', 'L15,15', 'L5,15', 'L5,5', 'Z']);
    expect(record('M0,0 10,10').ops).toEqual(['M0,0', 'L10,10']);
    expect(record('M0-5.5.5 1').ops).toEqual(['M0,-5.5', 'L0.5,1']);
  });

  it('handles curves and arcs', () => {
    const c = record('M0 0 C10 0 20 10 20 20 S40 40 40 20 Q50 0 60 20 T80 20');
    expect(c.ops[0]).toBe('M0,0');
    expect(c.ops.filter((o) => o.startsWith('C')).length).toBe(2);
    expect(c.ops.filter((o) => o.startsWith('Q')).length).toBe(2);
    expect(c.ops[c.ops.length - 1]).toBe('Q80,20');
    const a = record('M0 0 A50 50 0 0 1 100 0');
    expect(a.ops[a.ops.length - 1]).toBe('C100,0');
  });

  it('reports malformed data without throwing', () => {
    expect(() => record('M0 0 L foo')).not.toThrow();
    expect(record('M0 0 L foo').ok).toBe(false);
    expect(() => record('Z Z 1 2 3')).not.toThrow();
  });
});

describe('caption timing', () => {
  it('splits time by weight and ends exactly at the end', () => {
    const s = splitTimes(1, 4, [10, 20]);
    expect(s[0][0]).toBe(1);
    expect(s[0][1]).toBeCloseTo(2, 6);
    expect(s[1]).toEqual([s[0][1], 4]);
  });

  it('word schedule is cumulative and normalized', () => {
    const w = wordSchedule('one two three');
    expect(w.length).toBe(3);
    expect(w[2]).toBe(1);
    expect(w[0]).toBeLessThan(w[1]);
    expect(wordSchedule('')).toEqual([]);
  });
});

describe('text effects', () => {
  const env: FxEnv = { size: 100, advance: 60, t: 1.234, seed: 7 } as FxEnv;

  it('lists exactly the 20 contract effects', () => {
    expect(TEXT_EFFECTS.length).toBe(20);
    expect(new Set(TEXT_EFFECTS).size).toBe(20);
    expect(isEffect('glitch')).toBe(true);
    expect(isEffect('explode')).toBe(false);
  });

  it('every entrance settles to identity at p = 1 and is hidden at p = 0', () => {
    for (const e of TEXT_EFFECTS) {
      const o = makeFx();
      entrance(e, 1, 3, env, o);
      expect([e, o.dx, o.dy, o.sx, o.sy, o.rot, o.alpha, o.blur]).toEqual([e, 0, 0, 1, 1, 0, 1, 0]);
      expect(o.scramble).toBe(false);
      if (e === 'none' || e === 'highlight') continue;
      const z = makeFx();
      entrance(e, 0, 3, env, z);
      expect([e, z.alpha]).toEqual([e, 0]);
    }
  });

  it('entrance values stay finite mid-way', () => {
    for (const e of TEXT_EFFECTS) {
      for (const p of [0.01, 0.2, 0.5, 0.8, 0.99]) {
        const o = makeFx();
        entrance(e, p, 2, env, o);
        for (const v of [o.dx, o.dy, o.sx, o.sy, o.rot, o.alpha, o.blur]) expect(Number.isFinite(v)).toBe(true);
        expect(o.alpha).toBeGreaterThanOrEqual(0);
        expect(o.alpha).toBeLessThanOrEqual(1);
      }
    }
  });

  it('directional exits continue the motion', () => {
    const o = makeFx();
    expect(exitMotion('slideUp', 0.5, 0, env, o)).toBe(true);
    expect(o.dy).toBeLessThan(0);
    const p = makeFx();
    expect(exitMotion('pop', 0.5, 0, env, p)).toBe(false);
  });

  it('scramble keeps spaces and case class, deterministically', () => {
    expect(scrambleChar(' ', 0, 1, 3)).toBe(' ');
    const a = scrambleChar('A', 2, 0.5, 9);
    expect(a).toBe(scrambleChar('A', 2, 0.5, 9));
    expect(a).toMatch(/^[A-Z0-9#%&*+=?@$]$/);
    expect(scrambleChar('q', 2, 0.5, 9)).not.toMatch(/[A-Z]/);
  });
});

describe('particle presets', () => {
  it('defines all 23 contract presets with sane systems', () => {
    expect(PRESET_NAMES.length).toBe(23);
    for (const name of PRESET_NAMES) {
      expect(isPreset(name)).toBe(true);
      const def = PRESETS[name];
      expect(def.systems.length).toBeGreaterThan(0);
      expect(def.primary ?? 0).toBeLessThan(def.systems.length);
      for (const s of def.systems) {
        const life = s.life as [number, number];
        expect(life[0]).toBeGreaterThan(0);
        expect(life[1]).toBeGreaterThanOrEqual(life[0]);
        expect((s.rate ?? 0) > 0 || (s.burst ?? 0) > 0).toBe(true);
      }
    }
    expect(isPreset('toString')).toBe(false);
  });
});
