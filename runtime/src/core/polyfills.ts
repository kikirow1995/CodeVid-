/**
 * Newer built-in functions that project code uses as a matter of course, for phones whose browser
 * came before them (iOS 15 to 17). Where the browser has its own, that stays.
 */

type AnyFn = (this: never, ...args: never[]) => unknown;

function add(target: object | undefined, name: string, fn: AnyFn): void {
  if (!target || name in target) return;
  try {
    Object.defineProperty(target, name, { value: fn, configurable: true, writable: true });
  } catch {
    /* locked down: do without */
  }
}

function at(this: ArrayLike<unknown>, index: number): unknown {
  const i = Math.trunc(index) || 0;
  return this[i < 0 ? this.length + i : i];
}

function lastIndex(list: readonly unknown[], test: (v: unknown, i: number, all: readonly unknown[]) => unknown): number {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i], i, list)) return i;
  return -1;
}

/** Deep copy of plain data: objects, arrays, dates, maps, sets and typed arrays, cycles included. */
function clone<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (typeof value === 'function' || typeof value === 'symbol') throw new Error('structuredClone: functions and symbols cannot be cloned');
  if (value === null || typeof value !== 'object') return value;
  const known = seen.get(value);
  if (known) return known as T;
  const keep = <C>(copy: C): C => {
    seen.set(value, copy);
    return copy;
  };
  if (Array.isArray(value)) {
    const out = keep([] as unknown[]);
    for (const v of value) out.push(clone(v, seen));
    return out as T;
  }
  if (value instanceof Date) return keep(new Date(value.getTime())) as T;
  if (value instanceof ArrayBuffer) return keep(value.slice(0)) as T;
  if (ArrayBuffer.isView(value) && 'slice' in value) return keep((value as unknown as Uint8Array).slice()) as T;
  if (value instanceof Map) {
    const out = keep(new Map());
    value.forEach((v, k) => out.set(clone(k, seen), clone(v, seen)));
    return out as T;
  }
  if (value instanceof Set) {
    const out = keep(new Set());
    value.forEach((v) => out.add(clone(v, seen)));
    return out as T;
  }
  const out = keep({} as Record<string, unknown>);
  for (const k of Object.keys(value)) out[k] = clone((value as Record<string, unknown>)[k], seen);
  return out as T;
}

type Radii = number | DOMPointInit | (number | DOMPointInit)[];

/** ctx.roundRect(x, y, w, h, radii), with radii given like CSS border-radius. */
function roundRect(this: CanvasPath, x: number, y: number, w: number, h: number, radii: Radii = 0): void {
  const list = (Array.isArray(radii) ? radii : [radii]).map((r) => Math.max(0, typeof r === 'number' ? r : (r.x ?? 0)));
  const [tl = 0, tr = tl, br = tl, bl = tr] = list;
  const W = Math.abs(w);
  const H = Math.abs(h);
  // Corners that don't fit shrink together.
  const k = Math.min(1, W / (tl + tr || 1), W / (bl + br || 1), H / (tl + bl || 1), H / (tr + br || 1));
  const x0 = Math.min(x, x + w);
  const y0 = Math.min(y, y + h);
  this.moveTo(x0 + tl * k, y0);
  this.arcTo(x0 + W, y0, x0 + W, y0 + H, tr * k);
  this.arcTo(x0 + W, y0 + H, x0, y0 + H, br * k);
  this.arcTo(x0, y0 + H, x0, y0, bl * k);
  this.arcTo(x0, y0, x0 + W, y0, tl * k);
  this.closePath();
}

export function installPolyfills(w: Window & typeof globalThis = window): void {
  const list = w.Array.prototype as unknown as object;
  add(list, 'at', at);
  add(w.String.prototype, 'at', function (this: string, index: number) {
    return at.call(String(this), index);
  });
  add(Object.getPrototypeOf(w.Uint8Array.prototype) as object, 'at', at);
  add(list, 'findLast', function (this: unknown[], test: Parameters<typeof lastIndex>[1]) {
    return this[lastIndex(this, test)];
  });
  add(list, 'findLastIndex', function (this: unknown[], test: Parameters<typeof lastIndex>[1]) {
    return lastIndex(this, test);
  });
  add(list, 'toReversed', function (this: unknown[]) {
    return [...this].reverse();
  });
  add(list, 'toSorted', function (this: unknown[], by?: (a: unknown, b: unknown) => number) {
    return [...this].sort(by);
  });
  add(list, 'toSpliced', function (this: unknown[], ...args: [number, number, ...unknown[]]) {
    const out = [...this];
    out.splice(...args);
    return out;
  });
  add(list, 'with', function (this: unknown[], index: number, value: unknown) {
    const out = [...this];
    out[index < 0 ? out.length + index : index] = value;
    return out;
  });
  add(w.Object, 'hasOwn', (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key));
  add(w.Object, 'groupBy', (items: Iterable<unknown>, keyOf: (v: unknown, i: number) => PropertyKey) => {
    const out = Object.create(null) as Record<PropertyKey, unknown[]>;
    let i = 0;
    for (const v of items) (out[keyOf(v, i++)] ??= []).push(v);
    return out;
  });
  add(w, 'structuredClone', (value: unknown) => clone(value));
  add(w.CanvasRenderingContext2D?.prototype, 'roundRect', roundRect);
  add(w.Path2D?.prototype, 'roundRect', roundRect);
}
