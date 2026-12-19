/**
 * Movie typography: style reading, cached layout (wrapping, word/char positions) and
 * staggered reveal effects drawn per word or per character. Layouts are measured once and
 * re-measured only when web fonts finish loading or the size changes, so drawing a title
 * costs a handful of fillText calls per frame.
 */
import type { EaseFn, TextEffect } from '../../api';
import { EASES } from '../util/ease';
import { isColor } from '../util/color';
import { hash01, noise1 } from '../util/rng';
import { clamp, isObj, num, numIn, pick, type Warn } from '../util/validate';

export interface TStyle {
  family: string;
  size: number;
  weight: string;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
  uppercase: boolean;
  maxWidth: number;
  stroke: { color: string; width: number } | null;
  shadow: { color: string; blur: number; x: number; y: number } | null;
  glow: { color: string; blur: number } | null;
  alpha: number;
}

export const TEXT_EFFECTS: readonly TextEffect[] = [
  'none', 'fade', 'pop', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'typewriter', 'wave', 'glitch', 'blurIn',
  'scaleIn', 'neon', 'bounce', 'rotateIn', 'scramble', 'highlight', 'flicker', 'drop', 'elastic',
];
const EFFECT_ALIASES: Record<string, TextEffect> = {
  rise: 'slideUp', up: 'slideUp', down: 'slideDown', left: 'slideLeft', right: 'slideRight', type: 'typewriter',
  typing: 'typewriter', zoom: 'scaleIn', scale: 'scaleIn', blur: 'blurIn', spin: 'rotateIn', rotate: 'rotateIn',
  fall: 'drop', glow: 'neon', mark: 'highlight', marker: 'highlight', fadein: 'fade', appear: 'fade', reveal: 'slideUp',
};

export function pickEffect(v: unknown, fallback: TextEffect, warn?: Warn, where = 'text'): TextEffect {
  if (v === undefined || v === null) return fallback;
  const e = pick(v, TEXT_EFFECTS, EFFECT_ALIASES);
  if (!e && warn) warn(`fx-text-${String(v)}`, `${where}: unknown text effect "${String(v)}" — using "${fallback}". Effects: ${TEXT_EFFECTS.join(', ')}.`);
  return e || fallback;
}

/** Read a TextStyle-like object over `base` (only valid fields win). */
export function readStyle(raw: unknown, base: TStyle): TStyle {
  const s: TStyle = { ...base };
  if (!isObj(raw)) return s;
  if (typeof raw.font === 'string' && raw.font.trim()) s.family = raw.font;
  if (raw.size !== undefined) s.size = numIn(raw.size, s.size, 4, 2000);
  if (raw.weight !== undefined) s.weight = String(raw.weight);
  if (typeof raw.italic === 'boolean') s.italic = raw.italic;
  if (isColor(raw.color)) s.color = raw.color;
  const align = pick(raw.align, ['left', 'center', 'right'] as const, { start: 'left', end: 'right', middle: 'center' });
  if (align) s.align = align;
  if (raw.lineHeight !== undefined) s.lineHeight = numIn(raw.lineHeight, s.lineHeight, 0.6, 4);
  if (raw.letterSpacing !== undefined) s.letterSpacing = numIn(raw.letterSpacing, s.letterSpacing, -50, 200);
  if (typeof raw.uppercase === 'boolean') s.uppercase = raw.uppercase;
  if (raw.maxWidth !== undefined) s.maxWidth = numIn(raw.maxWidth, s.maxWidth, 20, 20000);
  if (isObj(raw.stroke) && isColor(raw.stroke.color)) s.stroke = { color: raw.stroke.color as string, width: numIn(raw.stroke.width, 2, 0, 100) };
  if (raw.shadow === false || raw.shadow === null) s.shadow = null;
  else if (isObj(raw.shadow) && isColor(raw.shadow.color)) {
    s.shadow = { color: raw.shadow.color as string, blur: numIn(raw.shadow.blur, 10, 0, 200), x: num(raw.shadow.x, 0), y: num(raw.shadow.y, 4) };
  }
  if (isObj(raw.glow) && isColor(raw.glow.color)) s.glow = { color: raw.glow.color as string, blur: numIn(raw.glow.blur, 20, 0, 200) };
  if (raw.alpha !== undefined) s.alpha = numIn(raw.alpha, 1, 0, 1);
  return s;
}

export function fontOf(s: TStyle): string {
  return `${s.italic ? 'italic ' : ''}${s.weight} ${Math.round(s.size * 100) / 100}px ${s.family}`;
}

// ── measuring ──────────────────────────────────────────────────────────────

let measureCtx: CanvasRenderingContext2D | null | undefined;
function mctx(): CanvasRenderingContext2D | null {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    } catch {
      measureCtx = null;
    }
  }
  return measureCtx;
}

/** Bumped when web fonts finish loading, so cached layouts re-measure with the real font. */
let fontEpoch = 0;
let fontsHooked = false;
function hookFonts(): void {
  if (fontsHooked) return;
  fontsHooked = true;
  try {
    const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
    fonts?.addEventListener?.('loadingdone', () => {
      fontEpoch++;
    });
  } catch {
    /* no FontFaceSet */
  }
}

/** Current web-font epoch: cached measurements made under an older epoch are stale. */
export function fontEpochNow(): number {
  hookFonts();
  return fontEpoch;
}

/** Width of `text` in a CSS font (approximate when no canvas is available). */
export function measureFont(font: string, size: number, text: string): number {
  const c = mctx();
  if (!c) return text.length * size * 0.56;
  c.font = font;
  return c.measureText(text).width;
}

const supportsLetterSpacing = (() => {
  try {
    const c = mctx();
    return !!c && 'letterSpacing' in c;
  } catch {
    return false;
  }
})();

function measure(ctx: CanvasRenderingContext2D | null, text: string, s: TStyle): number {
  if (!ctx) return text.length * s.size * 0.56 + Math.max(0, text.length - 1) * s.letterSpacing;
  const w = ctx.measureText(text).width;
  return supportsLetterSpacing ? w : w + Math.max(0, text.length - 1) * s.letterSpacing;
}

export interface Unit {
  text: string;
  x: number;
  width: number;
  line: number;
}

export interface Line {
  text: string;
  width: number;
  /** Left edge relative to the anchor x (depends on align). */
  x: number;
  /** Baseline (alphabetic) relative to the anchor y; lines are centred on the anchor block-wise. */
  y: number;
}

/**
 * A measured, wrapped block of text. Position (0,0) is the anchor: x per `align`
 * (left edge / centre / right edge) and y at the vertical centre of the block.
 */
export class TextLayout {
  lines: Line[] = [];
  words: Unit[] = [];
  chars: Unit[] = [];
  width = 0;
  height = 0;
  private epoch = -1;
  private size = -1;
  private family = '';
  private weight = '';
  private maxW = -1;
  private charsReady = false;
  font = '';
  /** letterSpacing CSS string (cached). */
  ls = '0px';

  constructor(
    public text: string,
    public style: TStyle,
  ) {
    hookFonts();
  }

  setText(text: string): void {
    if (text !== this.text) {
      this.text = text;
      this.epoch = -1;
    }
  }

  /** Re-measure if needed (font loaded, size/width changed). */
  ensure(): this {
    const s = this.style;
    if (this.epoch === fontEpoch && this.size === s.size && this.family === s.family && this.weight === s.weight && this.maxW === s.maxWidth) return this;
    this.epoch = fontEpoch;
    this.size = s.size;
    this.family = s.family;
    this.weight = s.weight;
    this.maxW = s.maxWidth;
    this.font = fontOf(s);
    this.ls = `${s.letterSpacing}px`;
    this.layout();
    return this;
  }

  private layout(): void {
    const s = this.style;
    const ctx = mctx();
    if (ctx) {
      ctx.font = this.font;
      if (supportsLetterSpacing) (ctx as unknown as { letterSpacing: string }).letterSpacing = this.ls;
    }
    const src = s.uppercase ? this.text.toUpperCase() : this.text;
    const space = measure(ctx, ' ', s);
    const lines: { words: { text: string; w: number }[]; width: number }[] = [];
    for (const para of src.split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      let cur: { words: { text: string; w: number }[]; width: number } = { words: [], width: 0 };
      for (const word of words) {
        const w = measure(ctx, word, s);
        const next = cur.words.length ? cur.width + space + w : w;
        if (cur.words.length && next > s.maxWidth) {
          lines.push(cur);
          cur = { words: [], width: 0 };
        }
        cur.width = cur.words.length ? cur.width + space + w : w;
        cur.words.push({ text: word, w });
      }
      lines.push(cur);
    }
    const lh = s.size * s.lineHeight;
    this.height = lines.length * lh;
    this.width = 0;
    this.lines = [];
    this.words = [];
    const top = -this.height / 2;
    lines.forEach((ln, li) => {
      this.width = Math.max(this.width, ln.width);
      const x0 = s.align === 'left' ? 0 : s.align === 'right' ? -ln.width : -ln.width / 2;
      // Alphabetic baseline sits ~78% down a line box for typical Latin fonts.
      const y = top + li * lh + lh * 0.5 + s.size * 0.34;
      this.lines.push({ text: ln.words.map((w) => w.text).join(' '), width: ln.width, x: x0, y });
      let x = x0;
      for (const w of ln.words) {
        this.words.push({ text: w.text, x, width: w.w, line: li });
        x += w.w + space;
      }
    });
    this.charsReady = false;
  }

  /** Per-character units (measured lazily; only char-based effects need them). */
  charUnits(): Unit[] {
    if (this.charsReady) return this.chars;
    const ctx = mctx();
    if (ctx) {
      ctx.font = this.font;
      if (supportsLetterSpacing) (ctx as unknown as { letterSpacing: string }).letterSpacing = this.ls;
    }
    this.chars = [];
    this.lines.forEach((ln, li) => {
      let prefix = '';
      for (const ch of ln.text) {
        const x = ln.x + (prefix ? measure(ctx, prefix, this.style) + (supportsLetterSpacing ? 0 : this.style.letterSpacing) : 0);
        prefix += ch;
        if (ch !== ' ') this.chars.push({ text: ch, x, width: measure(ctx, ch, this.style), line: li });
      }
    });
    this.charsReady = true;
    return this.chars;
  }
}

// ── reveal effects ─────────────────────────────────────────────────────────

export interface Reveal {
  effect: TextEffect;
  by: 'char' | 'word' | 'line';
  stagger: number;
  duration: number;
}

export type Idle = 'none' | 'float' | 'pulse' | 'wave' | 'shake' | 'glow';

const outCubic: EaseFn = EASES.outCubic;
const outBack: EaseFn = EASES.outBack;
const outElastic: EaseFn = EASES.outElastic;
const outBounce: EaseFn = EASES.outBounce;
const SCRAMBLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+?';

/** Unit list for a reveal: chars, words, or one unit per line. */
function unitsFor(L: TextLayout, by: Reveal['by'], effect: TextEffect): Unit[] {
  if (effect === 'typewriter' || effect === 'scramble') return L.charUnits();
  if (by === 'char') return L.charUnits();
  if (by === 'line') return lineUnits(L);
  return L.words;
}
const lineUnitCache = new WeakMap<TextLayout, { lines: Line[]; units: Unit[] }>();
function lineUnits(L: TextLayout): Unit[] {
  const c = lineUnitCache.get(L);
  if (c && c.lines === L.lines) return c.units;
  const units = L.lines.map((ln, i) => ({ text: ln.text, x: ln.x, width: ln.width, line: i }));
  lineUnitCache.set(L, { lines: L.lines, units });
  return units;
}

/** Scratch transform for one unit (reused; no per-frame allocation). */
const U = { a: 1, dx: 0, dy: 0, sc: 1, rot: 0, blur: 0, hide: false };

function unitEnter(effect: TextEffect, u: number, size: number, i: number, seed: number, t: number): void {
  U.a = 1;
  U.dx = 0;
  U.dy = 0;
  U.sc = 1;
  U.rot = 0;
  U.blur = 0;
  U.hide = u <= 0;
  if (u >= 1) return;
  const e = outCubic(u);
  switch (effect) {
    case 'none':
      U.hide = false;
      return;
    case 'fade':
      U.a = e;
      return;
    case 'slideUp':
    case 'wave':
      U.a = clamp(u * 1.8);
      U.dy = (1 - e) * size * 0.55;
      return;
    case 'slideDown':
      U.a = clamp(u * 1.8);
      U.dy = -(1 - e) * size * 0.55;
      return;
    case 'slideLeft':
      U.a = clamp(u * 1.8);
      U.dx = (1 - e) * size * 0.9;
      return;
    case 'slideRight':
      U.a = clamp(u * 1.8);
      U.dx = -(1 - e) * size * 0.9;
      return;
    case 'pop':
      U.a = clamp(u * 3);
      U.sc = Math.max(0, outBack(u));
      return;
    case 'bounce':
    case 'elastic':
      U.a = clamp(u * 3);
      U.sc = Math.max(0, outElastic(u));
      return;
    case 'scaleIn':
      U.a = e;
      U.sc = 1 + (1 - e) * 0.45;
      return;
    case 'blurIn':
      U.a = e;
      U.sc = 1 + (1 - e) * 0.08;
      U.blur = (1 - e) * size * 0.22;
      return;
    case 'rotateIn':
      U.a = e;
      U.rot = (1 - e) * -0.6;
      U.dy = (1 - e) * size * 0.3;
      return;
    case 'drop':
      U.a = clamp(u * 4);
      U.dy = -(1 - outBounce(u)) * size * 1.2;
      return;
    case 'typewriter':
      U.hide = u <= 0;
      return;
    case 'scramble':
    case 'glitch':
      U.a = clamp(u * 2);
      U.dx = effect === 'glitch' ? noise1(seed + i, t * 30) * size * 0.12 * (1 - u) : 0;
      return;
    case 'flicker':
    case 'neon': {
      const on = hash01(seed + i * 7, Math.floor(t * 24)) < 0.35 + u * 0.65;
      U.a = on ? clamp(u * 2 + 0.3) : 0.08;
      return;
    }
    case 'highlight':
      U.a = clamp((u - 0.35) * 2.5);
      return;
    default:
      U.a = e;
  }
}

function unitIdle(idle: Idle, size: number, i: number, t: number, seed: number): void {
  switch (idle) {
    case 'float':
      U.dy += Math.sin(t * 1.3) * size * 0.05;
      break;
    case 'wave':
      U.dy += Math.sin(t * 3.2 - i * 0.55) * size * 0.06;
      break;
    case 'pulse':
      U.sc *= 1 + 0.035 * Math.sin(t * 3.4);
      break;
    case 'shake':
      U.dx += noise1(seed + i, t * 14) * size * 0.025;
      U.dy += noise1(seed + i + 50, t * 14) * size * 0.025;
      break;
    default:
      break;
  }
}

const hasFilter = (() => {
  const c = mctx();
  return !!c && typeof (c as unknown as { filter?: unknown }).filter === 'string';
})();

export interface DrawTextOpts {
  /** Seconds since the entrance started (negative = not yet). */
  enter: number;
  /** Seconds since the exit started (negative = no exit yet). */
  exit: number;
  reveal: Reveal;
  exitReveal: Reveal;
  idle: Idle;
  /** Clock time for idle motion / flicker. */
  t: number;
  seed: number;
  /** Highlight marker colour. */
  accent: string;
  /** Multiplies everything. */
  alpha: number;
}

/** Draw a laid-out block at the current origin (anchor) with entrance/exit/idle animation. */
export function drawText(ctx: CanvasRenderingContext2D, L: TextLayout, o: DrawTextOpts): void {
  L.ensure();
  const s = L.style;
  if (o.alpha <= 0 || o.enter < 0) return;
  const r = o.reveal;
  const units = unitsFor(L, r.by, r.effect);
  const n = units.length;
  if (!n) return;
  const exitR = o.exitReveal;
  // Whole-reveal timing: stagger is per unit, capped so long texts still finish in ~1.6 s.
  const stagger = n > 1 ? Math.min(r.stagger, (r.effect === 'typewriter' ? 2.4 : 1.1) / (n - 1)) : 0;
  const xStagger = n > 1 ? Math.min(exitR.stagger, 0.5 / (n - 1)) : 0;
  const exitUnits = o.exit >= 0 ? unitsFor(L, exitR.by, exitR.effect) : null;

  ctx.save();
  ctx.font = L.font;
  if (supportsLetterSpacing) (ctx as unknown as { letterSpacing: string }).letterSpacing = L.ls;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = s.color;
  const baseAlpha = ctx.globalAlpha * o.alpha * s.alpha;
  if (s.shadow) {
    ctx.shadowColor = s.shadow.color;
    ctx.shadowBlur = s.shadow.blur;
    ctx.shadowOffsetX = s.shadow.x;
    ctx.shadowOffsetY = s.shadow.y;
  }
  let glowBlur = 0;
  if (s.glow || o.idle === 'glow' || r.effect === 'neon') {
    const g = s.glow;
    ctx.shadowColor = g ? g.color : s.color;
    glowBlur = g ? g.blur : s.size * 0.35;
    if (o.idle === 'glow') glowBlur *= 0.75 + 0.25 * Math.sin(o.t * 3);
    ctx.shadowBlur = glowBlur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  // Highlight marker behind each line.
  if (r.effect === 'highlight') {
    const total = r.duration + stagger * (n - 1);
    const hp = clamp(o.enter / Math.max(0.2, total * 0.7));
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.globalAlpha = baseAlpha * 0.9 * (o.exit >= 0 ? 1 - clamp(o.exit / exitR.duration) : 1);
    ctx.fillStyle = o.accent;
    for (const ln of L.lines) {
      const w = ln.width * outCubic(hp);
      ctx.fillRect(ln.x - s.size * 0.12, ln.y - s.size * 0.82, w + s.size * 0.24, s.size * 1.02);
    }
    ctx.restore();
  }

  const typewriter = r.effect === 'typewriter';
  for (let i = 0; i < n; i++) {
    const unit = units[i];
    const u = clamp((o.enter - i * stagger) / Math.max(0.01, typewriter ? 0.01 : r.duration));
    unitEnter(r.effect, u, s.size, i, o.seed, o.t);
    if (U.hide) continue;
    let a = U.a;
    if (exitUnits) {
      // Exit runs per word in the same order, quicker; a reverse of the entrance motion.
      const xu = clamp((o.exit - (exitUnits === units ? i : 0) * xStagger) / Math.max(0.01, exitR.duration));
      if (xu > 0) {
        const e = EASES.inCubic(xu);
        a *= 1 - e;
        switch (exitR.effect) {
          case 'slideUp':
            U.dy -= e * s.size * 0.4;
            break;
          case 'slideDown':
          case 'drop':
            U.dy += e * s.size * 0.4;
            break;
          case 'slideLeft':
            U.dx -= e * s.size * 0.8;
            break;
          case 'slideRight':
            U.dx += e * s.size * 0.8;
            break;
          case 'pop':
          case 'scaleIn':
          case 'bounce':
          case 'elastic':
            U.sc *= 1 - e * 0.4;
            break;
          case 'blurIn':
            U.blur += e * s.size * 0.2;
            break;
          default:
            break;
        }
      }
    }
    if (a <= 0.003) continue;
    if (u >= 1) unitIdle(o.idle, s.size, i, o.t, o.seed);
    const ln = L.lines[unit.line];
    const cx = unit.x + unit.width / 2 + U.dx;
    const cy = ln.y - s.size * 0.32 + U.dy;
    ctx.globalAlpha = baseAlpha * a;
    const transformed = U.sc !== 1 || U.rot !== 0;
    if (transformed) {
      ctx.save();
      ctx.translate(cx, cy);
      if (U.rot) ctx.rotate(U.rot);
      ctx.scale(U.sc, U.sc);
      ctx.translate(-cx, -cy);
    }
    if (U.blur > 0.4 && hasFilter) (ctx as unknown as { filter: string }).filter = `blur(${U.blur.toFixed(1)}px)`;
    let txt = unit.text;
    if (r.effect === 'scramble' && u < 1) txt = SCRAMBLE[Math.floor(hash01(o.seed + i * 13, Math.floor(o.t * 18)) * SCRAMBLE.length)];
    const x = unit.x + U.dx;
    const y = ln.y + U.dy;
    if (s.stroke && s.stroke.width > 0) {
      ctx.lineWidth = s.stroke.width;
      ctx.strokeStyle = s.stroke.color;
      ctx.lineJoin = 'round';
      ctx.strokeText(txt, x, y);
    }
    ctx.fillText(txt, x, y);
    if (U.blur > 0.4 && hasFilter) (ctx as unknown as { filter: string }).filter = 'none';
    if (transformed) ctx.restore();
  }

  // Typewriter caret.
  if (typewriter && o.exit < 0) {
    const shown = Math.min(n, Math.floor(o.enter / Math.max(0.001, stagger || 0.04)) + 1);
    const done = shown >= n;
    const blinkOn = Math.floor(o.t * 2.2) % 2 === 0;
    if (!done || (blinkOn && o.enter < stagger * n + 2.5)) {
      const last = units[Math.max(0, shown - 1)];
      const ln = L.lines[last.line];
      ctx.globalAlpha = baseAlpha;
      ctx.shadowColor = 'transparent';
      ctx.fillRect(last.x + last.width + s.size * 0.06, ln.y - s.size * 0.78, Math.max(2, s.size * 0.06), s.size * 0.95);
    }
  }
  ctx.restore();
}

/** Seconds until every unit has finished entering. */
export function revealLength(L: TextLayout, r: Reveal): number {
  L.ensure();
  const units = unitsFor(L, r.by, r.effect);
  const n = units.length;
  if (n <= 1) return r.duration;
  const stagger = Math.min(r.stagger, (r.effect === 'typewriter' ? 2.4 : 1.1) / (n - 1));
  return stagger * (n - 1) + (r.effect === 'typewriter' ? 0.05 : r.duration);
}
