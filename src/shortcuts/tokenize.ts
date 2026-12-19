/**
 * Tokenizer for shortcut retrieval: splits identifiers (camelCase, PascalCase, snake_case,
 * kebab-case, dotted paths), lowercases, strips punctuation and diacritics, drops stopwords
 * and applies a light English stemmer. Queries and documents go through the same function,
 * so the stemmer only has to be consistent, not linguistically perfect.
 */

const STOPWORDS = new Set(
  (
    'a an the and or but if then else of to in on at by for with from into onto over under as is are was were be been ' +
    'being it its this that these those there here what which who whom whose when where why how all any both each few ' +
    'more most other some such no nor not only own same so than too very can will just should would could may might must ' +
    'do does did doing done have has had having i me my we our you your he him his she her they them their about against ' +
    'between through during before after above below up down out off again further once also use used uses using want ' +
    'wants need needs make makes made like get gets got eg etc via per one two lets let please something thing things ' +
    // code noise that carries no meaning for retrieval
    'const var function return new true false null undefined typeof void this'
  ).split(' '),
);

/** Pieces of one alphanumeric run: "productTurntable3D" → product, Turntable, 3D. */
const PIECE = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+(?:[a-zA-Z](?![a-zA-Z]))?/g;
const RUN = /[\p{L}\p{N}]+/gu;
const VOWEL_CONSONANT = /[aeiouy][^aeiouy]/;

export interface TokenizeOptions {
  /** Also emit joined identifiers ("lowerThird" → "lowerthird") so exact names match strongly. Default true. */
  compounds?: boolean;
}

/** Raw lowercase words (identifier parts plus, optionally, the joined compound), before stemming. */
export function splitWords(text: string, opts: TokenizeOptions = {}): string[] {
  if (!text) return [];
  const compounds = opts.compounds !== false;
  const plain = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const out: string[] = [];
  for (const run of plain.match(RUN) || []) {
    const pieces = run.match(PIECE);
    if (!pieces || pieces.length <= 1) {
      out.push(run.toLowerCase());
      continue;
    }
    for (const p of pieces) out.push(p.toLowerCase());
    if (compounds) out.push(run.toLowerCase());
  }
  // Snake/kebab compounds: "lower_third" / "lower-third" → also "lowerthird".
  const joined = compounds ? plain.match(/[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)+/g) : null;
  if (joined) for (const j of joined) out.push(j.replace(/[_-]/g, '').toLowerCase());
  return out;
}

/** Light suffix stemmer (plural, -ing/-ed, -ly, -ation, trailing e). */
export function stem(word: string): string {
  let s = word;
  if (s.length <= 3 || /^\d/.test(s)) return s;
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y';
  else if (/(?:x|ch|sh|ss)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  for (const suffix of ['ingly', 'edly', 'ing', 'ed']) {
    if (!s.endsWith(suffix)) continue;
    const base = s.slice(0, -suffix.length);
    if (base.length >= 3 && VOWEL_CONSONANT.test(base)) {
      s = base;
      if (/([b-df-hj-np-tv-xz])\1$/.test(s)) s = s.slice(0, -1);
    }
    break;
  }
  if (s.endsWith('ly') && s.length > 5) s = s.slice(0, -2);
  if (s.endsWith('ation') && s.length > 6) s = s.slice(0, -5) + 'ate';
  if (s.endsWith('e') && s.length > 4) s = s.slice(0, -1);
  return s;
}

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word);
}

/** Stemmed tokens (duplicates kept: term frequency matters for BM25). */
export function tokenize(text: string, opts?: TokenizeOptions): string[] {
  const out: string[] = [];
  for (const w of splitWords(text, opts)) {
    if (w.length < 2 && !/\d/.test(w)) continue;
    if (STOPWORDS.has(w)) continue;
    out.push(stem(w));
  }
  return out;
}

export function tokenSet(text: string, opts?: TokenizeOptions): Set<string> {
  return new Set(tokenize(text, opts));
}

/** |A∩B| / |A∪B| (0 when both are empty). */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) if (large.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** |A∩B| / min(|A|,|B|): how much the smaller set is contained in the larger one. */
export function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) if (large.has(t)) inter++;
  return inter / small.size;
}
