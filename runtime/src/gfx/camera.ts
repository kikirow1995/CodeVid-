import type { Camera2D, Vec2 } from '../api';
import { UPDATE_ORDER } from '../kernel';
import type { Gfx } from './context';
import { num } from './util/num';
import { noise1 } from './util/rng';

interface Shake {
  start: number;
  duration: number;
  intensity: number;
  seed: number;
}

/**
 * CV.camera — applies to the 'world' layer. (x, y) is the world point shown at the stage centre
 * (defaults to the stage centre, so the default camera is the identity); zoom and rotation pivot
 * about the stage centre. follow() is frame-rate independent; shake() is deterministic noise
 * driven by clock time and decays quadratically.
 */
export class Camera implements Camera2D {
  zoom = 1;
  rotation = 0;
  bounds: { x: number; y: number; w: number; h: number } | null = null;

  private px = NaN;
  private py = NaN;
  private target: Vec2 | null = null;
  private lerpK = 0.1;
  private offX = 0;
  private offY = 0;
  private shakes: Shake[] = [];
  private shakeCount = 0;
  // shake offset for the current frame
  private sx = 0;
  private sy = 0;
  private sr = 0;

  constructor(private readonly gfx: Gfx) {}

  install(): void {
    const k = this.gfx.k;
    k.on('update', (_ctx, t, dt) => this.update(dt, t), UPDATE_ORDER.camera);
    // loop wrap: time-based shakes would otherwise replay on top of the re-triggered ones
    k.onEvent('restart', () => {
      this.shakes.length = 0;
      this.sx = this.sy = this.sr = 0;
    });
  }

  private center(): { cx: number; cy: number; w: number; h: number } {
    const st = this.gfx.k.currentStage;
    if (st) return { cx: st.cx, cy: st.cy, w: st.width, h: st.height };
    return { cx: 960, cy: 540, w: 1920, h: 1080 };
  }

  get x(): number {
    return Number.isFinite(this.px) ? this.px : this.center().cx;
  }

  set x(v: number) {
    this.px = num(v, NaN);
  }

  get y(): number {
    return Number.isFinite(this.py) ? this.py : this.center().cy;
  }

  set y(v: number) {
    this.py = num(v, NaN);
  }

  shake(intensity?: number, duration?: number): void {
    const i = Math.abs(num(intensity, 20));
    const d = Math.max(0.05, num(duration, 0.4));
    if (i <= 0) return;
    if (this.shakes.length >= 8) this.shakes.shift();
    this.shakes.push({ start: this.gfx.time, duration: d, intensity: i, seed: 101 + this.shakeCount++ * 7919 });
  }

  follow(target: Vec2 | null, lerp?: number, offset?: Vec2): void {
    if (target !== null && (typeof target !== 'object' || target === undefined)) {
      this.gfx.warn('camera:follow', 'CV.camera.follow(target) needs an object with x/y (or null to stop)');
      return;
    }
    this.target = target;
    this.lerpK = Math.min(1, Math.max(0.001, num(lerp, 0.1)));
    this.offX = num(offset?.x, 0);
    this.offY = num(offset?.y, 0);
    if (target && !Number.isFinite(this.px)) {
      // first follow snaps so the shot does not start with a long pan from the default centre
      this.px = num(target.x, this.x) + this.offX;
      this.py = num(target.y, this.y) + this.offY;
    }
  }

  private update(dt: number, t: number): void {
    const tg = this.target;
    if (tg) {
      if ((tg as { destroyed?: boolean }).destroyed) this.target = null;
      else {
        const tx = num(tg.x, this.x) + this.offX;
        const ty = num(tg.y, this.y) + this.offY;
        const k = this.lerpK >= 1 ? 1 : 1 - Math.pow(1 - this.lerpK, Math.max(0, dt) * 60);
        this.px = this.x + (tx - this.x) * k;
        this.py = this.y + (ty - this.y) * k;
      }
    }
    this.clampToBounds();
    this.computeShake(t);
  }

  private clampToBounds(): void {
    const b = this.bounds;
    if (!b || typeof b !== 'object') return;
    const { w, h } = this.center();
    const z = Math.max(0.01, num(this.zoom, 1));
    const hw = w / 2 / z;
    const hh = h / 2 / z;
    const bx = num(b.x, 0);
    const by = num(b.y, 0);
    const bw = num(b.w, w);
    const bh = num(b.h, h);
    const x = this.x;
    const y = this.y;
    this.px = bw <= hw * 2 ? bx + bw / 2 : Math.min(Math.max(x, bx + hw), bx + bw - hw);
    this.py = bh <= hh * 2 ? by + bh / 2 : Math.min(Math.max(y, by + hh), by + bh - hh);
  }

  private computeShake(t: number): void {
    let sx = 0;
    let sy = 0;
    let sr = 0;
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      const s = this.shakes[i];
      const p = (t - s.start) / s.duration;
      if (p >= 1 || p < -0.001) {
        if (p >= 1) this.shakes.splice(i, 1);
        continue;
      }
      const decay = (1 - p) * (1 - p);
      const amp = s.intensity * decay;
      const f = 18 + s.intensity * 0.05;
      sx += noise1(t * f, s.seed) * amp;
      sy += noise1(t * f, s.seed + 31) * amp;
      sr += noise1(t * f * 0.7, s.seed + 57) * amp * 0.0012;
    }
    this.sx = sx;
    this.sy = sy;
    this.sr = sr;
  }

  apply(ctx: CanvasRenderingContext2D): void {
    const { cx, cy } = this.center();
    const z = num(this.zoom, 1) || 1;
    const r = num(this.rotation, 0) + this.sr;
    const x = this.x;
    const y = this.y;
    if (z === 1 && r === 0 && x === cx && y === cy && this.sx === 0 && this.sy === 0) return;
    ctx.translate(cx + this.sx, cy + this.sy);
    if (r) ctx.rotate(r);
    if (z !== 1) ctx.scale(z, z);
    ctx.translate(-x, -y);
  }

  toScreen(p: Vec2): Vec2 {
    const { cx, cy } = this.center();
    const z = num(this.zoom, 1) || 1;
    const r = num(this.rotation, 0);
    const dx = (num(p?.x, 0) - this.x) * z;
    const dy = (num(p?.y, 0) - this.y) * z;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
  }

  toWorld(p: Vec2): Vec2 {
    const { cx, cy } = this.center();
    const z = num(this.zoom, 1) || 1;
    const r = num(this.rotation, 0);
    const dx = num(p?.x, 0) - cx;
    const dy = num(p?.y, 0) - cy;
    const c = Math.cos(-r);
    const s = Math.sin(-r);
    return { x: this.x + (dx * c - dy * s) / z, y: this.y + (dx * s + dy * c) / z };
  }

  reset(): void {
    this.px = NaN;
    this.py = NaN;
    this.zoom = 1;
    this.rotation = 0;
    this.bounds = null;
    this.target = null;
    this.shakes.length = 0;
    this.sx = this.sy = this.sr = 0;
  }
}
