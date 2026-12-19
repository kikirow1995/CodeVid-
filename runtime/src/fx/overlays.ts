/**
 * Full-screen flash and fade overlays, drawn on the DISPLAY canvas in the 'overlay' phase.
 *
 * Each call records a segment with an absolute clock start time; the picture at time t is a
 * pure function of t and the segments, so pausing, seeking and frame-stepped export all agree.
 * Seeking back / looping drops segments that start in the future (the code that triggered
 * them runs again and re-adds them); identical re-adds at the same time are de-duplicated.
 */
import { colorOr, rgbToCss, type RGB } from './color';

interface FlashSeg {
  start: number;
  dur: number;
  css: string;
  /** 'screen' (light) for bright colors; dark colors (e.g. a black blink) paint normally. */
  op: GlobalCompositeOperation;
}

interface FadeSeg {
  start: number;
  dur: number;
  from: number;
  to: number;
  css: string;
}

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [1, 1, 1];
const MAX_FLASHES = 12;
const MAX_FADES = 24;

function easeInOut(x: number): number {
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function validDuration(d: unknown, def: number): number {
  return typeof d === 'number' && Number.isFinite(d) && d >= 0 ? Math.min(d, 600) : def;
}

export class Overlays {
  private flashes: FlashSeg[] = [];
  private fades: FadeSeg[] = [];

  flash(t: number, color: unknown, duration: unknown): void {
    const rgb = colorOr(color ?? '#fff', WHITE);
    const css = rgbToCss(rgb);
    const op: GlobalCompositeOperation = Math.max(rgb[0], rgb[1], rgb[2]) < 0.35 ? 'source-over' : 'screen';
    const dur = Math.max(1 / 120, validDuration(duration, 0.25));
    if (this.flashes.some((f) => Math.abs(f.start - t) < 1e-6 && f.css === css && f.dur === dur)) return;
    this.flashes.push({ start: t, dur, css, op });
    if (this.flashes.length > MAX_FLASHES) this.flashes.shift();
  }

  fadeTo(t: number, color: unknown, duration: unknown): void {
    this.addFade(t, color, validDuration(duration, 1), this.fadeAlpha(t), 1);
  }

  fadeFrom(t: number, color: unknown, duration: unknown): void {
    const cur = this.fadeAlpha(t);
    this.addFade(t, color, validDuration(duration, 1), cur > 0.001 ? cur : 1, 0);
  }

  private addFade(t: number, color: unknown, dur: number, from: number, to: number): void {
    const css = rgbToCss(colorOr(color ?? '#000', BLACK));
    const same = this.fades.findIndex((f) => Math.abs(f.start - t) < 1e-6);
    const seg = { start: t, dur, from, to, css };
    if (same >= 0) this.fades[same] = seg;
    else this.fades.push(seg);
    this.fades.sort((a, b) => a.start - b.start);
    if (this.fades.length > MAX_FADES) this.fades.shift();
  }

  private activeFade(t: number): FadeSeg | undefined {
    for (let i = this.fades.length - 1; i >= 0; i--) if (this.fades[i].start <= t + 1e-9) return this.fades[i];
    return undefined;
  }

  /** Fade coverage 0–1 at clock time t. */
  fadeAlpha(t: number): number {
    const f = this.activeFade(t);
    if (!f) return 0;
    const p = f.dur > 0 ? Math.min(1, Math.max(0, (t - f.start) / f.dur)) : 1;
    return f.from + (f.to - f.from) * easeInOut(p);
  }

  /** Clock jumped back (seek/loop): forget what has not happened yet. */
  rewind(t: number): void {
    this.flashes = this.flashes.filter((f) => f.start <= t + 1e-6);
    this.fades = this.fades.filter((f) => f.start <= t + 1e-6);
  }

  private flashAlpha(f: FlashSeg, t: number): number {
    const p = (t - f.start) / f.dur;
    return p < 0 || p >= 1 ? 0 : Math.pow(1 - p, 2.2);
  }

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    const fadeA = this.fades.length ? this.fadeAlpha(t) : 0;
    let anyFlash = false;
    for (const f of this.flashes) if (this.flashAlpha(f, t) > 0.002) anyFlash = true;
    if (fadeA <= 0.001 && !anyFlash) return;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fadeA > 0.001) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = Math.min(1, fadeA);
      ctx.fillStyle = this.activeFade(t)!.css;
      ctx.fillRect(0, 0, w, h);
    }
    for (const f of this.flashes) {
      const a = this.flashAlpha(f, t);
      if (a <= 0.002) continue;
      ctx.globalCompositeOperation = f.op;
      ctx.globalAlpha = a;
      ctx.fillStyle = f.css;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
}
