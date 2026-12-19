import { describe, expect, test } from 'vitest';
import type { ModuleCtx } from '../context';
import { InputSystem } from './input';

function fakeCtx(warnings: string[] = []): ModuleCtx {
  return {
    warn: (_key: string, msg: string) => void warnings.push(msg),
    report: (err: unknown) => {
      throw err;
    },
    call: (_label: string, fn: (...a: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
    camera: () => ({ toWorld: (p: { x: number; y: number }) => p }),
    k: { mode: 'headless', boot: { device: { touch: false } }, real: { now: () => 0 } },
  } as unknown as ModuleCtx;
}

/** One engine frame: latch edges, then run `steps` fixed steps, reporting what each saw. */
function frame(inp: InputSystem, steps: number, query: () => boolean): boolean[] {
  inp.latch();
  inp.stepConsumer = true;
  const seen: boolean[] = [];
  for (let i = 0; i < steps; i++) {
    inp.beginStep();
    seen.push(query());
    inp.endStep();
  }
  return seen;
}

describe('CV.input edges', () => {
  test('a press is seen by exactly one fixed step (2-step frames do not double it)', () => {
    const inp = new InputSystem(fakeCtx());
    inp.simKey('Space', true);
    expect(frame(inp, 2, () => inp.actionPressedRaw('jump'))).toEqual([true, false]);
    expect(frame(inp, 2, () => inp.actionPressedRaw('jump'))).toEqual([false, false]);
    expect(inp.actionHeld('jump')).toBe(true);
    inp.simKey('Space', false);
    expect(frame(inp, 1, () => inp.actionReleasedRaw('jump'))).toEqual([true]);
  });

  test('a press during a 0-step frame is kept for the next step', () => {
    const inp = new InputSystem(fakeCtx());
    inp.simKey('KeyX', true);
    expect(frame(inp, 0, () => true)).toEqual([]);
    // Frame-level code saw it during the press frame …
    inp.simKey('KeyX', false);
    // … and the next frame's first step still gets it.
    expect(frame(inp, 1, () => inp.actionPressedRaw('fire'))).toEqual([true]);
  });

  test('frame-level reads (outside steps) see the edge for the whole frame', () => {
    const inp = new InputSystem(fakeCtx());
    inp.simPointer(100, 200, true);
    inp.latch();
    expect(inp.tapRaw).toBe(true);
    expect(inp.api.pointer.pressed).toBe(true);
    expect(inp.api.pointer.down).toBe(true);
    expect(inp.api.pointer.worldX).toBe(100);
    inp.latch();
    expect(inp.tapRaw).toBe(false);
    expect(inp.api.pointer.down).toBe(true);
  });

  test('bind() replaces an action map; axis combines opposite keys; key-name mistakes are fixed', () => {
    const warnings: string[] = [];
    const inp = new InputSystem(fakeCtx(warnings));
    inp.api.bind('jump', ['KeyQ']);
    inp.simKey('Space', true);
    inp.latch();
    expect(inp.api.action('jump')).toBe(false);
    inp.simKey('KeyQ', true);
    inp.latch();
    expect(inp.api.action('jump')).toBe(true);
    inp.simKey('ArrowLeft', true);
    inp.latch();
    expect(inp.api.axis('x')).toBe(-1);
    inp.simKey('KeyD', true);
    inp.latch();
    expect(inp.api.axis('x')).toBe(0);
    expect(inp.api.key('space')).toBe(true);
    expect(inp.api.key('space')).toBe(true);
    expect(warnings.filter((w) => w.includes("'Space'")).length).toBe(2); // the test ctx does not dedupe
  });
});
