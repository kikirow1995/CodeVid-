import { describe, expect, it } from 'vitest';
import type { CVApi, StyleApi } from '../api';
import type { Kernel, PostProcessor } from '../kernel';
import { installFx, type FxApiExt } from './index';
import { PASSES } from './passes';
import { STYLE_DEFS } from './styles/defs';

type Handler = (ctx: CanvasRenderingContext2D, t: number, dt: number) => void;

/** Just enough kernel for installFx (happy-dom: no WebGL, no 2D canvas). */
function mockKernel() {
  const cv: Record<string, unknown> = {};
  const phases: Record<string, Handler[]> = {};
  const events: Record<string, (() => void)[]> = {};
  const logs: string[] = [];
  const holds: string[] = [];
  const pps: (PostProcessor | null)[] = [];
  const state = { stage: null as null | { background: unknown; display: unknown } };
  const k = {
    cv,
    clock: { time: 0 },
    uses: {} as Record<string, unknown>,
    services: {} as Record<string, unknown>,
    define: (key: string, value: unknown) => {
      cv[key] = value;
    },
    defineGetter: () => {},
    on: (phase: string, fn: Handler) => {
      (phases[phase] ??= []).push(fn);
      return () => {};
    },
    onEvent: (ev: string, fn: () => void) => {
      (events[ev] ??= []).push(fn);
      return () => {};
    },
    get currentStage() {
      return state.stage;
    },
    setPostProcessor: (pp: PostProcessor | null) => pps.push(pp),
    log: (_level: string, ...args: unknown[]) => logs.push(args.join(' ')),
    reportError: () => {},
    hold: (_p: Promise<unknown>, label: string) => holds.push(label),
  };
  const emit = (ev: string) => (events[ev] ?? []).forEach((fn) => fn());
  return { k: k as unknown as Kernel, cv, phases, logs, holds, pps, state, emit, uses: k.uses, services: k.services };
}

const setup = () => {
  const m = mockKernel();
  installFx(m.k);
  return { ...m, fx: m.cv.fx as FxApiExt, style: m.cv.style as StyleApi };
};

describe('installFx', () => {
  it('defines CV.fx / CV.style and provides the kernel services', () => {
    const { fx, style, services, uses, phases } = setup();
    expect(typeof fx.use).toBe('function');
    expect(typeof style.apply).toBe('function');
    expect(typeof services.transition).toBe('function');
    expect(typeof (services.styles as { current: unknown }).current).toBe('function');
    expect(uses.fx).toEqual([]);
    expect(phases.update).toHaveLength(1);
    expect(phases.overlay).toHaveLength(1);
    expect(fx.transitions).toHaveLength(20);
  });

  it('installs the post-processor only while the chain has passes and mirrors uses.fx', () => {
    const { fx, pps, uses } = setup();
    fx.use(['vignette', 'bloom']);
    expect(pps).toHaveLength(1);
    expect(typeof pps[0]).toBe('function');
    expect(uses.fx).toEqual(['bloom', 'vignette']);
    expect(fx.active).toEqual(['bloom', 'vignette']);
    fx.add('grain');
    expect(pps).toHaveLength(1);
    fx.remove('bloom');
    fx.remove('vignette');
    fx.remove('grain');
    expect(pps).toEqual([pps[0], null]);
    expect(uses.fx).toEqual([]);
  });

  it('degrades without WebGL: supported=false, 2D-capable passes available, frames pass through', () => {
    const { fx, pps, logs } = setup();
    expect(fx.supported).toBe(false);
    expect([...fx.available].sort()).toEqual(
      Object.values(PASSES)
        .filter((p) => p.fallback2d)
        .map((p) => p.name)
        .sort(),
    );
    fx.use(['grain']);
    const out = pps[0]!(document.createElement('canvas'), 0, 1 / 30);
    expect(out).toBeNull();
    expect(logs.some((l) => l.includes('WebGL is unavailable'))).toBe(true);
  });

  it('returns live params, {} for unknown passes, with one warning each', () => {
    const { fx, logs } = setup();
    fx.use([{ name: 'bloom', strength: 1.2 }]);
    const p = fx.params('bloom');
    expect(p.strength).toBe(1.2);
    p.strength = 2;
    expect(fx.params('bloom').strength).toBe(2);
    expect(fx.params('blom' as never)).toEqual({});
    fx.params('blom' as never);
    expect(logs.filter((l) => l.includes("unknown pass 'blom'"))).toHaveLength(1);
  });

  it('chain() returns the live chain as specs that restore it exactly', () => {
    const { fx, logs } = setup();
    fx.use([{ name: 'vignette', color: '#102030' }, 'grain']);
    fx.params('grain').amount = 0.33;
    (fx.params('grain') as Record<string, unknown>).stray = 5;
    const saved = fx.chain();
    expect(saved.map((s) => (typeof s === 'string' ? s : s.name))).toEqual(fx.active);
    fx.use(['bloom']);
    fx.use(saved);
    expect(fx.active).toEqual(saved.map((s) => (typeof s === 'string' ? s : s.name)));
    expect(fx.params('vignette').color).toBe('#102030');
    expect(fx.params('grain').amount).toBe(0.33);
    expect(logs.filter((l) => /unknown param|ignoring/.test(l))).toEqual([]);
  });

  it('draws fades in the overlay phase and rewinds them on seek', () => {
    const { fx, phases, emit, k } = setup();
    const fills: number[] = [];
    const ctx = {
      canvas: { width: 10, height: 10 },
      globalAlpha: 1,
      save() {},
      restore() {},
      setTransform() {},
      fillRect() {
        fills.push(ctx.globalAlpha);
      },
    } as unknown as CanvasRenderingContext2D & { globalAlpha: number };
    (k.clock as { time: number }).time = 2;
    fx.fadeTo('#000', 1);
    phases.overlay[0](ctx, 3, 0);
    expect(fills).toEqual([1]);
    (k.clock as { time: number }).time = 1;
    emit('seek');
    phases.overlay[0](ctx, 3, 0);
    expect(fills).toEqual([1]);
  });

  it('applies styles: chain, uses.style, background now or when the stage appears, fonts held', () => {
    const { style, uses, state, emit, cv, holds } = setup();
    cv.fonts = { load: () => Promise.resolve() } as unknown as CVApi['fonts'];
    const def = style.apply('noir');
    expect(def.id).toBe('noir');
    expect(uses.style).toBe('noir');
    expect(uses.fx).toEqual(['noir', 'vignette', 'grain']);
    expect(style.current?.id).toBe('noir');
    expect(holds).toEqual(['style fonts (noir)']);
    state.stage = { background: '#000', display: null };
    emit('stage');
    expect(state.stage.background).toBe(STYLE_DEFS.noir.background);
    style.apply('comic', { fx: false, fonts: false });
    expect(state.stage.background).toBe(STYLE_DEFS.comic.background);
    expect(uses.fx).toEqual(['noir', 'vignette', 'grain']);
    expect(holds).toHaveLength(1);
  });

  it('keeps an explicit project background when the stage is created after apply()', () => {
    const { style, state, emit } = setup();
    style.apply('cyberpunk');
    state.stage = { background: '#123456', display: null };
    emit('stage');
    expect(state.stage.background).toBe('#123456');
  });

  it('returns deep copies and falls back to auto for unknown ids', () => {
    const { style, logs } = setup();
    const a = style.get('cinematic');
    a.palette[0] = '#000000';
    expect(style.get('cinematic').palette[0]).toBe(STYLE_DEFS.cinematic.palette[0]);
    expect(style.apply('cinematik' as never).id).toBe('auto');
    expect(logs.some((l) => l.includes("did you mean 'cinematic'"))).toBe(true);
    expect(style.list()).toHaveLength(18);
  });

  it('resolves transitions immediately when there is nothing on screen', async () => {
    const { fx } = setup();
    let switched = false;
    await fx.transition('wipeLeft', 0.6, () => {
      switched = true;
    });
    expect(switched).toBe(true);
  });
});
