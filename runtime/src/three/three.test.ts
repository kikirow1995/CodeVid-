/**
 * Pure-logic tests for the 3D kit (happy-dom has no WebGL: nothing here renders).
 * Covers determinism (seeded randomness, clock-driven camera moves, weather timeline,
 * procedural poses) and input validation helpers.
 */
import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { Kernel, StageInternal } from '../kernel';
import { CameraRig } from './camera-moves';
import { createControls } from './controls';
import { CH, CHANNELS, newPose, poseDance, poseIdle, poseJump, poseSit, poseTalk, poseWalk, poseWave } from './character-poses';
import { PROPORTIONS } from './character-rig';
import type { WorldCtx } from './context';
import { sanitizeText } from './font';
import { ground } from './primitives';
import { dealias, LIGHT_ALIASES, LIGHT_PRESETS, SKY_ALIASES, SKY_PRESETS } from './looks';
import { makeNoise, makeRandom } from './random';
import { hashString, oneOf, toColor, toV3, type WarnFn } from './util';
import { WeatherController } from './weather';
import type { Atmosphere } from './atmosphere';

function collectWarn(): { warn: WarnFn; messages: string[] } {
  const seen = new Set<string>();
  const messages: string[] = [];
  return {
    messages,
    warn: (key, msg) => {
      if (seen.has(key)) return;
      seen.add(key);
      messages.push(msg ?? key);
    },
  };
}

/** Minimal kernel: a settable clock and no core RNG (falls back to mulberry32). */
function fakeKernel(): Kernel & { clock: { time: number } } {
  return { clock: { time: 0 }, cv: {}, boot: { seed: 1 } } as unknown as Kernel & { clock: { time: number } };
}

describe('controls', () => {
  it('move to the canvas on top when effects are switched on', () => {
    for (const mode of ['orbit', 'fly', 'firstPerson'] as const) {
      const [canvas, effects] = [document.createElement('canvas'), document.createElement('canvas')];
      document.body.append(canvas, effects);
      let grabs = 0;
      const host = { camera: new PerspectiveCamera(), cameraMove: { stopAll: () => void grabs++, target: new Vector3(), busy: false }, terrainInfo: null };
      const stage = { display: canvas } as unknown as StageInternal;
      const controls = createControls(host, stage, mode);
      const press = (el: HTMLElement): number => {
        const before = grabs;
        const at = { pointerId: 1, pointerType: 'mouse', button: 0, bubbles: true, clientX: 5, clientY: 5 };
        el.dispatchEvent(new PointerEvent('pointerdown', at));
        el.dispatchEvent(new PointerEvent('pointerup', at));
        return grabs - before;
      };
      controls.update(1 / 60);
      expect(press(canvas), mode).toBe(1);
      (stage as { display: HTMLCanvasElement }).display = effects;
      controls.update(1 / 60);
      expect(press(effects), mode).toBe(1);
      expect(press(canvas), mode).toBe(0);
      controls.dispose();
      expect(press(effects), mode).toBe(0);
    }
  });
});

describe('util', () => {
  it('parses colours in every accepted form and warns once on garbage', () => {
    const { warn, messages } = collectWarn();
    expect(toColor('#ff0000', '#000', warn).getHexString()).toBe('ff0000');
    expect(toColor('#ff000080', '#000', warn).getHexString()).toBe('ff0000');
    expect(toColor(0x00ff00, '#000', warn).getHexString()).toBe('00ff00');
    expect(toColor('rebeccapurple', '#000', warn).getHexString()).toBe('663399');
    expect(toColor(new Color(0, 0, 1), '#000', warn).getHexString()).toBe('0000ff');
    expect(toColor('not-a-colour', '#123456', warn).getHexString()).toBe('123456');
    toColor('not-a-colour', '#123456', warn);
    expect(messages.length).toBe(1);
  });

  it('validates vectors and enum options', () => {
    const { warn, messages } = collectWarn();
    expect(toV3([1, 2, 3], [0, 0, 0], warn, 'p')).toEqual([1, 2, 3]);
    expect(toV3({ x: 1, y: 2, z: 3 }, [0, 0, 0], warn, 'p')).toEqual([1, 2, 3]);
    expect(toV3([1, Number.NaN, 3], [0, 0, 0], warn, 'p')).toEqual([1, 0, 3]); // bad components fall back one by one
    expect(oneOf('ORBIT', ['orbit', 'fly'] as const, 'fly', warn, 'controls')).toBe('orbit');
    expect(oneOf('spin', ['orbit', 'fly'] as const, 'fly', warn, 'controls')).toBe('fly');
    expect(messages.length).toBeGreaterThan(0);
  });

  it('accepts everyday synonyms for light and sky presets', () => {
    const { warn, messages } = collectWarn();
    expect(oneOf(dealias('Day', LIGHT_ALIASES), LIGHT_PRESETS, 'studio', warn, 'light preset')).toBe('noon');
    expect(oneOf(dealias('sunset', LIGHT_ALIASES), LIGHT_PRESETS, 'studio', warn, 'light preset')).toBe('sunset');
    expect(oneOf(dealias('golden', SKY_ALIASES), SKY_PRESETS, 'day', warn, 'sky preset')).toBe('sunset');
    expect(oneOf(dealias('toString', SKY_ALIASES), SKY_PRESETS, 'day', warn, 'sky preset')).toBe('day'); // no prototype keys
    expect(messages.length).toBe(1);
    // Every alias must land on a real preset.
    for (const v of Object.values(LIGHT_ALIASES)) expect(LIGHT_PRESETS).toContain(v);
    for (const v of Object.values(SKY_ALIASES)) expect(SKY_PRESETS).toContain(v);
  });

  it('hashes strings stably', () => {
    expect(hashString('three')).toBe(hashString('three'));
    expect(hashString('three')).not.toBe(hashString('three!'));
  });
});

describe('seeded randomness', () => {
  it('repeats exactly for the same seed and differs between seeds', () => {
    const k = fakeKernel();
    const a = makeRandom(k, 'trees:0');
    const b = makeRandom(k, 'trees:0');
    const c = makeRandom(k, 'trees:1');
    const sa = Array.from({ length: 50 }, () => a.next());
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 50 }, () => c.next())).not.toEqual(sa);
    for (const v of sa) expect(v >= 0 && v < 1).toBe(true);
    const r = makeRandom(k, 7);
    for (let i = 0; i < 200; i++) {
      const n = r.int(2, 5);
      expect(Number.isInteger(n) && n >= 2 && n <= 5).toBe(true);
    }
  });

  it('builds deterministic, bounded noise', () => {
    const n1 = makeNoise(makeRandom(null, 11));
    const n2 = makeNoise(makeRandom(null, 11));
    for (let i = 0; i < 100; i++) {
      const x = i * 0.37;
      const y = i * 0.11;
      const v = n1.fbm(x, y);
      expect(v).toBe(n2.fbm(x, y));
      expect(Math.abs(v)).toBeLessThanOrEqual(1.05);
      const r = n1.ridged(x, y);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1.0001);
    }
  });
});

describe('text3d font', () => {
  it('keeps supported characters and replaces the rest', () => {
    expect(sanitizeText('Hello 3D!').text).toBe('Hello 3D!');
    expect(sanitizeText('Café').text).toBe('Café');
    const res = sanitizeText('日本');
    expect(res.text).toBe('??');
    expect(res.replaced.length).toBe(2);
  });
});

describe('character poses', () => {
  const P = PROPORTIONS.lowpoly;
  const finite = (o: Float32Array): boolean => Array.from(o).every(Number.isFinite);

  it('every action yields finite channel values over time', () => {
    const o = newPose();
    expect(o.length).toBe(CHANNELS);
    for (let t = 0; t < 12; t += 0.37) {
      poseIdle(o, t, 3);
      expect(finite(o)).toBe(true);
      poseWalk(o, t * 5, false);
      expect(finite(o)).toBe(true);
      poseWalk(o, t * 5, true);
      expect(finite(o)).toBe(true);
      poseWave(o, t, t, 3);
      expect(finite(o)).toBe(true);
      poseTalk(o, t, t, 3);
      expect(finite(o)).toBe(true);
      poseJump(o, t % 1.05, t, 3, P);
      expect(finite(o)).toBe(true);
      poseSit(o, t, t, 3, P, 0.48);
      expect(finite(o)).toBe(true);
      poseSit(o, t, t, 3, P, 0);
      expect(finite(o)).toBe(true);
      poseDance(o, t, t, 3, P);
      expect(finite(o)).toBe(true);
    }
  });

  it('the walk cycle is periodic and the legs alternate', () => {
    const a = newPose();
    const b = newPose();
    poseWalk(a, 1.3, false);
    poseWalk(b, 1.3 + Math.PI * 2, false);
    for (let i = 0; i < CHANNELS; i++) expect(a[i]).toBeCloseTo(b[i], 5);
    poseWalk(b, 1.3 + Math.PI, false);
    expect(a[CH.thLX]).toBeCloseTo(b[CH.thRX], 5);
  });
});

describe('camera moves', () => {
  function rig(): { k: Kernel & { clock: { time: number } }; cam: PerspectiveCamera; moves: CameraRig } {
    const k = fakeKernel();
    const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 1000);
    cam.position.set(0, 2, 10);
    return { k, cam, moves: new CameraRig(cam, k, () => undefined, () => null) };
  }

  it('dolly is a pure function of clock time and resolves at the end', async () => {
    const { k, cam, moves } = rig();
    let done = false;
    const p = moves.dolly([0, 0, 0], [10, 0, 0], { duration: 2, ease: 'linear', lookAt: [0, 0, -10] }).then(() => (done = true));
    k.clock.time = 1;
    moves.update(1, 1 / 30);
    expect(cam.position.x).toBeCloseTo(5, 5);
    k.clock.time = 0.5;
    moves.update(0.5, 1 / 30); // evaluating an earlier time gives that time's pose
    expect(cam.position.x).toBeCloseTo(2.5, 5);
    k.clock.time = 2.5;
    moves.update(2.5, 1 / 30);
    expect(cam.position.x).toBeCloseTo(10, 5);
    await p;
    expect(done).toBe(true);
  });

  it('a later move takes over and flyThrough starts and ends on its path', () => {
    const { k, cam, moves } = rig();
    moves.orbit([0, 0, 0], { radius: 5, height: 1, speed: 1 });
    moves.update(0, 0);
    expect(Math.hypot(cam.position.x, cam.position.z)).toBeCloseTo(5, 5);
    k.clock.time = 1;
    void moves.flyThrough([[0, 1, 0], [5, 2, 5], [10, 1, 0]], { duration: 4 });
    moves.update(1, 0);
    expect(cam.position.toArray().map((v) => +v.toFixed(4))).toEqual([0, 1, 0]);
    moves.update(5, 0);
    expect(cam.position.toArray().map((v) => +v.toFixed(4))).toEqual([10, 1, 0]);
  });

  it('shake offsets the render and restores the camera exactly', () => {
    const { k, cam, moves } = rig();
    moves.shake(1, 1);
    k.clock.time = 0.2;
    const before = cam.position.clone();
    const q = cam.quaternion.clone();
    moves.applyShake(0.2);
    expect(cam.position.distanceTo(before)).toBeGreaterThan(0);
    moves.restoreShake();
    expect(cam.position.distanceTo(before)).toBeLessThan(1e-9);
    expect(cam.quaternion.angleTo(q)).toBeLessThan(1e-6);
  });
});

describe('weather timeline', () => {
  function weather(): { ctx: WorldCtx; tick: (t: number) => void; atmo: Atmosphere; setTime: (t: number) => void; w: WeatherController } {
    let now = 0;
    const tickers: ((dt: number, t: number) => void)[] = [];
    const ctx = {
      k: { boot: { seed: 1 }, cv: {} },
      scene: new Scene(),
      camera: new PerspectiveCamera(),
      time: { value: 0 },
      wind: { value: 1 },
      windDrift: { value: 0 },
      lightLevel: { value: new Color(1, 1, 1) },
      mobile: true,
      interactive: false,
      terrainInfo: null,
      warn: () => undefined,
      now: () => now,
      random: (f: string) => makeRandom(null, f),
      addTicker: (fn: (dt: number, t: number) => void) => {
        tickers.push(fn);
        return () => undefined;
      },
      addObject: <T>(o: T) => o,
    } as unknown as WorldCtx;
    const atmo = { weather: { gloom: 0, clouds: 0, fog: 0, fogTint: new Color(), flash: 0 } } as unknown as Atmosphere;
    const w = new WeatherController(ctx, atmo);
    return {
      ctx,
      atmo,
      w,
      setTime: (t) => (now = t),
      tick: (t) => {
        now = t;
        (ctx.time as { value: number }).value = t;
        for (const fn of tickers) fn(1 / 30, t);
      },
    };
  }

  it('blends between kinds and replays identically', () => {
    const a = weather();
    a.w.set('clear');
    a.setTime(4);
    a.w.set('storm');
    const samples = (h: ReturnType<typeof weather>): number[] => {
      const out: number[] = [];
      for (let t = 0; t < 12; t += 0.25) {
        h.tick(t);
        out.push(h.atmo.weather.gloom, h.atmo.weather.flash, h.ctx.wind.value, h.ctx.windDrift.value);
      }
      return out;
    };
    const first = samples(a);
    const b = weather();
    b.w.set('clear');
    b.setTime(4);
    b.w.set('storm');
    expect(samples(b)).toEqual(first);
    a.tick(3.9);
    expect(a.atmo.weather.gloom).toBe(0);
    a.tick(20);
    expect(a.atmo.weather.gloom).toBeCloseTo(0.95, 5);
    // A storm always shows a strike shortly after it rolls in.
    let peak = 0;
    for (let t = 4; t < 8; t += 1 / 30) {
      a.tick(t);
      peak = Math.max(peak, a.atmo.weather.flash);
    }
    expect(peak).toBeGreaterThan(0.5);
  });

  it('wind drift is continuous and grows at the current wind speed', () => {
    const h = weather();
    h.w.set('clear');
    h.setTime(3);
    h.w.set('storm');
    let prev = -1;
    for (let t = 0; t < 10; t += 0.05) {
      h.tick(t);
      const d = h.ctx.windDrift.value;
      if (prev >= 0) {
        const rate = (d - prev) / 0.05;
        expect(rate).toBeGreaterThan(0.9);
        expect(rate).toBeLessThan(3.1);
      }
      prev = d;
    }
  });
});

describe('ground', () => {
  const fakeCtx = (make: (color: unknown) => Material): { ctx: WorldCtx; scene: Scene } => {
    const scene = new Scene();
    const ctx = {
      warn: () => {},
      material: (_preset: unknown, opts?: { color?: unknown }) => make(opts?.color),
      addObject: <T extends Object3D>(o: T): T => {
        scene.add(o);
        return o;
      },
    } as unknown as WorldCtx;
    return { ctx, scene };
  };

  it('adds an opaque copy of the fully opaque centre so glass and ice see the floor', () => {
    const { ctx } = fakeCtx((c) => new MeshStandardMaterial({ color: c as string }));
    const disc = ground(ctx, 'studio', { size: 20, color: '#808080' });
    expect((disc.material as Material).transparent).toBe(true); // rim fade
    const core = disc.getObjectByName('ground-core') as Mesh<CircleGeometry, MeshStandardMaterial>;
    expect(core).toBeTruthy();
    expect(core.material.transparent).toBe(false);
    expect(core.geometry.parameters.radius).toBeCloseTo(10 * 0.55); // where the fade has not started
    // colour changes on the disc reach the copy before it renders
    (disc.material as MeshStandardMaterial).color.set('#ff0000');
    core.onBeforeRender(null as never, null as never, null as never, null as never, null as never, null as never);
    expect(core.material.color.getHexString()).toBe('ff0000');
  });

  it('skips the copy for additive or see-through floors', () => {
    const additive = fakeCtx(() => new MeshBasicMaterial({ blending: AdditiveBlending }));
    expect(ground(additive.ctx, 'studio', {}).getObjectByName('ground-core')).toBeUndefined();
    const faded = fakeCtx(() => new MeshStandardMaterial({ opacity: 0.5, transparent: true }));
    expect(ground(faded.ctx, 'studio', {}).getObjectByName('ground-core')).toBeUndefined();
  });
});
