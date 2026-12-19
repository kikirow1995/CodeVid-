/**
 * Tolerant parser for JSON that is still streaming in (tool inputs). Returns whatever is
 * complete so far: unterminated strings are kept as their prefix, unfinished numbers/literals and
 * keys without values are dropped. Never throws.
 */

export function parsePartialJson(text: string): unknown {
  const p = new PartialParser(text);
  try {
    p.ws();
    const v = p.value();
    return v === INCOMPLETE ? undefined : v;
  } catch {
    return undefined;
  }
}

const INCOMPLETE = Symbol('incomplete');

class PartialParser {
  i = 0;
  constructor(readonly s: string) {}

  get eof(): boolean {
    return this.i >= this.s.length;
  }

  ws(): void {
    while (!this.eof) {
      const c = this.s.charCodeAt(this.i);
      if (c === 32 || c === 9 || c === 10 || c === 13) this.i++;
      else break;
    }
  }

  value(): unknown {
    this.ws();
    if (this.eof) return INCOMPLETE;
    const c = this.s[this.i];
    if (c === '{') return this.object();
    if (c === '[') return this.array();
    if (c === '"') return this.string().value;
    if (c === '-' || (c >= '0' && c <= '9')) return this.number();
    return this.literal();
  }

  object(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.i++; // {
    for (;;) {
      this.ws();
      if (this.eof) return out;
      if (this.s[this.i] === '}') {
        this.i++;
        return out;
      }
      if (this.s[this.i] === ',') {
        this.i++;
        continue;
      }
      if (this.s[this.i] !== '"') throw new Error('bad key');
      const key = this.string();
      if (!key.complete) return out;
      this.ws();
      if (this.eof) return out;
      if (this.s[this.i] !== ':') throw new Error('expected colon');
      this.i++;
      const v = this.value();
      if (v === INCOMPLETE) return out;
      out[key.value] = v;
    }
  }

  array(): unknown[] {
    const out: unknown[] = [];
    this.i++; // [
    for (;;) {
      this.ws();
      if (this.eof) return out;
      const c = this.s[this.i];
      if (c === ']') {
        this.i++;
        return out;
      }
      if (c === ',') {
        this.i++;
        continue;
      }
      const v = this.value();
      if (v === INCOMPLETE) return out;
      out.push(v);
    }
  }

  string(): { value: string; complete: boolean } {
    this.i++; // opening quote
    let out = '';
    let start = this.i;
    while (!this.eof) {
      const ch = this.s[this.i];
      if (ch === '"') {
        out += this.s.slice(start, this.i);
        this.i++;
        return { value: out, complete: true };
      }
      if (ch === '\\') {
        out += this.s.slice(start, this.i);
        if (this.i + 1 >= this.s.length) {
          this.i = this.s.length;
          return { value: out, complete: false };
        }
        const e = this.s[this.i + 1];
        if (e === 'u') {
          const hex = this.s.slice(this.i + 2, this.i + 6);
          if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
            this.i = this.s.length;
            return { value: out, complete: false };
          }
          out += String.fromCharCode(parseInt(hex, 16));
          this.i += 6;
        } else {
          out += ESCAPES[e] ?? e;
          this.i += 2;
        }
        start = this.i;
        continue;
      }
      this.i++;
    }
    out += this.s.slice(start);
    return { value: out, complete: false };
  }

  number(): unknown {
    const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(this.s.slice(this.i, this.i + 64));
    if (!m) {
      this.i = this.s.length;
      return INCOMPLETE;
    }
    const end = this.i + m[0].length;
    // A number touching the end of the stream may still be growing.
    if (end >= this.s.length) {
      this.i = this.s.length;
      return INCOMPLETE;
    }
    this.i = end;
    return Number(m[0]);
  }

  literal(): unknown {
    for (const [word, v] of LITERALS) {
      if (this.s.startsWith(word, this.i)) {
        this.i += word.length;
        return v;
      }
      if (word.startsWith(this.s.slice(this.i))) {
        this.i = this.s.length;
        return INCOMPLETE;
      }
    }
    throw new Error('bad literal');
  }
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };
const LITERALS: [string, unknown][] = [
  ['true', true],
  ['false', false],
  ['null', null],
];

/** Pull a string field out of partial JSON cheaply (used when the prefix parse didn't reach it). */
export function extractStringField(text: string, field: string): string | undefined {
  const re = new RegExp(`"${field.replace(/[^a-zA-Z0-9_]/g, '')}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
  const m = re.exec(text);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return m[1];
  }
}
