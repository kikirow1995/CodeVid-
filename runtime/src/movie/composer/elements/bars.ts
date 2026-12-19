/**
 * Bar chart element: bars grow one after another from the axis, values count up with them,
 * faint gridlines give scale. Vertical by default; horizontal for many bars or long labels.
 * Accepts [{label, value, color}], [label, value] pairs, plain numbers, or labels+values arrays.
 */
import { EASES } from '../../util/ease';
import { isColor, mix, withAlpha } from '../../util/color';
import { clamp, isObj, num, numIn, str, toNum } from '../../util/validate';
import type { NElement } from '../spec';
import { fontEpochNow, fontOf, measureFont } from '../text';
import { baseText, deepen, inkFor, paletteColor } from '../theme';
import { MovieElement, type ElEnv } from './base';
import { roundRect } from './media';

interface Bar {
  label: string;
  value: number;
  color: string;
  deep: string;
  final: string;
  dim: boolean;
  /** Unit-space shading gradient (axis → free end), created on first paint. */
  shade: CanvasGradient | null;
}

/** A round step (1, 2, 2.5, 5 × 10^n) so gridlines land on friendly numbers. */
function niceStep(span: number): number {
  if (!(span > 0)) return 1;
  const raw = span / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

const GROW = 0.9;

export class BarsElement extends MovieElement {
  private readonly bars: Bar[] = [];
  private readonly horizontal: boolean;
  private readonly title: string;
  private readonly w: number;
  private readonly h: number;
  private readonly lo: number;
  private readonly hi: number;
  private readonly step: number;
  private readonly decimals: number;
  private readonly prefix: string;
  private readonly suffix: string;
  private readonly ink: string;
  private readonly card: boolean;
  private readonly stagger: number;
  private readonly labelFont: string;
  private readonly valueFont: string;
  private readonly titleFont: string;
  private readonly labelSize: number;
  private readonly valueSize: number;
  private readonly titleSize: number;
  /** Label font scale so the widest label fits its slot (re-measured when fonts load). */
  private labelScale = 1;
  private epoch = -1;
  /** Plot rectangle in local space and the size of one bar slot. */
  private readonly plot = { left: 0, right: 0, top: 0, bottom: 0, slot: 0 };

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'world', entrance: 'fade', enterDur: 0.35, autoIn });
    const raw = n.raw;
    const { th, warn } = env;
    this.readData(raw);
    if (!this.bars.length) {
      warn(`bars-empty-${env.sceneId}-${n.id}`, `CV.movie: bars element "${n.id}" needs data like [{label: 'A', value: 3}] — skipped.`);
      this.failed = true;
    }
    const orient = str(raw.orientation ?? raw.direction, '').toLowerCase();
    const longLabels = this.bars.some((b) => b.label.length > 12);
    this.horizontal = raw.horizontal === true || orient.startsWith('h') || (!orient && raw.horizontal !== false && (this.bars.length > 7 || longLabels));
    this.title = str(raw.title, '');
    // Portrait: full width, and kept in the upper-middle so the captions (a fifth of the way up) stay clear.
    // Landscape with captions: a little shorter and higher so the labels clear the caption box.
    const portrait = th.H > th.W;
    const safe = env.captionSafe && !portrait;
    const defW = portrait ? th.W - th.mx * 2 : Math.min(th.W - th.mx * 2, th.W * (this.horizontal ? 0.6 : 0.66));
    const defH = portrait ? th.H * (this.horizontal ? 0.38 : 0.34) : Math.min(th.H - th.my * 2, th.H * (safe ? 0.44 : this.horizontal ? 0.5 : 0.48));
    const defY = portrait ? (this.title ? 0.44 : 0.42) : safe ? (this.title ? 0.53 : 0.5) : this.title ? 0.56 : 0.52;
    this.w = numIn(raw.w ?? raw.width, defW, 40, th.W * 3);
    this.h = numIn(raw.h ?? raw.height, defH, 40, th.H * 3);
    this.prop('x', this.coord(raw.x, 'x', th.W / 2));
    this.prop('y', this.coord(raw.y, 'y', th.H * defY));
    let lo = 0;
    let hi = 0;
    for (const b of this.bars) {
      lo = Math.min(lo, b.value);
      hi = Math.max(hi, b.value);
    }
    if (hi === lo) hi = lo + 1;
    this.step = niceStep(hi - lo);
    this.lo = lo < 0 ? Math.floor(lo / this.step) * this.step : 0;
    this.hi = hi > 0 ? hi : 0;
    const autoDec = this.bars.reduce((d, b) => Math.max(d, Number.isInteger(b.value) ? 0 : Math.min(2, String(b.value).split('.')[1]?.length ?? 0)), 0);
    this.decimals = Math.round(numIn(raw.decimals, autoDec, 0, 4));
    this.prefix = str(raw.prefix, '');
    this.suffix = str(raw.suffix ?? raw.unit, '');
    for (const b of this.bars) b.final = this.format(b.value);
    this.card = env.busyBg || raw.card === true;
    this.ink = this.card ? '#ffffff' : inkFor(env.bgLum, th);
    this.stagger = Math.min(0.14, 1.1 / Math.max(1, this.bars.length));
    const label = baseText(th, 'label', this.ink);
    label.size *= this.horizontal ? 1.05 : 1;
    this.labelSize = label.size;
    this.labelFont = fontOf(label);
    const value = baseText(th, 'label', this.ink);
    value.size *= 1.25;
    value.weight = '700';
    this.valueSize = value.size;
    this.valueFont = fontOf(value);
    const title = baseText(th, 'body', this.ink);
    title.size *= 0.78;
    title.weight = '700';
    this.titleSize = title.size;
    this.titleFont = fontOf(title);
    this.checkAnims();
  }

  private readData(raw: Record<string, unknown>): void {
    const { th, warn } = this.env;
    const accent = isColor(raw.color) ? raw.color : null;
    const colors = Array.isArray(raw.colors) ? raw.colors.filter(isColor) : [];
    let data: unknown[] = Array.isArray(raw.data) ? raw.data : Array.isArray(raw.values) ? raw.values : Array.isArray(raw.bars) ? raw.bars : [];
    const labels = Array.isArray(raw.labels) ? raw.labels : null;
    if (isObj(raw.data) && !Array.isArray(raw.data)) data = Object.entries(raw.data).map(([label, value]) => ({ label, value }));
    data.forEach((d, i) => {
      let label = labels && labels[i] !== undefined ? String(labels[i]) : '';
      let value: number | undefined;
      let color: string | null = null;
      if (typeof d === 'number') value = d;
      else if (Array.isArray(d)) {
        label = String(d[0] ?? label);
        value = toNum(d[1]);
      } else if (isObj(d)) {
        label = str(d.label ?? d.name ?? d.key ?? d.x, label);
        value = toNum(d.value ?? d.y ?? d.v ?? d.amount ?? d.count);
        if (isColor(d.color)) color = d.color;
      }
      if (value === undefined || !Number.isFinite(value)) {
        warn(`bars-value-${this.env.sceneId}-${this.id}`, `CV.movie: bars "${this.id}" has an entry without a numeric value — skipped.`);
        return;
      }
      const c = color ?? (colors.length ? colors[i % colors.length] : accent ?? paletteColor(th, i, this.env.bgLum));
      this.bars.push({ label, value, color: c, deep: deepen(c, 0.28), final: '', dim: false, shade: null });
    });
    // highlight: index or label → the other bars step back.
    const hl = raw.highlight;
    if (hl !== undefined) {
      const idx = typeof hl === 'number' ? hl : this.bars.findIndex((b) => b.label === String(hl));
      if (idx >= 0 && idx < this.bars.length) {
        const bg = this.env.bgLum > 0.5 ? '#ffffff' : '#1a1c2e';
        this.bars.forEach((b, i) => {
          if (i === idx) return;
          b.dim = true;
          b.color = mix(b.color, bg, 0.55);
          b.deep = mix(b.deep, bg, 0.55);
        });
      }
    }
  }

  private format(v: number): string {
    const abs = Math.abs(v);
    let s = abs.toFixed(this.decimals);
    if (abs >= 10000) {
      const dot = s.indexOf('.');
      const int = dot < 0 ? s : s.slice(0, dot);
      let g = '';
      for (let i = 0; i < int.length; i++) {
        if (i > 0 && (int.length - i) % 3 === 0) g += ',';
        g += int[i];
      }
      s = g + (dot < 0 ? '' : s.slice(dot));
    }
    return `${v < 0 ? '−' : ''}${this.prefix}${s}${this.suffix}`;
  }

  /** Measure labels (once per font epoch), shrink the label font if needed, and lay out the plot. */
  private layout(): void {
    const ep = fontEpochNow();
    if (ep === this.epoch) return;
    this.epoch = ep;
    const { u } = this.env.th;
    const w = this.w;
    const h = this.h;
    const n = this.bars.length;
    let wmax = 0;
    let vmax = 0;
    for (const b of this.bars) {
      wmax = Math.max(wmax, measureFont(this.labelFont, this.labelSize, b.label));
      vmax = Math.max(vmax, measureFont(this.valueFont, this.valueSize, b.final));
    }
    const P = this.plot;
    if (this.horizontal) {
      this.labelScale = Math.max(0.55, Math.min(1, (w * 0.34) / Math.max(1, wmax)));
      P.left = -w / 2 + Math.min(wmax * this.labelScale, w * 0.34) + 22 * u;
      P.right = w / 2 - vmax - 18 * u;
      P.top = -h / 2;
      P.bottom = h / 2;
      P.slot = h / n;
    } else {
      P.slot = w / n;
      this.labelScale = Math.max(0.55, Math.min(1, (P.slot * 0.94) / Math.max(1, wmax)));
      P.left = -w / 2;
      P.right = w / 2;
      P.top = -h / 2 + this.valueSize * 1.7;
      P.bottom = h / 2 - this.labelSize * this.labelScale * 2.1;
    }
  }

  /** Plot coordinate of a value along the value axis. */
  private pos(v: number): number {
    const P = this.plot;
    const f = (v - this.lo) / (this.hi - this.lo);
    return this.horizontal ? P.left + f * (P.right - P.left) : P.bottom - f * (P.bottom - P.top);
  }

  private grow(ein: number, i: number): number {
    return clamp((ein - 0.15 - i * this.stagger) / GROW);
  }

  protected paint(ctx: CanvasRenderingContext2D, _t: number, _st: number, ein: number): void {
    const { u } = this.env.th;
    const w = this.w;
    const h = this.h;
    const fadeIn = EASES.outCubic(clamp(ein / 0.5));
    this.layout();
    const titleH = this.title ? this.titleSize * 1.7 : 0;
    if (this.card) {
      const pad = 34 * u;
      ctx.save();
      ctx.globalAlpha *= 0.62 * fadeIn;
      ctx.fillStyle = '#0c0d1a';
      roundRect(ctx, -w / 2 - pad, -h / 2 - pad - titleH, w + pad * 2, h + pad * 2 + titleH, 26 * u);
      ctx.fill();
      ctx.restore();
    }
    if (this.title) {
      ctx.save();
      ctx.globalAlpha *= fadeIn;
      ctx.font = this.titleFont;
      ctx.textAlign = this.horizontal ? 'left' : 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = this.ink;
      ctx.fillText(this.title, this.horizontal ? -w / 2 : 0, -h / 2 - this.titleSize * 0.55 + (1 - fadeIn) * 12 * u);
      ctx.restore();
    }
    this.paintGrid(ctx, fadeIn, u);
    const P = this.plot;
    const n = this.bars.length;
    const zero = this.pos(0);
    const thick = this.horizontal ? Math.min(P.slot * 0.62, 90 * u) : Math.min(P.slot * (n <= 3 ? 0.5 : 0.62), 230 * u);
    const r = Math.min(thick * (this.horizontal ? 0.22 : 0.16), 12 * u);
    for (let i = 0; i < n; i++) {
      const b = this.bars[i];
      const g = this.grow(ein, i);
      const e = EASES.outCubic(g);
      const c = (this.horizontal ? P.top : P.left) + P.slot * (i + 0.5);
      const end = zero + (this.pos(b.value) - zero) * e;
      const len = Math.abs(end - zero);
      const pos = b.value >= 0;
      if (len > 0.5) {
        ctx.fillStyle = b.color;
        ctx.beginPath();
        if (this.horizontal) barPathH(ctx, pos ? zero : end, c - thick / 2, len, thick, Math.min(r, len), pos);
        else barPath(ctx, c - thick / 2, pos ? end : zero, thick, len, Math.min(r, len), pos);
        ctx.fill();
        // Soft shading toward the axis gives the flat bars some depth: one cached gradient per
        // bar in unit space, stretched over the bar's current length.
        if (!b.shade) {
          const gr = this.horizontal ? ctx.createLinearGradient(0, 0, 1, 0) : ctx.createLinearGradient(0, 0, 0, 1);
          gr.addColorStop(0, withAlpha(b.deep, 0.5));
          gr.addColorStop(1, withAlpha(b.deep, 0));
          b.shade = gr;
        }
        ctx.save();
        ctx.fillStyle = b.shade;
        if (this.horizontal) {
          ctx.translate(zero, c - thick / 2);
          ctx.scale(pos ? len : -len, thick);
        } else {
          ctx.translate(c - thick / 2, zero);
          ctx.scale(thick, pos ? -len : len);
        }
        ctx.fillRect(0, 0, 1, 1);
        ctx.restore();
      }
      // Value: counts up with the bar.
      const va = clamp((g - 0.12) * 2.2);
      if (va > 0) {
        ctx.save();
        ctx.globalAlpha *= va * (b.dim ? 0.6 : 1);
        ctx.font = this.valueFont;
        ctx.fillStyle = this.ink;
        const txt = g >= 1 ? b.final : this.format(b.value * e);
        if (this.horizontal) {
          ctx.textAlign = pos ? 'left' : 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, end + (pos ? 12 : -12) * u, c);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = pos ? 'alphabetic' : 'top';
          ctx.fillText(txt, c, pos ? end - 12 * u : end + 10 * u);
        }
        ctx.restore();
      }
      // Category label.
      const la = clamp((ein - 0.1 - i * this.stagger * 0.5) / 0.4);
      if (la > 0 && b.label) {
        ctx.save();
        ctx.globalAlpha *= la * (b.dim ? 0.55 : 0.9);
        ctx.font = this.labelFont;
        ctx.fillStyle = this.ink;
        if (this.horizontal) {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.translate(P.left - 16 * u, c);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.translate(c, P.bottom + this.labelSize * 0.55);
        }
        if (this.labelScale < 1) ctx.scale(this.labelScale, this.labelScale);
        ctx.fillText(b.label, 0, 0);
        ctx.restore();
      }
    }
    // Axis line grows from its centre.
    const ax = EASES.outCubic(clamp(ein / 0.6));
    ctx.save();
    ctx.globalAlpha *= 0.55;
    ctx.strokeStyle = this.ink;
    ctx.lineWidth = Math.max(1.5, 3 * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (this.horizontal) {
      const mid = (P.top + P.bottom) / 2;
      const half = ((P.bottom - P.top) / 2) * ax;
      ctx.moveTo(zero, mid - half);
      ctx.lineTo(zero, mid + half);
    } else {
      const mid = (P.left + P.right) / 2;
      const half = ((P.right - P.left) / 2) * ax;
      ctx.moveTo(mid - half, zero);
      ctx.lineTo(mid + half, zero);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Faint gridlines at friendly values. */
  private paintGrid(ctx: CanvasRenderingContext2D, fadeIn: number, u: number): void {
    const P = this.plot;
    ctx.save();
    ctx.globalAlpha *= 0.13 * fadeIn;
    ctx.strokeStyle = this.ink;
    ctx.lineWidth = Math.max(1, 1.5 * u);
    ctx.beginPath();
    for (let v = this.lo + this.step; v <= this.hi + 1e-9; v += this.step) {
      if (Math.abs(v) < this.step * 1e-6) continue;
      const p = Math.round(this.pos(v)) + 0.5;
      if (this.horizontal) {
        ctx.moveTo(p, P.top);
        ctx.lineTo(p, P.bottom);
      } else {
        ctx.moveTo(P.left, p);
        ctx.lineTo(P.right, p);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** Bar with rounded corners on the free end only (the other end sits on the axis). */
function barPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, up: boolean): void {
  if (up) {
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
  }
  ctx.closePath();
}

function barPathH(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, right: boolean): void {
  if (right) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x, y + h);
  } else {
    ctx.moveTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
  }
  ctx.closePath();
}
