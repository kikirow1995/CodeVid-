import type { Color, KineticText, KineticTextOptions, TextEffect, TextStyle } from '../../api';
import type { Gfx } from '../context';
import { BaseNode } from '../display/node';
import { pathRoundRect } from '../draw/geometry';
import { NATIVE_LETTER_SPACING, SHADOW_OFF } from '../draw/text-draw';
import { blockTop, lineBaseline, lineLeft, weightString, type GlyphLayout, type LayoutParams, type TextEngine, type TextLayout } from '../draw/text-layout';
import { STACKS, type Fonts } from '../fonts';
import { css, mixRgba, parseColor } from '../util/color';
import { inOutCubic } from '../util/ease';
import { TAU, clamp01, num } from '../util/num';
import { hash3 } from '../util/rng';
import { entrance, exitMotion, isEffect, makeFx, resetFx, scrambleChar, type FxEnv } from './effects';

export interface TextDeps {
  gfx: Gfx;
  text: TextEngine;
  fonts: Fonts;
}

/** Additive (non-contract) kinetic text options. */
export interface KineticExtras {
  /** Exit duration per unit (default 0.75 × duration). */
  exitDuration?: number;
  /** Marker color for the 'highlight' effect (default: style accent, else #FFD23F). */
  highlightColor?: Color;
  /** Vertical per-line fill gradient (top → bottom), e.g. ['#fff', '#ffb347']. */
  gradient?: Color[];
  /** RNG seed for glitch/scramble/flicker patterns. */
  seed?: number;
}

type Idle = NonNullable<KineticTextOptions['idle']>;
type Unit = NonNullable<KineticTextOptions['by']>;
type UnitKind = 'char' | 'key' | 'word' | 'line';

const IDLES = new Set<string>(['none', 'float', 'pulse', 'wave', 'shake', 'glow']);
const UNITS = new Set<string>(['char', 'word', 'line']);
const STYLE_KEYS = [
  'font', 'size', 'weight', 'italic', 'color', 'align', 'baseline', 'maxWidth', 'lineHeight',
  'letterSpacing', 'uppercase', 'stroke', 'shadow', 'glow', 'alpha',
] as const;

const GHOST_A = '#ff2a55';
const GHOST_B = '#00e5ff';
const DEFAULT_SIZE = 96;
const DEFAULT_WEIGHT = 800;

/** Display family default: the active style's display font, else the Inter stack. */
export function displayFamily(gfx: Gfx): string {
  const f = gfx.style()?.fonts?.display;
  return typeof f === 'string' && f.trim() ? f : STACKS.display;
}

/** WCAG relative luminance (0 black … 1 white). */
function luminance(c: { r: number; g: number; b: number }): number {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

interface GlowPass {
  color: string;
  blur: number;
  alpha: number;
}

/**
 * Kinetic typography node: per char/word/line entrance + exit effects, idle motion and
 * persistent looks (neon, marker highlight, typing caret). Fully clock-driven: draw(ctx, t)
 * is a pure function of t, so seeking and frame-stepped rendering are exact. Static text
 * takes a fast path (one fillText per line and pass).
 */
export class KineticTextNode extends BaseNode implements KineticText {
  text: string;
  style: TextStyle;
  effect: TextEffect;
  idle: Idle;
  by: Unit;
  duration: number;
  stagger: number | undefined;
  exitDuration: number | undefined;
  highlightColor: Color | undefined;
  gradient: Color[] | undefined;

  private at: number;
  private out = NaN;
  private exitEffect: TextEffect | undefined;
  private exitExplicit = false;
  private readonly seed: number;
  private readonly phase: number;

  // layout cache
  private readonly params: LayoutParams = {
    family: '', size: DEFAULT_SIZE, weight: String(DEFAULT_WEIGHT), italic: false, lineHeight: 1.2, spacing: 0, uppercase: false, maxWidth: 0,
  };
  private lay: TextLayout | null = null;
  private layText = '';
  private layEpoch = -1;
  private weightFam = '';
  private weightEpoch = -1;
  private weightAuto = String(DEFAULT_WEIGHT);

  // per-layout unit tables
  private unitsFor: GlyphLayout | null = null;
  private charIdx = new Int32Array(0);
  private charCount = 0;

  // per-frame glyph state (reused)
  private mat = new Float64Array(0);
  private gAlpha = new Float32Array(0);
  private gBlur = new Float32Array(0);
  private gGhost = new Float32Array(0);
  private gSlice = new Float32Array(0);
  private gSliceAt = new Float32Array(0);
  private gFlags = new Uint8Array(0);
  private lineClip = new Uint8Array(0);
  private barP = new Float32Array(0);
  private lineX = new Float64Array(0);
  private lineY = new Float64Array(0);
  private readonly fx = makeFx();
  private readonly env: FxEnv = { size: DEFAULT_SIZE, advance: DEFAULT_SIZE * 1.2, t: 0, seed: 0 };
  private readonly glows: GlowPass[] = [
    { color: '', blur: 0, alpha: 0 },
    { color: '', blur: 0, alpha: 0 },
    { color: '', blur: 0, alpha: 0 },
  ];
  private glowCount = 0;
  private gradKey = '';
  private grad: CanvasGradient | null = null;
  private mixKey = '';
  private mixOut = '';
  private hlKey = '';
  private hlColor = '#FFD23F';
  private hlLum = 0.6;
  private inkKey = '';
  private inkOut = '';

  constructor(
    private readonly deps: TextDeps,
    str: unknown,
    opts: KineticTextOptions & KineticExtras,
  ) {
    super();
    const gfx = deps.gfx;
    this.text = str == null ? '' : String(str);
    const style: TextStyle = {};
    for (const key of STYLE_KEYS) {
      const v = (opts as Record<string, unknown>)[key];
      if (v !== undefined) (style as Record<string, unknown>)[key] = v;
    }
    this.style = style;
    this.effect = this.checkEffect(opts.effect, 'fade');
    if (opts.exit !== undefined) {
      this.exitEffect = this.checkEffect(opts.exit, this.effect);
      this.exitExplicit = true;
    }
    this.idle = typeof opts.idle === 'string' && IDLES.has(opts.idle) ? opts.idle : 'none';
    if (opts.idle !== undefined && this.idle === 'none' && opts.idle !== 'none') {
      gfx.warn('text:idle:' + String(opts.idle), `unknown idle animation "${String(opts.idle)}" — use float | pulse | wave | shake | glow`);
    }
    this.by = typeof opts.by === 'string' && UNITS.has(opts.by) ? opts.by : 'char';
    this.duration = Math.max(0, num(opts.duration, 0.8));
    this.stagger = typeof opts.stagger === 'number' && Number.isFinite(opts.stagger) ? Math.max(0, opts.stagger) : undefined;
    this.exitDuration = typeof opts.exitDuration === 'number' && Number.isFinite(opts.exitDuration) ? Math.max(0, opts.exitDuration) : undefined;
    this.highlightColor = opts.highlightColor;
    this.gradient = Array.isArray(opts.gradient) && opts.gradient.length ? opts.gradient.slice() : undefined;
    this.at = num(opts.at, gfx.time);
    if (opts.out !== undefined) this.out = num(opts.out, NaN);
    this.seed = opts.seed !== undefined ? Math.floor(num(opts.seed, 0)) : gfx.nextSeed(71);
    this.phase = hash3(this.seed, 3, 5) * TAU;
    const st = gfx.k.currentStage;
    this.x = num(opts.x, st ? st.cx : 960);
    this.y = num(opts.y, st ? st.cy : 540);
    this.z = num(opts.z, 0);
  }

  private checkEffect(e: unknown, fallback: TextEffect): TextEffect {
    if (e === undefined || e === null) return fallback;
    if (isEffect(e)) return e;
    this.deps.gfx.warn('text:effect:' + String(e), `unknown text effect "${String(e)}" — using '${fallback}' (see CV.text.effects)`);
    return fallback;
  }

  enter(at?: number, effect?: TextEffect): KineticText {
    this.at = num(at, this.deps.gfx.time);
    if (effect !== undefined) this.effect = this.checkEffect(effect, this.effect);
    this.out = NaN;
    return this;
  }

  exit(at?: number, effect?: TextEffect): KineticText {
    this.out = num(at, this.deps.gfx.time);
    if (effect !== undefined) {
      this.exitEffect = this.checkEffect(effect, this.effect);
      this.exitExplicit = true;
    }
    return this;
  }

  /** Seconds from entrance start until the last unit has fully entered. */
  get entranceDuration(): number {
    const l = this.layout();
    if (!l) return 0;
    const g = this.deps.text.glyphs(l);
    this.syncUnits(g);
    const eff = isEffect(this.effect) ? this.effect : 'fade';
    const kind = this.unitKind(eff);
    const n = this.unitCount(kind, g);
    if (eff === 'none') return 0;
    const dur = eff === 'typewriter' ? 0 : Math.max(0.01, this.duration);
    return Math.max(0, n - 1) * this.staggerFor(eff, kind, n) + dur;
  }

  // ───────────────────────────── layout ─────────────────────────────

  private layout(): TextLayout | null {
    const { gfx, text: engine, fonts } = this.deps;
    const s = this.style || {};
    const p = this.params;
    const family = typeof s.font === 'string' && s.font.trim() ? s.font : displayFamily(gfx);
    let weight: string;
    if (s.weight !== undefined && s.weight !== null) weight = weightString(s.weight, String(DEFAULT_WEIGHT));
    else {
      if (family !== this.weightFam || this.weightEpoch !== gfx.fontEpoch) {
        this.weightFam = family;
        this.weightEpoch = gfx.fontEpoch;
        this.weightAuto = fonts.bestWeight(family, DEFAULT_WEIGHT);
      }
      weight = this.weightAuto;
    }
    const size = Math.max(1, num(s.size, DEFAULT_SIZE));
    const italic = !!s.italic;
    const lineHeight = num(s.lineHeight, 1.2);
    const spacing = num(s.letterSpacing, 0);
    const uppercase = !!s.uppercase;
    let maxWidth = Math.max(0, num(s.maxWidth, 0));
    if (s.maxWidth === undefined) {
      const st = gfx.k.currentStage;
      maxWidth = (st ? st.width : 1920) * 0.9;
    }
    const text = this.text == null ? '' : String(this.text);
    if (
      this.lay &&
      this.layEpoch === gfx.fontEpoch &&
      text === this.layText &&
      family === p.family &&
      weight === p.weight &&
      size === p.size &&
      italic === p.italic &&
      lineHeight === p.lineHeight &&
      spacing === p.spacing &&
      uppercase === p.uppercase &&
      maxWidth === p.maxWidth
    ) {
      return this.lay;
    }
    p.family = family;
    p.weight = weight;
    p.size = size;
    p.italic = italic;
    p.lineHeight = lineHeight;
    p.spacing = spacing;
    p.uppercase = uppercase;
    p.maxWidth = maxWidth;
    fonts.ensure(family, weight);
    this.lay = engine.layout(text, p);
    this.layText = text;
    this.layEpoch = gfx.fontEpoch;
    return this.lay;
  }

  private syncUnits(g: GlyphLayout): void {
    if (this.unitsFor === g) return;
    this.unitsFor = g;
    const n = g.count;
    if (this.charIdx.length < n) {
      const cap = Math.max(n, 16);
      this.charIdx = new Int32Array(cap);
      this.mat = new Float64Array(cap * 6);
      this.gAlpha = new Float32Array(cap);
      this.gBlur = new Float32Array(cap);
      this.gGhost = new Float32Array(cap);
      this.gSlice = new Float32Array(cap);
      this.gSliceAt = new Float32Array(cap);
      this.gFlags = new Uint8Array(cap);
    }
    let c = 0;
    for (let j = 0; j < n; j++) {
      this.charIdx[j] = c;
      if (!g.space[j]) c++;
    }
    this.charCount = c;
    const lines = g.lineStart.length;
    if (this.lineClip.length < lines) {
      const cap = Math.max(lines, 4);
      this.lineClip = new Uint8Array(cap);
      this.barP = new Float32Array(cap);
      this.lineX = new Float64Array(cap);
      this.lineY = new Float64Array(cap);
    }
  }

  private unitKind(eff: TextEffect): UnitKind {
    if (eff === 'highlight') return 'line';
    if (eff === 'typewriter' && this.by === 'char') return 'key';
    return this.by === 'word' ? 'word' : this.by === 'line' ? 'line' : 'char';
  }

  private unitCount(kind: UnitKind, g: GlyphLayout): number {
    switch (kind) {
      case 'key':
        return g.count;
      case 'word':
        return g.words;
      case 'line':
        return g.lineStart.length;
      default:
        return this.charCount;
    }
  }

  private unitIndex(kind: UnitKind, g: GlyphLayout, j: number): number {
    switch (kind) {
      case 'key':
        return j;
      case 'word':
        return g.word[j];
      case 'line':
        return g.line[j];
      default:
        return this.charIdx[j];
    }
  }

  private staggerFor(eff: TextEffect, kind: UnitKind, count: number): number {
    if (this.stagger !== undefined) return this.stagger;
    let base = kind === 'line' ? 0.16 : kind === 'word' ? 0.1 : 0.04;
    let cap = 1.2;
    if (eff === 'typewriter') {
      base = kind === 'line' ? 0.5 : kind === 'word' ? 0.16 : 0.055;
      cap = 2.6;
    } else if (eff === 'highlight') {
      base = 0.22;
      cap = 1;
    }
    return count > 1 ? Math.min(base, cap / (count - 1)) : base;
  }

  // ───────────────────────────── paint helpers ─────────────────────────────

  private mixWhite(color: string, k: number): string {
    const key = color + '|' + k;
    if (key === this.mixKey) return this.mixOut;
    const c = parseColor(color);
    this.mixKey = key;
    this.mixOut = c ? css(mixRgba(c, { r: 255, g: 255, b: 255, a: c.a }, k)) : color;
    return this.mixOut;
  }

  /** Resolve the marker color and its luminance. */
  private syncHighlight(): void {
    const raw = this.highlightColor ?? this.deps.gfx.style()?.accent ?? '#FFD23F';
    const color = typeof raw === 'string' ? raw : '#FFD23F';
    if (color === this.hlKey) return;
    this.hlKey = color;
    const c = parseColor(color);
    if (!c) this.deps.gfx.warn('text:highlight:' + color, `invalid highlightColor "${color}" — using #FFD23F`);
    this.hlColor = c ? color : '#FFD23F';
    this.hlLum = luminance(c || { r: 255, g: 210, b: 63 });
  }

  /** Text color on the marker: the requested color unless it would be unreadable on it. */
  private inkOnMarker(color: string): string {
    const key = color + '|' + this.hlKey;
    if (key === this.inkKey) return this.inkOut;
    this.inkKey = key;
    const c = parseColor(color);
    const lum = c ? luminance(c) : 1;
    this.inkOut = contrast(lum, this.hlLum) >= 2.2 ? color : this.hlLum > 0.3 ? '#111111' : '#ffffff';
    return this.inkOut;
  }

  private gradientFor(ctx: CanvasRenderingContext2D, l: TextLayout): CanvasGradient | null {
    const list = this.gradient;
    if (!list || !list.length) return null;
    const key = list.join('|') + '|' + l.cap + '|' + l.descent;
    if (key === this.gradKey && this.grad) return this.grad;
    this.gradKey = key;
    try {
      const g = ctx.createLinearGradient(0, -l.cap * 1.08, 0, l.descent * 0.35);
      const n = list.length;
      for (let i = 0; i < n; i++) {
        const c = parseColor(list[i]);
        g.addColorStop(n === 1 ? 0 : i / (n - 1), c ? css(c) : '#ffffff');
      }
      this.grad = g;
    } catch {
      this.grad = null;
    }
    return this.grad;
  }

  // ───────────────────────────── drawing ─────────────────────────────

  draw(ctx: CanvasRenderingContext2D, t: number): void {
    const l = this.layout();
    if (!l || !l.lines.length) return;
    const engine = this.deps.text;
    const g = engine.glyphs(l);
    if (!g.count) return;
    this.syncUnits(g);
    const gfx = this.deps.gfx;
    const s = this.style || {};

    const eff: TextEffect = isEffect(this.effect) ? this.effect : 'fade';
    const kIn = this.unitKind(eff);
    const nIn = this.unitCount(kIn, g);
    const typing = eff === 'typewriter';
    const instant = typing || eff === 'none';
    const dur = instant ? 0 : Math.max(0.01, this.duration);
    const stg = eff === 'none' ? 0 : this.staggerFor(eff, kIn, nIn);
    const at = this.at;
    if (t < at) return;
    const inEnd = at + Math.max(0, nIn - 1) * stg + dur;

    // exit timing
    const out = this.out;
    const hasOut = Number.isFinite(out);
    let xEff: TextEffect = eff;
    let kOut: UnitKind = kIn;
    let nOut = nIn;
    let xDur = 0;
    let xStg = 0;
    let exiting = false;
    if (hasOut) {
      xEff = this.exitEffect && isEffect(this.exitEffect) ? this.exitEffect : eff;
      if (xEff === 'highlight' && eff !== 'highlight') xEff = 'fade';
      kOut = this.unitKind(xEff);
      nOut = this.unitCount(kOut, g);
      const xTyping = xEff === 'typewriter';
      const xNone = xEff === 'none';
      xDur = xTyping || xNone ? 0 : Math.max(0.01, this.exitDuration ?? Math.max(0.3, Math.max(0.01, this.duration) * 0.75));
      xStg = xNone ? 0 : xTyping ? (nOut > 1 ? Math.min(0.03, 1 / (nOut - 1)) : 0.03) : this.exitStagger(xEff, kOut, nOut, stg);
      const xEnd = out + Math.max(0, nOut - 1) * xStg + xDur;
      if (t >= xEnd) return;
      exiting = t >= out;
    }

    const size = l.size;
    const env = this.env;
    env.size = size;
    env.advance = l.advance;
    env.t = t;
    env.seed = this.seed;

    // idle ramp: in over 0.4 s after the entrance, out over 0.3 s when the exit starts
    const idle = this.idle;
    let idleK = 0;
    if (idle !== 'none' && t > inEnd) {
      idleK = clamp01((t - inEnd) / 0.4);
      if (exiting) idleK *= 1 - clamp01((t - out) / 0.3);
    }
    const glyphIdle = idleK > 0 && (idle === 'wave' || idle === 'shake');
    const perGlyph = t < inEnd || exiting || glyphIdle || (l.spacing !== 0 && !NATIVE_LETTER_SPACING);

    // block-level idle motion
    if (idleK > 0 && idle === 'float') {
      ctx.translate(0, Math.sin(t * 1.5 + this.phase) * size * 0.06 * idleK);
      ctx.rotate(Math.sin(t * 0.9 + this.phase) * 0.012 * idleK);
    } else if (idleK > 0 && idle === 'pulse') {
      const k = 1 + 0.045 * Math.sin(t * TAU * 0.75 + this.phase) * idleK;
      ctx.scale(k, k);
    }

    const m0 = ctx.getTransform();
    const baseScale = Math.sqrt(Math.abs(m0.a * m0.d - m0.b * m0.c)) || 1;
    const baseAlpha = ctx.globalAlpha * clamp01(num(s.alpha, 1));
    if (!(baseAlpha > 0)) return;

    const align = s.align || 'center';
    const top = blockTop(l, 0, s.baseline || 'middle');
    const lines = l.lines.length;
    for (let i = 0; i < lines; i++) {
      this.lineX[i] = lineLeft(l.widths[i], 0, align);
      this.lineY[i] = lineBaseline(l, top, i);
      this.lineClip[i] = 0;
    }

    // paint inputs
    // Default colour: the applied CV.style's ink (readable on its background), else white.
    const rawColor = s.color ?? this.deps.gfx.style()?.ink ?? '#ffffff';
    const colorStr = typeof rawColor === 'string' ? rawColor : '#ffffff';
    const hl = eff === 'highlight';
    if (hl) this.syncHighlight();
    let fill: string | CanvasGradient | CanvasPattern = rawColor as string | CanvasGradient;
    if (hl && typeof rawColor === 'string') fill = this.inkOnMarker(rawColor);
    const grad = this.gradientFor(ctx, l);
    if (grad) fill = grad;
    const neon = eff === 'neon';
    if (neon && typeof fill === 'string') fill = this.mixWhite(colorStr, 0.62);
    const stroke = s.stroke && typeof s.stroke === 'object' && num(s.stroke.width, 0) > 0 ? s.stroke : null;
    const shadow = s.shadow && typeof s.shadow === 'object' ? s.shadow : null;
    const glow = s.glow && typeof s.glow === 'object' ? s.glow : null;
    // glow passes
    let gc = 0;
    const glowColor = glow && typeof glow.color === 'string' ? glow.color : colorStr;
    if (neon) {
      this.setGlow(gc++, glowColor, size * 0.09, 1);
      this.setGlow(gc++, glowColor, glow ? num(glow.blur, size * 0.4) : size * 0.4, 0.9);
    } else if (glow) {
      const b = num(glow.blur, 24);
      this.setGlow(gc++, glowColor, b, 1);
      this.setGlow(gc++, glowColor, b * 0.45, 1);
    }
    if (idleK > 0 && idle === 'glow') {
      const w = Math.sin(t * 2.6 + this.phase);
      this.setGlow(gc++, glowColor, size * (0.24 + 0.1 * w), idleK * (0.6 + 0.4 * w));
    }
    this.glowCount = gc;

    ctx.save();
    try {
      ctx.font = l.font;
      ctx.direction = l.direction;
      ctx.textBaseline = 'alphabetic';
      if (NATIVE_LETTER_SPACING) (ctx as unknown as { letterSpacing: string }).letterSpacing = perGlyph || !l.spacing ? '0px' : `${l.spacing}px`;
      ctx.textAlign = perGlyph ? 'center' : 'left';

      // marker bars (behind everything)
      if (hl) this.drawBars(ctx, m0, l, t, at, stg, dur, exiting, xEff, out, xStg, xDur, baseAlpha, this.hlColor);

      if (perGlyph) {
        this.computeGlyphs(g, l, t, eff, kIn, at, stg, dur, exiting, xEff, kOut, nOut, out, xStg, xDur, idleK, glyphIdle, m0);
        for (let i = 0; i < lines; i++) {
          const j0 = g.lineStart[i];
          const j1 = g.lineEnd[i];
          if (j1 <= j0) continue;
          if (this.lineClip[i] !== 1) {
            this.paintGlyphs(ctx, g, j0, j1, -1, t, baseAlpha, baseScale, fill, colorStr, stroke, shadow);
            continue;
          }
          // settled glyphs unmasked (their glow must not be cut), moving ones inside the line mask
          this.paintGlyphs(ctx, g, j0, j1, 0, t, baseAlpha, baseScale, fill, colorStr, stroke, shadow);
          ctx.save();
          ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e, m0.f);
          ctx.beginPath();
          const y0 = this.lineY[i] - l.ascent * 1.12;
          ctx.rect(-1e5, y0, 2e5, l.ascent * 1.12 + l.descent * 1.25);
          ctx.clip();
          this.paintGlyphs(ctx, g, j0, j1, 1, t, baseAlpha, baseScale, fill, colorStr, stroke, shadow);
          ctx.restore();
        }
      } else {
        this.paintLines(ctx, l, m0, baseAlpha, baseScale, fill, stroke, shadow);
      }

      if (typing) this.drawCaret(ctx, m0, g, l, t, at, stg, inEnd, exiting, xEff, out, xStg, nOut, baseAlpha, colorStr);
    } finally {
      ctx.restore();
    }
  }

  /** Exits run a little tighter than entrances (60 % of the stagger) unless stagger is explicit. */
  private exitStagger(xEff: TextEffect, kind: UnitKind, count: number, entranceStagger: number): number {
    if (this.stagger !== undefined) return this.stagger;
    const s = this.staggerFor(xEff, kind, count) * 0.6;
    return entranceStagger > 0 ? Math.min(s, entranceStagger) : s;
  }

  private setGlow(i: number, color: string, blur: number, alpha: number): void {
    const p = this.glows[i];
    p.color = color;
    p.blur = blur;
    p.alpha = alpha;
  }

  /** Per-glyph effect state → matrices/alpha/flags (no allocation). */
  private computeGlyphs(
    g: GlyphLayout,
    l: TextLayout,
    t: number,
    eff: TextEffect,
    kIn: UnitKind,
    at: number,
    stg: number,
    dur: number,
    exiting: boolean,
    xEff: TextEffect,
    kOut: UnitKind,
    nOut: number,
    out: number,
    xStg: number,
    xDur: number,
    idleK: number,
    glyphIdle: boolean,
    m0: DOMMatrix,
  ): void {
    const fx = this.fx;
    const env = this.env;
    const size = l.size;
    const half = l.cap / 2;
    const instantIn = dur <= 0;
    const instantOut = xDur <= 0;
    const xTyping = xEff === 'typewriter';
    const continueExit = this.exitExplicit;
    const highlight = eff === 'highlight';
    const mat = this.mat;
    for (let j = 0; j < g.count; j++) {
      this.gFlags[j] = 0;
      if (g.space[j]) {
        this.gAlpha[j] = 0;
        continue;
      }
      resetFx(fx);
      const u = this.unitIndex(kIn, g, j);
      let p: number;
      if (highlight) p = 1;
      else if (instantIn) p = t >= at + u * stg ? 1 : 0;
      else p = clamp01((t - at - u * stg) / dur);
      let q = 0;
      if (exiting) {
        const uo0 = this.unitIndex(kOut, g, j);
        const uo = xTyping ? nOut - 1 - uo0 : uo0;
        q = instantOut ? (t >= out + uo * xStg ? 1 : 0) : clamp01((t - out - uo * xStg) / xDur);
      }
      if (q > 0) {
        if (continueExit) {
          entrance(eff, p, j, env, fx);
          if (!exitMotion(xEff, q, j, env, fx)) {
            resetFx(fx);
            entrance(xEff, Math.min(p, 1 - q), j, env, fx);
          }
        } else entrance(xEff, Math.min(p, 1 - q), j, env, fx);
      } else entrance(eff, p, j, env, fx);

      // marker reveal: glyph appears as the bar sweeps past it
      if (highlight) {
        const li = g.line[j];
        const w = l.widths[li];
        const pad = size * 0.18;
        const barRight = this.lineX[li] - pad + (w + pad * 2) * this.barP[li];
        fx.alpha *= clamp01((barRight - (this.lineX[li] + g.x[j])) / (size * 0.45));
      }

      if (glyphIdle) {
        if (this.idle === 'wave') fx.dy -= Math.sin(t * 3.4 - j * 0.45 + this.phase) * size * 0.075 * idleK;
        else {
          const b = Math.floor(t * 16);
          fx.dx += (hash3(this.seed, j, b) - 0.5) * size * 0.04 * idleK;
          fx.dy += (hash3(this.seed + 1, j, b) - 0.5) * size * 0.04 * idleK;
          fx.rot += (hash3(this.seed + 2, j, b) - 0.5) * 0.06 * idleK;
        }
      }

      if (!(fx.alpha > 0.002) || (fx.sx === 0 && fx.sy === 0)) {
        this.gAlpha[j] = 0;
        continue;
      }
      const li = g.line[j];
      const masked = fx.clip && (fx.dy !== 0 || fx.dx !== 0);
      if (masked) this.lineClip[li] = 1;
      // local: T(pivot) · R · S · T(0, cap/2) — baseline at y=0, glyph centered on x=0
      const px = this.lineX[li] + g.x[j] + g.w[j] / 2 + fx.dx;
      const py = this.lineY[li] - half + fx.dy;
      const cs = Math.cos(fx.rot);
      const sn = Math.sin(fx.rot);
      const a = cs * fx.sx;
      const b = sn * fx.sx;
      const c = -sn * fx.sy;
      const d = cs * fx.sy;
      const e = px + c * half;
      const f = py + d * half;
      const o = j * 6;
      mat[o] = m0.a * a + m0.c * b;
      mat[o + 1] = m0.b * a + m0.d * b;
      mat[o + 2] = m0.a * c + m0.c * d;
      mat[o + 3] = m0.b * c + m0.d * d;
      mat[o + 4] = m0.a * e + m0.c * f + m0.e;
      mat[o + 5] = m0.b * e + m0.d * f + m0.f;
      this.gAlpha[j] = fx.alpha > 1 ? 1 : fx.alpha;
      this.gBlur[j] = fx.blur;
      this.gGhost[j] = fx.ghost;
      this.gSlice[j] = fx.slice;
      this.gSliceAt[j] = fx.sliceAt;
      this.gFlags[j] = (fx.dim ? 1 : 0) | (fx.scramble ? 2 : 0) | (masked ? 4 : 0);
    }
  }

  private glyphChar(g: GlyphLayout, j: number, t: number): string {
    return this.gFlags[j] & 2 ? scrambleChar(g.chars[j], j, t, this.seed) : g.chars[j];
  }

  /**
   * Glyph passes for [j0, j1): glows → stroke(+shadow) or shadow → ghosts + fill.
   * `sel`: -1 every glyph, 0 only unmasked glyphs, 1 only masked (moving) glyphs.
   */
  private paintGlyphs(
    ctx: CanvasRenderingContext2D,
    g: GlyphLayout,
    j0: number,
    j1: number,
    sel: number,
    t: number,
    baseAlpha: number,
    baseScale: number,
    fill: string | CanvasGradient | CanvasPattern,
    colorStr: string,
    stroke: { color: Color; width: number } | null,
    shadow: { color: Color; blur: number; x?: number; y?: number } | null,
  ): void {
    const mat = this.mat;
    const OFF = SHADOW_OFF;
    // glows (shadow-only: text far off-canvas, shadow offset back)
    if (this.glowCount) {
      ctx.fillStyle = '#ffffff';
      for (let k = 0; k < this.glowCount; k++) {
        const gp = this.glows[k];
        if (!(gp.alpha > 0) || !(gp.blur > 0)) continue;
        ctx.shadowColor = gp.color;
        for (let j = j0; j < j1; j++) {
          const a = this.gAlpha[j];
          if (!(a > 0) || this.gFlags[j] & 1 || (sel >= 0 && (this.gFlags[j] & 4 ? 1 : 0) !== sel)) continue;
          const o = j * 6;
          const sc = Math.sqrt(Math.abs(mat[o] * mat[o + 3] - mat[o + 1] * mat[o + 2]));
          ctx.setTransform(mat[o], mat[o + 1], mat[o + 2], mat[o + 3], mat[o + 4], mat[o + 5]);
          ctx.globalAlpha = baseAlpha * a * gp.alpha;
          ctx.shadowBlur = gp.blur * sc;
          ctx.shadowOffsetX = mat[o] * OFF;
          ctx.shadowOffsetY = mat[o + 1] * OFF;
          ctx.fillText(this.glyphChar(g, j, t), -OFF, 0);
        }
      }
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    // drop shadow: on the stroke when stroked, else shadow-only fill pass
    if (stroke || shadow) {
      if (stroke) {
        ctx.strokeStyle = String(stroke.color ?? '#000');
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
      }
      if (shadow) ctx.shadowColor = String(shadow.color ?? 'rgba(0,0,0,0.5)');
      ctx.fillStyle = '#000000';
      const sb = shadow ? num(shadow.blur, 12) : 0;
      const sx = shadow ? num(shadow.x, 0) * baseScale : 0;
      const sy = shadow ? num(shadow.y, 4) * baseScale : 0;
      for (let j = j0; j < j1; j++) {
        const a = this.gAlpha[j];
        if (!(a > 0) || this.gFlags[j] & 1 || this.gBlur[j] * baseScale > 0.6) continue;
        if (sel >= 0 && (this.gFlags[j] & 4 ? 1 : 0) !== sel) continue;
        const o = j * 6;
        ctx.setTransform(mat[o], mat[o + 1], mat[o + 2], mat[o + 3], mat[o + 4], mat[o + 5]);
        ctx.globalAlpha = baseAlpha * a;
        const ch = this.glyphChar(g, j, t);
        if (stroke) {
          if (shadow) {
            ctx.shadowBlur = sb * baseScale;
            ctx.shadowOffsetX = sx;
            ctx.shadowOffsetY = sy;
          }
          ctx.lineWidth = num(stroke.width, 0) * 2;
          ctx.strokeText(ch, 0, 0);
        } else if (shadow) {
          ctx.shadowBlur = sb * baseScale;
          ctx.shadowOffsetX = mat[o] * OFF + sx;
          ctx.shadowOffsetY = mat[o + 1] * OFF + sy;
          ctx.fillText(ch, -OFF, 0);
        }
      }
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    // fills (+ glitch ghosts, slices, blur, unlit neon)
    for (let j = j0; j < j1; j++) {
      const a = this.gAlpha[j];
      if (!(a > 0) || (sel >= 0 && (this.gFlags[j] & 4 ? 1 : 0) !== sel)) continue;
      const o = j * 6;
      ctx.setTransform(mat[o], mat[o + 1], mat[o + 2], mat[o + 3], mat[o + 4], mat[o + 5]);
      const ch = this.glyphChar(g, j, t);
      const dim = (this.gFlags[j] & 1) === 1;
      const blur = this.gBlur[j];
      const sc = Math.sqrt(Math.abs(mat[o] * mat[o + 3] - mat[o + 1] * mat[o + 2]));
      if (blur * sc > 0.6) {
        ctx.globalAlpha = baseAlpha * a;
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = colorStr;
        ctx.shadowBlur = blur * sc;
        ctx.shadowOffsetX = mat[o] * OFF;
        ctx.shadowOffsetY = mat[o + 1] * OFF;
        ctx.fillText(ch, -OFF, 0);
        ctx.shadowColor = 'rgba(0,0,0,0)';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        continue;
      }
      const ghost = this.gGhost[j];
      if (ghost > 0) {
        ctx.globalAlpha = baseAlpha * a * 0.85;
        ctx.fillStyle = GHOST_A;
        ctx.fillText(ch, -ghost, 0);
        ctx.fillStyle = GHOST_B;
        ctx.fillText(ch, ghost, 0);
      }
      ctx.globalAlpha = baseAlpha * a * (dim ? 0.16 : 1);
      ctx.fillStyle = dim ? colorStr : (fill as string);
      const slice = this.gSlice[j];
      if (slice !== 0) {
        const cut = -this.env.size * 0.72 * (1 - this.gSliceAt[j]);
        const big = this.env.size * 4;
        ctx.save();
        ctx.beginPath();
        ctx.rect(-big, -big, big * 2, big + cut);
        ctx.clip();
        ctx.fillText(ch, slice, 0);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(-big, cut, big * 2, big);
        ctx.clip();
        ctx.fillText(ch, -slice * 0.4, 0);
        ctx.restore();
      } else ctx.fillText(ch, 0, 0);
    }
  }

  /** Static fast path: one fillText per line and pass. */
  private paintLines(
    ctx: CanvasRenderingContext2D,
    l: TextLayout,
    m0: DOMMatrix,
    baseAlpha: number,
    baseScale: number,
    fill: string | CanvasGradient | CanvasPattern,
    stroke: { color: Color; width: number } | null,
    shadow: { color: Color; blur: number; x?: number; y?: number } | null,
  ): void {
    const OFF = SHADOW_OFF;
    const lines = l.lines.length;
    if (this.glowCount) {
      ctx.fillStyle = '#ffffff';
      ctx.shadowOffsetX = m0.a * OFF;
      ctx.shadowOffsetY = m0.b * OFF;
      for (let k = 0; k < this.glowCount; k++) {
        const gp = this.glows[k];
        if (!(gp.alpha > 0) || !(gp.blur > 0)) continue;
        ctx.shadowColor = gp.color;
        ctx.shadowBlur = gp.blur * baseScale;
        ctx.globalAlpha = baseAlpha * gp.alpha;
        for (let i = 0; i < lines; i++) {
          if (!l.lines[i]) continue;
          this.setLine(ctx, m0, i);
          ctx.fillText(l.lines[i], -OFF, 0);
        }
      }
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    ctx.globalAlpha = baseAlpha;
    if (stroke || shadow) {
      const sb = shadow ? num(shadow.blur, 12) * baseScale : 0;
      const sx = shadow ? num(shadow.x, 0) * baseScale : 0;
      const sy = shadow ? num(shadow.y, 4) * baseScale : 0;
      if (shadow) {
        ctx.shadowColor = String(shadow.color ?? 'rgba(0,0,0,0.5)');
        ctx.shadowBlur = sb;
      }
      if (stroke) {
        ctx.strokeStyle = String(stroke.color ?? '#000');
        ctx.lineWidth = num(stroke.width, 0) * 2;
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.shadowOffsetX = sx;
        ctx.shadowOffsetY = sy;
        for (let i = 0; i < lines; i++) {
          if (!l.lines[i]) continue;
          this.setLine(ctx, m0, i);
          ctx.strokeText(l.lines[i], 0, 0);
        }
      } else {
        ctx.fillStyle = '#000000';
        ctx.shadowOffsetX = m0.a * OFF + sx;
        ctx.shadowOffsetY = m0.b * OFF + sy;
        for (let i = 0; i < lines; i++) {
          if (!l.lines[i]) continue;
          this.setLine(ctx, m0, i);
          ctx.fillText(l.lines[i], -OFF, 0);
        }
      }
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    ctx.fillStyle = fill as string;
    for (let i = 0; i < lines; i++) {
      if (!l.lines[i]) continue;
      this.setLine(ctx, m0, i);
      ctx.fillText(l.lines[i], 0, 0);
    }
  }

  private setLine(ctx: CanvasRenderingContext2D, m0: DOMMatrix, i: number): void {
    const x = this.lineX[i];
    const y = this.lineY[i];
    ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.a * x + m0.c * y + m0.e, m0.b * x + m0.d * y + m0.f);
  }

  private drawBars(
    ctx: CanvasRenderingContext2D,
    m0: DOMMatrix,
    l: TextLayout,
    t: number,
    at: number,
    stg: number,
    dur: number,
    exiting: boolean,
    xEff: TextEffect,
    out: number,
    xStg: number,
    xDur: number,
    baseAlpha: number,
    color: string,
  ): void {
    const size = l.size;
    const pad = size * 0.18;
    ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e, m0.f);
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = color;
    for (let i = 0; i < l.lines.length; i++) {
      let pl = clamp01((t - at - i * stg) / dur);
      if (exiting && xEff === 'highlight') pl = Math.min(pl, 1 - clamp01((t - out - i * xStg) / xDur));
      const e = inOutCubic(pl);
      this.barP[i] = e;
      const w = l.widths[i];
      if (!(e > 0) || !(w > 0)) continue;
      const x = this.lineX[i] - pad;
      const y = this.lineY[i] - l.cap - size * 0.16;
      const h = l.cap + size * 0.16 + Math.min(l.descent, size * 0.28) + size * 0.06;
      ctx.beginPath();
      pathRoundRect(ctx, x, y, (w + pad * 2) * e, h, size * 0.08);
      ctx.fill();
    }
  }

  private drawCaret(
    ctx: CanvasRenderingContext2D,
    m0: DOMMatrix,
    g: GlyphLayout,
    l: TextLayout,
    t: number,
    at: number,
    stg: number,
    inEnd: number,
    exiting: boolean,
    xEff: TextEffect,
    out: number,
    xStg: number,
    nOut: number,
    baseAlpha: number,
    color: string,
  ): void {
    // visibility: solid while typing/deleting, blinking for ~2.7 s after typing finished
    let show: boolean;
    if (exiting) show = true;
    else if (t < inEnd) show = true;
    else {
      const since = t - inEnd;
      show = since < 2.7 && Math.floor(since / 0.45) % 2 === 0;
    }
    if (!show) return;
    // last visible key
    const kind = this.unitKind('typewriter');
    let last = -1;
    for (let j = 0; j < g.count; j++) {
      const u = this.unitIndex(kind, g, j);
      let vis = t >= at + u * stg;
      if (vis && exiting && xEff === 'typewriter') {
        const uo = nOut - 1 - this.unitIndex(kind, g, j);
        if (t >= out + uo * xStg) vis = false;
      }
      if (vis) last = j;
    }
    const rtl = l.direction === 'rtl';
    const size = l.size;
    const w = Math.max(2 / (Math.abs(m0.a) || 1), size * 0.06);
    let li = 0;
    let x: number;
    if (last >= 0) {
      li = g.line[last];
      x = this.lineX[li] + g.x[last] + (rtl ? -l.size * 0.05 - w : g.w[last] + Math.max(0, l.spacing) * 0.5 + l.size * 0.05);
    } else x = this.lineX[0] + (rtl ? l.widths[0] : 0);
    const y = this.lineY[li] - l.cap * 1.12;
    ctx.setTransform(m0.a, m0.b, m0.c, m0.d, m0.e, m0.f);
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, l.cap * 1.3);
  }
}
