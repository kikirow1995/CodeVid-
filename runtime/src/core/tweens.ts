/**
 * Master-clock registry for timelines plus the CV.timeline / CV.tween factories.
 *
 * Timelines created while the piece loads are PINNED to clock time (they replay on every loop and
 * re-evaluate deterministically after seeks); timelines created later (input, timers) run on
 * playback (engine) time, play once, and are dropped when finished.
 */
import type { At, Ease, EaseFn, Rng, Timeline, TimelineOptions, TweenVars } from '../api';
import type { ColorInternal } from './color';
import { TimelineImpl, type TimelineEnv } from './timeline';
import { isNum, type WarnFn } from './util';

export interface TweenDeps {
  clock: { readonly time: number; readonly engineTime: number; readonly loop: boolean; readonly duration: number | undefined };
  color: ColorInternal;
  warn: WarnFn;
  onError(err: unknown): void;
  defaultEase(): EaseFn;
  resolveEase(e: Ease | undefined): EaseFn;
  nextRng(): Rng;
  /** True while loading (before 'started'): new timelines are pinned to clock time. */
  loading(): boolean;
}

export class TweenSystem {
  private active: TimelineImpl[] = [];
  private env: TimelineEnv;

  constructor(private deps: TweenDeps) {
    this.env = {
      color: deps.color,
      warn: deps.warn,
      defaultEase: deps.defaultEase,
      resolveEase: deps.resolveEase,
      onError: deps.onError,
      nextRng: deps.nextRng,
      activate: (tl) => this.activate(tl),
      now: (pinned) => (pinned ? deps.clock.time : deps.clock.engineTime),
    };
  }

  /** Number of timelines driven by the clock. */
  get count(): number {
    return this.active.length;
  }

  timeline(opts?: TimelineOptions): Timeline {
    const o = opts && typeof opts === 'object' ? opts : {};
    const tl = new TimelineImpl(this.env, o);
    tl.autoplay = o.autoplay !== false;
    if (o.start !== undefined && !isNum(o.start)) this.deps.warn('tl-start', `CV.timeline: start must be a number of seconds (got ${String(o.start)})`);
    if (isNum(o.start)) {
      tl.pinned = true;
      tl.startTime = o.start;
    } else {
      tl.pinned = this.deps.loading();
      tl.startTime = tl.pinned ? this.deps.clock.time : this.deps.clock.engineTime;
    }
    if (tl.autoplay) this.activate(tl);
    return tl;
  }

  tween(target: object, props: Record<string, number | string>, vars?: TweenVars & { at?: number }): Timeline {
    const v = vars && typeof vars === 'object' ? vars : {};
    const tl = this.timeline(isNum(v.at) ? { start: v.at } : undefined);
    tl.to(target, props, { ...v, at: 0 as At });
    return tl;
  }

  activate(tl: TimelineImpl): void {
    if (tl.inMaster) return;
    tl.inMaster = true;
    this.active.push(tl);
  }

  /** Pipeline step 3 (update order -1000). */
  update(): void {
    const list = this.active;
    if (!list.length) return;
    const { clock } = this.deps;
    const keepPinned = clock.loop && clock.duration !== undefined;
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      const tl = list[i];
      let keep = !tl.killed && !tl.parent && tl.autoplay;
      if (keep && !tl.paused) {
        let done = false;
        try {
          done = tl.tick(tl.pinned ? clock.time : clock.engineTime);
        } catch (err) {
          this.deps.onError(err);
        }
        if (done && !(tl.pinned && keepPinned)) keep = false;
      }
      if (keep) list[w++] = tl;
      else tl.inMaster = false;
    }
    list.length = w;
  }

  /** The clock jumped backward (loop wrap / best-effort seek): pinned timelines replay. */
  rewind(): void {
    for (const tl of this.active) if (tl.pinned) tl.rewound = true;
  }
}
