import { describe, expect, it } from 'vitest';
import type { TransitionName } from '../../api';
import type { Kernel } from '../../kernel';
import { TRANSITIONS, TRANSITION_NAMES, paintTransition, resolveTransition } from './painter';
import { TransitionPlayer } from './player';

const ALL: TransitionName[] = [
  'cut', 'fade', 'fadeWhite', 'crossfade', 'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circleIn', 'circleOut',
  'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'glitch', 'pixelate', 'flash', 'spin', 'dissolve', 'blinds',
];

/** Records drawImage sources; every other 2D call is a harmless no-op. */
function recordingCtx(width = 64, height = 36) {
  const drawn: unknown[] = [];
  const gradient = { addColorStop() {} };
  const target: Record<string, unknown> = {
    canvas: { width, height },
    drawImage: (img: unknown) => drawn.push(img),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
    measureText: () => ({ width: 10 }),
  };
  const ctx = new Proxy(target, {
    get: (t, key: string) => (key in t ? t[key] : () => undefined),
    set: (t, key: string, value) => {
      t[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

const FROM = { width: 64, height: 36, tag: 'from' } as unknown as CanvasImageSource;
const TO = { width: 64, height: 36, tag: 'to' } as unknown as CanvasImageSource;

describe('transition painter', () => {
  it('implements all 20 transitions', () => {
    expect([...TRANSITION_NAMES].sort()).toEqual([...ALL].sort());
  });

  it('documents mid-switch timing for the transitions that hide the switch', () => {
    const mid = ALL.filter((n) => TRANSITIONS[n].timing === 'mid').sort();
    expect(mid).toEqual(['cut', 'fade', 'fadeWhite', 'flash', 'pixelate', 'spin']);
  });

  it('paints every transition at every progress without throwing', () => {
    for (const name of ALL) {
      for (const p of [-1, 0, 0.2, 0.5, 0.8, 1, 2, Number.NaN]) {
        const { ctx } = recordingCtx();
        expect(() => paintTransition(ctx, name, p, FROM, TO, 64, 36), `${name} @ ${p}`).not.toThrow();
      }
    }
  });

  it('shows only `from` at the start and only `to` at the end of mid transitions', () => {
    for (const name of ['cut', 'fade', 'flash'] as TransitionName[]) {
      const a = recordingCtx();
      paintTransition(a.ctx, name, 0.1, FROM, TO, 64, 36);
      expect(a.drawn, name).toEqual([FROM]);
      const b = recordingCtx();
      paintTransition(b.ctx, name, 0.9, FROM, TO, 64, 36);
      expect(b.drawn, name).toEqual([TO]);
    }
  });

  it('falls back to crossfade for unknown names and reports them', () => {
    const unknown: unknown[] = [];
    const { ctx, drawn } = recordingCtx();
    paintTransition(ctx, 'sparkle' as TransitionName, 0.5, FROM, TO, 64, 36, (n) => unknown.push(n));
    expect(unknown).toEqual(['sparkle']);
    expect(drawn).toEqual([FROM, TO]);
  });

  it('resolves case and common aliases', () => {
    expect(resolveTransition('WipeLeft')).toBe('wipeLeft');
    expect(resolveTransition('wipe-left')).toBe('wipeLeft');
    expect(resolveTransition('fade to black')).toBe('fade');
    expect(resolveTransition('push')).toBe('slideLeft');
    expect(resolveTransition('iris')).toBe('circleIn');
    expect(resolveTransition('none')).toBe('cut');
    expect(resolveTransition('sparkle')).toBeUndefined();
  });
});

function mockKernel() {
  const errors: unknown[] = [];
  const k = {
    clock: { time: 0 },
    currentStage: null,
    reportError: (e: unknown) => errors.push(e),
  };
  return { k: k as unknown as Kernel & { clock: { time: number } }, errors };
}

describe('TransitionPlayer', () => {
  it('switches immediately and resolves when there is no stage to transition from', async () => {
    const { k } = mockKernel();
    const player = new TransitionPlayer(k, () => {});
    let mid = 0;
    await player.play('fade', 0.6, () => mid++);
    expect(mid).toBe(1);
    expect(player.active).toBe(false);
  });

  it('reports midpoint errors instead of throwing', async () => {
    const { k, errors } = mockKernel();
    const player = new TransitionPlayer(k, () => {});
    await player.play('cut', 0.5, () => {
      throw new Error('boom');
    });
    expect(errors).toHaveLength(1);
  });

  it('warns about bad names, durations and callbacks but still resolves', async () => {
    const { k } = mockKernel();
    const warnings: string[] = [];
    const player = new TransitionPlayer(k, (key) => warnings.push(key));
    await player.play('sparkle', 'slow', 42);
    expect(warnings).toEqual(['tr:sparkle', 'trdur:slow', 'trmid']);
  });
});
