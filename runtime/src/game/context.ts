/**
 * Shared state of the game module: the kernel, warn-once logging, user-callback error
 * reporting, and guarded access to optional services of other modules (camera, stage, audio,
 * styles, fonts). Every other file of the module receives this object instead of the kernel.
 */
import type { Kernel, StageInternal } from '../kernel';
import type { Camera2D, Vec2 } from '../api';

export interface SfxOptions {
  volume?: number;
  pitch?: number;
  pan?: number;
  variation?: number;
}

/**
 * Minimal follow camera used only when the gfx module (CV.camera) is unavailable — same
 * conventions: x/y = world point at the stage centre, follow(target, lerp, offset), bounds.
 */
class FallbackCamera implements Camera2D {
  x: number;
  y: number;
  zoom = 1;
  rotation = 0;
  bounds: { x: number; y: number; w: number; h: number } | null = null;
  private target: Vec2 | null = null;
  private lerp = 0.1;
  private off: Vec2 = { x: 0, y: 0 };

  constructor(private readonly size: () => { w: number; h: number }) {
    const s = size();
    this.x = s.w / 2;
    this.y = s.h / 2;
  }

  shake(): void {
    /* no shake without gfx */
  }

  follow(target: Vec2 | null, lerp = 0.1, offset?: Vec2): void {
    this.target = target && typeof target === 'object' ? target : null;
    this.lerp = Number.isFinite(lerp) ? Math.max(0.001, Math.min(1, lerp)) : 0.1;
    this.off = offset && Number.isFinite(offset.x) && Number.isFinite(offset.y) ? { x: offset.x, y: offset.y } : { x: 0, y: 0 };
  }

  /** Once per drawn frame. */
  update(dt: number): void {
    const t = this.target;
    if (t && Number.isFinite(t.x) && Number.isFinite(t.y)) {
      const k = 1 - Math.pow(1 - this.lerp, Math.max(0, dt) * 60);
      this.x += (t.x + this.off.x - this.x) * k;
      this.y += (t.y + this.off.y - this.y) * k;
    }
    const b = this.bounds, s = this.size();
    if (!b) return;
    this.x = b.w <= s.w ? b.x + b.w / 2 : Math.max(b.x + s.w / 2, Math.min(b.x + b.w - s.w / 2, this.x));
    this.y = b.h <= s.h ? b.y + b.h / 2 : Math.max(b.y + s.h / 2, Math.min(b.y + b.h - s.h / 2, this.y));
  }

  toWorld(p: Vec2): Vec2 {
    const s = this.size();
    return { x: p.x - s.w / 2 + this.x, y: p.y - s.h / 2 + this.y };
  }

  toScreen(p: Vec2): Vec2 {
    const s = this.size();
    return { x: p.x - this.x + s.w / 2, y: p.y - this.y + s.h / 2 };
  }

  apply(ctx: CanvasRenderingContext2D): void {
    const s = this.size();
    ctx.translate(s.w / 2 - this.x, s.h / 2 - this.y);
  }

  reset(): void {
    const s = this.size();
    this.x = s.w / 2;
    this.y = s.h / 2;
    this.target = null;
    this.bounds = null;
  }
}

export class ModuleCtx {
  private readonly warned = new Set<string>();
  private readonly reported = new Map<string, number>();
  private fallbackCam: FallbackCamera | null = null;

  constructor(readonly k: Kernel) {}

  /** Log a warning once per key (AI-written code tends to repeat the same mistake every frame). */
  warn = (key: string, message: string): void => {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.k.log('warn', `[CV game] ${message}`);
  };

  /** Report an exception thrown by project code, once per distinct message/site. */
  report(err: unknown, where: string): void {
    const msg = `${where}: ${err instanceof Error ? err.message : String(err)}`;
    const n = (this.reported.get(msg) ?? 0) + 1;
    this.reported.set(msg, n);
    if (n > 1) return;
    try {
      if (err instanceof Error && !err.message.startsWith(where)) {
        try {
          err.message = `${where}: ${err.message}`;
        } catch {
          /* read-only message */
        }
      }
      this.k.reportError(err, 'error');
    } catch {
      this.k.log('error', msg);
    }
  }

  /** Run a project callback, reporting (not throwing) failures. */
  call<A extends unknown[], R>(where: string, fn: (...args: A) => R, ...args: A): R | undefined {
    try {
      return fn(...args);
    } catch (err) {
      this.report(err, where);
      return undefined;
    }
  }

  get virtual(): boolean {
    return this.k.clock.virtual;
  }

  get time(): number {
    return this.k.clock.time;
  }

  camera(): Camera2D {
    let cam: Camera2D | undefined;
    try {
      cam = this.k.cv.camera;
    } catch {
      cam = undefined;
    }
    if (cam && typeof cam.toWorld === 'function') return cam;
    return (this.fallbackCam ??= new FallbackCamera(() => this.size()));
  }

  /** Advance the fallback camera (no-op when CV.camera exists). */
  updateFallbackCamera(dt: number): void {
    this.fallbackCam?.update(dt);
  }

  hasGfx(): boolean {
    try {
      return typeof this.k.cv.add === 'function' && typeof this.k.cv.remove === 'function';
    } catch {
      return false;
    }
  }

  stage(): StageInternal | null {
    return this.k.currentStage;
  }

  /** The stage, creating it with defaults when the project has not yet. */
  ensureStage(): StageInternal | null {
    try {
      return this.k.currentStage ?? this.k.stage();
    } catch (err) {
      this.report(err, 'stage');
      return null;
    }
  }

  /** Design size of the stage (falls back to 1920×1080). */
  size(): { w: number; h: number } {
    const s = this.k.currentStage;
    return s ? { w: s.width, h: s.height } : { w: 1920, h: 1080 };
  }

  /** Procedural SFX through the audio module when present (never during fast-forward). */
  sfx(name: string, opts?: SfxOptions): void {
    if (this.k.clock.fastForwarding) return;
    try {
      const audio = this.k.cv.audio;
      if (audio && typeof audio.sfx === 'function') audio.sfx(name as never, opts);
    } catch {
      /* audio is optional */
    }
  }

  /** Display/body font stacks: CV.style fonts when a style is applied, else gfx stacks, else system. */
  fonts(): { display: string; body: string } {
    const sys = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
    let display = sys, body = sys;
    try {
      const stacks = this.k.cv.fonts?.stacks;
      if (stacks) {
        display = stacks.display || display;
        body = stacks.body || body;
      }
    } catch {
      /* gfx optional */
    }
    try {
      const st = this.k.cv.style?.current ?? this.k.services.styles?.current();
      if (st?.fonts) {
        display = st.fonts.display ? `${quoteFamily(st.fonts.display)}, ${display}` : display;
        body = st.fonts.body ? `${quoteFamily(st.fonts.body)}, ${body}` : body;
      }
    } catch {
      /* fx optional */
    }
    return { display, body };
  }

  /** Accent color from the applied style (screens, HUD). */
  accent(fallback = '#ffcc33'): string {
    try {
      const st = this.k.cv.style?.current ?? this.k.services.styles?.current();
      if (st?.accent) return st.accent;
    } catch {
      /* fx optional */
    }
    return fallback;
  }

  styleId(): string | undefined {
    try {
      return (this.k.cv.style?.current ?? this.k.services.styles?.current())?.id;
    } catch {
      return undefined;
    }
  }
}

function quoteFamily(f: string): string {
  return /[,"']/.test(f) || !/\s/.test(f) ? f : `"${f}"`;
}
