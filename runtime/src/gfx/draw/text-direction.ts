/**
 * Scripts whose words can't be taken apart into letters: Arabic and Hebrew run from right to left,
 * and the letters of Arabic and the Indic scripts join or change next to each other. Browsers get
 * them right when a line or a word is drawn whole; text that is drawn piece by piece uses this.
 */

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const JOINED = /[\u0590-\u109f\u1780-\u18af\ufb1d-\ufdff\ufe70-\ufeff]/;
const LETTER = /\p{L}/u;

/** Has letters that belong together: draw it by the word, without letter spacing. */
export function isJoined(s: string): boolean {
  return JOINED.test(s);
}

/** Reads from right to left: its first letter is from a right-to-left script. */
export function isRtl(s: string): boolean {
  const first = LETTER.exec(s);
  return !!first && RTL.test(first[0]);
}

/**
 * Left edges of a line's parts (words, and the spaces between them) in the order they are shown:
 * within text of the other direction the parts swap places. These are the rules of the Unicode
 * bidirectional algorithm as far as whole words need them.
 */
export function visualLefts(parts: readonly string[], widths: readonly number[], rtl: boolean): number[] {
  const base = rtl ? 1 : 0;
  // Odd levels run right to left, even ones left to right.
  let strong = base;
  const levels = parts.map((p) => {
    if (RTL.test(p)) return (strong = 1);
    if (LETTER.test(p)) {
      strong = 0;
      return base * 2;
    }
    return /\d/.test(p) ? (strong || base ? 2 : 0) : -1;
  });
  // Spaces and signs join what is on both sides of them if that runs one way, else the line.
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] !== -1) continue;
    let end = i;
    while (levels[end] === -1) end++;
    const before = levels[i - 1] ?? base;
    const after = levels[end] ?? base;
    const level = before === after ? before : before && after ? 1 : base;
    levels.fill(level, i, end);
  }
  const order = parts.map((_, i) => i);
  for (let level = 2; level > 0; level--) {
    for (let i = 0; i < order.length; i++) {
      let end = i;
      while (end < order.length && levels[order[end]] >= level) end++;
      if (end - i > 1) order.splice(i, end - i, ...order.slice(i, end).reverse());
      if (end > i) i = end;
    }
  }
  const lefts: number[] = new Array(parts.length);
  let x = 0;
  for (const i of order) {
    lefts[i] = x;
    x += widths[i];
  }
  return lefts;
}
