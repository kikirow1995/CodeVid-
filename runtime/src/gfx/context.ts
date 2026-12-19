import type { Node2D, StyleDef } from '../api';
import type { Kernel, StageInternal } from '../kernel';
import { hash3 } from './util/rng';

/**
 * Shared state of the gfx module: kernel access, warn-once logging, the current draw target
 * (so CV.draw.* inside a node's draw() paints wherever that node is being rendered), seeds,
 * and tracking of async loads (fonts/images) so virtual-time modes stay deterministic.
 */
export class Gfx {
  readonly k: Kernel;
  /** True once the piece has started (first frame rendered). */
  started = false;
  /** Bumped whenever web fonts finish loading: text layouts keyed on it re-measure. */
  fontEpoch = 0;
  /** Scene ownership hook (set by CV.scenes while a scene callback runs). */
  adoptHook: ((node: Node2D) => void) | null = null;
  /** Frame number and node count of the last world-layer draw (overpaint warnings). */
  worldFrame = -1;
  worldCount = 0;

  private readonly warned = new Set<string>();
  private readonly targets: CanvasRenderingContext2D[] = [];
  private readonly pending = new Set<Promise<unknown>>();
  private seedCounter = 0;
  private mctx: CanvasRenderingContext2D | null | undefined;

  constructor(k: Kernel) {
    this.k = k;
    try {
      k.started.then(
        () => {
          this.started = true;
        },
        () => undefined,
      );
    } catch {
      /* kernel without a started promise (tests) */
    }
    try {
      k.driver.addBarrier(() => this.barrier());
    } catch {
      /* no frame driver (tests) */
    }
  }

  /** Log a warning once per distinct key. */
  warn(key: string, message: string): void {
    if (this.warned.has(key)) return;
    if (this.warned.size > 400) return;
    this.warned.add(key);
    try {
      this.k.log('warn', `[CV] ${message}`);
    } catch {
      /* logging must never throw */
    }
  }

  /** Report an error from user/per-frame code once per key (never throws). */
  report(key: string, err: unknown): void {
    if (this.warned.has('err:' + key)) return;
    this.warned.add('err:' + key);
    try {
      this.k.reportError(err, 'runtime');
    } catch {
      /* ignore */
    }
  }

  /** The stage (created with defaults on first use). */
  stage(): StageInternal {
    return this.k.stage();
  }

  /** Clock time in seconds. */
  get time(): number {
    return this.k.clock.time;
  }

  /** Context CV.draw.* paints on: the node/scene being rendered, else the stage. */
  target(): CanvasRenderingContext2D {
    const n = this.targets.length;
    return n ? this.targets[n - 1] : this.k.stage().ctx;
  }

  /** True while a display-list node (or scene) is being rendered. */
  get rendering(): boolean {
    return this.targets.length > 0;
  }

  pushTarget(ctx: CanvasRenderingContext2D): void {
    this.targets.push(ctx);
  }

  popTarget(): void {
    this.targets.pop();
  }

  /** Deterministic seed for a new emitter/effect: boot seed × creation index × salt. */
  nextSeed(salt = 0): number {
    this.seedCounter++;
    return Math.floor(hash3(this.k.boot.seed | 0, this.seedCounter, salt) * 0x7fffffff);
  }

  /**
   * Track an async load that affects rendering. Before start it delays 'started' (k.hold);
   * afterwards, frame-stepped modes wait for it before the next rendered frame (barrier).
   */
  track(p: Promise<unknown>, label: string): void {
    if (!this.started) {
      try {
        this.k.hold(p, label);
      } catch {
        /* ignore */
      }
    }
    this.pending.add(p);
    const done = () => {
      this.pending.delete(p);
    };
    p.then(done, done);
  }

  private barrier(): Promise<void> | void {
    if (!this.pending.size) return;
    const all = Promise.all(Array.from(this.pending)).then(
      () => undefined,
      () => undefined,
    );
    return Promise.race([
      all,
      new Promise<void>((resolve) => {
        this.k.real.setTimeout(() => resolve(), 4500);
      }),
    ]);
  }

  /** Offscreen 2D context for text measurement (null where canvas is unavailable). */
  measureCtx(): CanvasRenderingContext2D | null {
    if (this.mctx === undefined) {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 8;
        this.mctx = c.getContext('2d');
      } catch {
        this.mctx = null;
      }
    }
    return this.mctx;
  }

  /** Current visual style (fx module), if any. */
  style(): StyleDef | undefined {
    try {
      return this.k.services.styles?.current();
    } catch {
      return undefined;
    }
  }

  /** Register a freshly created/added node with the active scene (auto-cleanup on exit). */
  adopt(node: Node2D): void {
    if (this.adoptHook) this.adoptHook(node);
  }
}
