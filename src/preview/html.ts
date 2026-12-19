/**
 * Minimal HTML tokenizer for generated index.html files.
 *
 * It never builds a DOM: tokens carry source offsets, so markup the preview does not rewrite
 * is copied byte-for-byte. Raw-text elements (<script>, <style>, <textarea>, <title>…) are
 * scanned the way browsers do — their content runs to the matching close tag — so a "<body>"
 * inside a script or a comment is never mistaken for markup.
 */

export interface HtmlAttr {
  /** Lower-cased attribute name. */
  name: string;
  /** Decoded value; null for a bare attribute (`<script defer>`). */
  value: string | null;
}

export interface StartTagToken {
  type: 'start';
  /** Lower-cased tag name. */
  name: string;
  attrs: HtmlAttr[];
  /** The tag ends with "/>". */
  selfClosing: boolean;
  start: number;
  end: number;
}

export interface EndTagToken {
  type: 'end';
  name: string;
  start: number;
  end: number;
}

/** text = character data, comment = <!-- --> / <!doctype> / <? ?>, raw = content of a raw-text element. */
export interface SpanToken {
  type: 'text' | 'comment' | 'raw';
  start: number;
  end: number;
}

export type HtmlToken = StartTagToken | EndTagToken | SpanToken;

/** Elements whose content is not markup. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);

const isAlpha = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
/** Tag-name characters (lenient: custom elements, namespaces). */
const isNameChar = (c: number) => isAlpha(c) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c === 58 || c === 46;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Decode the entities that matter in attribute values (URLs, types). Unknown entities stay as written. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Escape text for an HTML text node or a double-quoted attribute value. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

function parseStartTag(src: string, lt: number): StartTagToken {
  const n = src.length;
  let j = lt + 1;
  while (j < n && isNameChar(src.charCodeAt(j))) j++;
  const name = src.slice(lt + 1, j).toLowerCase();
  const attrs: HtmlAttr[] = [];
  let selfClosing = false;
  let end = n;
  while (j < n) {
    while (j < n && isSpace(src.charCodeAt(j))) j++;
    if (j >= n) break;
    const c = src[j];
    if (c === '>') {
      end = j + 1;
      break;
    }
    if (c === '/') {
      if (src[j + 1] === '>') {
        selfClosing = true;
        end = j + 2;
        break;
      }
      j++;
      continue;
    }
    // Attribute name: up to whitespace, "/", ">" or "=" (a leading "=" belongs to the name, as in browsers).
    let k = j + 1;
    while (k < n && !isSpace(src.charCodeAt(k)) && src[k] !== '/' && src[k] !== '>' && src[k] !== '=') k++;
    const attrName = src.slice(j, k).toLowerCase();
    j = k;
    while (j < n && isSpace(src.charCodeAt(j))) j++;
    let value: string | null = null;
    if (src[j] === '=') {
      j++;
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      const q = src[j];
      if (q === '"' || q === "'") {
        const close = src.indexOf(q, j + 1);
        const stop = close < 0 ? n : close;
        value = decodeEntities(src.slice(j + 1, stop));
        j = close < 0 ? n : close + 1;
      } else {
        let v = j;
        while (v < n && !isSpace(src.charCodeAt(v)) && src[v] !== '>') v++;
        value = decodeEntities(src.slice(j, v));
        j = v;
      }
    }
    attrs.push({ name: attrName, value });
  }
  return { type: 'start', name, attrs, selfClosing, start: lt, end };
}

/** Index of the "</name" that closes a raw-text element (followed by whitespace, "/" or ">"), or -1. */
function findRawClose(src: string, name: string, from: number): number {
  const needle = '</' + name;
  let i = from;
  for (;;) {
    const at = indexOfCaseless(src, needle, i);
    if (at < 0) return -1;
    const after = src.charCodeAt(at + needle.length);
    if (Number.isNaN(after) || isSpace(after) || after === 47 /* / */ || after === 62 /* > */) return at;
    i = at + needle.length;
  }
}

function indexOfCaseless(src: string, needle: string, from: number): number {
  // needle is lower-case ASCII; compare char codes without allocating a lower-cased copy of src.
  const n = src.length;
  const m = needle.length;
  outer: for (let i = src.indexOf('<', from); i >= 0 && i <= n - m; i = src.indexOf('<', i + 1)) {
    for (let k = 1; k < m; k++) {
      let c = src.charCodeAt(i + k);
      if (c >= 65 && c <= 90) c += 32;
      if (c !== needle.charCodeAt(k)) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Split HTML into tokens. Never throws; malformed input degrades to text.
 * `<script … />` is treated as a complete element (an XHTML habit of generated code).
 */
export function tokenizeHtml(src: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const n = src.length;
  let i = 0;
  let textStart = 0;
  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ type: 'text', start: textStart, end });
  };
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    const next = src.charCodeAt(lt + 1);
    if (src.startsWith('<!--', lt)) {
      flushText(lt);
      const close = src.indexOf('-->', lt + 4);
      const end = close < 0 ? n : close + 3;
      tokens.push({ type: 'comment', start: lt, end });
      i = textStart = end;
      continue;
    }
    if (next === 33 /* ! */ || next === 63 /* ? */) {
      flushText(lt);
      const close = src.indexOf('>', lt + 2);
      const end = close < 0 ? n : close + 1;
      tokens.push({ type: 'comment', start: lt, end });
      i = textStart = end;
      continue;
    }
    if (next === 47 /* / */ && isAlpha(src.charCodeAt(lt + 2))) {
      flushText(lt);
      let j = lt + 2;
      while (j < n && isNameChar(src.charCodeAt(j))) j++;
      const close = src.indexOf('>', j);
      const end = close < 0 ? n : close + 1;
      tokens.push({ type: 'end', name: src.slice(lt + 2, j).toLowerCase(), start: lt, end });
      i = textStart = end;
      continue;
    }
    if (isAlpha(next)) {
      flushText(lt);
      const tag = parseStartTag(src, lt);
      tokens.push(tag);
      i = textStart = tag.end;
      if (RAW_TEXT.has(tag.name) && !(tag.selfClosing && tag.name === 'script')) {
        const close = findRawClose(src, tag.name, i);
        const rawEnd = close < 0 ? n : close;
        if (rawEnd > i) tokens.push({ type: 'raw', start: i, end: rawEnd });
        if (close < 0) {
          i = textStart = n;
        } else {
          const gt = src.indexOf('>', close);
          const end = gt < 0 ? n : gt + 1;
          tokens.push({ type: 'end', name: tag.name, start: close, end });
          i = textStart = end;
        }
      }
      continue;
    }
    i = lt + 1; // a lone "<" is text
  }
  if (n > textStart) tokens.push({ type: 'text', start: textStart, end: n });
  return tokens;
}

/** Value of an attribute (first occurrence), or undefined when absent. */
export function getAttr(tag: StartTagToken, name: string): string | null | undefined {
  const a = tag.attrs.find((x) => x.name === name);
  return a ? a.value : undefined;
}

/** Serialize attributes back to markup (` a="1" b`), skipping `omit`. */
export function serializeAttrs(attrs: HtmlAttr[], omit: readonly string[] = []): string {
  let out = '';
  for (const a of attrs) {
    if (omit.includes(a.name) || !/^[^\s"'<>/=]+$/.test(a.name)) continue;
    out += a.value === null ? ` ${a.name}` : ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
  }
  return out;
}

/** 1-based line numbers for offsets of one source string. */
export function lineCounter(src: string): (offset: number) => number {
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** 0-based column of an offset. */
export function columnOf(src: string, offset: number): number {
  const nl = src.lastIndexOf('\n', offset - 1);
  return offset - (nl + 1);
}
