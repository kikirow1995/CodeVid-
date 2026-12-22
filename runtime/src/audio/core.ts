/**
 * The audio core: owns the event log (records), ducking spans and logged bus/master volumes,
 * creates records for the public API, and notifies the live engine (when there is one) about
 * new records and changes. Model-only modes (headless, smooth record) use the core alone:
 * timing, handles, captions and analyser estimates all come from the log.
 */
import type { BusName } from '../api';
import type { Kernel } from '../kernel';
import type { DuckSpan } from './ducking';
import {
  effectiveEnd, naturalEnd, pushPoint, volumeAt, type Rec, type TimePoint,
} from './records';
import { BUSES, type WarnFn } from './util';

export type ChangeKind = 'volume' | 'fade' | 'rate';

/** Implemented by the live engine. */
export interface CoreListener {
  added(rec: Rec): void;
  changed(rec: Rec, kind: ChangeKind, t: number): void;
  /** A buffer record finished decoding (or failed). */
  decoded(rec: Rec): void;
  ducksChanged(bus: BusName, t: number): void;
  /** Records were dropped (loop restart) — stop their performers. */
  dropped(recs: readonly Rec[]): void;
}

type Watcher = { rec: Rec; resolve: () => void };

/** Cap on retained records: open-ended interactive sessions (games) vs bounded exports. */
const MAX_LOG_INTERACTIVE = 6000;
const MAX_LOG_EXPORT = 60000;

export class AudioCore {
  readonly log: Rec[] = [];
  readonly ducks: DuckSpan[] = [];
  /** Logged values of the exposed bus/master gains: initial value + changes (clock time). */
  readonly gains: Record<BusName | 'master', { v0: number; pts: TimePoint[] }>;
  listener: CoreListener | null = null;
  /** True until the piece has started: records made now are kept across loop restarts. */
  setupPhase = true;
  private nextId = 1;
  private readonly watchers: Watcher[] = [];
  private prunedWarned = false;

  constructor(
    readonly k: Kernel,
    readonly warn: WarnFn,
  ) {
    this.gains = { music: { v0: 1, pts: [] }, sfx: { v0: 1, pts: [] }, voice: { v0: 1, pts: [] }, ambience: { v0: 1, pts: [] }, master: { v0: 1, pts: [] } };
  }

  /** Clock seconds now (0 during setup). */
  now(): number {
    const t = this.k.clock.time;
    return Number.isFinite(t) ? t : 0;
  }

  id(): number {
    return this.nextId++;
  }

  add<R extends Rec>(rec: R): R {
    this.log.push(rec);
    if (this.log.length > this.maxLog()) this.prune();
    this.k.uses.audio = true;
    if (rec.kind === 'speech') this.k.uses.speech = true;
    try {
      this.listener?.added(rec);
    } catch (err) {
      this.k.reportError(err, 'runtime');
    }
    return rec;
  }

  private notify(rec: Rec, kind: ChangeKind, t: number): void {
    try {
      this.listener?.changed(rec, kind, t);
    } catch (err) {
      this.k.reportError(err, 'runtime');
    }
  }

  setVolume(rec: Rec, v: number): void {
    const t = Math.max(this.now(), rec.start);
    pushPoint(rec.volPts, volumeAt(rec, t), t, v);
    this.notify(rec, 'volume', t);
  }

  stop(rec: Rec, fade: number): void {
    const t = Math.max(this.now(), rec.from);
    if (rec.stopT <= t) return;
    if (t >= effectiveEnd(rec)) return;
    rec.stopT = t;
    rec.stopFade = Math.max(0, fade);
    this.notify(rec, 'fade', t);
  }

  /** Stop a record at a future clock time (crossfades into a replacement). */
  scheduleStop(rec: Rec, at: number, fade: number): void {
    const now = this.now();
    if (at <= now + 1e-3) {
      this.stop(rec, fade);
      return;
    }
    if (rec.stopT <= at) return;
    rec.stopT = Math.max(at, rec.from);
    rec.stopFade = Math.max(0, fade);
    if (this.setupPhase && rec.setup) rec.setupStop = { t: rec.stopT, fade: rec.stopFade };
    this.notify(rec, 'fade', now);
  }

  rateChanged(rec: Rec, t: number): void {
    this.notify(rec, 'rate', t);
  }

  decoded(rec: Rec): void {
    try {
      this.listener?.decoded(rec);
    } catch (err) {
      this.k.reportError(err, 'runtime');
    }
  }

  addDuck(span: DuckSpan): void {
    this.ducks.push(span);
    try {
      this.listener?.ducksChanged(span.bus, span.start);
    } catch (err) {
      this.k.reportError(err, 'runtime');
    }
  }

  /** Resolve `ended` when the record is over (checked every frame). */
  watch(rec: Rec): Promise<void> {
    return new Promise<void>((resolve) => this.watchers.push({ rec, resolve }));
  }

  /** Records audible at clock time t (in log order). */
  activeAt(t: number, into: Rec[]): Rec[] {
    into.length = 0;
    for (const r of this.log) if (t >= r.from && t < effectiveEnd(r)) into.push(r);
    return into;
  }

  /** Per-frame: resolve finished handles. */
  update(t: number): void {
    for (let i = this.watchers.length - 1; i >= 0; i--) {
      const w = this.watchers[i];
      if (t >= effectiveEnd(w.rec) || (t >= w.rec.stopT && w.rec.stopFade === 0)) {
        this.watchers.splice(i, 1);
        w.resolve();
      }
    }
  }

  /** Log a change of an exposed bus/master gain (sampled every frame). */
  sampleGain(which: BusName | 'master', v: number, t: number): boolean {
    const g = this.gains[which];
    const last = g.pts.length ? g.pts[g.pts.length - 1].v : g.v0;
    if (Math.abs(last - v) < 1e-6) return false;
    if (this.setupPhase) {
      g.v0 = v;
      g.pts.length = 0;
    } else pushPoint(g.pts, last, t, v);
    return true;
  }

  /**
   * Loop restart (interactive): runtime records are re-made by the re-running timeline, so drop
   * them; setup records stay, minus the runtime automation logged on them.
   */
  restart(): void {
    const dropped: Rec[] = [];
    const kept: Rec[] = [];
    for (const r of this.log) {
      if (r.setup) {
        r.volPts = r.volPts.filter((p) => p.t <= 0);
        r.stopT = r.setupStop?.t ?? Infinity;
        r.stopFade = r.setupStop?.fade ?? 0;
        if (r.kind === 'music') {
          r.intPts = r.intPts.filter((p) => p.t <= 0);
          r.composer().reset();
        }
        if (r.kind === 'buffer') r.ratePts = r.ratePts.filter((p) => p.t <= 0);
        kept.push(r);
      } else {
        // Silence it for good: handles still holding it report it as over.
        r.stopT = -Infinity;
        r.stopFade = 0;
        dropped.push(r);
      }
    }
    this.log.length = 0;
    this.log.push(...kept);
    for (let i = this.ducks.length - 1; i >= 0; i--) if (!this.ducks[i].setup) this.ducks.splice(i, 1);
    for (const b of [...BUSES, 'master'] as const) this.gains[b].pts.length = 0;
    for (let i = this.watchers.length - 1; i >= 0; i--) {
      if (!this.watchers[i].rec.setup) {
        this.watchers[i].resolve();
        this.watchers.splice(i, 1);
      }
    }
    try {
      this.listener?.dropped(dropped);
    } catch (err) {
      this.k.reportError(err, 'runtime');
    }
  }

  private maxLog(): number {
    return this.k.mode === 'interactive' ? MAX_LOG_INTERACTIVE : MAX_LOG_EXPORT;
  }

  /** Long sessions: forget the oldest finished runtime records. */
  private prune(): void {
    const t = this.now();
    const keep: Rec[] = [];
    let removed = 0;
    const excess = this.log.length - Math.floor(this.maxLog() * 0.8);
    for (const r of this.log) {
      if (removed < excess && !r.setup && effectiveEnd(r) < t - 5 && naturalEnd(r) !== Infinity) {
        removed++;
        continue;
      }
      keep.push(r);
    }
    this.log.length = 0;
    this.log.push(...keep);
    if (removed && !this.prunedWarned && this.k.mode !== 'interactive') {
      this.prunedWarned = true;
      this.warn('prune', 'very many sounds: the oldest finished ones were dropped from the export log');
    }
  }
}
