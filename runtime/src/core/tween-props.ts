/**
 * Property tracks for tweens: resolve a (nested) property of a target, capture its start value and
 * interpolate numbers, relative values ('+=100'), CSS colors (OKLab), numbers with units ('40px'),
 * multi-number strings ('translate(10px, 20px)') and — for DOM elements — style properties plus
 * GSAP-like transform shorthands (x, y, rotation, scale…).
 */
import type { ColorInternal } from './color';
import type { WarnFn } from './util';

export interface TrackEnv {
  color: ColorInternal;
  warn: WarnFn;
}

/** Sentinel: "read the property's current value when the track initializes". */
export const CURRENT: unique symbol = Symbol('current');
export type Spec = unknown | typeof CURRENT;

interface Accessor {
  get(): unknown;
  set(v: unknown): void;
}

export interface Track {
  /** Resolve CURRENT specs and build the interpolator. */
  init(): void;
  readonly ready: boolean;
  /** Apply eased progress (may leave [0,1] for back/elastic eases). */
  apply(p: number): void;
}

// ───────────────────────────── accessors ─────────────────────────────

const DOM_TRANSFORM = new Set(['x', 'y', 'rotation', 'rotate', 'scale', 'scaleX', 'scaleY', 'skewX', 'skewY']);
const UNITLESS = new Set([
  'opacity', 'zIndex', 'fontWeight', 'lineHeight', 'flexGrow', 'flexShrink', 'order', 'zoom', 'scale', 'fillOpacity', 'strokeOpacity',
]);

interface DomTransform {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
}
const domTransforms = new WeakMap<Element, DomTransform>();

function isElement(o: unknown): o is HTMLElement {
  return typeof Element !== 'undefined' && o instanceof Element && 'style' in o;
}

function writeTransform(el: HTMLElement, t: DomTransform): void {
  let s = '';
  if (t.x || t.y) s += `translate(${t.x}px, ${t.y}px) `;
  if (t.rotation) s += `rotate(${t.rotation}deg) `;
  if (t.scaleX !== 1 || t.scaleY !== 1) s += `scale(${t.scaleX}, ${t.scaleY}) `;
  if (t.skewX || t.skewY) s += `skew(${t.skewX}deg, ${t.skewY}deg)`;
  el.style.transform = s.trim();
}

function domAccessor(el: HTMLElement, key: string): Accessor {
  if (DOM_TRANSFORM.has(key)) {
    let t = domTransforms.get(el);
    if (!t) {
      t = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0 };
      domTransforms.set(el, t);
    }
    const tr = t;
    const field = key === 'rotate' ? 'rotation' : key;
    return {
      get: () => (field === 'scale' ? tr.scaleX : tr[field as keyof DomTransform]),
      set: (v) => {
        const n = typeof v === 'number' ? v : parseFloat(String(v));
        if (!Number.isFinite(n)) return;
        if (field === 'scale') tr.scaleX = tr.scaleY = n;
        else tr[field as keyof DomTransform] = n;
        writeTransform(el, tr);
      },
    };
  }
  const prop = key.includes('-') ? key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()) : key;
  const style = el.style as unknown as Record<string, string>;
  return {
    get: () => {
      const inline = style[prop];
      if (inline) return inline;
      try {
        return (getComputedStyle(el) as unknown as Record<string, string>)[prop];
      } catch {
        return undefined;
      }
    },
    set: (v) => {
      style[prop] = typeof v === 'number' && !UNITLESS.has(prop) ? `${v}px` : String(v);
    },
  };
}

/** Resolve 'a.b.c' on target to an accessor (null when an intermediate object is missing). */
function resolveAccessor(target: object, path: string): Accessor | null {
  let obj: unknown = target;
  const parts = path.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    obj = (obj as Record<string, unknown>)[parts[i]];
    if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return null;
  }
  const key = parts[parts.length - 1];
  if (isElement(obj) && (DOM_TRANSFORM.has(key) || !(key in obj))) return domAccessor(obj, key);
  const o = obj as Record<string, unknown>;
  return {
    get: () => o[key],
    set: (v) => {
      o[key] = v;
    },
  };
}

// ───────────────────────────── interpolators ─────────────────────────────

const NUM_UNIT = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i;
const RELATIVE = /^\s*([+\-*/])=\s*(.+)$/;
const NUMBERS = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

type Interp = (p: number) => unknown;

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const m = NUM_UNIT.exec(v);
    if (m) return parseFloat(m[1]);
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  return undefined;
}

function unitOf(v: unknown): string {
  if (typeof v !== 'string') return '';
  const m = NUM_UNIT.exec(v);
  return m ? m[2] : '';
}

/** Resolve '+=10' / '-=10px' / '*=2' against the start value. */
function resolveRelative(start: unknown, end: string): unknown {
  const m = RELATIVE.exec(end);
  if (!m) return end;
  const amount = asNumber(m[2]);
  const base = asNumber(start) ?? 0;
  if (amount === undefined) return end;
  const unit = unitOf(m[2]) || unitOf(start);
  let v: number;
  switch (m[1]) {
    case '+':
      v = base + amount;
      break;
    case '-':
      v = base - amount;
      break;
    case '*':
      v = base * amount;
      break;
    default:
      v = amount === 0 ? base : base / amount;
  }
  return unit ? `${v}${unit}` : typeof start === 'string' ? String(v) : v;
}

function makeInterp(a: unknown, b: unknown, env: TrackEnv): Interp {
  if (typeof b === 'string') b = resolveRelative(a, b);
  if (typeof a === 'string' && RELATIVE.test(a)) a = resolveRelative(b, a);

  // Numbers (a missing start counts as 0).
  if (typeof b === 'number' && (a === undefined || a === null || asNumber(a) !== undefined)) {
    const x = asNumber(a) ?? 0;
    const d = b - x;
    return (p) => x + d * p;
  }
  if (typeof b === 'string') {
    // Colors.
    const cb = env.color.tryParse(b);
    if (cb && !NUM_UNIT.test(b)) {
      const ca = a === undefined || a === null || a === '' ? { ...cb, a: 0 } : typeof a === 'string' ? env.color.tryParse(a) : null;
      if (ca) {
        const la = env.color.toLab(ca);
        const lb = env.color.toLab(cb);
        return (p) => env.color.lerpLab(la, lb, p);
      }
    }
    // Number with unit.
    const mb = NUM_UNIT.exec(b);
    if (mb) {
      const x = asNumber(a) ?? 0;
      const y = parseFloat(mb[1]);
      const unit = mb[2] || unitOf(a);
      const d = y - x;
      return unit ? (p) => `${x + d * p}${unit}` : typeof a === 'number' ? (p) => x + d * p : (p) => String(x + d * p);
    }
    // Multi-number strings with the same shape.
    if (typeof a === 'string') {
      const na = a.match(NUMBERS);
      const nb = b.match(NUMBERS);
      if (na && nb && na.length === nb.length && a.replace(NUMBERS, '#') === b.replace(NUMBERS, '#')) {
        const xs = na.map(Number);
        const ys = nb.map(Number);
        const parts = b.split(NUMBERS);
        return (p) => {
          let s = parts[0];
          for (let i = 0; i < xs.length; i++) s += String(Math.round((xs[i] + (ys[i] - xs[i]) * p) * 1000) / 1000) + parts[i + 1];
          return s;
        };
      }
    }
  }
  if (typeof b === 'number' && typeof a === 'string') {
    const x = asNumber(a);
    const y = b;
    if (x !== undefined) return (p) => x + (y - x) * p;
  }
  // Not interpolable: hold the start, switch at the end.
  return (p) => (p >= 1 ? b : a);
}

// ───────────────────────────── tracks ─────────────────────────────

/** A tweened property. `discrete` tracks (CV set()) just switch between before/after values. */
export function createTrack(target: object, path: string, from: Spec, to: Spec, env: TrackEnv, discrete = false): Track | null {
  const acc = resolveAccessor(target, path);
  if (!acc) {
    env.warn(`tween-path:${path}`, `tween: cannot reach "${path}" on the target (missing parent object) — skipped`);
    return null;
  }
  let interp: Interp | null = null;
  return {
    get ready() {
      return interp !== null;
    },
    init() {
      if (interp) return;
      const cur = acc.get();
      const a = from === CURRENT ? cur : from;
      const b = to === CURRENT ? cur : to;
      interp = discrete ? (p) => (p >= 1 ? (typeof b === 'string' ? resolveRelative(a, b) : b) : a) : makeInterp(a, b, env);
    },
    apply(p) {
      if (!interp) return;
      acc.set(interp(p));
    },
  };
}

/** Tween targets: one object, or an array of objects (each animated). */
export function targetList(target: unknown): object[] {
  if (Array.isArray(target)) {
    const objs = target.filter((t) => t !== null && (typeof t === 'object' || typeof t === 'function'));
    // An array of plain values is itself the target (tween its indices).
    if (objs.length === 0) return target.length ? [target] : [];
    return objs as object[];
  }
  if (typeof NodeList !== 'undefined' && target instanceof NodeList) return Array.from(target) as object[];
  if (target !== null && (typeof target === 'object' || typeof target === 'function')) return [target as object];
  return [];
}
