import { describe, expect, it } from 'vitest';
import type { ClockEvent } from '../api';
import { Assets } from './assets';
import { ClockImpl, type ClockHost } from './clock';
import { normalizeSource, parseStack, projectCaller, userFrame } from './diagnostics';
import { PhaseList } from './phases';
import { stringifyArgs } from './stringify';
import { Timers } from './timers';

function makeClock(mode: 'interactive' | 'headless' = 'interactive', over: Partial<ClockHost> = {}) {
  const events: ClockEvent[] = [];
  const reloads: number[] = [];
  let rewinds = 0;
  const host: ClockHost = {
    mode,
    standalone: false,
    isStarted: () => true,
    reloadPage: () => true,
    emit: (e) => events.push(e),
    isManual: () => mode !== 'interactive',
    advanceTo: () => Promise.resolve(),
    requestReload: (t) => reloads.push(t),
    onPlayState: () => {},
    onSeekDone: () => {},
    onRewind: () => rewinds++,
    onEnded: () => {},
    onDurationChange: () => {},
    warn: () => {},
    ...over,
  };
  return { clock: new ClockImpl(host), events, reloads, rewinds: () => rewinds };
}

describe('clock', () => {
  it('steps exactly (no drift over thousands of frames)', () => {
    const { clock } = makeClock('headless');
    for (let i = 0; i < 3000; i++) clock.advance(1 / 30);
    expect(clock.time).toBe(100);
    expect(clock.engineTime).toBe(100);
    expect(clock.frame).toBe(3000);
  });

  it('lands on the same time by different routes (start-at fast-forward vs from 0)', () => {
    const a = makeClock('headless').clock;
    for (let i = 0; i < 222; i++) a.advance(1 / 30);
    const b = makeClock('headless').clock;
    for (let i = 0; i < 105; i++) b.advance(1 / 30);
    b.advance(3.5 - b.time); // the fast-forward landing step
    for (let i = 0; i < 117; i++) b.advance(1 / 30);
    expect(b.time).toBe(a.time);
    expect(a.time).toBe(7.4);
  });

  it('loops in interactive mode when a duration is set', () => {
    const { clock, events, rewinds } = makeClock('interactive');
    clock.setDuration(2);
    expect(clock.loop).toBe(true);
    for (let i = 0; i < 75; i++) clock.advance(1 / 30); // 2.5 s
    expect(clock.time).toBeCloseTo(0.5, 9);
    expect(clock.engineTime).toBeCloseTo(2.5, 9);
    expect(events).toContain('restart');
    expect(rewinds()).toBe(1);
  });

  it('clamps and ends when not looping', () => {
    const { clock, events } = makeClock('headless');
    clock.setDuration(1);
    clock.play();
    expect(clock.loop).toBe(false);
    for (let i = 0; i < 45; i++) clock.advance(1 / 30);
    expect(clock.time).toBe(1);
    expect(clock.playing).toBe(false);
    expect(events.filter((e) => e === 'end').length).toBe(1);
    expect(clock.engineTime).toBeCloseTo(1.5, 9);
  });

  it('validates rate and duration', () => {
    const { clock } = makeClock();
    clock.rate = -1;
    expect(clock.rate).toBe(1);
    clock.rate = 100;
    expect(clock.rate).toBe(16);
    clock.setDuration(-5);
    expect(clock.duration).toBeUndefined();
    clock.setDuration(Infinity);
    expect(clock.duration).toBeUndefined();
  });
});

describe('restart', () => {
  it('asks for a fresh document once the piece runs, and never before (that would loop)', () => {
    let started = false;
    const { clock, reloads, events } = makeClock('interactive', { isStarted: () => started });
    clock.restart();
    expect(reloads).toEqual([]);
    started = true;
    clock.advance(2);
    clock.seek(1);
    clock.restart();
    expect(reloads).toEqual([1, 0]);
    expect(events).not.toContain('seek');
  });

  it('starts over in place when a standalone page cannot reload', () => {
    const tries: string[] = [];
    const { clock, rewinds } = makeClock('interactive', { standalone: true, reloadPage: () => (tries.push('reload'), false) });
    clock.advance(0.5);
    clock.restart();
    expect(tries).toEqual(['reload']);
    expect(clock.time).toBe(0);
    expect(rewinds()).toBe(1);
  });
});

describe('timers', () => {
  function setup() {
    const now = { time: 0, engineTime: 0 };
    let pinned = true;
    const errors: unknown[] = [];
    const timers = new Timers(() => now, () => pinned, (e) => errors.push(e), () => {});
    const advance = (dt: number) => {
      now.time += dt;
      now.engineTime += dt;
      timers.run();
    };
    return { now, timers, advance, errors, unpin: () => (pinned = false) };
  }

  it('after/every fire on clock time, in order, isolated from errors', () => {
    const { timers, advance, errors } = setup();
    const log: string[] = [];
    timers.after(0.5, () => log.push('a'));
    timers.after(0.25, () => {
      log.push('b');
      throw new Error('x');
    });
    const off = timers.every(0.2, () => log.push('e'));
    for (let i = 0; i < 6; i++) advance(0.1); // 0.6 s
    off();
    advance(1);
    expect(log).toEqual(['e', 'b', 'e', 'a', 'e']); // every 0.2: 0.2, 0.4, 0.6
    expect(errors.length).toBe(1);
  });

  it('pinned timers re-arm on rewind, relative ones do not', () => {
    const { now, timers, advance, unpin } = setup();
    const log: string[] = [];
    timers.after(0.5, () => log.push('pinned'));
    unpin();
    timers.after(0.5, () => log.push('relative'));
    advance(1);
    now.time = 0; // loop wrap
    timers.rewind();
    advance(1);
    expect(log).toEqual(['pinned', 'relative', 'pinned']);
  });
});

describe('phases', () => {
  it('runs in stable order, isolates errors, and resets state between handlers', () => {
    const list = new PhaseList();
    const log: string[] = [];
    list.add(() => log.push('b1'), 10);
    list.add(() => log.push('a'), 0);
    list.add(() => {
      log.push('b2');
      throw new Error('boom');
    }, 10);
    list.add(() => log.push('c'), 20);
    let resets = 0;
    const errors: unknown[] = [];
    list.run(null as unknown as CanvasRenderingContext2D, 0, 0, () => resets++, (e) => errors.push(e));
    expect(log).toEqual(['a', 'b1', 'b2', 'c']);
    expect(errors.length).toBe(1);
    expect(resets).toBe(5);
  });
});

describe('diagnostics', () => {
  it('parses V8 and Safari stacks and finds the project frame', () => {
    const v8 = 'TypeError: x is undefined\n    at draw (codevid.js:120:5)\n    at main.js:12:9\n    at Array.forEach (<anonymous>)';
    expect(userFrame(v8)).toEqual({ file: 'main.js', line: 12, column: 9 });
    const safari = 'draw@codevid.js:10:3\nupdate@https://x.test/assets/game.js?v=2:44:17\n@[native code]';
    expect(userFrame(safari)).toEqual({ file: 'game.js', line: 44, column: 17, remote: true });
    expect(parseStack('nothing useful here')).toEqual([]);
    expect(normalizeSource('blob:https://a/b')).toBe('inline');
    expect(normalizeSource('lib/neon.js')).toBe('lib/neon.js');
  });

  it('names the project code that called a replaced function, not libraries', () => {
    const own = 'Error\n    at Math.random (codevid.js:9:1)\n    at star (codevid.js:3:3)\n    at Function.from (<anonymous>)\n    at main.js:4:52';
    expect(projectCaller(own)).toMatchObject({ file: 'main.js', line: 4 });
    expect(projectCaller('Error\n    at Math.random (codevid.js:9:1)\n    at uuid (codevid-3d.js:7:7)\n    at main.js:4:52')).toBeUndefined();
    expect(projectCaller('random@codevid.js:9:1\nn@https://cdn.jsdelivr.net/npm/lib.min.js:1:88\n@main.js:4:52')).toBeUndefined();
    expect(projectCaller(undefined)).toBeUndefined();
  });

  it('stringifies anything without throwing', () => {
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    expect(stringifyArgs(['x', 1, cyc])).toContain('[Circular]');
    expect(stringifyArgs([new Map([[1, 2]])])).toContain('Map');
    expect(stringifyArgs(['y'.repeat(5000)]).length).toBeLessThanOrEqual(2001);
  });
});

describe('assets', () => {
  it('looks names up tolerantly and records missing ones', () => {
    const buf = new Uint8Array([1, 2, 3]).buffer;
    const reg = new Assets(
      [
        { name: 'images/Hero.PNG', mime: 'image/png', kind: 'image', size: 3, buffer: buf },
        { name: 'voice line.mp3', mime: 'audio/mpeg', kind: 'audio', size: 3, buffer: buf },
      ],
      { hold: () => {}, requestRender: () => {}, warn: () => {} },
    );
    expect(reg.get('images/Hero.PNG')?.kind).toBe('image');
    expect(reg.get('images/hero.png')?.name).toBe('images/Hero.PNG');
    expect(reg.get('hero.png')?.name).toBe('images/Hero.PNG');
    expect(reg.get('./images/hero')?.name).toBe('images/Hero.PNG');
    expect(reg.get('voice%20line.mp3')?.kind).toBe('audio');
    expect(reg.get('nope.png')).toBeUndefined();
    expect([...reg.missing]).toEqual(['nope.png']);
    expect(reg.has('voice line')).toBe(true);
    expect(reg.list().length).toBe(2);
  });
});
