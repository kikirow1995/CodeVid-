/**
 * AudioParam automation as plain data, evaluated at any time by the Web Audio rules.
 *
 * Where a piece makes no sound of its own (smooth exports, checks) its AudioContext stands still,
 * so a ramp written on `CV.audio.buses.music.gain` would never move. `onClock()` puts such a
 * param on the master clock: ramps then shape the export just as they do in the preview.
 */

type Step =
  | { type: 'set' | 'linear' | 'exponential'; t: number; v: number }
  | { type: 'target'; t: number; v: number; tau: number }
  | { type: 'curve'; t: number; end: number; values: number[] };

const isRamp = (s: Step | undefined): s is Extract<Step, { type: 'set' | 'linear' | 'exponential' }> => s?.type === 'linear' || s?.type === 'exponential';

export class ParamTimeline {
  private steps: Step[] = [];

  constructor(private base: number) {}

  set(v: number, t: number): void {
    this.insert({ type: 'set', t, v });
  }

  /** `now` is the time of the call: a ramp with nothing before it starts there. */
  ramp(type: 'linear' | 'exponential', v: number, t: number, now: number): void {
    if (!this.steps.some((s) => s.t <= t)) this.set(this.base, Math.min(now, t));
    this.insert({ type, t, v });
  }

  target(v: number, t: number, tau: number): void {
    this.insert({ type: 'target', t, v, tau });
  }

  curve(values: readonly number[], t: number, duration: number): void {
    this.insert({ type: 'curve', t, end: t + duration, values: [...values] });
  }

  cancel(from: number): void {
    this.steps = this.steps.filter((s) => (s.type === 'curve' ? s.end : s.t) < from);
  }

  hold(at: number): void {
    const v = this.valueAt(at);
    const next = this.steps.find((s) => s.t > at);
    this.steps = this.steps.filter((s) => s.t <= at);
    // A ramp under way ends here, at the value it has reached.
    this.insert({ type: isRamp(next) ? next.type : 'set', t: at, v });
  }

  /** `forget`: time only moves on from here, so steps that are over can go. */
  valueAt(t: number, forget = false): number {
    let v = this.base; // the value on arriving at steps[i]
    let i = 0;
    while (i + 1 < this.steps.length && this.steps[i + 1].t <= t) {
      v = shape(this.steps[i], v, this.steps[i + 1].t);
      i++;
    }
    if (forget && i > 0) {
      this.base = v;
      this.steps.splice(0, i);
      i = 0;
    }
    const s = this.steps[i];
    if (!s || s.t > t) return v;
    const next = this.steps[i + 1];
    if (!isRamp(next)) return shape(s, v, t);
    const t0 = s.type === 'curve' ? s.end : s.t;
    const v0 = s.type === 'target' ? v : shape(s, v, t0);
    if (t < t0) return shape(s, v, t);
    const x = (t - t0) / (next.t - t0);
    if (next.type === 'linear') return v0 + (next.v - v0) * x;
    return v0 * next.v > 0 ? v0 * Math.pow(next.v / v0, x) : v0;
  }

  /** Keep time order; steps at the same time stay in the order they were made. */
  private insert(step: Step): void {
    let i = this.steps.length;
    while (i > 0 && this.steps[i - 1].t > step.t) i--;
    this.steps.splice(i, 0, step);
  }
}

/** A step's own value at time t ≥ its start, arriving at it with the value v0. */
function shape(s: Step, v0: number, t: number): number {
  if (s.type === 'target') return s.tau > 0 ? s.v + (v0 - s.v) * Math.exp(-(t - s.t) / s.tau) : s.v;
  if (s.type !== 'curve') return s.v;
  const last = s.values.length - 1;
  const p = s.end > s.t ? Math.min(1, (t - s.t) / (s.end - s.t)) * last : last;
  const i = Math.min(Math.floor(p), last - 1);
  return s.values[i] + (s.values[i + 1] - s.values[i]) * (p - i);
}

/** What the browser does with a bad number, so that a check finds what the preview would. */
function finite(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new TypeError(`AudioParam automation: ${String(v)} is not a finite number`);
  return n;
}

/**
 * Run a param of a silent context on the master clock. Times are given in the context's time
 * (`ctx.currentTime + 3`), as for any AudioParam.
 */
export function onClock(param: AudioParam, ctx: BaseAudioContext, clock: () => number): void {
  const line = new ParamTimeline(param.value);
  const at = (t: number): number => {
    if (finite(t) < 0) throw new RangeError(`AudioParam automation: the time ${t} is negative`);
    return clock() + Math.max(0, t - ctx.currentTime);
  };
  const calls: Partial<Record<keyof AudioParam, (...args: never[]) => void>> = {
    setValueAtTime: (v: number, t: number) => line.set(finite(v), at(t)),
    linearRampToValueAtTime: (v: number, t: number) => line.ramp('linear', finite(v), at(t), clock()),
    exponentialRampToValueAtTime: (v: number, t: number) => {
      if (finite(v) === 0) throw new RangeError('AudioParam automation: an exponential ramp cannot reach 0 (use 0.001)');
      line.ramp('exponential', v, at(t), clock());
    },
    setTargetAtTime: (v: number, t: number, tau: number) => line.target(finite(v), at(t), Math.max(0, finite(tau))),
    setValueCurveAtTime: (values: ArrayLike<number>, t: number, duration: number) => {
      if (!(values?.length >= 2)) throw new RangeError('AudioParam automation: a curve needs at least two values');
      line.curve(Array.from(values, finite), at(t), Math.max(0, finite(duration)));
    },
    cancelScheduledValues: (t: number) => line.cancel(at(t)),
    cancelAndHoldAtTime: (t: number) => line.hold(at(t)),
  };
  for (const [name, call] of Object.entries(calls)) {
    const value = (...args: never[]): AudioParam => {
      call(...args);
      return param;
    };
    Object.defineProperty(param, name, { configurable: true, value });
  }
  Object.defineProperty(param, 'value', {
    configurable: true,
    get: () => line.valueAt(clock(), true),
    set: (v: number) => line.set(finite(v), clock()),
  });
}
