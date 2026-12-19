/**
 * The core part of window.CV: version, mode, stage, current, clock, duration, on, onUpdate, onDraw,
 * after, every, start, timeline, tween, ease, math, rng, random, noise, color, asset, assets, load,
 * lib, debug. Every entry point validates its input and warns once instead of throwing.
 */
import type { Clock, Off, Phase, StageOptions } from '../api';
import { ORDER, UPDATE_ORDER, type KernelEvent } from '../kernel';
import { createEaseApi } from './ease';
import type { CoreKernel } from './kernel-impl';
import { math } from './math';
import { SeededRng } from './rng';
import { isNum, noop, VERSION } from './util';

const PHASES = new Set<string>(['update', 'draw', 'post', 'overlay']);
const EVENTS = new Set<string>(['start', 'seek', 'restart', 'end', 'resize', 'play', 'pause', 'started', 'frame', 'ffstart', 'ffend', 'stage']);
/** Names AI-written code tends to use for the same things. */
const ALIASES: Record<string, string> = {
  render: 'draw',
  tick: 'update',
  ended: 'end',
  complete: 'end',
  finish: 'end',
  ready: 'start',
  load: 'start',
  paused: 'pause',
  resume: 'play',
};

export function installCoreApi(k: CoreKernel): void {
  const clock = k.clock;
  const warn = k.warn;

  /** Public clock facade: exactly the api.ts Clock surface (internals stay internal). */
  const publicClock: Clock = {
    get time() {
      return clock.time;
    },
    get dt() {
      return clock.dt;
    },
    get frame() {
      return clock.frame;
    },
    get playing() {
      return clock.playing;
    },
    get rate() {
      return clock.rate;
    },
    set rate(v: number) {
      clock.rate = v;
    },
    get duration() {
      return clock.duration;
    },
    // Forgiving: `CV.clock.duration = 10` sets the length like CV.duration(10).
    set duration(v: number | undefined) {
      clock.setDuration(v);
    },
    get loop() {
      return clock.loop;
    },
    set loop(v: boolean) {
      clock.loop = v;
    },
    get virtual() {
      return clock.virtual;
    },
    play: () => clock.play(),
    pause: () => clock.pause(),
    toggle: () => clock.toggle(),
    seek: (t: number) => clock.seek(t),
    restart: () => clock.restart(),
  };

  function on(name: Phase | string, fn: (...args: never[]) => void, order?: number): Off {
    if (typeof fn !== 'function') {
      warn(`on-fn:${String(name)}`, `CV.on("${String(name)}", fn): fn must be a function`);
      return noop;
    }
    let n = typeof name === 'string' ? name.trim() : String(name);
    if (!PHASES.has(n) && !EVENTS.has(n)) {
      const alias = ALIASES[n] ?? ALIASES[n.toLowerCase()];
      if (alias) n = alias;
      else if (PHASES.has(n.toLowerCase()) || EVENTS.has(n.toLowerCase())) n = n.toLowerCase();
    }
    if (PHASES.has(n)) {
      if (n !== 'update') k.stage();
      const def = n === 'update' ? UPDATE_ORDER.user : ORDER.user;
      return k.on(n as Phase, fn as unknown as Parameters<typeof k.on>[1], isNum(order) ? order : def);
    }
    if (EVENTS.has(n)) {
      const call = fn as unknown as () => void;
      const off = k.onEvent(n as KernelEvent, () => call());
      // 'start' already happened: run it now (like a resolved promise) instead of never.
      if ((n === 'start' || n === 'started') && k.isStarted) queueMicrotask(() => k.guard(call));
      return off;
    }
    warn(
      `on:${n}`,
      `CV.on("${n}"): unknown name — phases: 'update' | 'draw' | 'post' | 'overlay'; events: 'start' | 'seek' | 'restart' | 'end' | 'resize' | 'play' | 'pause'`,
    );
    return noop;
  }

  k.define('version', VERSION);
  k.define('mode', k.mode);
  k.define('stage', (opts?: StageOptions) => {
    // CV.stage('9:16') / CV.stage(1.5) are common shorthands for { aspect }.
    if (typeof opts === 'string' || typeof opts === 'number') return k.stage({ aspect: opts as StageOptions['aspect'] });
    if (opts !== undefined && (opts === null || typeof opts !== 'object')) {
      warn('stage-opts', 'CV.stage(opts): opts must be an object like { aspect: "16:9", background: "#000" }');
      return k.stage();
    }
    return k.stage(opts);
  });
  k.defineGetter('current', () => k.stage());
  k.define('clock', publicClock);
  // CV.duration(10) is the documented form; `CV.duration = 10` (a common slip in generated code)
  // would be silently ignored on a read-only property, so an accessor accepts both.
  const setDuration = (seconds: number): void => clock.setDuration(seconds);
  Object.defineProperty(k.cv, 'duration', {
    get: () => setDuration,
    set: (v: number) => setDuration(v),
    enumerable: true,
    configurable: true,
  });
  k.define('on', on as typeof k.cv.on);
  k.define('onUpdate', (fn) => {
    if (typeof fn !== 'function') {
      warn('onUpdate-fn', 'CV.onUpdate(fn): fn must be a function (dt, t) => void');
      return noop;
    }
    return k.on('update', (_ctx, t, dt) => fn(dt, t), UPDATE_ORDER.user);
  });
  k.define('onDraw', (fn, order) => {
    if (typeof fn !== 'function') {
      warn('onDraw-fn', 'CV.onDraw(fn): fn must be a function (ctx, t, dt) => void');
      return noop;
    }
    k.stage();
    return k.on('draw', fn, isNum(order) ? order : ORDER.user);
  });
  k.define('after', (seconds, fn) => k.timers.after(seconds, fn));
  k.define('every', (seconds, fn) => k.timers.every(seconds, fn));
  k.define('start', (fn, preload) => k.startSeq.register(fn, preload));

  k.define('timeline', (opts) => k.tweens.timeline(opts));
  k.define('tween', (target, props, vars) => k.tweens.tween(target, props, vars));
  k.define('ease', createEaseApi(k.defaultEase, warn));
  k.define('math', math);
  k.define('rng', (seed?: number | string) => {
    if (seed === undefined || seed === null) return k.deriveRng();
    if (typeof seed !== 'number' && typeof seed !== 'string') {
      warn('rng-seed', `CV.rng(seed): seed must be a number or string (got ${typeof seed}) — using a derived seed`);
      return k.deriveRng();
    }
    return new SeededRng(seed);
  });
  k.define('random', k.random);
  k.define('noise', k.noise);
  k.define('color', k.color);

  k.define('asset', k.loaders.asset);
  k.define('assets', k.loaders.assets);
  k.define('load', k.loaders.load);
  k.define('lib', k.lib);
  k.define('debug', k.debug);
}
