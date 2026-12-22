// Stepped rendering: loads the draw starts are waited for, window timers follow the engine clock.
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealTime } from '../kernel';
import { ClockImpl } from './clock';
import { Driver } from './driver';
import { LoadTracker } from './loads';
import type { MediaDriver } from './media';
import { createPhaseLists } from './phases';
import { SeededRng } from './rng';
import { seedMathRandom } from './seeded-random';
import type { StageImpl } from './stage';
import type { VirtualTime } from './time';
import { Timers } from './timers';
import { UserTimers } from './user-timers';

const real: RealTime = {
  now: () => performance.now(),
  dateNow: () => Date.now(),
  setTimeout: setTimeout.bind(window) as RealTime['setTimeout'],
  clearTimeout: clearTimeout.bind(window),
  setInterval: setInterval.bind(window) as RealTime['setInterval'],
  clearInterval: clearInterval.bind(window),
  raf: (fn) => requestAnimationFrame(fn),
  caf: (id) => cancelAnimationFrame(id),
};
const saved = { setTimeout: window.setTimeout, setInterval: window.setInterval, clearTimeout: window.clearTimeout, clearInterval: window.clearInterval, random: Math.random };
afterEach(() => {
  Object.assign(window, { setTimeout: saved.setTimeout, setInterval: saved.setInterval, clearTimeout: saved.clearTimeout, clearInterval: saved.clearInterval });
  Math.random = saved.random;
});

function setup(o: { manual?: boolean; withStage?: boolean } = {}) {
  const warnings: string[] = [];
  const warn = (_k: string, m: string) => void warnings.push(m);
  let driver!: Driver;
  const clock = new ClockImpl({
    mode: 'headless',
    standalone: false,
    isStarted: () => true,
    reloadPage: () => false,
    emit: () => {},
    isManual: () => true,
    advanceTo: (t) => driver.advanceTo(t),
    requestReload: () => {},
    onPlayState: () => {},
    onSeekDone: () => {},
    onRewind: () => {},
    onEnded: () => {},
    onDurationChange: () => {},
    warn,
  });
  const errors: unknown[] = [];
  const delayed: string[] = [];
  const userTimers = new UserTimers({
    real,
    engineMs: () => clock.engineTime * 1000,
    stepping: () => driver.stepping,
    onError: (e) => errors.push(e),
    onDelayed: (name, ms) => delayed.push(`${name}:${ms}`),
  });
  const phases = createPhaseLists();
  const frames: string[] = [];
  const raf = { queue: 0, ran: 0 };
  const loads = new LoadTracker(real, warn);
  let first = 0;
  const stage = { ctx: {}, displayCtx: {}, resetCtx: () => {}, beginFrame: () => {}, present: () => {} } as unknown as StageImpl;
  const vtime = {
    real,
    pending: () => raf.queue,
    runFrameCallbacks: () => void raf.ran++,
  } as unknown as VirtualTime;
  driver = new Driver(
    {
      real,
      clock,
      phases,
      timers: new Timers(() => clock, () => false, (e) => errors.push(e), warn),
      vtime,
      userTimers,
      loads,
      media: { sync: () => {}, beginVirtual: () => {}, endVirtual: () => {} } as unknown as MediaDriver,
      onFirstFrame: () => void first++,
      stage: () => (o.withStage === false ? null : stage),
      reportError: (e) => errors.push(e),
      emit: (e) => void (e === 'frame' && frames.push(clock.time.toFixed(3))),
      yieldNow: () => new Promise((r) => real.setTimeout(r, 0)),
    },
    o.manual !== false,
  );
  return { driver, clock, phases, loads, userTimers, frames, raf, warnings, errors, delayed, first: () => first };
}

describe('stepped frames and loads', () => {
  it('draws the same moment again once a load the draw started is in, then counts one frame', async () => {
    const { driver, phases, loads, frames, raf } = setup();
    const drawn: string[] = [];
    let image: string | null = null;
    phases.draw.add((_c, t, dt) => {
      if (t < 0.05) return;
      if (!image) loads.add(new Promise<void>((r) => real.setTimeout(() => ((image = 'hero'), r()), 15)), 'image hero');
      drawn.push(`${t.toFixed(3)} dt ${dt.toFixed(3)} ${image ?? 'missing'}`);
    }, 0);
    raf.queue = 1; // a hand-written loop draws on the stage as well
    await driver.renderFirst();
    await driver.step(0.05);
    await driver.step(0.05);
    expect(drawn).toEqual(['0.050 dt 0.050 missing', '0.050 dt 0.000 hero', '0.100 dt 0.050 hero']);
    expect(frames).toEqual(['0.000', '0.050', '0.100']);
    expect(raf.ran).toBe(4); // three frames plus the redraw, which had cleared the stage
  });

  it('waits before the frame for loads started elsewhere, and gives up on a stuck one only once', async () => {
    const { loads, warnings } = setup();
    let done = false;
    loads.add(new Promise<void>((r) => real.setTimeout(() => ((done = true), r()), 10)), 'font');
    loads.add(Promise.reject(new Error('404')), 'image');
    await loads.settle(1000);
    expect(done).toBe(true);
    loads.add(new Promise(() => {}), 'stuck');
    await loads.settle(20);
    expect(loads.size).toBe(0);
    expect(warnings).toEqual(['[CodeVid] still loading after 0.02 s: stuck — continuing without it']);
  });

  it('tells the kernel when set-up is over: after the first frame, but before a fast-forward', async () => {
    const a = setup();
    await a.driver.renderFirst();
    expect(a.first()).toBe(1);
    const b = setup();
    const seen: number[] = [];
    b.phases.update.add(() => void seen.push(b.first()), 0);
    await b.driver.renderFirst(0.1);
    expect(seen[0]).toBe(0);
    expect(seen.slice(1).every((n) => n === 1)).toBe(true);
  });
});

describe('window timers', () => {
  it('fire at engine time while frames are stepped, with their arguments and in order', async () => {
    const t = setup();
    t.userTimers.install(window);
    await t.driver.renderFirst();
    const log: string[] = [];
    const at = (label: string) => log.push(`${label}@${t.clock.time.toFixed(2)}`);
    window.setTimeout(at, 200, 'b');
    window.setTimeout(at, 100, 'a');
    const gone = window.setTimeout(at, 150, 'never');
    let n = 0;
    const iv = window.setInterval(() => {
      at('i');
      if (++n === 3) window.clearInterval(iv);
    }, 100);
    window.clearTimeout(gone);
    for (let i = 0; i < 10; i++) await t.driver.step(0.05);
    expect(log).toEqual(['a@0.10', 'i@0.10', 'b@0.20', 'i@0.20', 'i@0.30']);
    expect(t.delayed).toEqual(['setTimeout:200', 'setTimeout:100', 'setTimeout:150', 'setInterval:100']);
  });

  it('stay real while the piece loads, and what is still waiting moves to engine time', async () => {
    const t = setup();
    t.userTimers.install(window);
    let early = false;
    await new Promise<void>((r) => window.setTimeout(() => ((early = true), r()), 5));
    expect(early).toBe(true);
    const log: string[] = [];
    const id = window.setTimeout(() => log.push(`title@${t.clock.time.toFixed(2)}`), 1000);
    const off = window.setTimeout(() => log.push('cancelled'), 500);
    await t.driver.renderFirst();
    window.clearTimeout(off);
    expect(typeof id).toBe('number');
    await t.driver.advanceTo(1.5);
    expect(log).toEqual(['title@1.00']);
  });

  it('let code that awaits them continue on the right step of a fast-forward', async () => {
    const t = setup();
    t.userTimers.install(window);
    const log: string[] = [];
    await t.driver.renderFirst();
    void (async () => {
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => window.setTimeout(r, 200));
        log.push(t.clock.time.toFixed(2));
      }
    })();
    await t.driver.advanceTo(1);
    expect(log).toEqual(['0.20', '0.40', '0.60']);
  });

  it('report errors and leave setTimeout(fn, 0) to the browser', async () => {
    const t = setup();
    t.userTimers.install(window);
    await t.driver.renderFirst();
    let ran = 0;
    window.setTimeout(() => ran++, 0);
    await new Promise<void>((r) => real.setTimeout(r, 10));
    expect(ran).toBe(1);
    window.setTimeout(() => {
      throw new Error('boom');
    }, 10);
    await t.driver.step(0.05);
    expect((t.errors[0] as Error).message).toBe('boom');
  });
});

describe('Math.random', () => {
  it('repeats for the same seed and differs between seeds', () => {
    const take = (seed: number) => {
      seedMathRandom(seed, vi.fn());
      return Array.from({ length: 5 }, () => Math.random());
    };
    const a = take(7);
    expect(take(7)).toEqual(a);
    expect(take(8)).not.toEqual(a);
    expect(a.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(a[0]).not.toBe(new SeededRng(7).next()); // not the CV.random stream
  });
});
