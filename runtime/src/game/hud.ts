/**
 * CV.hud — screen-space HUD drawn on the canvas at ORDER.ui (so recordings include it):
 * anchored texts and bars with safe margins (auto-stacking per anchor), smooth animated bars,
 * big centered messages and floating world-space popups.
 */
import type { Color, HudApi, TextStyle } from '../api';
import type { ModuleCtx } from './context';
import { label, measure, fontString, easeOutBack, easeOutCubic } from './text';
import { parseColor } from './util/color';
import { damp, describe, num } from './util/guard';
import { rrect } from './entity-draw';

type Anchor = 'tl' | 'tr' | 'bl' | 'br' | 'top' | 'bottom' | 'center';
const ANCHORS = new Set<string>(['tl', 'tr', 'bl', 'br', 'top', 'bottom', 'center']);

interface TextEl {
  type: 'text';
  id: string;
  str: string;
  style: TextStyle;
  x?: number;
  y?: number;
  anchor?: Anchor;
  changedAt: number;
}

interface BarEl {
  type: 'bar';
  id: string;
  value: number;
  max: number;
  shown: number;
  ghost: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  color?: Color;
  back?: Color;
  label?: string;
  anchor?: Anchor;
  init: boolean;
}

interface Popup {
  text: string;
  x: number;
  y: number;
  start: number;
  color: string;
  size: number;
}

export class HudImpl {
  private readonly els = new Map<string, TextEl | BarEl>();
  private msg: { text: string; start: number; duration: number; style: TextStyle } | null = null;
  private readonly popups: Popup[] = [];
  readonly api: HudApi;

  constructor(private readonly mod: ModuleCtx) {
    this.api = this.makeApi();
  }

  /** Number of HUD texts/bars created by the project (the game's default HUD hides when > 0). */
  /**
   * Project HUD elements that sit where the automatic score/lives HUD lives (top corners or
   * custom positions). Elements anchored top/bottom/center/bl/br leave the automatic HUD on.
   */
  get userCount(): number {
    let n = 0;
    for (const el of this.els.values()) {
      if (el.id.startsWith('__')) continue;
      const a = el.anchor;
      if (a === 'top' || a === 'bottom' || a === 'center' || a === 'bl' || a === 'br') continue;
      n++;
    }
    return n;
  }

  clearTransient(): void {
    this.popups.length = 0;
    this.msg = null;
  }

  private now(): number {
    return this.mod.k.clock.time;
  }

  private makeApi(): HudApi {
    const warn = this.mod.warn;
    const idOf = (id: unknown, fn: string): string | null => {
      if (typeof id === 'string' && id) return id;
      if (typeof id === 'number') return String(id);
      warn('hud-id:' + fn, `CV.hud.${fn}(id, …): id must be a string such as 'score'`);
      return null;
    };
    const anchorOf = (a: unknown, fn: string): Anchor | undefined => {
      if (a === undefined) return undefined;
      if (typeof a === 'string' && ANCHORS.has(a)) return a as Anchor;
      warn('hud-anchor:' + String(a), `CV.hud.${fn}: anchor '${String(a)}' unknown — use tl, tr, bl, br, top, bottom or center`);
      return 'tl';
    };
    return {
      text: (id, str, opts) => {
        const key = idOf(id, 'text');
        if (!key) return;
        const o = (opts && typeof opts === 'object' ? opts : {}) as TextStyle & { x?: number; y?: number; anchor?: Anchor };
        const s = typeof str === 'string' ? str : str === undefined || str === null ? '' : String(str);
        const prev = this.els.get(key);
        const changedAt = prev && prev.type === 'text' && prev.str === s ? prev.changedAt : prev ? this.now() : -10;
        this.els.set(key, {
          type: 'text', id: key, str: s, style: o, changedAt,
          x: o.x === undefined ? undefined : num(o.x, 0), y: o.y === undefined ? undefined : num(o.y, 0),
          anchor: anchorOf(o.anchor, 'text'),
        });
      },
      bar: (id, value, max, opts) => {
        const key = idOf(id, 'bar');
        if (!key) return;
        const o = opts && typeof opts === 'object' ? opts : {};
        const mx = num(max, 0) > 0 ? num(max, 1) : 1;
        if (!(num(max, 0) > 0)) warn('hud-bar-max', `CV.hud.bar('${key}', value, max): max must be > 0 (got ${describe(max)})`);
        const v = Math.max(0, Math.min(mx, num(value, 0)));
        const prev = this.els.get(key);
        const el: BarEl = prev && prev.type === 'bar' ? prev : { type: 'bar', id: key, value: v, max: mx, shown: v, ghost: v, init: true };
        el.value = v;
        el.max = mx;
        el.x = o.x === undefined ? undefined : num(o.x, 0);
        el.y = o.y === undefined ? undefined : num(o.y, 0);
        el.w = o.w === undefined ? undefined : num(o.w, 360, 4);
        el.h = o.h === undefined ? undefined : num(o.h, 26, 2);
        el.color = typeof o.color === 'string' && parseColor(o.color) ? o.color : undefined;
        el.back = typeof o.back === 'string' && parseColor(o.back) ? o.back : undefined;
        el.label = typeof o.label === 'string' ? o.label : undefined;
        el.anchor = anchorOf(o.anchor, 'bar');
        this.els.set(key, el);
      },
      message: (text, duration, style) => {
        const s = typeof text === 'string' ? text : String(text ?? '');
        this.msg = { text: s, start: this.now(), duration: num(duration, 2, 0.2, 60), style: style && typeof style === 'object' ? style : {} };
      },
      popup: (text, x, y, opts) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          warn('hud-popup-pos', 'CV.hud.popup(text, x, y): x and y must be numbers (world position)');
          return;
        }
        if (this.popups.length >= 64) this.popups.shift();
        const o = opts && typeof opts === 'object' ? opts : {};
        this.popups.push({
          text: String(text ?? ''), x, y, start: this.now(),
          color: typeof o.color === 'string' && parseColor(o.color) ? o.color : '#ffffff',
          size: num(o.size, 0, 0, 400),
        });
      },
      remove: (id) => {
        this.els.delete(String(id));
      },
      clear: () => {
        this.els.clear();
        this.msg = null;
        this.popups.length = 0;
      },
    };
  }

  /** Draw phase handler (ORDER.ui + 10). */
  draw(ctx: CanvasRenderingContext2D, t: number, dt: number): void {
    if (!this.els.size && !this.msg && !this.popups.length) return;
    const st = this.mod.stage();
    if (!st) return;
    ctx.save();
    try {
      st.resetTransform();
      const W = st.width, H = st.height;
      const u = Math.min(W, H) / 1080;
      const m = Math.max(20, Math.min(W, H) * 0.045);
      const fonts = this.mod.fonts();
      const stack: Record<Anchor, number> = { tl: 0, tr: 0, bl: 0, br: 0, top: 0, bottom: 0, center: 0 };
      for (const el of this.els.values()) {
        if (el.type === 'text') this.drawText(ctx, el, W, H, u, m, stack, fonts.display, t);
        else this.drawBar(ctx, el, W, H, u, m, stack, fonts.body, t, dt);
      }
      this.drawPopups(ctx, t, u, fonts.display);
      this.drawMessage(ctx, t, W, H, u, fonts.display);
    } catch (err) {
      this.mod.report(err, 'CV.hud draw');
    } finally {
      ctx.restore();
    }
  }

  private place(anchor: Anchor, W: number, H: number, m: number, h: number, stack: Record<Anchor, number>, dx = 0, dy = 0): { x: number; y: number; align: CanvasTextAlign } {
    const off = stack[anchor];
    stack[anchor] += h + m * 0.3;
    switch (anchor) {
      case 'tl': return { x: m + dx, y: m + off + dy, align: 'left' };
      case 'tr': return { x: W - m + dx, y: m + off + dy, align: 'right' };
      case 'bl': return { x: m + dx, y: H - m - h - off + dy, align: 'left' };
      case 'br': return { x: W - m + dx, y: H - m - h - off + dy, align: 'right' };
      case 'top': return { x: W / 2 + dx, y: m + off + dy, align: 'center' };
      case 'bottom': return { x: W / 2 + dx, y: H - m - h - off + dy, align: 'center' };
      default: return { x: W / 2 + dx, y: H / 2 - h / 2 + off + dy, align: 'center' };
    }
  }

  private drawText(ctx: CanvasRenderingContext2D, el: TextEl, W: number, H: number, u: number, m: number, stack: Record<Anchor, number>, family: string, t: number): void {
    const s = el.style;
    const size = num(s.size, 46 * u, 1, 2000);
    let x: number, y: number, align: CanvasTextAlign;
    if (el.anchor || (el.x === undefined && el.y === undefined)) {
      const p = this.place(el.anchor ?? 'tl', W, H, m, size * 1.1, stack, el.anchor ? el.x ?? 0 : 0, el.anchor ? el.y ?? 0 : 0);
      x = p.x;
      y = p.y;
      align = s.align ?? p.align;
    } else {
      x = el.x ?? m;
      y = el.y ?? m;
      align = s.align ?? 'left';
    }
    const str = s.uppercase ? el.str.toUpperCase() : el.str;
    const bump = t - el.changedAt;
    ctx.save();
    if (s.alpha !== undefined) ctx.globalAlpha *= num(s.alpha, 1, 0, 1);
    if (bump >= 0 && bump < 0.3) {
      const k = 1 + 0.18 * (1 - easeOutCubic(bump / 0.3));
      const w = measure(ctx, str, fontString(size, s.weight ?? 800, s.font ?? family, s.italic));
      const px = align === 'left' || align === 'start' ? x + w / 2 : align === 'right' || align === 'end' ? x - w / 2 : x;
      ctx.translate(px, y + size / 2);
      ctx.scale(k, k);
      ctx.translate(-px, -(y + size / 2));
    }
    label(ctx, str, x, y, {
      size, weight: s.weight ?? 800, family: s.font ?? family, italic: s.italic,
      color: (s.color as string) ?? '#ffffff', align, baseline: s.baseline ?? 'top',
      outline: s.stroke ? num(s.stroke.width, 6 * u) : 7 * u, outlineColor: s.stroke?.color ?? 'rgba(8,10,24,0.55)',
      shadow: 3 * u,
    });
    ctx.restore();
  }

  private drawBar(ctx: CanvasRenderingContext2D, el: BarEl, W: number, H: number, u: number, m: number, stack: Record<Anchor, number>, family: string, t: number, dt: number): void {
    const bw = el.w ?? 380 * u, bh = el.h ?? 30 * u;
    let x: number, y: number;
    if (el.anchor || (el.x === undefined && el.y === undefined)) {
      const p = this.place(el.anchor ?? 'tl', W, H, m, bh, stack, el.anchor ? el.x ?? 0 : 0, el.anchor ? el.y ?? 0 : 0);
      x = p.align === 'right' ? p.x - bw : p.align === 'center' ? p.x - bw / 2 : p.x;
      y = p.y;
    } else {
      x = el.x ?? m;
      y = el.y ?? m;
    }
    if (el.init) {
      el.init = false;
      el.shown = el.ghost = el.value;
    }
    el.shown = damp(el.shown, el.value, 14, dt);
    el.ghost = el.value > el.ghost ? el.value : damp(el.ghost, el.value, 2.6, dt);
    const f = Math.max(0, Math.min(1, el.shown / el.max));
    const g = Math.max(0, Math.min(1, el.ghost / el.max));
    const frac = el.value / el.max;
    const color = el.color ?? (frac > 0.5 ? '#5ee07a' : frac > 0.25 ? '#ffc93c' : '#ff5d5d');
    const r = bh / 2;
    ctx.save();
    ctx.fillStyle = el.back ?? 'rgba(8,10,24,0.55)';
    rrect(ctx, x - 3 * u, y - 3 * u, bw + 6 * u, bh + 6 * u, r + 3 * u);
    ctx.fill();
    if (g > f) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      rrect(ctx, x, y, bw * g, bh, r);
      ctx.fill();
    }
    if (f > 0) {
      const grad = ctx.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, lighten(color));
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      if (frac <= 0.25 && el.color === undefined) ctx.globalAlpha *= 0.75 + 0.25 * Math.sin(t * 10);
      rrect(ctx, x, y, Math.max(bh, bw * f), bh, r);
      ctx.save();
      ctx.clip();
      ctx.fillRect(x, y, bw * f, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(x, y + bh * 0.12, bw * f, bh * 0.22);
      ctx.restore();
    }
    ctx.restore();
    if (el.label) {
      label(ctx, el.label, x + bh * 0.5, y + bh / 2, {
        size: Math.max(bh * 0.62, 26 * u), weight: 800, family, color: '#ffffff', baseline: 'middle', outline: 4 * u,
      });
    }
  }

  private drawPopups(ctx: CanvasRenderingContext2D, t: number, u: number, family: string): void {
    if (!this.popups.length) return;
    const cam = this.mod.camera();
    const life = 0.95;
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i]!;
      const age = t - p.start;
      if (age > life || age < -0.5) {
        this.popups.splice(i--, 1);
        continue;
      }
      const k = Math.max(0, age) / life;
      let s: { x: number; y: number };
      try {
        s = cam.toScreen({ x: p.x, y: p.y });
      } catch {
        s = { x: p.x, y: p.y };
      }
      const size = p.size || 48 * u;
      const pop = age < 0.14 ? 1 + 0.45 * (1 - age / 0.14) : 1;
      ctx.save();
      ctx.globalAlpha *= k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
      ctx.translate(s.x, s.y - easeOutCubic(k) * 110 * u);
      ctx.scale(pop, pop);
      label(ctx, p.text, 0, 0, { size, weight: 900, family, color: p.color, align: 'center', baseline: 'middle', outline: 7 * u, shadow: 3 * u });
      ctx.restore();
    }
  }

  private drawMessage(ctx: CanvasRenderingContext2D, t: number, W: number, H: number, u: number, family: string): void {
    const m = this.msg;
    if (!m) return;
    const age = t - m.start;
    if (age > m.duration || age < -0.5) {
      this.msg = null;
      return;
    }
    const s = m.style;
    const size = num(s.size, 104 * u, 4, 2000);
    const fadeIn = Math.min(1, age / 0.35);
    const out = m.duration - age < 0.35 ? (m.duration - age) / 0.35 : 1;
    const scale = 0.6 + 0.4 * easeOutBack(fadeIn);
    ctx.save();
    ctx.globalAlpha *= Math.min(fadeIn * 1.5, out);
    ctx.translate(W / 2, H * 0.42);
    ctx.scale(scale, scale);
    const lines = m.text.split('\n');
    lines.forEach((line, i) => {
      label(ctx, line, 0, (i - (lines.length - 1) / 2) * size * 1.12, {
        size, weight: s.weight ?? 900, family: s.font ?? family, italic: s.italic, color: (s.color as string) ?? '#ffffff',
        align: 'center', baseline: 'middle', outline: s.stroke ? num(s.stroke.width, 10 * u) : 12 * u,
        outlineColor: s.stroke?.color ?? 'rgba(8,10,24,0.6)', shadow: 6 * u,
      });
    });
    ctx.restore();
  }
}

function lighten(c: string): string {
  const p = parseColor(c);
  if (!p) return c;
  const f = (v: number) => Math.round(v + (255 - v) * 0.3);
  return `rgb(${f(p.r)},${f(p.g)},${f(p.b)})`;
}
