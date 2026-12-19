/**
 * Bundled display font for text3d (Inter Display Bold, OFL — works offline). Parsed lazily on
 * first use; accented letters are expanded from base glyph + shared mark outlines.
 */
import { Font } from 'three/addons/loaders/FontLoader.js';
import { DISPLAY_FONT_JSON } from './fonts/display-font';

interface Glyph {
  ha: number;
  o: string;
  x_min?: number;
  x_max?: number;
}

interface FontData {
  glyphs: Record<string, Glyph>;
  marks: string[];
  composites: Record<string, [string, number, number, number, number]>;
  [key: string]: unknown;
}

let font: Font | null = null;
let glyphs: Record<string, Glyph> = {};

const ARITY: Record<string, number> = { m: 1, l: 1, q: 2, b: 3 };

function translate(outline: string, dx: number, dy: number): string {
  const t = outline.split(' ');
  const out: string[] = [];
  for (let i = 0; i < t.length; ) {
    const op = t[i++];
    out.push(op);
    const n = ARITY[op] ?? 0;
    for (let k = 0; k < n; k++) {
      out.push(String(Number(t[i++]) + dx), String(Number(t[i++]) + dy));
    }
  }
  return out.join(' ');
}

export function displayFont(): Font {
  if (font) return font;
  const data = JSON.parse(DISPLAY_FONT_JSON) as FontData;
  for (const [ch, [base, mark, dx, dy, ha]] of Object.entries(data.composites)) {
    const b = data.glyphs[base];
    const m = data.marks[mark];
    if (!b || m === undefined) continue;
    data.glyphs[ch] = { ha, o: `${b.o} ${translate(m, dx, dy)}`.trim() };
  }
  glyphs = data.glyphs;
  font = new Font(data as unknown as ConstructorParameters<typeof Font>[0]);
  return font;
}

const REPLACE: Record<string, string> = { '\t': ' ', '\u00a0': ' ', 'ı': 'i', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'œ': 'oe', 'Œ': 'OE' };

/**
 * Map text onto the bundled glyph set: unknown letters lose their accents (ā → a), else
 * become "?". Returns the clean text and the characters that were replaced.
 */
export function sanitizeText(text: string): { text: string; replaced: string[] } {
  displayFont();
  const replaced: string[] = [];
  let out = '';
  for (const ch of Array.from(text)) {
    if (ch === '\n' || glyphs[ch]) {
      out += ch;
      continue;
    }
    const mapped = REPLACE[ch] ?? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (mapped && Array.from(mapped).every((c) => glyphs[c])) out += mapped;
    else {
      out += '?';
      replaced.push(ch);
    }
  }
  return { text: out, replaced };
}
