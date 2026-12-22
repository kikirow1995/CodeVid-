/**
 * The public API of window.CV as data: api.ts (the declaration the agents read) parsed just far
 * enough to answer "does this name exist, what does it take, what does it return?". The TypeScript
 * compiler would answer it too, but it weighs more than the whole app.
 */
import { apiDeclaration, stripTsComments } from './reference';

export interface Member {
  /** The declaration on one line, without `readonly`: "clamp(v: number, min?: number): number". */
  text: string;
  /** Can be called. */
  calls: boolean;
  /** The property's type, or what a call returns. */
  type: string;
  /** Parameter types of a function (overloads joined with |). */
  params: string[];
}

export interface Shape {
  members: Map<string, Member>;
  /** Other names may exist too (an index signature, a Record, a type from outside api.ts). */
  open: boolean;
}

interface Declaration {
  /** Members of an interface. */
  body?: string;
  bases: string[];
  /** Right-hand side of a type alias. */
  alias?: string;
}

const ROOT = 'CVApi';
const EMPTY_OPEN: Shape = { members: new Map(), open: true };
const SCALAR = /^(?:string|number|boolean|bigint|symbol|void|null|undefined|never|true|false|-?[\d.]+|'[^']*'|"[^"]*"|`[^`]*`)$/;

/** Split at a separator outside brackets and strings. */
export function splitTop(text: string, separator: string): string[] {
  const out: string[] = [];
  let from = 0;
  scan(text, 0, (i, depth) => {
    if (text[i] === separator && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
    return false;
  });
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Visit characters outside strings with the bracket depth around them; stops when `visit` returns true. */
function scan(text: string, start: number, visit: (i: number, depth: number) => boolean): number {
  let depth = 0;
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    const closes = c === ')' || c === '}' || c === ']' || (c === '>' && text[i - 1] !== '=');
    if (closes) depth--;
    if (visit(i, depth)) return i;
    if (c === '(' || c === '{' || c === '[' || c === '<') depth++;
  }
  return text.length;
}

/** Index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
  return scan(text, open, (i, depth) => i > open && depth === 0);
}

function parseBody(body: string): Shape {
  const shape: Shape = { members: new Map(), open: false };
  for (const part of splitTop(body, ';')) {
    const text = part.replace(/\s+/g, ' ').replace(/^readonly /, '');
    if (text.startsWith('[')) {
      shape.open = true;
      continue;
    }
    const m = /^([A-Za-z_$][\w$]*)\??\s*([(<:])/.exec(text);
    if (!m) continue;
    let rest = text.slice(m[0].length - 1);
    let calls = m[2] !== ':';
    let params: string[] = [];
    if (m[2] === '<') rest = rest.slice(closing(rest, 0) + 1).trim();
    if (calls) {
      const end = closing(rest, 0);
      params = paramTypes(rest.slice(1, end));
      rest = rest.slice(end + 1).trim();
    }
    let type = rest.replace(/^:\s*/, '');
    if (!calls && type.startsWith('(')) {
      const end = closing(type, 0);
      const after = type.slice(end + 1).trim();
      if (after.startsWith('=>')) {
        calls = true;
        params = paramTypes(type.slice(1, end));
        type = after.slice(2).trim();
      }
    }
    const first = shape.members.get(m[1]);
    if (first) params.forEach((p, i) => (first.params[i] = first.params[i] ? `${first.params[i]} | ${p}` : p));
    else shape.members.set(m[1], { text, calls, type, params });
  }
  return shape;
}

function paramTypes(list: string): string[] {
  return splitTop(list, ',').map((p) => {
    const m = /^(\.\.\.)?[A-Za-z_$][\w$]*\??\s*:\s*/.exec(p);
    return m ? p.slice(m[0].length).replace(m[1] ? /\[\]$/ : /$^/, '') : 'unknown';
  });
}

export class ApiTypes {
  private declared = new Map<string, Declaration>();
  private memo = new Map<string, Shape | null>();
  readonly root: Shape;
  /** Every public function and part reachable from CV, with its path. */
  readonly all: { path: string[]; member: Member }[] = [];

  constructor(declaration: string) {
    const src = stripTsComments(declaration);
    const re = /\b(?:interface (\w+)|type (\w+))/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      if (m[1]) {
        const open = src.indexOf('{', m.index);
        const end = closing(src, open);
        const bases = / extends (.+)$/s.exec(src.slice(m.index + m[0].length, open).replace(/^<[^>]*>/, ''))?.[1];
        this.declared.set(m[1], { body: src.slice(open + 1, end), bases: bases ? splitTop(bases, ',') : [] });
        re.lastIndex = end;
      } else {
        const eq = src.indexOf('=', m.index);
        const end = scan(src, eq + 1, (i, depth) => src[i] === ';' && depth === 0);
        this.declared.set(m[2], { bases: [], alias: src.slice(eq + 1, end) });
        re.lastIndex = end;
      }
    }
    this.root = this.declared.has(ROOT) ? this.shapeOf(ROOT) ?? EMPTY_OPEN : EMPTY_OPEN;
    this.collect(this.root, [], 0);
  }

  private collect(shape: Shape, path: string[], depth: number): void {
    for (const [name, member] of shape.members) {
      this.all.push({ path: [...path, name], member });
      if (member.calls || depth > 1) continue;
      const inner = depth === 0 || member.type.startsWith('{') ? this.shapeOf(member.type) : null;
      if (inner && !inner.open) this.collect(inner, [...path, name], depth + 1);
    }
  }

  /**
   * What an object of this type holds; null for anything that isn't an object. Unknown types are open.
   * `kind`: the object's own `type: '…'`, to pick the variant it belongs to.
   */
  shapeOf(type: string, kind = ''): Shape | null {
    const t = type.trim();
    const key = `${kind}:${t}`;
    const known = this.memo.get(key);
    if (known !== undefined) return known;
    this.memo.set(key, EMPTY_OPEN); // a type that contains itself: don't loop
    const shape = this.resolve(t, kind);
    this.memo.set(key, shape);
    return shape;
  }

  private resolve(t: string, kind: string): Shape | null {
    if (t.startsWith('(') && closing(t, 0) === t.length - 1) return this.shapeOf(t.slice(1, -1), kind);
    const either = splitTop(t, '|');
    if (either.length > 1) {
      const shapes = either.map((x) => this.shapeOf(x, kind));
      const own = kind ? shapes.filter((s) => s?.members.get('type')?.type === `'${kind}'`) : [];
      return merge(own.length ? own : shapes);
    }
    const both = splitTop(t, '&');
    if (both.length > 1) return merge(both.map((x) => this.shapeOf(x, kind) ?? EMPTY_OPEN));
    const only = either[0] ?? '';
    if (only !== t) return this.shapeOf(only, kind); // a leading |
    if (!t || SCALAR.test(t) || t.endsWith(']') || /^(?:readonly )?\[/.test(t)) return null;
    if (scan(t, 0, (i, depth) => depth === 0 && t[i] === '=' && t[i + 1] === '>') < t.length) return null; // a function
    if (t.startsWith('{')) return parseBody(t.slice(1, closing(t, 0)));
    const generic = /^(\w+)<(.*)>$/s.exec(t);
    if (generic) {
      const args = splitTop(generic[2], ',');
      if (/^(?:Partial|Required|Readonly)$/.test(generic[1])) return this.shapeOf(args[0]);
      if (generic[1] === 'Pick' || generic[1] === 'Omit') {
        const base = this.shapeOf(args[0]);
        if (!base) return EMPTY_OPEN;
        const names = new Set(splitTop(args[1] ?? '', '|').map((s) => s.slice(1, -1)));
        const keep = generic[1] === 'Pick';
        return { members: new Map([...base.members].filter(([k]) => names.has(k) === keep)), open: base.open };
      }
      if (generic[1] === 'Array') return null;
    }
    const d = this.declared.get(t);
    if (!d) return EMPTY_OPEN;
    if (d.alias !== undefined) return this.shapeOf(d.alias, kind);
    const own = parseBody(d.body ?? '');
    if (!d.bases.length) return own;
    return merge([own, ...d.bases.map((b) => this.shapeOf(b) ?? EMPTY_OPEN)]);
  }

  /** The type of the items in an array type, or undefined. */
  itemOf(type: string): string | undefined {
    for (const t of splitTop(type, '|')) {
      if (t.endsWith('[]')) return t.slice(0, -2);
      const generic = /^(?:Readonly)?Array<(.*)>$/s.exec(t);
      if (generic) return generic[1];
      const alias = this.declared.get(t)?.alias;
      const inner = alias !== undefined && alias.trim() !== t ? this.itemOf(alias) : undefined;
      if (inner) return inner;
    }
    return undefined;
  }

  /** The name of a type as the docs know it ("KineticText"), or ''. */
  nameOf(type: string): string {
    return this.declared.has(type) ? type : '';
  }
}

/** Any of these; ones that aren't objects don't count. */
function merge(shapes: (Shape | null)[]): Shape | null {
  const objects = shapes.filter((s): s is Shape => s !== null);
  if (!objects.length) return null;
  const members = new Map<string, Member>();
  for (const s of objects) {
    for (const [k, m] of s.members) {
      const had = members.get(k);
      if (!had) members.set(k, m);
      else if (had.type !== m.type) members.set(k, { ...had, type: `${had.type} | ${m.type}` });
    }
  }
  return { members, open: objects.some((s) => s.open) };
}

let shared: ApiTypes | null = null;

/** The types of this build's api.ts. */
export function apiTypes(): ApiTypes {
  return (shared ??= new ApiTypes(apiDeclaration()));
}
