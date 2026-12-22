import { describe, expect, it } from 'vitest';
import { ParamTimeline, onClock } from './automation';

describe('ParamTimeline', () => {
  it('holds, ramps and stays at the end of a ramp', () => {
    const p = new ParamTimeline(1);
    expect(p.valueAt(3)).toBe(1);
    p.set(0.8, 2);
    p.ramp('linear', 0, 4, 2);
    expect(p.valueAt(1.9)).toBe(1);
    expect(p.valueAt(2)).toBeCloseTo(0.8);
    expect(p.valueAt(3)).toBeCloseTo(0.4);
    expect(p.valueAt(9)).toBe(0);
  });

  it('starts a ramp with nothing before it at the call', () => {
    const p = new ParamTimeline(1);
    p.ramp('linear', 0, 6, 2);
    expect(p.valueAt(2)).toBe(1);
    expect(p.valueAt(4)).toBeCloseTo(0.5);
  });

  it('ramps exponentially, but not through zero', () => {
    const p = new ParamTimeline(1);
    p.set(1, 0);
    p.ramp('exponential', 0.01, 2, 0);
    expect(p.valueAt(1)).toBeCloseTo(0.1);
    const zero = new ParamTimeline(0);
    zero.ramp('exponential', 1, 2, 0);
    expect(zero.valueAt(1)).toBe(0);
    expect(zero.valueAt(2)).toBe(1);
  });

  it('approaches a target and goes on from where it got to', () => {
    const p = new ParamTimeline(1);
    p.target(0, 1, 0.5);
    expect(p.valueAt(1.5)).toBeCloseTo(Math.exp(-1));
    p.target(1, 1.5, 0.5);
    expect(p.valueAt(1.5)).toBeCloseTo(Math.exp(-1));
    expect(p.valueAt(2)).toBeCloseTo(1 - (1 - Math.exp(-1)) * Math.exp(-1));
  });

  it('follows a curve and keeps its last value', () => {
    const p = new ParamTimeline(1);
    p.curve([0, 1, 0.5], 1, 2);
    expect(p.valueAt(0.9)).toBe(1);
    expect(p.valueAt(1.5)).toBeCloseTo(0.5);
    expect(p.valueAt(2)).toBeCloseTo(1);
    expect(p.valueAt(8)).toBeCloseTo(0.5);
  });

  it('cancels what is still to come, or stops a ramp where it is', () => {
    const cancelled = new ParamTimeline(1);
    cancelled.ramp('linear', 0, 4, 0);
    cancelled.cancel(2);
    expect(cancelled.valueAt(5)).toBe(1);
    const held = new ParamTimeline(1);
    held.ramp('linear', 0, 4, 0);
    held.hold(1);
    expect(held.valueAt(0.5)).toBeCloseTo(0.875);
    expect(held.valueAt(5)).toBeCloseTo(0.75);
  });

  it('gives the same values when it forgets what is over', () => {
    const make = (): ParamTimeline => {
      const p = new ParamTimeline(1);
      p.set(0.5, 1);
      p.target(1, 2, 0.4);
      p.set(0.2, 3);
      p.ramp('linear', 1, 5, 0);
      p.curve([1, 0, 1], 6, 1);
      return p;
    };
    const whole = make();
    const forgetful = make();
    for (let t = 0; t < 8; t += 0.13) expect(forgetful.valueAt(t, true)).toBeCloseTo(whole.valueAt(t), 10);
  });
});

describe('onClock', () => {
  /** A param of a context whose own time stands still at `ctxTime`. */
  function setUp(ctxTime = 0) {
    const clock = { t: 0 };
    const param = { value: 1 } as AudioParam;
    onClock(param, { currentTime: ctxTime } as BaseAudioContext, () => clock.t);
    return { clock, param };
  }

  it('plays ramps written on the context time along the clock', () => {
    const { clock, param } = setUp(7);
    clock.t = 2;
    param.setValueAtTime(param.value, 7);
    expect(param.linearRampToValueAtTime(0, 7 + 3)).toBe(param);
    clock.t = 3.5;
    expect(param.value).toBeCloseTo(0.5);
    clock.t = 6;
    expect(param.value).toBe(0);
  });

  it('still takes plain values, frame by frame', () => {
    const { clock, param } = setUp();
    for (let i = 0; i < 100; i++) {
      clock.t = i / 30;
      param.value = i / 100;
      expect(param.value).toBe(i / 100);
    }
  });

  it('refuses what a browser refuses', () => {
    const { param } = setUp();
    expect(() => param.linearRampToValueAtTime(NaN, 1)).toThrow(TypeError);
    expect(() => param.setValueAtTime(1, -1)).toThrow(RangeError);
    expect(() => param.exponentialRampToValueAtTime(0, 1)).toThrow(RangeError);
    expect(() => {
      param.value = Infinity;
    }).toThrow(TypeError);
  });
});
