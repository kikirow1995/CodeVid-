import { describe, expect, it } from 'vitest';
import { installPolyfills } from './polyfills';

/** A window whose built-ins have none of the newer functions. */
function oldWindow() {
  type Fns = Record<string, (...a: unknown[]) => unknown>;
  const list: Fns = {};
  const text: Fns = {};
  const typed: Fns = {};
  const object: Fns = {};
  const canvas: Fns = {};
  const w = {
    Array: { prototype: list },
    String: { prototype: text },
    Uint8Array: { prototype: Object.create(typed) },
    Object: object,
    CanvasRenderingContext2D: { prototype: canvas },
  } as unknown as Window & typeof globalThis;
  installPolyfills(w);
  return { list, text, typed, object, canvas, clone: (w as unknown as { structuredClone: <T>(v: T) => T }).structuredClone };
}

describe('built-ins for older phones', () => {
  it('adds the array functions and leaves the array alone', () => {
    const { list } = oldWindow();
    const a = [3, 1, 2];
    expect([list.at.call(a, -1), list.at.call(a, 0), list.at.call(a, 5)]).toEqual([2, 3, undefined]);
    expect(list.findLast.call(a, (v: number) => v < 3)).toBe(2);
    expect(list.findLast.call(a, () => false)).toBeUndefined();
    expect(list.findLastIndex.call(a, (v: number) => v === 1)).toBe(1);
    expect(list.toSorted.call(a, (x: number, y: number) => x - y)).toEqual([1, 2, 3]);
    expect(list.toReversed.call(a)).toEqual([2, 1, 3]);
    expect(list.toSpliced.call(a, 1, 1, 8, 9)).toEqual([3, 8, 9, 2]);
    expect(list.toSpliced.call(a, 1)).toEqual([3]);
    expect(list.with.call(a, -1, 7)).toEqual([3, 1, 7]);
    expect(a).toEqual([3, 1, 2]);
  });

  it('adds the string, typed array and object functions', () => {
    const { text, typed, object } = oldWindow();
    expect(text.at.call('abc', -1)).toBe('c');
    expect(typed.at.call(new Uint8Array([4, 5]), -1)).toBe(5);
    expect([object.hasOwn({ a: 1 }, 'a'), object.hasOwn({ a: 1 }, 'toString')]).toEqual([true, false]);
    expect({ ...(object.groupBy([1, 2, 3], (v: unknown) => ((v as number) % 2 ? 'odd' : 'even')) as object) }).toEqual({ odd: [1, 3], even: [2] });
  });

  it('copies plain data deeply', () => {
    const { clone } = oldWindow();
    const src = { a: [1, { b: 2 }], d: new Date(5), m: new Map([['k', new Set([1])]]), f: new Float32Array([1, 2]) } as Record<string, unknown>;
    src.self = src;
    const out = clone(src);
    expect(out).toEqual(src);
    expect(out).not.toBe(src);
    expect(out.self).toBe(out);
    expect((out.a as unknown[])[1]).not.toBe((src.a as unknown[])[1]);
    expect(() => clone({ f: () => 0 })).toThrow(/functions/);
  });

  it('draws rounded rectangles', () => {
    const { canvas } = oldWindow();
    const calls: string[] = [];
    const log = (name: string) => (...a: number[]) => void calls.push(`${name} ${a.join(' ')}`);
    const ctx = { moveTo: log('move'), arcTo: log('arc'), closePath: log('close') };
    canvas.roundRect.call(ctx as never, 10, 20, 100, 50, 80);
    // 80 doesn't fit into a height of 50: every corner becomes 25
    expect(calls).toEqual(['move 35 20', 'arc 110 20 110 70 25', 'arc 110 70 10 70 25', 'arc 10 70 10 20 25', 'arc 10 20 110 20 25', 'close ']);
  });

  it("keeps the browser's own functions", () => {
    const before = Array.prototype.at;
    installPolyfills();
    expect(Array.prototype.at).toBe(before);
  });
});
