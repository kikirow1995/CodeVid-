/**
 * GSAP-style timelines and tweens. Children (tweens, set, call, nested timelines) sit at positions
 * on the timeline; rendering is deterministic and idempotent for any time, forward or backward:
 *  - forward renders children in start order, backward in reverse (earlier tweens win);
 *  - children skip work when their clamped state did not change (cheap with hundreds of tweens);
 *  - callbacks fire only when crossed going forward and not suppressed (seeks backward suppress);
 *  - `to()` captures start values when the tween first starts; from()/fromTo() render immediately.
 */
import type { At, Ease, EaseFn, Rng, Timeline, TimelineOptions, TweenVars } from '../api';
import { createTrack, CURRENT, targetList, type Track, type TrackEnv } from './tween-props';
import { clamp, isNum } from './util';

export interface TimelineEnv extends TrackEnv {
  defaultEase(): EaseFn;
  resolveEase(e: Ease | undefined): EaseFn;
  onError(err: unknown): void;
  /** Deterministic RNG for stagger from:'random'. */
  nextRng(): Rng;
  /** Master-clock registry. */
  activate(tl: TimelineImpl): void;
  /** Clock now for a pinned (clock time) or relative (engine time) timeline. */
  now(pinned: boolean): number;
}

const NEVER = -Infinity;
const DEFAULT_DURATION = 0.6;
const DEFAULT_EACH = 0.1;
const VAR_KEYS = new Set(['duration', 'ease', 'delay', 'repeat', 'yoyo', 'onStart', 'onUpdate', 'onComplete', 'stagger', 'at']);

type Vars = TweenVars & { at?: At; each?: number; from?: 'start' | 'end' | 'center' | 'random'; stagger?: unknown };
type Props = Record<string, unknown>;

abstract class Child {
  start = 0;
  /** Last rendered local time (NEVER = not rendered yet). */
  last = NEVER;
  parent: TimelineImpl | null = null;
  /** One iteration. */
  abstract readonly span: number;
  /** All iterations (Infinity for repeat -1). */
  abstract readonly total: number;
  abstract render(local: number, suppress: boolean): void;

  /** True when nothing observable changes between the last render and `local`. */
  protected unchanged(local: number): boolean {
    const prev = this.last;
    if (local === prev) return true;
    if (prev === NEVER) return local < 0;
    const total = this.total;
    if ((prev < 0 && local < 0) || (prev >= total && local >= total)) {
      this.last = local;
      return true;
    }
    return false;
  }
}

interface TweenCallbacks {
  onStart?: () => void;
  onUpdate?: (progress: number) => void;
  onComplete?: () => void;
}

class TweenChild extends Child {
  private initialized = false;

  constructor(
    private env: TimelineEnv,
    private tracks: Track[],
    private dur: number,
    private repeat: number,
    private yoyo: boolean,
    private ease: EaseFn,
    private cb: TweenCallbacks,
    immediate: boolean,
  ) {
    super();
    if (immediate) {
      this.initialize();
      this.applyProgress(0);
    }
  }

  get span(): number {
    return this.dur;
  }
  get total(): number {
    return this.repeat < 0 ? Infinity : this.dur * (this.repeat + 1);
  }

  private initialize(): void {
    this.initialized = true;
    for (const t of this.tracks) {
      try {
        t.init();
      } catch (err) {
        this.env.onError(err);
      }
    }
  }

  private applyProgress(p: number): void {
    let e: number;
    try {
      e = this.ease(p);
    } catch (err) {
      this.env.onError(err);
      e = p;
    }
    if (!Number.isFinite(e)) e = p;
    for (const t of this.tracks) {
      try {
        t.apply(e);
      } catch (err) {
        this.env.onError(err);
      }
    }
  }

  private fire(fn: ((p: number) => void) | (() => void) | undefined, p?: number): void {
    if (!fn) return;
    try {
      (fn as (p?: number) => void)(p);
    } catch (err) {
      this.env.onError(err);
    }
  }

  render(local: number, suppress: boolean): void {
    if (this.unchanged(local)) return;
    const prev = this.last;
    this.last = local;
    if (local < 0) {
      if (this.initialized) this.applyProgress(0);
      return;
    }
    if (!this.initialized) this.initialize();
    const forward = local > prev;
    if (!suppress && forward && prev < 0) this.fire(this.cb.onStart);
    const total = this.total;
    let p: number;
    if (this.dur <= 0 || local >= total) {
      p = this.yoyo && this.repeat > 0 && this.repeat % 2 === 1 ? 0 : 1;
    } else {
      const iter = Math.floor(local / this.dur);
      p = (local - iter * this.dur) / this.dur;
      if (this.yoyo && iter % 2 === 1) p = 1 - p;
    }
    this.applyProgress(p);
    if (!suppress) {
      this.fire(this.cb.onUpdate, p);
      if (forward && prev < total && local >= total) this.fire(this.cb.onComplete);
    }
  }
}

class CallChild extends Child {
  readonly span = 0;
  readonly total = 0;
  constructor(
    private env: TimelineEnv,
    private fn: () => void,
  ) {
    super();
  }
  render(local: number, suppress: boolean): void {
    const prev = this.last;
    this.last = local;
    if (!suppress && prev < 0 && local >= 0) {
      try {
        this.fn();
      } catch (err) {
        this.env.onError(err);
      }
    }
  }
}

function cleanNumber(v: unknown, def: number, min: number, name: string, warn: TrackEnv['warn']): number {
  if (v === undefined || v === null) return def;
  if (isNum(v) && v >= min) return v;
  warn(`tween-${name}:${String(v)}`, `tween: ${name} must be a number ≥ ${min} (got ${String(v)}) — using ${def}`);
  return def;
}

export class TimelineImpl extends Child implements Timeline {
  private children: Child[] = [];
  private labels = new Map<string, number>();
  private cursor = 0;
  private prevStart = 0;
  private waitEnd = 0;
  private end = 0;
  private lastLocal = NEVER;
  private completeFns: (() => void)[] = [];
  private repeatCount: number;
  private yoyoFlag: boolean;
  private defaults: TweenVars;
  // master-clock state (top-level timelines)
  autoplay = true;
  pinned = true;
  startTime = 0;
  paused = false;
  killed = false;
  /** Clock jumped back (loop wrap): reset then replay forward with callbacks. */
  rewound = false;
  inMaster = false;

  constructor(
    private env: TimelineEnv,
    opts?: TimelineOptions,
  ) {
    super();
    const o = opts && typeof opts === 'object' ? opts : {};
    this.repeatCount = isNum(o.repeat) ? Math.max(-1, Math.floor(o.repeat)) : 0;
    this.yoyoFlag = !!o.yoyo;
    this.defaults = o.defaults && typeof o.defaults === 'object' ? { ...o.defaults } : {};
  }

  // ───────────── Timeline (public) ─────────────

  get span(): number {
    return this.end;
  }
  get total(): number {
    return this.repeatCount < 0 ? Infinity : this.end * (this.repeatCount + 1);
  }
  get duration(): number {
    return this.total;
  }
  get time(): number {
    return this.lastLocal === NEVER ? 0 : clamp(this.lastLocal, 0, this.end);
  }

  to(target: object, props: Record<string, number | string>, vars?: Vars): Timeline {
    return this.addTween('to', target, undefined, props, vars);
  }

  from(target: object, props: Record<string, number | string>, vars?: Vars): Timeline {
    return this.addTween('from', target, props, undefined, vars);
  }

  fromTo(target: object, from: Record<string, number | string>, to: Record<string, number | string>, vars?: Vars): Timeline {
    return this.addTween('fromTo', target, from, to, vars);
  }

  set(target: object, props: Record<string, unknown>, at?: At): Timeline {
    const targets = targetList(target);
    if (!targets.length) this.env.warn('tween-target', 'timeline.set: target must be an object (or array of objects)');
    const tracks: Track[] = [];
    if (props && typeof props === 'object') {
      for (const t of targets) {
        for (const key of Object.keys(props)) {
          const tr = createTrack(t, key, CURRENT, props[key], this.env, true);
          if (tr) tracks.push(tr);
        }
      }
    }
    this.insert(new TweenChild(this.env, tracks, 0, 0, false, (x) => x, {}, false), this.resolve(at));
    return this;
  }

  call(fn: () => void, at?: At): Timeline {
    if (typeof fn !== 'function') {
      this.env.warn('tl-call', 'timeline.call(fn, at): fn must be a function');
      return this;
    }
    this.insert(new CallChild(this.env, fn), this.resolve(at));
    return this;
  }

  add(child: Timeline | ((tl: Timeline) => void), at?: At): Timeline {
    if (typeof child === 'function') {
      // GSAP habit: add(fn) with no parameter is a callback, not a builder.
      if (child.length === 0) return this.call(child as () => void, at);
      const sub = new TimelineImpl(this.env, { defaults: this.defaults });
      sub.autoplay = false;
      try {
        child(sub);
      } catch (err) {
        this.env.onError(err);
      }
      this.insert(sub, this.resolve(at));
      return this;
    }
    if (!(child instanceof TimelineImpl)) {
      this.env.warn('tl-add', 'timeline.add(child): child must be a timeline or a builder function (tl) => …');
      return this;
    }
    if (child === this || this.hasAncestor(child)) {
      this.env.warn('tl-add-cycle', 'timeline.add: cannot add a timeline to itself or to one of its children');
      return this;
    }
    child.detach();
    child.last = NEVER;
    child.lastLocal = NEVER;
    this.insert(child, this.resolve(at));
    return this;
  }

  label(name: string, at?: At): Timeline {
    if (typeof name !== 'string' || !name) {
      this.env.warn('tl-label', 'timeline.label(name, at): name must be a non-empty string');
      return this;
    }
    this.labels.set(name, this.resolve(at));
    return this;
  }

  wait(seconds: number): Timeline {
    const s = cleanNumber(seconds, 0, 0, 'wait', this.env.warn);
    this.cursor += s;
    if (this.cursor > this.waitEnd) this.waitEnd = this.cursor;
    this.grow(this.cursor);
    return this;
  }

  stagger(targets: object[], props: Record<string, number | string>, vars?: Vars): Timeline {
    return this.staggerKind('to', targets, undefined, props, vars ?? {});
  }

  seek(t: number): Timeline {
    if (!isNum(t)) {
      this.env.warn('tl-seek', `timeline.seek(t): t must be a number (got ${String(t)})`);
      return this;
    }
    const backward = this.last !== NEVER && t < this.last;
    this.render(t, backward);
    if (this.autoplay && !this.paused && !this.parent && !this.killed) {
      this.startTime = this.env.now(this.pinned) - t;
      this.env.activate(this);
    }
    return this;
  }

  play(): Timeline {
    if (this.parent) return this;
    this.killed = false;
    this.paused = false;
    this.autoplay = true;
    const at = this.last === NEVER ? 0 : Math.max(0, Math.min(this.last, this.total));
    this.startTime = this.env.now(this.pinned) - (Number.isFinite(at) ? at : 0);
    this.env.activate(this);
    return this;
  }

  pause(): Timeline {
    this.paused = true;
    return this;
  }

  restart(): Timeline {
    this.render(-1e-9, true);
    this.render(0, false);
    if (!this.parent) {
      this.killed = false;
      this.paused = false;
      this.autoplay = true;
      this.startTime = this.env.now(this.pinned);
      this.env.activate(this);
    }
    return this;
  }

  kill(): void {
    this.killed = true;
    this.detach();
  }

  onComplete(fn: () => void): Timeline {
    if (typeof fn === 'function') this.completeFns.push(fn);
    else this.env.warn('tl-oncomplete', 'timeline.onComplete(fn): fn must be a function');
    return this;
  }

  // ───────────── rendering ─────────────

  /** Render at total local time T (repeats/yoyo resolved here). */
  render(T: number, suppress: boolean): void {
    if (this.unchanged(T)) return;
    const prev = this.last;
    this.last = T;
    const dur = this.end;
    const total = this.total;
    if (this.repeatCount === 0 || dur <= 0) {
      this.renderLocal(T, suppress);
    } else {
      const i1 = this.iterOf(T);
      const i0 = prev === NEVER ? 0 : this.iterOf(prev);
      if (T > prev && prev !== NEVER && i1 > i0) {
        // Finish the previous iteration (with events), then jump silently to the new one's start.
        this.renderLocal(this.yoyoFlag && i0 % 2 === 1 ? 0 : dur, suppress);
        this.renderLocal(this.yoyoFlag && i1 % 2 === 1 ? dur : 0, true);
      } else if (T < prev && i1 < i0) {
        this.renderLocal(this.yoyoFlag && i0 % 2 === 1 ? dur : 0, true);
        this.renderLocal(this.yoyoFlag && i1 % 2 === 1 ? 0 : dur, true);
      }
      this.renderLocal(this.localOf(T, i1), suppress);
    }
    if (!suppress && T > prev && prev < total && T >= total) {
      for (const fn of this.completeFns.slice()) {
        try {
          fn();
        } catch (err) {
          this.env.onError(err);
        }
      }
    }
  }

  /** Master-clock evaluation. Returns true when this timeline is finished (may be dropped). */
  tick(now: number): boolean {
    const T = now - this.startTime;
    if (this.rewound) {
      this.rewound = false;
      this.render(-1e-9, true);
      this.render(T, false);
    } else {
      this.render(T, this.last !== NEVER && T < this.last);
    }
    return T >= this.total && this.last >= this.total;
  }

  private iterOf(T: number): number {
    if (T <= 0) return 0;
    if (T >= this.total) return this.repeatCount;
    return Math.floor(T / this.end);
  }

  private localOf(T: number, iter: number): number {
    const dur = this.end;
    if (T < 0) return T;
    const l = T >= this.total ? dur : clamp(T - iter * dur, 0, dur);
    return this.yoyoFlag && iter % 2 === 1 ? dur - l : l;
  }

  private renderLocal(L: number, suppress: boolean): void {
    const prev = this.lastLocal;
    this.lastLocal = L;
    const kids = this.children;
    if (L >= prev) {
      for (let i = 0; i < kids.length; i++) this.renderChild(kids[i], L - kids[i].start, suppress);
    } else {
      for (let i = kids.length - 1; i >= 0; i--) this.renderChild(kids[i], L - kids[i].start, suppress);
    }
  }

  private renderChild(c: Child, local: number, suppress: boolean): void {
    try {
      c.render(local, suppress);
    } catch (err) {
      this.env.onError(err);
    }
  }

  // ───────────── building ─────────────

  private hasAncestor(tl: TimelineImpl): boolean {
    for (let p = this.parent; p; p = p.parent) if (p === tl) return true;
    return false;
  }

  /** Remove from the parent timeline (master registry drops it lazily). */
  private detach(): void {
    const p = this.parent;
    if (!p) return;
    p.children = p.children.filter((c) => c !== this);
    this.parent = null;
    p.recomputeEnd();
  }

  private insert(child: Child, at: number): void {
    child.start = at;
    child.parent = this;
    const next = this.children.slice();
    let i = next.length;
    while (i > 0 && next[i - 1].start > at) i--;
    next.splice(i, 0, child);
    this.children = next;
    this.prevStart = at;
    const span = Number.isFinite(child.total) ? child.total : child.span;
    this.cursor = at + span;
    this.grow(this.cursor);
    // A finished top-level timeline that receives new children must be driven again.
    if (!this.parent && this.autoplay && !this.killed && !this.paused) this.env.activate(this);
  }

  /** Extend the end (and every ancestor's). */
  private grow(endCandidate: number): void {
    if (endCandidate > this.end) {
      this.end = endCandidate;
      const p = this.parent;
      if (p) p.grow(this.start + (Number.isFinite(this.total) ? this.total : this.end));
    }
  }

  private recomputeEnd(): void {
    let e = this.waitEnd;
    for (const c of this.children) e = Math.max(e, c.start + (Number.isFinite(c.total) ? c.total : c.span));
    this.end = e;
    this.parent?.recomputeEnd();
  }

  /** Position parameter → local seconds (see At in api.ts). */
  private resolve(at: At | undefined): number {
    if (at === undefined || at === null) return this.cursor;
    if (typeof at === 'number') {
      if (Number.isFinite(at)) return Math.max(0, at);
      this.env.warn('tl-at', `timeline: invalid position ${String(at)} — using the end`);
      return this.cursor;
    }
    if (typeof at !== 'string') {
      this.env.warn('tl-at', `timeline: position must be a number or string (got ${typeof at})`);
      return this.cursor;
    }
    const s = at.trim();
    const end = Math.max(this.end, this.cursor);
    let m = /^([+-])=\s*(-?[\d.]+)$/.exec(s);
    if (m) return Math.max(0, end + (m[1] === '-' ? -1 : 1) * Number(m[2]));
    m = /^([<>])\s*(?:([+-])=?\s*)?([\d.]*)$/.exec(s);
    if (m) {
      const base = m[1] === '<' ? this.prevStart : this.cursor;
      const off = m[3] ? Number(m[3]) * (m[2] === '-' ? -1 : 1) : 0;
      return Math.max(0, base + (Number.isFinite(off) ? off : 0));
    }
    if (/^-?[\d.]+$/.test(s) && Number.isFinite(Number(s))) return Math.max(0, Number(s));
    m = /^(.+?)\s*([+-])=\s*(-?[\d.]+)$/.exec(s);
    const name = m ? m[1] : s;
    let base = this.labels.get(name);
    if (base === undefined) {
      // GSAP semantics: an unknown label is created at the end of the timeline.
      base = end;
      this.labels.set(name, base);
    }
    if (m) base += (m[2] === '-' ? -1 : 1) * Number(m[3]);
    return Math.max(0, Number.isFinite(base) ? base : end);
  }

  private splitVars(target: unknown, props: Props, varsIn: Vars | undefined): { props: Props; vars: Vars } {
    const vars: Vars = { ...this.defaults, ...(varsIn && typeof varsIn === 'object' ? varsIn : {}) };
    let clean = props;
    const probe = targetList(target)[0] as Record<string, unknown> | undefined;
    for (const key of Object.keys(props)) {
      if (!VAR_KEYS.has(key)) continue;
      if (probe && key in probe) continue;
      // GSAP style: { x: 100, duration: 1, ease: 'power2.out' } — treat timing keys as vars.
      if (clean === props) clean = { ...props };
      if ((varsIn as Record<string, unknown> | undefined)?.[key] === undefined) (vars as Record<string, unknown>)[key] = props[key];
      delete clean[key];
    }
    return { props: clean, vars };
  }

  private addTween(kind: 'to' | 'from' | 'fromTo', target: object, fromProps: Props | undefined, toProps: Props | undefined, varsIn?: Vars): Timeline {
    const main = kind === 'from' ? fromProps : toProps;
    if (!main || typeof main !== 'object') {
      this.env.warn(`tween-props-${kind}`, `timeline.${kind}(target, props, vars): props must be an object like { x: 100 }`);
      return this;
    }
    const split = this.splitVars(target, main, varsIn);
    const vars = split.vars;
    const targets = targetList(target);
    if (vars.stagger !== undefined && vars.stagger !== null && targets.length > 1) {
      const st = vars.stagger as number | { each?: number; amount?: number; from?: Vars['from'] };
      const each = typeof st === 'number' ? st : isNum(st.each) ? st.each : isNum(st.amount) ? st.amount / Math.max(1, targets.length - 1) : DEFAULT_EACH;
      const rest: Vars = { ...vars, stagger: undefined, each, from: typeof st === 'object' ? st.from : undefined };
      const f = kind === 'from' ? split.props : fromProps;
      const t = kind === 'from' ? undefined : split.props;
      return this.staggerKind(kind, targets, f, t, rest);
    }
    if (!targets.length) this.env.warn('tween-target', `timeline.${kind}: target must be an object (or array of objects) — got ${target === null ? 'null' : typeof target}`);
    const fromP = kind === 'from' ? split.props : fromProps;
    const toP = kind === 'from' ? undefined : split.props;
    const tracks: Track[] = [];
    for (const t of targets) {
      const keys = new Set<string>([...Object.keys(toP ?? {}), ...Object.keys(fromP ?? {})]);
      for (const key of keys) {
        const from = fromP && key in fromP ? fromP[key] : CURRENT;
        const to = toP && key in toP ? toP[key] : CURRENT;
        const tr = createTrack(t, key, from, to, this.env);
        if (tr) tracks.push(tr);
      }
    }
    const dur = cleanNumber(vars.duration, DEFAULT_DURATION, 0, 'duration', this.env.warn);
    const delay = cleanNumber(vars.delay, 0, -1e9, 'delay', this.env.warn);
    const repeat = isNum(vars.repeat) ? Math.max(-1, Math.floor(vars.repeat)) : 0;
    const ease = vars.ease === undefined ? this.env.defaultEase() : this.env.resolveEase(vars.ease);
    const cb: TweenCallbacks = {
      onStart: typeof vars.onStart === 'function' ? vars.onStart : undefined,
      onUpdate: typeof vars.onUpdate === 'function' ? vars.onUpdate : undefined,
      onComplete: typeof vars.onComplete === 'function' ? vars.onComplete : undefined,
    };
    const child = new TweenChild(this.env, tracks, dur, repeat, !!vars.yoyo, ease, cb, kind !== 'to');
    this.insert(child, Math.max(0, this.resolve(vars.at) + delay));
    return this;
  }

  private staggerKind(kind: 'to' | 'from' | 'fromTo', targetsIn: unknown, fromProps: Props | undefined, toProps: Props | undefined, vars: Vars): Timeline {
    const targets = Array.isArray(targetsIn) ? targetsIn.filter((t) => t !== null && typeof t === 'object') : targetList(targetsIn);
    if (!targets.length) {
      this.env.warn('stagger-targets', 'timeline.stagger(targets, props, vars): targets must be a non-empty array of objects');
      return this;
    }
    const each = cleanNumber(vars.each, DEFAULT_EACH, 0, 'each', this.env.warn);
    const mode = vars.from ?? 'start';
    const n = targets.length;
    let order: number[];
    if (mode === 'random') {
      order = this.env.nextRng().shuffle(Array.from({ length: n }, (_, i) => i));
    } else {
      order = Array.from({ length: n }, (_, i) => (mode === 'end' ? n - 1 - i : mode === 'center' ? Math.abs(i - (n - 1) / 2) : i));
    }
    const base = this.resolve(vars.at);
    const rest: Vars = { ...vars };
    delete rest.each;
    delete rest.from;
    delete rest.stagger;
    let groupEnd = base;
    for (let i = 0; i < n; i++) {
      this.addTween(kind, targets[i] as object, fromProps, toProps, { ...rest, at: base + order[i] * each });
      groupEnd = Math.max(groupEnd, this.cursor);
    }
    this.prevStart = base;
    this.cursor = groupEnd;
    return this;
  }
}
