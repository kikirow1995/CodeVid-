import { describe, expect, it } from 'vitest';
import type { CVApi, Emitter, Node2D, ParticlePreset } from '../api';
import type { Kernel } from '../kernel';
import { installGfx } from './index';
import { PRESET_NAMES, PRESETS } from './particles/presets';

type PhaseFn = (ctx: CanvasRenderingContext2D, t: number, dt: number) => void;

/** Just enough kernel for installGfx (happy-dom: no 2D canvas, no stage — nothing is drawn). */
function mockKernel(seed = 1234) {
  const cv: Record<string, unknown> = {};
  const phases: Record<string, { fn: PhaseFn; order: number }[]> = {};
  const events: Record<string, (() => void)[]> = {};
  const logs: string[] = [];
  const clock = { time: 0, dt: 0, frame: 0, fastForwarding: false };
  const k = {
    cv,
    clock,
    uses: {} as Record<string, unknown>,
    services: {} as Record<string, unknown>,
    fontsFailed: [] as string[],
    boot: { seed },
    define: (key: string, value: unknown) => {
      cv[key] = value;
    },
    defineGetter: (key: string, get: () => unknown) => {
      Object.defineProperty(cv, key, { get, configurable: true });
    },
    on: (phase: string, fn: PhaseFn, order = 0) => {
      const list = (phases[phase] ??= []);
      const entry = { fn, order };
      list.push(entry);
      list.sort((a, b) => a.order - b.order);
      return () => list.splice(list.indexOf(entry), 1);
    },
    onEvent: (ev: string, fn: () => void) => {
      (events[ev] ??= []).push(fn);
      return () => undefined;
    },
    currentStage: null,
    /** Stage requests (CV.scenes.go creates the stage like CV.onDraw does); nothing is drawn here. */
    stageRequests: 0,
    stage: () => {
      k.stageRequests++;
      return null;
    },
    assets: { has: () => false, list: () => [], imageSync: () => undefined, get: () => undefined, missing: new Set() },
    log: (level: string, ...args: unknown[]) => logs.push(`${level} ${args.join(' ')}`),
    reportError: (e: unknown) => logs.push(`error ${e instanceof Error ? e.message : String(e)}`),
    hold: () => undefined,
    started: new Promise<void>(() => undefined),
    driver: { addBarrier: () => undefined },
    real: { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (id: number) => clearTimeout(id) },
  };
  installGfx(k as unknown as Kernel);
  const step = (dt = 1 / 60) => {
    clock.time += dt;
    clock.dt = dt;
    clock.frame++;
    for (const { fn } of [...(phases.update ?? [])]) fn(null as unknown as CanvasRenderingContext2D, clock.time, dt);
  };
  const run = (seconds: number) => {
    const n = Math.round(seconds * 60);
    for (let i = 0; i < n; i++) step();
  };
  const emit = (ev: string) => (events[ev] ?? []).forEach((f) => f());
  return { k, cv: cv as unknown as CVApi, logs, clock, step, run, emit };
}

const warns = (logs: string[]) => logs.filter((l) => l.startsWith('warn'));

describe('gfx install', () => {
  it('defines the CV surface and kernel services', () => {
    const { cv, k } = mockKernel();
    for (const key of ['draw', 'fonts', 'text', 'add', 'remove', 'group', 'shape', 'sprite', 'node', 'particles', 'camera', 'scenes', 'captions']) {
      expect(cv[key as keyof CVApi], key).toBeDefined();
    }
    const gfx = k.services.gfx as Record<string, unknown>;
    expect(typeof gfx.renderNode).toBe('function');
    expect(typeof gfx.updateNode).toBe('function');
    expect(typeof gfx.detach).toBe('function');
    expect(k.services.captions).toBe(cv.captions);
    expect(cv.fonts.stacks.display).toMatch(/\S/);
    expect(cv.text.effects.length).toBe(20);
  });
});

describe('display list', () => {
  it('runs node updates in the update phase and supports groups, remove and destroy', () => {
    const { cv, step } = mockKernel();
    const seen: number[] = [];
    const n = cv.node(() => undefined, { update: (_dt, t) => seen.push(t) });
    step();
    step();
    expect(seen.length).toBe(2);

    const g = cv.group({ x: 10 });
    const a = g.add(cv.node(() => undefined));
    const b = g.add(cv.shape('circle', { r: 20 }));
    expect(g.children).toEqual([a, b]);
    cv.remove(a);
    expect(a.destroyed).toBe(false);
    expect(g.children).toEqual([b]);
    g.destroy();
    expect(g.destroyed).toBe(true);
    expect(b.destroyed).toBe(true);
    n.destroy();
    step();
    expect(seen.length).toBe(2);
  });

  it('updateNode advances a detached node (movie composer service)', () => {
    const { cv, k } = mockKernel();
    let calls = 0;
    const n = cv.node(() => undefined, { update: () => calls++ });
    const svc = k.services.gfx as { updateNode(n: Node2D, dt: number, t: number): void; detach(n: Node2D): void };
    svc.detach(n);
    svc.updateNode(n, 1 / 60, 0.5);
    expect(calls).toBe(1);
  });

  it('shape options tolerate top-level style keys', () => {
    const { cv, logs } = mockKernel();
    const s = cv.shape('roundRect', { w: 100, h: 50, r: 8, fill: '#f00' } as never);
    expect(s.style.fill).toBe('#f00');
    expect(warns(logs)).toEqual([]);
  });
});

describe('camera', () => {
  it('toWorld inverts toScreen and bounds clamp the view', () => {
    const { cv, step } = mockKernel();
    const cam = cv.camera;
    expect(cam.x).toBe(960);
    cam.x = 500;
    cam.y = 300;
    cam.zoom = 2;
    cam.rotation = 0.3;
    const p = { x: 123, y: 456 };
    const back = cam.toWorld(cam.toScreen(p));
    expect(back.x).toBeCloseTo(p.x, 6);
    expect(back.y).toBeCloseTo(p.y, 6);

    cam.rotation = 0;
    cam.bounds = { x: 0, y: 0, w: 4000, h: 1080 };
    cam.x = -300;
    step();
    expect(cam.x).toBeCloseTo(480, 6);

    const target = { x: 2000, y: 540 };
    cam.follow(target, 1);
    step();
    expect(cam.x).toBe(2000);
    cam.reset();
    expect(cam.zoom).toBe(1);
    expect(cam.bounds).toBeNull();
  });
});

describe('scenes', () => {
  it('enters, owns nodes, auto-advances on exact boundaries and warns on unknown names', () => {
    const { k, cv, run, logs } = mockKernel();
    const log: string[] = [];
    let made: Node2D | null = null;
    let kept: Node2D | null = null;
    cv.scenes.define('a', {
      duration: 1,
      next: 'b',
      enter: () => {
        log.push('enter a');
        made = cv.node(() => undefined);
        kept = (cv.scenes as unknown as { keep<T>(n: T): T }).keep(cv.node(() => undefined));
      },
      exit: () => log.push('exit a'),
    });
    cv.scenes.define('b', { enter: (data) => log.push(`enter b ${String(data)}`) });
    cv.scenes.go('a');
    expect(cv.scenes.current).toBe('a');
    expect((k as unknown as { stageRequests: number }).stageRequests).toBeGreaterThan(0); // scenes-only pieces get a stage
    run(0.5);
    expect(cv.scenes.time).toBeCloseTo(0.5, 6);
    run(0.6);
    expect(cv.scenes.current).toBe('b');
    expect(cv.scenes.time).toBeCloseTo(0.1, 1);
    expect(log).toEqual(['enter a', 'exit a', 'enter b undefined']);
    expect(made!.destroyed).toBe(true);
    expect(kept!.destroyed).toBe(false);

    cv.scenes.go('nope');
    expect(cv.scenes.current).toBe('b');
    expect(warns(logs).some((l) => l.includes('nope') && l.includes('defined: a, b'))).toBe(true);
  });

  it('isolates errors thrown by scene callbacks', () => {
    const { cv, step, logs } = mockKernel();
    cv.scenes.define('boom', {
      update: () => {
        throw new Error('kaput');
      },
    });
    cv.scenes.go('boom');
    expect(() => step()).not.toThrow();
    expect(logs.some((l) => l.includes('kaput'))).toBe(true);
  });
});

describe('particles', () => {
  const positions = (e: Emitter) => {
    const sys = (e as unknown as { systems: { n: number; px: Float32Array; py: Float32Array }[] }).systems;
    return sys.map((s) => [s.n, Array.from(s.px.subarray(0, s.n)), Array.from(s.py.subarray(0, s.n))]);
  };

  it('is deterministic for the same boot seed', () => {
    const a = mockKernel(77);
    const b = mockKernel(77);
    const ea = a.cv.particles('fire', { x: 300, y: 600 });
    const eb = b.cv.particles('fire', { x: 300, y: 600 });
    a.run(1);
    b.run(1);
    expect(ea.count).toBeGreaterThan(0);
    expect(positions(ea)).toEqual(positions(eb));
  });

  it('constructs every preset without warnings and emits', () => {
    const { cv, run, logs } = mockKernel();
    const emitters = new Map<ParticlePreset, Emitter>();
    for (const name of PRESET_NAMES) {
      const bursty = PRESETS[name].systems.every((s) => !s.rate);
      const e = cv.particles(name, bursty ? { x: 500, y: 500, autoStart: false } : {});
      if (bursty) e.burst();
      emitters.set(name, e);
    }
    run(0.5);
    for (const [name, e] of emitters) expect(e.count, name).toBeGreaterThan(0);
    expect(warns(logs)).toEqual([]);
  });

  it('coerces loose overrides and warns once on bad ones', () => {
    const { cv, logs } = mockKernel();
    const e = cv.particles('sparks', { x: 0, y: 0, size: 12 as never, gravity: 300 as never, colors: '#ff0' as never });
    expect(e.options.size).toEqual([12, 12]);
    expect(e.options.gravity).toEqual({ x: 0, y: 300 });
    expect(e.options.colors).toEqual(['#ff0']);
    cv.particles('sparks', { life: 'long' as never });
    cv.particles('sparks', { life: 'long' as never });
    expect(warns(logs).filter((l) => l.includes('life')).length).toBe(1);
    cv.particles('lava' as ParticlePreset);
    expect(warns(logs).some((l) => l.includes('lava'))).toBe(true);
  });

  it('alpha: an array is the particle ramp, a number fades the emitter', () => {
    const { cv } = mockKernel();
    const ramp = cv.particles('sparks', { x: 0, y: 0, alpha: [0.6, 0.1] });
    expect(ramp.options.alpha).toEqual([0.6, 0.1]);
    expect(ramp.alpha).toBe(1);
    const faded = cv.particles('sparks', { x: 0, y: 0, alpha: 0.4 });
    expect(faded.alpha).toBe(0.4);
    expect(faded.options.alpha).toEqual(PRESETS.sparks.systems[PRESETS.sparks.primary ?? 0].alpha);
    const viaSpec = cv.particles({ preset: 'sparks', alpha: [0.5, 0] } as never);
    expect(viaSpec.options.alpha).toEqual([0.5, 0]);
    expect(cv.particles('sparks', { visible: false }).visible).toBe(false);
  });

  it('stop() ends emission and follow() tracks a target', () => {
    const { cv, run } = mockKernel();
    const target = { x: 100, y: 100 };
    const e = cv.particles('trail').follow(target);
    target.x = 700;
    run(0.1);
    expect(e.x).toBe(700);
    e.stop();
    run(2);
    expect(e.count).toBe(0);
  });
});

describe('kinetic text', () => {
  it('creates nodes, validates effects and re-triggers', () => {
    const { cv, logs, clock } = mockKernel();
    const t = cv.text.create('Hello world', { effect: 'pop', by: 'word' });
    expect(t.effect).toBe('pop');
    expect(t.text).toBe('Hello world');
    const bad = cv.text.create('x', { effect: 'explode' as never });
    expect(bad.effect).toBe('fade');
    expect(warns(logs).some((l) => l.includes('explode'))).toBe(true);
    clock.time = 2;
    expect(t.enter(3, 'glitch')).toBe(t);
    expect(t.effect).toBe('glitch');
    expect(t.exit()).toBe(t);
    expect(cv.text.wrap('a b c', -5).length).toBeGreaterThan(0);
  });
});

describe('drawing between frames', () => {
  const setup = (drawing: boolean, autoClear: boolean) => {
    const m = mockKernel();
    const stage = { autoClear, width: 1920, height: 1080, ctx: new Proxy({}, { get: () => () => undefined, set: () => true }) };
    Object.assign(m.k, { drawing, currentStage: stage, stage: () => stage });
    return m;
  };

  it('says once that the next frame wipes it', () => {
    const { cv, logs } = setup(false, true);
    cv.draw.circle(0, 0, 5);
    cv.draw.rect(0, 0, 5, 5);
    expect(warns(logs)).toHaveLength(1);
    expect(warns(logs)[0]).toContain('CV.draw.circle() outside of drawing');
  });

  it('is fine inside a frame and on a stage that keeps its picture', () => {
    for (const { cv, logs } of [setup(true, true), setup(false, false)]) {
      cv.draw.circle(0, 0, 5);
      expect(warns(logs)).toEqual([]);
    }
  });
});

describe('captions', () => {
  it('tracks the current cue on the clock, validates input and stays queryable when disabled', () => {
    const { cv, clock, logs } = mockKernel();
    cv.captions.add('Hello there', 1, 2);
    cv.captions.fromLines([{ text: '  second   line ', start: 3, end: 4 }]);
    clock.time = 0.5;
    expect(cv.captions.current).toBeUndefined();
    clock.time = 1.5;
    expect(cv.captions.current).toBe('Hello there');
    clock.time = 3.5;
    cv.captions.enabled = false;
    expect(cv.captions.current).toBe('second line');
    cv.captions.add('backwards', 5, 4);
    expect(warns(logs).length).toBeGreaterThan(0);
    cv.captions.clear();
    expect(cv.captions.current).toBeUndefined();
  });
});
