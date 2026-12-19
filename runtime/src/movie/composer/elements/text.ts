/**
 * Typographic elements: free text (kinetic text from gfx when available), cinematic titles and
 * animated counters.
 */
import { textAnchorOf } from '../coords';
import type { KineticText, KineticTextOptions, TextApi, TextEffect } from '../../../api';
import { EASES, easeFn } from '../../util/ease';
import { isColor } from '../../util/color';
import { hashString } from '../../util/rng';
import { clamp, isObj, num, numIn, pick, str, toNum } from '../../util/validate';
import type { NElement } from '../spec';
import { baseText, inkFor, softShadow } from '../theme';
import { type DrawTextOpts, type Idle, type Reveal, TextLayout, drawText, pickEffect, readStyle, revealLength } from '../text';
import { MovieElement, adopt, type ElEnv } from './base';

const IDLES = ['none', 'float', 'pulse', 'wave', 'shake', 'glow'] as const;

function revealOf(effect: TextEffect, by: unknown, stagger: unknown, duration: unknown, defBy: Reveal['by']): Reveal {
  const b = pick(by, ['char', 'word', 'line'] as const) || (effect === 'typewriter' || effect === 'scramble' ? 'char' : defBy);
  return {
    effect,
    by: b,
    stagger: numIn(stagger, effect === 'typewriter' ? 0.045 : b === 'char' ? 0.03 : 0.075, 0, 2),
    duration: numIn(duration, effect === 'typewriter' ? 0.05 : 0.7, 0.05, 10),
  };
}

/** Exit mirrors the entrance family. */
function exitOf(effect: TextEffect): Reveal {
  const e: TextEffect = effect === 'slideUp' || effect === 'wave' ? 'slideUp' : effect === 'slideDown' || effect === 'drop' ? 'slideDown' : effect === 'pop' || effect === 'scaleIn' || effect === 'bounce' || effect === 'elastic' ? 'pop' : effect === 'blurIn' ? 'blurIn' : effect === 'slideLeft' ? 'slideLeft' : effect === 'slideRight' ? 'slideRight' : 'fade';
  return { effect: e, by: 'word', stagger: 0.03, duration: 0.4 };
}

/** Reusable draw options object (one per element, mutated per frame). */
function drawOpts(reveal: Reveal, exit: Reveal, idle: Idle, seed: number, accent: string): DrawTextOpts {
  return { enter: 0, exit: -1, reveal, exitReveal: exit, idle, t: 0, seed, accent, alpha: 1 };
}

// ── text ─────────────────────────────────────────────────────────────────────

export class TextElement extends MovieElement {
  private layout: TextLayout | null = null;
  private opts: DrawTextOpts | null = null;
  private kinetic: KineticText | null = null;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'ui', entrance: 'none', enterDur: 0, autoIn });
    const raw = n.raw;
    const { th } = env;
    const text = str(raw.text ?? raw.content ?? raw.value, '');
    if (!text) {
      env.warn(`text-empty-${env.sceneId}-${n.id}`, `CV.movie: text element "${n.id}" has no text — skipped.`);
      this.failed = true;
      return;
    }
    const style = (isObj(raw.style) ? raw.style : {}) as KineticTextOptions & Record<string, unknown>;
    // x: 'left' / 'right' means aligned at the title-safe margin (unless an align was chosen).
    const xRaw = raw.x ?? style.x;
    const named = textAnchorOf(xRaw);
    const anchor = named && (style.align === undefined || style.align === named) ? named : undefined;
    this.prop('x', anchor ? (anchor === 'left' ? th.mx : th.W - th.mx) : this.coord(xRaw === 'start' ? 'left' : xRaw === 'end' ? 'right' : xRaw, 'x', th.W / 2));
    this.prop('y', this.coord(raw.y ?? style.y, 'y', th.H / 2));
    const ink = inkFor(env.bgLum, th);
    const base = baseText(th, 'body', ink);
    if (env.textured) base.shadow = softShadow(th, env.busyBg ? 1 : 0.7);
    const ts = readStyle(style, base);
    if (style.align === undefined && anchor) ts.align = anchor;
    // Headline-sized free text uses the display face (unless a font was chosen).
    if (typeof style.font !== 'string' && ts.size >= 84 * th.u) ts.family = th.display;
    this.prop('color', ts.color);
    this.prop('size', ts.size);
    const effect = pickEffect(style.effect, 'slideUp', env.warn, 'CV.movie text');
    const textApi = (env.k.cv as { text?: TextApi }).text;
    if (textApi && typeof textApi.create === 'function' && env.gfx) {
      // Kinetic text from the gfx module (full effect set, consistent with CV.text elsewhere).
      try {
        const opts: KineticTextOptions = {
          ...style,
          font: ts.family,
          size: ts.size,
          weight: ts.weight,
          color: ts.color,
          align: ts.align,
          baseline: style.baseline ?? 'middle',
          maxWidth: ts.maxWidth,
          shadow: ts.shadow ?? undefined,
          x: 0,
          y: 0,
          effect,
          at: env.sceneStart + this.inT,
          out: this.outT !== undefined ? env.sceneStart + this.outT : undefined,
          layer: 'ui',
        };
        this.kinetic = adopt(env, textApi.create(text, opts));
        this.node = this.kinetic;
        this.exit = 'none';
        this.exitDur = numIn(style.duration, 0.8, 0.1, 10);
      } catch (err) {
        env.report(err);
        this.kinetic = null;
      }
    }
    if (!this.kinetic) {
      this.layout = new TextLayout(text, ts);
      const reveal = revealOf(effect, style.by, style.stagger, style.duration, 'word');
      this.opts = drawOpts(reveal, exitOf(effect), pick(style.idle, IDLES) || 'none', hashString(text), th.accent);
      this.exit = 'none';
      this.exitDur = 0.6;
    }
    this.checkAnims();
  }

  update(dt: number, t: number): void {
    if (this.kinetic && this.env.gfx) this.env.gfx.updateNode(this.kinetic, dt, t);
  }

  protected draw(ctx: CanvasRenderingContext2D, t: number, st: number, a: number, dx: number, dy: number, sc: number, ein: number, eout: number): void {
    const x = this.num('x') + dx;
    const y = this.num('y') + dy;
    const s = this.num('scale') * sc;
    const r = this.num('rotation');
    if (this.kinetic) {
      const k = this.kinetic;
      const c = this.props.color;
      if (typeof c === 'string' && k.style.color !== c) k.style.color = c;
      const size = this.num('size');
      if (size > 0 && k.style.size !== size) k.style.size = size;
      this.renderNode(ctx, k, t, a, x, y, s, r);
      return;
    }
    if (!this.layout || !this.opts) return;
    const L = this.layout;
    const c = this.props.color;
    if (typeof c === 'string') L.style.color = c;
    const size = this.num('size');
    if (size > 0) L.style.size = size;
    const o = this.opts;
    o.enter = ein;
    o.exit = eout;
    o.t = t;
    o.alpha = a;
    ctx.save();
    ctx.translate(x, y);
    if (r) ctx.rotate(r);
    if (s !== 1) ctx.scale(s, s);
    drawText(ctx, L, o);
    ctx.restore();
    void st;
  }
}

// ── title ────────────────────────────────────────────────────────────────────

type TitleLayout = 'center' | 'lower' | 'upper' | 'left';

export class TitleElement extends MovieElement {
  private readonly title: TextLayout;
  private readonly sub: TextLayout | null;
  private readonly tOpts: DrawTextOpts;
  private readonly sOpts: DrawTextOpts | null;
  private readonly mode: TitleLayout;
  private readonly accent: string;
  private readonly subDelay: number;
  private readonly scrim: boolean;
  private scrimGrad: CanvasGradient | null = null;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'ui', entrance: 'none', enterDur: 0, autoIn });
    const raw = n.raw;
    const { th } = env;
    const text = str(raw.text ?? raw.title, '');
    const subtitle = str(raw.subtitle ?? raw.sub ?? raw.tagline, '');
    if (!text && !subtitle) {
      env.warn(`title-empty-${env.sceneId}-${n.id}`, `CV.movie: title element "${n.id}" has no text — skipped.`);
      this.failed = true;
    }
    this.mode = pick(raw.layout ?? raw.position, ['center', 'lower', 'upper', 'left'] as const, { bottom: 'lower', top: 'upper', middle: 'center', centre: 'center' }) || 'center';
    const style = (isObj(raw.style) ? raw.style : {}) as KineticTextOptions & Record<string, unknown>;
    const ink = inkFor(this.mode === 'lower' && env.busyBg ? 0 : env.bgLum, th);
    const tBase = baseText(th, 'title', ink);
    // Short titles go big, long ones step down so they stay on two lines.
    if (text.length <= 8) tBase.size *= 1.4;
    else if (text.length <= 16) tBase.size *= 1.15;
    if (text.length > 26) tBase.size *= 0.82;
    if (text.length > 48) tBase.size *= 0.85;
    const left = this.mode === 'lower' || this.mode === 'left';
    tBase.align = left ? 'left' : 'center';
    tBase.maxWidth = left ? th.W * 0.62 : th.W - th.mx * 2;
    if (env.busyBg || env.textured || env.bgLum > 0.25) tBase.shadow = softShadow(th, env.busyBg ? 1.2 : env.textured ? 1.3 : 0.6);
    const ts = readStyle(style, tBase);
    if (left) ts.align = 'left';
    this.title = new TextLayout(text, ts);
    const sBase = baseText(th, 'subtitle', ts.color);
    sBase.align = ts.align;
    sBase.maxWidth = ts.maxWidth;
    sBase.family = isObj(raw.subtitleStyle) && typeof raw.subtitleStyle.font === 'string' ? raw.subtitleStyle.font : th.body;
    sBase.shadow = ts.shadow;
    sBase.alpha = 0.86;
    if (style.size !== undefined) sBase.size = Math.max(16 * th.u, ts.size * 0.38);
    this.sub = subtitle ? new TextLayout(subtitle, readStyle(raw.subtitleStyle, sBase)) : null;
    this.accent = isColor(raw.accent) ? (raw.accent as string) : th.accent;
    const effect = pickEffect(style.effect, 'slideUp', env.warn, 'CV.movie title');
    const reveal = revealOf(effect, style.by, style.stagger, style.duration, 'word');
    const idle = pick(style.idle, IDLES) || 'none';
    const seed = hashString(text + subtitle);
    this.tOpts = drawOpts(reveal, exitOf(effect), idle, seed, this.accent);
    this.sOpts = this.sub ? drawOpts({ effect: effect === 'typewriter' ? 'typewriter' : 'fade', by: 'line', stagger: 0.12, duration: 0.8 }, { effect: 'fade', by: 'line', stagger: 0, duration: 0.35 }, 'none', seed + 1, this.accent) : null;
    this.subDelay = text ? Math.min(1.2, revealLength(this.title, reveal) * 0.6 + 0.15) : 0;
    this.scrim = this.mode === 'lower' && env.busyBg && raw.scrim !== false;
    this.exitDur = 0.55;
    // Anchor points per layout.
    const ax = left ? th.mx + 30 * th.u : th.W / 2;
    const lowY = Math.min(env.captionSafe ? th.H * 0.62 : th.H * 0.78, th.bottom - th.H * 0.14);
    const upY = Math.max(th.H * 0.2, th.top + th.H * 0.1);
    const ay = this.mode === 'center' ? th.H * 0.5 : this.mode === 'upper' ? upY : this.mode === 'lower' ? lowY : th.H * 0.5;
    this.prop('x', this.coord(raw.x, 'x', ax));
    this.prop('y', this.coord(raw.y, 'y', ay));
    this.prop('color', ts.color);
    this.checkAnims();
  }

  protected paint(ctx: CanvasRenderingContext2D, t: number, _st: number, ein: number, eout: number): void {
    const { th } = this.env;
    const T = this.title.ensure();
    const S = this.sub ? this.sub.ensure() : null;
    const c = this.props.color;
    if (typeof c === 'string') T.style.color = c;
    const gap = S ? Math.max(18 * th.u, T.style.size * 0.32) : 0;
    const accentH = this.mode === 'center' || this.mode === 'upper' ? 6 * th.u : 0;
    const blockH = T.height + (S ? gap * 2 + accentH + S.height : 0);
    const top = -blockH / 2;
    const titleY = top + T.height / 2;
    const left = this.mode === 'lower' || this.mode === 'left';

    if (this.scrim) {
      // Bottom gradient so the title reads over footage.
      if (!this.scrimGrad) {
        const g = ctx.createLinearGradient(0, -th.H * 0.4, 0, th.H * 0.3);
        g.addColorStop(0, 'rgba(6,6,14,0)');
        g.addColorStop(1, 'rgba(6,6,14,0.6)');
        this.scrimGrad = g;
      }
      const a = clamp(ein / 0.6) * (eout >= 0 ? 1 - clamp(eout / this.exitDur) : 1);
      ctx.save();
      ctx.globalAlpha *= a;
      ctx.fillStyle = this.scrimGrad;
      ctx.fillRect(-this.num('x') - 10, -th.H * 0.4, th.W + 20, th.H * 0.7);
      ctx.restore();
    }

    const o = this.tOpts;
    o.enter = ein;
    o.exit = eout;
    o.t = t;
    o.alpha = 1;
    ctx.save();
    ctx.translate(0, titleY);
    drawText(ctx, T, o);
    ctx.restore();

    // Accent: a short bar that draws on between title and subtitle (centred layouts) or a
    // vertical rule beside the block (left layouts).
    const grow = EASES.outCubic(clamp((ein - this.subDelay * 0.7) / 0.6));
    const fade = eout >= 0 ? 1 - clamp(eout / 0.35) : 1;
    if (grow > 0 && fade > 0 && (S || left)) {
      ctx.save();
      ctx.globalAlpha *= fade;
      ctx.fillStyle = this.accent;
      if (left) {
        const h = blockH * grow;
        ctx.fillRect(-30 * th.u, top, 7 * th.u, h);
      } else if (accentH) {
        const w = Math.min(T.width * 0.35, 160 * th.u) * grow;
        ctx.fillRect(-w / 2, top + T.height + gap - accentH / 2, w, accentH);
      }
      ctx.restore();
    }
    if (S && this.sOpts) {
      const so = this.sOpts;
      so.enter = ein - this.subDelay;
      so.exit = eout;
      so.t = t;
      so.alpha = 1;
      ctx.save();
      ctx.translate(0, top + T.height + gap * 2 + accentH + S.height / 2 - (left ? gap * 0.5 : 0));
      drawText(ctx, S, so);
      ctx.restore();
    }
  }
}

// ── counter ──────────────────────────────────────────────────────────────────

const DIGITS = '0123456789';

export class CounterElement extends MovieElement {
  private readonly from: number;
  private readonly to: number;
  private readonly decimals: number;
  private readonly prefix: string;
  private readonly suffix: string;
  private readonly sep: string;
  private readonly countDur: number;
  private readonly ease: (t: number) => number;
  private readonly layout: TextLayout;
  private shownValue = NaN;
  private shown = '';
  private digitW = 0;
  private readonly digitWs: number[] = [];
  private widths = new Map<string, number>();
  private font = '';

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'ui', entrance: 'rise', enterDur: 0.5, autoIn });
    const raw = n.raw;
    const { th } = env;
    this.from = num(raw.from, 0);
    const to = toNum(raw.to ?? raw.value);
    if (to === undefined) env.warn(`counter-to-${env.sceneId}-${n.id}`, `CV.movie: counter "${n.id}" needs a numeric "to".`);
    this.to = to ?? 100;
    const autoDec = Math.max(decimalsOf(this.from), decimalsOf(this.to));
    this.decimals = Math.round(numIn(raw.decimals, autoDec, 0, 6));
    this.prefix = str(raw.prefix, '');
    this.suffix = str(raw.suffix, '');
    this.sep = typeof raw.separator === 'string' ? raw.separator : ',';
    this.countDur = numIn(raw.duration, 1.8, 0.1, 60);
    this.ease = easeFn(raw.ease, 'outExpo');
    const ink = inkFor(env.bgLum, th);
    const base = baseText(th, 'counter', ink);
    if (env.textured) base.shadow = softShadow(th, env.busyBg ? 1 : 0.7);
    const ts = readStyle(raw.style, base);
    this.layout = new TextLayout('0', ts);
    this.prop('x', this.coord(raw.x, 'x', th.W / 2));
    this.prop('y', this.coord(raw.y, 'y', th.H / 2));
    this.prop('color', ts.color);
    this.prop('size', ts.size);
    this.checkAnims();
  }

  private format(v: number): string {
    const neg = v < 0;
    const fixed = Math.abs(v).toFixed(this.decimals);
    const dot = fixed.indexOf('.');
    const int = dot < 0 ? fixed : fixed.slice(0, dot);
    const frac = dot < 0 ? '' : fixed.slice(dot);
    let grouped = int;
    if (this.sep && int.length > 3) {
      grouped = '';
      for (let i = 0; i < int.length; i++) {
        if (i > 0 && (int.length - i) % 3 === 0) grouped += this.sep;
        grouped += int[i];
      }
    }
    return `${neg ? '−' : ''}${this.prefix}${grouped}${frac}${this.suffix}`;
  }

  private width(ctx: CanvasRenderingContext2D, ch: string): number {
    const di = ch.charCodeAt(0) - 48;
    if (di >= 0 && di <= 9) return this.digitW;
    let w = this.widths.get(ch);
    if (w === undefined) {
      w = ctx.measureText(ch).width;
      this.widths.set(ch, w);
    }
    return w;
  }

  protected paint(ctx: CanvasRenderingContext2D, t: number, _st: number, ein: number, _eout: number): void {
    const L = this.layout;
    const s = L.style;
    const size = this.num('size');
    if (size > 0) s.size = size;
    const c = this.props.color;
    if (typeof c === 'string') s.color = c;
    L.ensure();
    const u = clamp(ein / this.countDur);
    const v = this.from + (this.to - this.from) * this.ease(u);
    const q = Math.round(v * Math.pow(10, this.decimals));
    if (q !== this.shownValue) {
      this.shownValue = q;
      this.shown = this.format(q / Math.pow(10, this.decimals));
    }
    ctx.font = L.font;
    if (this.font !== L.font) {
      this.font = L.font;
      this.widths.clear();
      let dw = 0;
      for (let i = 0; i < 10; i++) {
        this.digitWs[i] = ctx.measureText(DIGITS[i]).width;
        dw = Math.max(dw, this.digitWs[i]);
      }
      this.digitW = dw;
    }
    // Small settle pop when the count lands.
    const land = ein - this.countDur;
    const pop = land > 0 && land < 0.35 ? 1 + 0.05 * Math.sin((land / 0.35) * Math.PI) : 1;
    if (pop !== 1) ctx.scale(pop, pop);
    const str = this.shown;
    let total = 0;
    for (let i = 0; i < str.length; i++) total += this.width(ctx, str[i]);
    let x = s.align === 'left' ? 0 : s.align === 'right' ? -total : -total / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = s.color;
    if (s.shadow) {
      ctx.shadowColor = s.shadow.color;
      ctx.shadowBlur = s.shadow.blur;
      ctx.shadowOffsetY = s.shadow.y;
    }
    if (s.glow) {
      ctx.shadowColor = s.glow.color;
      ctx.shadowBlur = s.glow.blur;
    }
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const w = this.width(ctx, ch);
      // digits centred in a fixed-width cell so the number never jitters
      const di = ch.charCodeAt(0) - 48;
      const cw = di >= 0 && di <= 9 ? this.digitWs[di] : w;
      ctx.fillText(ch, x + (w - cw) / 2, 0);
      x += w;
    }
    void t;
  }
}

function decimalsOf(v: number): number {
  if (!Number.isFinite(v) || Number.isInteger(v)) return 0;
  const s = String(v);
  const i = s.indexOf('.');
  return i < 0 ? 0 : Math.min(4, s.length - i - 1);
}
