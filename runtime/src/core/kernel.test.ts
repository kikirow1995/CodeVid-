// Kernel integration in happy-dom (no canvas rendering): start-up, time virtualization, timers,
// timelines and manual stepping. Runs in its own test file because the kernel patches window globals.
import { describe, expect, it } from 'vitest';
import { BRIDGE_VERSION, type CVBoot } from '../bridge-protocol';
import { createKernel } from './kernel-impl';

const EPOCH = 1_700_000_000_000;

function boot(): CVBoot {
  return { v: BRIDGE_VERSION, channel: 'test', mode: 'interactive', aspect: '16:9', seed: 7, muted: true, volume: 1, autoplay: true, assets: [], epoch: EPOCH };
}

describe('kernel', () => {
  it('starts, virtualizes time and steps deterministically', async () => {
    const k = createKernel(boot());
    k.driver.setManual(true); // step by hand instead of the real-time loop
    const CV = k.cv;
    const rafStamps: number[] = [];
    const log: string[] = [];
    const box = { x: 0 };
    CV.after(0.25, () => log.push(`after@${CV.clock.time.toFixed(2)}`));
    CV.timeline().to(box, { x: 100 }, { duration: 1, ease: 'linear' });
    const loop = (ts: number) => {
      rafStamps.push(ts);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    let updates = 0;
    CV.onUpdate(() => updates++);
    CV.start(async () => {
      log.push('start');
    });
    k.finalize();
    await k.started;
    expect(window.CV).toBe(CV);
    expect(log).toEqual(['start']);
    expect(performance.now()).toBe(0);
    expect(Date.now()).toBe(EPOCH);
    expect(rafStamps).toEqual([0]); // first frame runs queued rAF callbacks at engine 0

    for (let i = 0; i < 15; i++) await k.driver.step(1 / 30);
    expect(CV.clock.time).toBeCloseTo(0.5, 12);
    expect(performance.now()).toBeCloseTo(500, 9);
    expect(Date.now()).toBe(EPOCH + 500);
    expect(new Date().getTime()).toBe(EPOCH + 500);
    expect(box.x).toBeCloseTo(50, 9);
    expect(log).toEqual(['start', 'after@0.27']); // first frame at or after 0.25
    expect(updates).toBe(16);
    // no stage was created; rAF callbacks still run on every advancing frame
    expect(k.currentStage).toBeNull();
    expect(rafStamps.length).toBe(16);
    expect(rafStamps[15]).toBeCloseTo(500, 9);

    // pausing freezes engine time; stepping with dt advances anyway (manual stepping)
    CV.clock.pause();
    expect(CV.clock.playing).toBe(false);

    // fast-forward runs updates, timers and rAF without rendering
    await k.driver.advanceTo(2);
    expect(CV.clock.time).toBeCloseTo(2, 9);
    expect(box.x).toBe(100);
    expect(performance.now()).toBeCloseTo(2000, 6);

    // info + uses
    const info = k.info();
    expect(info.mode).toBe('interactive');
    expect(info.stage).toBeNull();
    expect(info.uses.stage).toBe(false);
  });

  it('defines the core CV surface', () => {
    const CV = window.CV;
    for (const key of ['version', 'mode', 'stage', 'current', 'clock', 'duration', 'on', 'onUpdate', 'onDraw', 'after', 'every', 'start', 'timeline', 'tween', 'ease', 'math', 'rng', 'random', 'noise', 'color', 'asset', 'assets', 'load', 'lib', 'debug']) {
      expect(key in CV, key).toBe(true);
    }
    expect(CV.random.seed).toBeGreaterThan(0);
    expect(CV.rng().next()).not.toBe(CV.rng().next()); // unseeded streams differ (derived from the boot seed)
    expect(CV.rng('a').next()).toBe(CV.rng('a').next());
    CV.lib.define('neon', { glow: 1 });
    expect(CV.lib.neon.glow).toBe(1);
    expect(Object.keys(CV.lib)).toEqual(['neon']);
  });

  it('accepts CV.duration(s), CV.duration = s and CV.clock.duration = s', () => {
    const CV = window.CV;
    CV.duration(4);
    expect(CV.clock.duration).toBe(4);
    (CV as unknown as { duration: number }).duration = 5;
    expect(CV.clock.duration).toBe(5);
    expect(typeof CV.duration).toBe('function');
    (CV.clock as { duration: number | undefined }).duration = 6;
    expect(CV.clock.duration).toBe(6);
  });
});
