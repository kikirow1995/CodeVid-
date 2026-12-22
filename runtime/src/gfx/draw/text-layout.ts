import type { TextStyle } from '../../api';
import type { Gfx } from '../context';
import { Lru } from '../util/lru';
import { num } from '../util/num';
import { isJoined, isRtl, visualLefts } from './text-direction';

/**
 * Text layout: CSS font strings, wrapping (words, long-word breaking, CJK), letter spacing,
 * font metrics and per-glyph positions (kerning-aware, from prefix measurements; whole words
 * where letters join or run from right to left). Everything is cached and re-measured when web
 * fonts finish loading (Gfx.fontEpoch).
 */

export interface TextLayout {
  readonly font: string;
  readonly size: number;
  readonly lines: readonly string[];
  /** Per-line width in design units (letter spacing included, no trailing spacing). */
  readonly widths: readonly number[];
  readonly width: number;
  readonly height: number;
  /** Distance between baselines. */
  readonly advance: number;
  readonly ascent: number;
  readonly descent: number;
  /** Cap height (for visually centering pivots). */
  readonly cap: number;
  /** Letter spacing (0 where letters join). */
  readonly spacing: number;
  /** What to draw its lines with (ctx.direction). */
  readonly direction: 'ltr' | 'rtl';
  /** Per-glyph data, computed on first request. */
  glyphs?: GlyphLayout;
}

export interface GlyphLayout {
  readonly count: number;
  readonly chars: string[];
  readonly line: Int32Array;
  /** Global word index (spaces belong to the preceding word). */
  readonly word: Int32Array;
  /** Left edge from the line start. */
  readonly x: Float64Array;
  /** Advance width. */
  readonly w: Float64Array;
  readonly space: Uint8Array;
  readonly lineStart: Int32Array;
  readonly lineEnd: Int32Array;
  readonly words: number;
}

export interface LayoutParams {
  family: string;
  size: number;
  weight: string;
  italic: boolean;
  lineHeight: number;
  spacing: number;
  uppercase: boolean;
  maxWidth: number;
}

const GENERIC = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif',
  'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont',
  'inherit', 'initial', 'unset',
]);

const CJK = /[\u2e80-\u2fdf\u3040-\u30ff\u3100-\u312f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

type Segmenter = { segment(s: string): Iterable<{ segment: string }> };
let segmenter: Segmenter | null | undefined;

/** Split into user-perceived characters (emoji/ZWJ sequences stay whole where supported). */
export function graphemes(s: string): string[] {
  if (segmenter === undefined) {
    try {
      const S = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter }).Segmenter;
      segmenter = S ? new S(undefined, { granularity: 'grapheme' }) : null;
    } catch {
      segmenter = null;
    }
  }
  if (!segmenter) return Array.from(s);
  const out: string[] = [];
  for (const g of segmenter.segment(s)) out.push(g.segment);
  return out;
}

/** Quote family names for the CSS font shorthand; generic keywords stay bare. */
export function normalizeFamily(family: string): string {
  return family
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => {
      if (f.startsWith('"') || f.startsWith("'")) return f;
      return GENERIC.has(f.toLowerCase()) ? f : `"${f.replace(/"/g, '')}"`;
    })
    .join(', ');
}

/** First family of a stack, unquoted ('"Bebas Neue", sans-serif' → 'Bebas Neue'). */
export function primaryFamily(family: string): string {
  const first = family.split(',')[0] || '';
  return first.trim().replace(/^["']|["']$/g, '');
}

export function isGenericFamily(name: string): boolean {
  return GENERIC.has(name.trim().toLowerCase());
}

export function weightString(w: unknown, def: string): string {
  if (typeof w === 'number' && Number.isFinite(w)) return String(Math.round(Math.max(1, Math.min(1000, w))));
  if (typeof w === 'string' && w.trim()) {
    const s = w.trim().toLowerCase();
    if (s === 'bold') return '700';
    if (s === 'normal' || s === 'regular') return '400';
    if (s === 'black' || s === 'heavy') return '900';
    if (s === 'light') return '300';
    if (/^\d{3}$/.test(s)) return s;
    if (s === 'bolder' || s === 'lighter') return s;
  }
  return def;
}

interface Metrics {
  ascent: number;
  descent: number;
  cap: number;
}

export class TextEngine {
  private readonly layouts = new Lru<string, TextLayout>(384);
  private readonly widthCache = new Lru<string, number>(4096);
  private readonly metricCache = new Map<string, Metrics>();
  private readonly familyCache = new Map<string, string>();
  private epoch = -1;

  constructor(private readonly gfx: Gfx) {}

  private sync(): void {
    if (this.epoch === this.gfx.fontEpoch) return;
    this.epoch = this.gfx.fontEpoch;
    this.layouts.clear();
    this.widthCache.clear();
    this.metricCache.clear();
  }

  family(f: string): string {
    let out = this.familyCache.get(f);
    if (out === undefined) {
      out = normalizeFamily(f) || 'sans-serif';
      if (this.familyCache.size > 256) this.familyCache.clear();
      this.familyCache.set(f, out);
    }
    return out;
  }

  fontCss(p: Pick<LayoutParams, 'family' | 'size' | 'weight' | 'italic'>): string {
    return `${p.italic ? 'italic ' : ''}${p.weight} ${Math.max(0.5, p.size)}px ${this.family(p.family)}`;
  }

  /** Natural advance width of `s` in `font` (no letter spacing). */
  width(font: string, s: string): number {
    this.sync();
    if (!s) return 0;
    const key = font + '\u0001' + s;
    const hit = this.widthCache.get(key);
    if (hit !== undefined) return hit;
    const ctx = this.gfx.measureCtx();
    let w: number;
    if (ctx) {
      ctx.font = font;
      w = ctx.measureText(s).width;
    } else {
      const m = /(\d+(?:\.\d+)?)px/.exec(font);
      w = s.length * (m ? parseFloat(m[1]) : 16) * 0.55;
    }
    this.widthCache.set(key, w);
    return w;
  }

  metrics(font: string, size: number): Metrics {
    this.sync();
    let m = this.metricCache.get(font);
    if (m) return m;
    m = { ascent: size * 0.9, descent: size * 0.25, cap: size * 0.7 };
    const ctx = this.gfx.measureCtx();
    if (ctx) {
      ctx.font = font;
      const a = ctx.measureText('Hgjpqy');
      const fa = (a as TextMetrics).fontBoundingBoxAscent;
      const fd = (a as TextMetrics).fontBoundingBoxDescent;
      if (typeof fa === 'number' && fa > 0 && typeof fd === 'number' && fd >= 0) {
        m.ascent = fa;
        m.descent = fd;
      } else if (a.actualBoundingBoxAscent > 0) {
        m.ascent = a.actualBoundingBoxAscent * 1.08;
        m.descent = a.actualBoundingBoxDescent * 1.08;
      }
      const h = ctx.measureText('H').actualBoundingBoxAscent;
      if (h > 0) m.cap = h;
    }
    if (this.metricCache.size > 128) this.metricCache.clear();
    this.metricCache.set(font, m);
    return m;
  }

  /** Width of a string with letter spacing applied between graphemes. */
  spacedWidth(font: string, s: string, spacing: number): number {
    const w = this.width(font, s);
    if (!spacing || !s) return w;
    return w + spacing * Math.max(0, graphemes(s).length - 1);
  }

  params(style: TextStyle | undefined, defaults: { family: string; size: number; weight: string }): LayoutParams {
    const s = style || {};
    return {
      family: typeof s.font === 'string' && s.font.trim() ? s.font : defaults.family,
      size: Math.max(1, num(s.size, defaults.size)),
      weight: weightString(s.weight, defaults.weight),
      italic: !!s.italic,
      lineHeight: num(s.lineHeight, 1.2),
      spacing: num(s.letterSpacing, 0),
      uppercase: !!s.uppercase,
      maxWidth: Math.max(0, num(s.maxWidth, 0)),
    };
  }

  layout(str: unknown, p: LayoutParams): TextLayout {
    this.sync();
    let text = str == null ? '' : String(str);
    if (p.uppercase) text = text.toUpperCase();
    const font = this.fontCss(p);
    const key = `${font}\u0001${p.lineHeight}\u0001${p.spacing}\u0001${p.maxWidth}\u0001${text}`;
    const hit = this.layouts.get(key);
    if (hit) return hit;
    const spacing = isJoined(text) ? 0 : p.spacing;
    const lines: string[] = [];
    for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
      if (p.maxWidth > 0) this.wrapInto(lines, para, font, p.maxWidth, spacing);
      else lines.push(para);
    }
    const widths = lines.map((l) => this.spacedWidth(font, l, spacing));
    const m = this.metrics(font, p.size);
    const advance = p.size * p.lineHeight;
    const out: TextLayout = {
      font,
      size: p.size,
      lines: Object.freeze(lines),
      widths: Object.freeze(widths),
      width: widths.reduce((a, b) => Math.max(a, b), 0),
      height: lines.length * advance,
      advance,
      ascent: m.ascent,
      descent: m.descent,
      cap: m.cap,
      spacing,
      direction: isRtl(text) ? 'rtl' : 'ltr',
    };
    return this.layouts.set(key, out);
  }

  private wrapInto(out: string[], para: string, font: string, maxW: number, spacing: number): void {
    // tokens: words separated by spaces; CJK characters are individually breakable
    const tokens: { t: string; sp: boolean }[] = [];
    let pendingSpace = false;
    for (const word of para.split(/( +)/)) {
      if (!word) continue;
      if (/^ +$/.test(word)) {
        pendingSpace = true;
        continue;
      }
      if (CJK.test(word)) {
        let buf = '';
        for (const g of graphemes(word)) {
          if (CJK.test(g)) {
            if (buf) {
              tokens.push({ t: buf, sp: pendingSpace });
              pendingSpace = false;
              buf = '';
            }
            tokens.push({ t: g, sp: pendingSpace });
            pendingSpace = false;
          } else buf += g;
        }
        if (buf) {
          tokens.push({ t: buf, sp: pendingSpace });
          pendingSpace = false;
        }
      } else {
        tokens.push({ t: word, sp: pendingSpace });
        pendingSpace = false;
      }
    }
    if (!tokens.length) {
      out.push('');
      return;
    }
    const spaceW = this.width(font, ' ') + spacing;
    let line = '';
    let lineW = 0;
    const flush = () => {
      out.push(line);
      line = '';
      lineW = 0;
    };
    for (const tok of tokens) {
      const g = spacing ? graphemes(tok.t).length : 0;
      const w = this.width(font, tok.t) + spacing * g;
      const gap = line && tok.sp ? spaceW : 0;
      if (line && lineW + gap + w - spacing <= maxW) {
        line += (tok.sp ? ' ' : '') + tok.t;
        lineW += gap + w;
        continue;
      }
      if (line) flush();
      if (w - spacing <= maxW) {
        line = tok.t;
        lineW = w;
        continue;
      }
      // a single token wider than the line: break it by graphemes
      for (const ch of graphemes(tok.t)) {
        const cw = this.width(font, ch) + spacing;
        if (line && lineW + cw - spacing > maxW) flush();
        line += ch;
        lineW += cw;
      }
    }
    if (line || !out.length) flush();
  }

  /** Per-glyph positions for a layout (cached on it). In lines with joined letters a glyph is a whole word. */
  glyphs(layout: TextLayout): GlyphLayout {
    if (layout.glyphs) return layout.glyphs;
    const chars: string[] = [];
    const lineIdx: number[] = [];
    const wordIdx: number[] = [];
    const xs: number[] = [];
    const ws: number[] = [];
    const sp: number[] = [];
    const lineStart: number[] = [];
    const lineEnd: number[] = [];
    let word = 0;
    let inWord = false;
    const ctx = this.gfx.measureCtx();
    if (ctx) ctx.font = layout.font;
    for (let li = 0; li < layout.lines.length; li++) {
      const line = layout.lines[li];
      const joined = isJoined(line);
      const gs = joined ? (line.match(/\s+|\S+/g) ?? []) : graphemes(line);
      const widths = joined ? gs.map((s) => this.width(layout.font, s)) : [];
      const lefts = visualLefts(joined ? gs : [], widths, layout.direction === 'rtl');
      lineStart.push(chars.length);
      let prefix = '';
      let prevW = 0;
      for (let i = 0; i < gs.length; i++) {
        const ch = gs[i];
        const isSpace = /^\s+$/.test(ch);
        if (!isSpace && !inWord) {
          if (chars.length) word++;
          inWord = true;
        } else if (isSpace) inWord = false;
        chars.push(ch);
        lineIdx.push(li);
        wordIdx.push(word);
        sp.push(isSpace ? 1 : 0);
        if (joined) {
          xs.push(lefts[i]);
          ws.push(widths[i]);
          continue;
        }
        prefix += ch;
        // prefix widths keep kerning between neighbours (not cached: one-off per layout)
        const wNow = ctx ? ctx.measureText(prefix).width : this.width(layout.font, prefix);
        xs.push(prevW + layout.spacing * i);
        ws.push(Math.max(0, wNow - prevW));
        prevW = wNow;
      }
      lineEnd.push(chars.length);
      inWord = false;
    }
    const g: GlyphLayout = {
      count: chars.length,
      chars,
      line: Int32Array.from(lineIdx),
      word: Int32Array.from(wordIdx),
      x: Float64Array.from(xs),
      w: Float64Array.from(ws),
      space: Uint8Array.from(sp),
      lineStart: Int32Array.from(lineStart),
      lineEnd: Int32Array.from(lineEnd),
      words: chars.length ? word + 1 : 0,
    };
    layout.glyphs = g;
    return g;
  }
}

/** Top of the text block for a given y and baseline mode. */
export function blockTop(l: TextLayout, y: number, baseline: CanvasTextBaseline | undefined): number {
  switch (baseline) {
    case 'top':
    case 'hanging':
      return y;
    case 'bottom':
    case 'ideographic':
      return y - l.height;
    case 'alphabetic':
      return y - ((l.advance - (l.ascent + l.descent)) / 2 + l.ascent);
    default:
      return y - l.height / 2;
  }
}

/** Baseline y of line i given the block top. */
export function lineBaseline(l: TextLayout, top: number, i: number): number {
  return top + i * l.advance + (l.advance - (l.ascent + l.descent)) / 2 + l.ascent;
}

/** Left x of a line of width w for an alignment anchor x. */
export function lineLeft(w: number, x: number, align: CanvasTextAlign | undefined): number {
  switch (align) {
    case 'center':
      return x - w / 2;
    case 'right':
    case 'end':
      return x - w;
    default:
      return x;
  }
}
