import { describe, expect, it } from 'vitest';
import type { Timeline } from '../api';
import { createColorApi } from './color';
import { EASES, resolveEase } from './ease';
import { SeededRng } from './rng';
import { TweenSystem } from './tweens';

const color = createColorApi({ random: () => new SeededRng(1), warn: () => {} });

describe('color', () => {
  it('parses CSS formats', () => {
    expect(color.parse('#ff0000')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(color.parse('#0f08')).toMatchObject({ r: 0, g: 255, b: 0 });
    expect(color.parse('#0f08').a).toBeCloseTo(0.533, 2);
    expect(color.parse('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(color.parse('rgba(10, 20, 30, 0.25)')).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
    expect(color.parse('hsl(120, 100%, 50%)')).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(color.parse('rebeccapurple')).toEqual({ r: 102, g: 51, b: 153, a: 1 });
    expect(color.parse('transparent').a).toBe(0);
    const ok = color.parse('oklch(62.8% 0.2577 29.23)');
    expect(ok.r).toBeGreaterThan(250);
    expect(ok.g).toBeLessThan(5);
    expect(color.css({ r: 255, g: 128, b: 0, a: 1 })).toBe('#ff8000');
    expect(color.css({ r: 255, g: 128, b: 0, a: 0.5 })).toBe('rgba(255, 128, 0, 0.5)');
  });

  it('mixes in OKLab with exact endpoints', () => {
    expect(color.mix('#ff0000', '#0000ff', 0)).toBe('#ff0000');
    expect(color.mix('#ff0000', '#0000ff', 1)).toBe('#0000ff');
    const mid = color.parse(color.mix('#ff0000', '#0000ff', 0.5));
    const midRgb = color.parse(color.mix('#ff0000', '#0000ff', 0.5, 'rgb'));
    expect(midRgb).toMatchObject({ r: 128, g: 0, b: 128 });
    // OKLab midpoints are perceptually brighter than the muddy sRGB midpoint
    expect(mid.r + mid.g + mid.b).toBeGreaterThan(midRgb.r + midRgb.g + midRgb.b);
    expect(color.alpha('#fff', 0.5)).toBe('rgba(255, 255, 255, 0.5)');
  });

  it('lightens, darkens, ramps and has the palettes', () => {
    const base = color.parse('#3366cc');
    const light = color.parse(color.lighten('#3366cc', 0.2));
    const dark = color.parse(color.darken('#3366cc', 0.2));
    expect(light.r + light.g + light.b).toBeGreaterThan(base.r + base.g + base.b);
    expect(dark.r + dark.g + dark.b).toBeLessThan(base.r + base.g + base.b);
    const ramp = color.ramp(['#000000', '#ffffff']);
    expect(ramp(0)).toBe('#000000');
    expect(ramp(1)).toBe('#ffffff');
    expect(Object.keys(color.palettes).length).toBe(22);
    expect(color.palette('pico8').length).toBe(16);
    expect(color.palette('nope' as never)).toEqual(color.palette('sunset'));
    expect(color.parse(color.random(new SeededRng(3))).a).toBe(1);
  });

  it('never throws on garbage', () => {
    expect(color.parse('not-a-color' as string)).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(color.mix(undefined as never, '#fff', 0.5)).toMatch(/^#|rgba/);
  });
});

/** A clock the tests move by hand. */
function setup(loading = true) {
  const clock = { time: 0, engineTime: 0, loop: false, duration: undefined as number | undefined };
  const warnings: string[] = [];
  const errors: unknown[] = [];
  let isLoading = loading;
  const sys = new TweenSystem({
    clock,
    color,
    warn: (k) => warnings.push(k),
    onError: (e) => errors.push(e),
    defaultEase: () => EASES.linear,
    resolveEase: (e) => resolveEase(e, EASES.linear),
    nextRng: () => new SeededRng(9),
    loading: () => isLoading,
  });
  const at = (t: number) => {
    clock.time = t;
    clock.engineTime = t;
    sys.update();
  };
  return { clock, sys, at, warnings, errors, started: () => (isLoading = false) };
}

describe('timeline', () => {
  it('sequences with positions, labels and relative offsets', () => {
    const { sys, at } = setup();
    const a = { x: 0 };
    const b = { y: 0 };
    const c = { z: 0 };
    const tl = sys.timeline();
    tl.to(a, { x: 100 }, { duration: 1 })
      .to(b, { y: 10 }, { duration: 1 }) // '>' (after a)
      .label('mark', '+=0.5')
      .to(c, { z: 1 }, { duration: 0.5, at: 'mark' })
      .to(c, { z: 2 }, { duration: 0.5, at: '<' }); // starts with the previous child
    expect(tl.duration).toBeCloseTo(3);
    at(0.5);
    expect(a.x).toBeCloseTo(50);
    expect(b.y).toBe(0);
    at(1.5);
    expect(a.x).toBe(100);
    expect(b.y).toBeCloseTo(5);
    at(2.75);
    // both start at 'mark'; the later one records its start value after the earlier one rendered (as GSAP does)
    expect(c.z).toBeCloseTo(1.25);
    at(10);
    expect(c.z).toBe(2);
  });

  it('from() renders immediately and seek is idempotent both ways', () => {
    const { sys, at } = setup();
    const o = { alpha: 1, x: 50 };
    const tl = sys.timeline();
    tl.from(o, { alpha: 0 }, { duration: 1, at: 1 });
    expect(o.alpha).toBe(0); // immediate render before the clock ever ticks
    at(1.5);
    expect(o.alpha).toBeCloseTo(0.5);
    tl.seek(0.25);
    expect(o.alpha).toBe(0);
    tl.seek(2);
    expect(o.alpha).toBe(1);
    tl.seek(1.5);
    expect(o.alpha).toBeCloseTo(0.5);
  });

  it('fires callbacks only when crossed forward', () => {
    const { sys, at } = setup();
    const log: string[] = [];
    const o = { v: 0 };
    const tl = sys.timeline();
    tl.to(o, { v: 1 }, { duration: 1, onStart: () => log.push('start'), onComplete: () => log.push('done') }).call(() => log.push('call'), 1.5);
    tl.onComplete(() => log.push('tl'));
    at(0.5);
    at(1.2);
    at(2);
    expect(log).toEqual(['start', 'done', 'call', 'tl']);
    tl.seek(0); // backward: silent
    expect(log.length).toBe(4);
  });

  it('repeat + yoyo and nested/colour/unit props', () => {
    const { sys, at } = setup();
    const o = { pos: { x: 0 }, fill: '#000000', w: '10px' };
    const tl = sys.timeline();
    tl.to(o, { 'pos.x': 10, fill: '#ffffff', w: '30px' }, { duration: 1, repeat: 1, yoyo: true });
    expect(tl.duration).toBeCloseTo(2);
    at(0.5);
    expect(o.pos.x).toBeCloseTo(5);
    expect(o.w).toBe('20px');
    at(1.25);
    expect(o.pos.x).toBeCloseTo(7.5); // yoyo: going back
    at(2);
    expect(o.pos.x).toBe(0);
    expect(o.fill).toBe('#000000');
  });

  it('staggers across targets', () => {
    const { sys, at } = setup();
    const items = [{ y: 0 }, { y: 0 }, { y: 0 }];
    const tl = sys.timeline();
    tl.stagger(items, { y: 1 }, { duration: 1, each: 0.5 });
    expect(tl.duration).toBeCloseTo(2);
    at(1);
    expect(items.map((i) => +i.y.toFixed(3))).toEqual([1, 0.5, 0]);
  });

  it('accepts GSAP-style vars inside props and warns on bad input', () => {
    const { sys, at, warnings } = setup();
    const o = { x: 0 };
    sys.tween(o, { x: 10, duration: 2, ease: 'linear' } as never);
    at(1);
    expect(o.x).toBeCloseTo(5);
    const tl = sys.timeline();
    tl.to(null as never, { x: 1 });
    tl.to({ a: 1 }, { 'nope.deep': 1 } as never);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('pinned timelines replay after a rewind; relative ones play once', () => {
    const { sys, at, clock, started } = setup(true);
    const pinned = { v: 0 };
    sys.tween(pinned, { v: 1 }, { duration: 1 });
    started();
    const rel = { v: 0 };
    const t: Timeline = sys.tween(rel, { v: 1 }, { duration: 1 });
    expect(t).toBeTruthy();
    clock.loop = true;
    clock.duration = 4;
    at(2);
    expect(pinned.v).toBe(1);
    expect(rel.v).toBe(1);
    // loop wrap: clock time goes back to 0.5 while engine time keeps going
    sys.rewind();
    clock.time = 0.5;
    clock.engineTime = 2.5;
    sys.update();
    expect(pinned.v).toBeCloseTo(0.5);
    expect(rel.v).toBe(1);
  });
});
