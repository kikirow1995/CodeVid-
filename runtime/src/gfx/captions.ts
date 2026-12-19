import type { CaptionStyle, CaptionsApi } from '../api';
import { ORDER } from '../kernel';
import type { Gfx } from './context';
import { bodyFamily } from './draw/api';
import { pathRoundRect } from './draw/geometry';
import { NATIVE_LETTER_SPACING, SHADOW_OFF } from './draw/text-draw';
import { lineLeft, weightString, type LayoutParams, type TextEngine, type TextLayout } from './draw/text-layout';
import type { Fonts } from './fonts';
import { clamp01, num } from './util/num';

/** Fade in/out length, and the gap under which consecutive cues swap without fading. */
const FADE = 0.15;
const ABUT = 0.2;
const MAX_LINES = 2;

export interface CaptionPage {
  text: string;
  start: number;
  end: number;
  layout: TextLayout;
  /** Cumulative word weights (length + 1), normalized — karaoke timing. */
  wordEnds: number[];
  /** Word segments per line (built on first karaoke draw). */
  segs?: { line: number; x: number; text: string; word: number }[];
}

/** Split laid-out lines into per-word segments (with their trailing spaces). */
function segments(l: TextLayout, engine: TextEngine): { line: number; x: number; text: string; word: number }[] {
  const g = engine.glyphs(l);
  const out: { line: number; x: number; text: string; word: number }[] = [];
  for (let i = 0; i < l.lines.length; i++) {
    let j = g.lineStart[i];
    const b = g.lineEnd[i];
    while (j < b) {
      const w = g.word[j];
      let k = j + 1;
      while (k < b && g.word[k] === w) k++;
      let text = '';
      for (let q = j; q < k; q++) text += g.chars[q];
      out.push({ line: i, x: g.x[j], text, word: w });
      j = k;
    }
  }
  return out;
}

interface Cue {
  text: string;
  start: number;
  end: number;
  key: string;
  pages: CaptionPage[];
}

/** Split a duration over pages proportionally to their character counts. */
export function splitTimes(start: number, end: number, weights: number[]): [number, number][] {
  const total = weights.reduce((a, b) => a + Math.max(1, b), 0) || 1;
  const out: [number, number][] = [];
  let t = start;
  for (let i = 0; i < weights.length; i++) {
    const d = ((end - start) * Math.max(1, weights[i])) / total;
    const e = i === weights.length - 1 ? end : t + d;
    out.push([t, e]);
    t = e;
  }
  return out;
}

/** Cumulative word weights (length + 1) of a text, normalized to end at 1. */
export function wordSchedule(text: string): number[] {
  const words = text.split(/\s+/).filter(Boolean);
  const ends: number[] = [];
  let acc = 0;
  for (const w of words) {
    acc += w.length + 1;
    ends.push(acc);
  }
  return ends.map((v) => v / (acc || 1));
}

/**
 * CV.captions (also k.services.captions): timed cues drawn in the overlay phase (above the FX
 * chain) at ORDER.captions in a rounded
 * translucent box, max two lines per page (longer cues are paginated with time split by
 * length), quick fades that are skipped between back-to-back cues, optional karaoke word
 * highlighting.
 */
export class Captions implements CaptionsApi {
  enabled = true;
  private cues: Cue[] = [];
  private st: CaptionStyle = {};
  private readonly params: LayoutParams = {
    family: '', size: 54, weight: '700', italic: false, lineHeight: 1.25, spacing: 0, uppercase: false, maxWidth: 0,
  };
  private sorted = true;

  constructor(
    private readonly gfx: Gfx,
    private readonly engine: TextEngine,
    private readonly fonts: Fonts,
  ) {}

  install(): void {
    // Overlay phase: on the finished (post-processed) display, above CV.fx transitions, flashes
    // and fades (order 0) — burned-in captions stay crisp and readable under any look (pixelate,
    // CRT, letterbox…), and exports include them.
    this.gfx.k.on('overlay', (ctx, t) => this.draw(ctx, t), ORDER.captions);
  }

  add(text: string, start: number, end: number): void {
    const s = num(start, NaN);
    const e = num(end, NaN);
    if (text == null || !Number.isFinite(s) || !Number.isFinite(e)) {
      this.gfx.warn('captions:add', 'CV.captions.add(text, start, end) needs text and numeric start/end seconds — cue ignored');
      return;
    }
    if (e <= s) {
      this.gfx.warn('captions:order', `caption "${String(text).slice(0, 30)}" ends before it starts — cue ignored`);
      return;
    }
    const str = String(text).replace(/\s+/g, ' ').trim();
    if (!str) return;
    this.cues.push({ text: str, start: s, end: e, key: '', pages: [] });
    this.sorted = false;
  }

  fromLines(lines: { text: string; start: number; end: number }[]): void {
    if (!Array.isArray(lines)) {
      this.gfx.warn('captions:lines', 'CV.captions.fromLines expects an array of { text, start, end }');
      return;
    }
    for (const l of lines) {
      if (l && typeof l === 'object') this.add(l.text, l.start, l.end);
    }
  }

  style(style: CaptionStyle): void {
    if (!style || typeof style !== 'object') {
      this.gfx.warn('captions:style', 'CV.captions.style(style) expects an object');
      return;
    }
    this.st = { ...this.st, ...style };
  }

  clear(): void {
    this.cues = [];
  }

  /** Text of the caption page visible now (also when drawing is disabled). */
  get current(): string | undefined {
    const hit = this.find(this.gfx.time);
    return hit ? hit.page.text : undefined;
  }

  // ───────────────────────────── layout ─────────────────────────────

  private metrics(): { W: number; H: number; size: number; maxWidth: number } {
    const st = this.gfx.k.currentStage;
    const W = st ? st.width : 1920;
    const H = st ? st.height : 1080;
    const size = Math.max(8, num(this.st.size, Math.round(Math.min(W, H) * 0.05)));
    const maxWidth = Math.max(size * 4, num(this.st.maxWidth, Math.min(W * 0.8, size * 21)));
    return { W, H, size, maxWidth };
  }

  private syncParams(size: number, maxWidth: number): string {
    const s = this.st;
    const p = this.params;
    p.family = typeof s.font === 'string' && s.font.trim() ? s.font : bodyFamily(this.gfx);
    p.size = size;
    p.weight = weightString(s.weight, '700');
    p.italic = !!s.italic;
    p.lineHeight = num(s.lineHeight, 1.25);
    p.spacing = num(s.letterSpacing, 0);
    p.uppercase = !!s.uppercase;
    p.maxWidth = maxWidth;
    return `${p.family}|${p.size}|${p.weight}|${p.italic}|${p.lineHeight}|${p.spacing}|${p.uppercase}|${p.maxWidth}|${this.gfx.fontEpoch}`;
  }

  private paginate(c: Cue, key: string): void {
    if (c.key === key) return;
    c.key = key;
    this.fonts.ensure(this.params.family, this.params.weight);
    const full = this.engine.layout(c.text, this.params);
    const texts: string[] = [];
    for (let i = 0; i < full.lines.length; i += MAX_LINES) {
      texts.push(full.lines.slice(i, i + MAX_LINES).join(' ').trim());
    }
    const spans = splitTimes(
      c.start,
      c.end,
      texts.map((t) => t.length),
    );
    c.pages = texts.map((text, i) => ({
      text,
      start: spans[i][0],
      end: spans[i][1],
      layout: this.engine.layout(text, this.params),
      wordEnds: wordSchedule(text),
    }));
  }

  private find(t: number): { cue: Cue; index: number; page: CaptionPage } | null {
    if (!this.sorted) {
      this.cues.sort((a, b) => a.start - b.start);
      this.sorted = true;
    }
    // latest-started active cue wins
    let idx = -1;
    for (let i = 0; i < this.cues.length; i++) {
      const c = this.cues[i];
      if (c.start > t) break;
      if (t < c.end) idx = i;
    }
    if (idx < 0) return null;
    const cue = this.cues[idx];
    const m = this.metrics();
    this.paginate(cue, this.syncParams(m.size, m.maxWidth));
    for (const page of cue.pages) {
      if (t >= page.start && t < page.end) return { cue, index: idx, page };
    }
    return cue.pages.length ? { cue, index: idx, page: cue.pages[cue.pages.length - 1] } : null;
  }

  // ───────────────────────────── drawing ─────────────────────────────

  private draw(ctx: CanvasRenderingContext2D, t: number): void {
    if (!this.enabled || !this.cues.length) return;
    const hit = this.find(t);
    if (!hit) return;
    const { cue, index, page } = hit;
    const l = page.layout;
    if (!l.lines.length) return;
    // fades (skipped between back-to-back cues)
    const prev = index > 0 ? this.cues[index - 1] : null;
    const next = index + 1 < this.cues.length ? this.cues[index + 1] : null;
    let alpha = 1;
    if (!prev || cue.start - prev.end >= ABUT) alpha = Math.min(alpha, clamp01((t - cue.start) / FADE));
    if (!next || next.start - cue.end >= ABUT) alpha = Math.min(alpha, clamp01((cue.end - t) / FADE));
    if (!(alpha > 0)) return;

    const s = this.st;
    const { W, H, size } = this.metrics();
    const portrait = H > W;
    const pos = s.position === 'top' || s.position === 'center' ? s.position : 'bottom';
    const margin = num(s.margin, pos === 'center' ? 0 : portrait ? H * 0.2 : H * 0.08);
    const box = s.box !== false;
    const padX = size * 0.5;
    const padY = size * 0.24;
    const textH = l.lines.length * l.advance;
    let top: number;
    if (pos === 'top') top = margin + (box ? padY : 0);
    else if (pos === 'center') top = H / 2 - textH / 2;
    else top = H - margin - textH - (box ? padY : 0);
    const align: CanvasTextAlign = s.align === 'left' || s.align === 'right' ? s.align : 'center';
    const anchorX = align === 'left' ? W * 0.1 : align === 'right' ? W * 0.9 : W / 2;
    this.top = top;
    this.lay = l;

    ctx.save();
    try {
      ctx.globalAlpha *= alpha * clamp01(num(s.alpha, 1));
      if (box) {
        ctx.fillStyle = typeof s.boxColor === 'string' ? s.boxColor : 'rgba(0,0,0,0.55)';
        const x = lineLeft(l.width, anchorX, align) - padX;
        ctx.beginPath();
        pathRoundRect(ctx, x, top - padY, l.width + padX * 2, textH + padY * 2, size * 0.35);
        ctx.fill();
      }
      ctx.font = l.font;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      if (NATIVE_LETTER_SPACING) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${l.spacing}px`;
      const color = s.color ?? '#ffffff';
      const m = ctx.getTransform();
      const sc = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
      const n = l.lines.length;
      const glow = s.glow && typeof s.glow === 'object' ? s.glow : null;
      if (glow) {
        ctx.save();
        ctx.fillStyle = '#fff';
        ctx.shadowColor = String(glow.color ?? '#fff');
        ctx.shadowBlur = num(glow.blur, 16) * sc;
        ctx.shadowOffsetX = m.a * SHADOW_OFF;
        ctx.shadowOffsetY = m.b * SHADOW_OFF;
        for (let i = 0; i < n; i++) ctx.fillText(l.lines[i], lineLeft(l.widths[i], anchorX, align) - SHADOW_OFF, this.baseline(i));
        ctx.restore();
      }
      // without a box: dark outline + soft shadow (legible over any footage) unless styled
      const userStroke = s.stroke && typeof s.stroke === 'object' ? s.stroke : null;
      const userShadow = s.shadow && typeof s.shadow === 'object' ? s.shadow : null;
      const strokeW = userStroke ? num(userStroke.width, 2) : box ? 0 : size * 0.07;
      const hasShadow = !!userShadow || !box;
      if (strokeW > 0 || hasShadow) {
        ctx.save();
        if (hasShadow) {
          ctx.shadowColor = userShadow ? String(userShadow.color ?? 'rgba(0,0,0,0.5)') : 'rgba(0,0,0,0.6)';
          ctx.shadowBlur = (userShadow ? num(userShadow.blur, 8) : size * 0.25) * sc;
          ctx.shadowOffsetX = (userShadow ? num(userShadow.x, 0) : 0) * sc;
          ctx.shadowOffsetY = (userShadow ? num(userShadow.y, 2) : size * 0.05) * sc;
        }
        if (strokeW > 0) {
          ctx.strokeStyle = userStroke ? String(userStroke.color ?? '#000') : 'rgba(0,0,0,0.9)';
          ctx.lineWidth = strokeW * 2;
          ctx.lineJoin = 'round';
          ctx.miterLimit = 2;
          for (let i = 0; i < n; i++) ctx.strokeText(l.lines[i], lineLeft(l.widths[i], anchorX, align), this.baseline(i));
        } else {
          ctx.fillStyle = color as string;
          for (let i = 0; i < n; i++) ctx.fillText(l.lines[i], lineLeft(l.widths[i], anchorX, align), this.baseline(i));
        }
        ctx.restore();
      }
      ctx.fillStyle = color as string;
      if (s.karaoke) this.drawKaraoke(ctx, page, t, anchorX, align);
      else for (let i = 0; i < n; i++) ctx.fillText(l.lines[i], lineLeft(l.widths[i], anchorX, align), this.baseline(i));
    } catch (e) {
      this.gfx.report('captions:draw', e);
    } finally {
      ctx.restore();
    }
  }

  private top = 0;
  private lay: TextLayout | null = null;

  private baseline(i: number): number {
    const l = this.lay as TextLayout;
    return this.top + i * l.advance + (l.advance - (l.ascent + l.descent)) / 2 + l.ascent;
  }

  /** Current word in the highlight color, the rest in the base color (timing ∝ word length). */
  private drawKaraoke(ctx: CanvasRenderingContext2D, page: CaptionPage, t: number, anchorX: number, align: CanvasTextAlign): void {
    const l = page.layout;
    if (!page.segs) page.segs = segments(l, this.engine);
    const u = clamp01((t - page.start) / Math.max(0.001, page.end - page.start));
    let cur = page.wordEnds.length - 1;
    for (let i = 0; i < page.wordEnds.length; i++) {
      if (u < page.wordEnds[i]) {
        cur = i;
        break;
      }
    }
    const base = ctx.fillStyle;
    const hiRaw = this.st.highlightColor ?? this.gfx.style()?.accent ?? '#FFD23F';
    const hi = typeof hiRaw === 'string' ? hiRaw : '#FFD23F';
    for (const seg of page.segs) {
      ctx.fillStyle = seg.word === cur ? hi : base;
      ctx.fillText(seg.text, lineLeft(l.widths[seg.line], anchorX, align) + seg.x, this.baseline(seg.line));
    }
    ctx.fillStyle = base;
  }
}
