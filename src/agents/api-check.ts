/**
 * Checks project code against the public API of window.CV: names that don't exist (on CV or on what
 * its functions return), and options and animated properties nothing reads.
 *
 * A wrong name in a branch the automatic run never reaches (a game-over handler, a button) would
 * otherwise only show when someone plays the piece, and a wrong option is ignored without a word:
 * the picture is just not what was asked for. Only what is certain is reported; anything that can't
 * be told from the code (an unknown variable, a type from outside api.ts) is left alone.
 */
import { apiTypes, type ApiTypes, type Member, type Shape } from './api-types';

export type AstNode = { type: string; loc?: { start: { line: number; column: number } }; [k: string]: unknown };

export interface ApiIssue {
  node: AstNode;
  message: string;
  severity: 'error' | 'warning';
}

/** What every object or function has. */
const BUILT_IN = new Set(['constructor', 'hasOwnProperty', 'toString', 'valueOf', 'call', 'apply', 'bind', 'length', 'name']);
/** Words that say little about what a call does. */
const FILLER = new Set(['get', 'set', 'create', 'make', 'new', 'add', 'is', 'do', 'to', 'the', 'on', 'start', 'stop', 'apply', 'update']);
/** Names from CSS, canvas, GSAP and three.js, and what they are called here (the first one that exists counts). */
const HABITS: Record<string, string[]> = {
  opacity: ['alpha'], fontSize: ['size'], fontFamily: ['font'], fontWeight: ['weight'], textAlign: ['align'], textBaseline: ['baseline'],
  width: ['w', 'maxWidth'], height: ['h'], w: ['width'], h: ['height'], radius: ['r', 'size'], r: ['radius'], borderRadius: ['r', 'radius'],
  color: ['fill', 'tint'], fill: ['color'], fillStyle: ['fill', 'color'], strokeStyle: ['stroke'], strokeWidth: ['lineWidth'], thickness: ['lineWidth'],
  angle: ['rotation'], rotate: ['rotation'], left: ['x'], top: ['y'], zIndex: ['z'], easing: ['ease'], time: ['duration'], length: ['duration'],
  count: ['burst', 'max'], tempo: ['bpm'], amount: ['strength', 'intensity'], intensity: ['strength', 'amount'], strength: ['intensity', 'amount'],
  wait: ['after'], setTimeout: ['after'], setInterval: ['every'], loop: ['onUpdate'], animate: ['tween'], spawn: ['add'],
  fadeIn: ['enter'], fadeOut: ['exit'], walkTo: ['moveTo'], speak: ['say'], range: ['float'],
};

const MOST = 12;

/** `added`: names the project's other files put on CV or its objects. */
export function checkApi(ast: AstNode, opts: { added?: Iterable<string>; api?: ApiTypes } = {}): ApiIssue[] {
  const api = opts.api ?? apiTypes();
  if (!api.root.members.size) return [];
  return new Checker(api, opts.added ?? []).run(ast);
}

class Checker {
  /** What each local name is set to; `unsure`: names that may be anything (parameters, loops…). */
  private values = new Map<string, AstNode[]>();
  private unsure = new Set<string>();
  /** Property names the project adds to objects itself. */
  private added: Set<string>;
  /** Names the code tests before using them. */
  private tested = new Set<string>();
  /** Property names the code reads somewhere. */
  private read = new Set<string>();
  private types = new Map<AstNode, string | null>();
  private locals = new Map<string, string | null>();
  private issues = new Map<string, ApiIssue>();

  constructor(
    private api: ApiTypes,
    added: Iterable<string>,
  ) {
    this.added = new Set(added);
  }

  run(ast: AstNode): ApiIssue[] {
    visit(ast, null, (n, parent) => this.learn(n, parent));
    visit(ast, null, (n, parent) => this.check(n, parent));
    return [...this.issues.values()].slice(0, MOST);
  }

  private report(node: AstNode, severity: ApiIssue['severity'], message: string): void {
    if (!this.issues.has(message)) this.issues.set(message, { node, severity, message });
  }

  // ───────────────────────────── what the code says about its own names ─────────────────────────────

  private learn(n: AstNode, parent: AstNode | null): void {
    switch (n.type) {
      case 'VariableDeclarator': {
        const id = n.id as AstNode;
        const init = n.init as AstNode | null;
        if (id.type === 'Identifier') {
          if (init) this.setTo(id.name as string, init);
        } else if (id.type === 'ObjectPattern' && init) {
          for (const p of id.properties as AstNode[]) {
            const key = p.type === 'Property' ? keyOf(p) : null;
            const target = p.value as AstNode | undefined;
            if (key && target?.type === 'Identifier') this.setTo(target.name as string, { type: 'MemberExpression', object: init, property: { type: 'Identifier', name: key }, computed: false });
            else this.anything(p);
          }
        } else this.anything(id);
        break;
      }
      case 'AssignmentExpression': {
        const left = n.left as AstNode;
        if (left.type === 'Identifier') {
          if (n.operator === '=') this.setTo(left.name as string, n.right as AstNode);
          else this.unsure.add(left.name as string);
        } else if (left.type === 'MemberExpression') {
          const name = memberName(left);
          if (name) this.added.add(name);
        } else this.anything(left);
        break;
      }
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        for (const p of n.params as AstNode[]) this.anything(p);
        if (n.id) this.anything(n.id as AstNode);
        break;
      case 'ClassDeclaration':
        if (n.id) this.anything(n.id as AstNode);
        break;
      case 'ForOfStatement':
      case 'ForInStatement':
        for (const d of ((n.left as AstNode).declarations as AstNode[] | undefined) ?? []) this.anything(d.id as AstNode);
        break;
      case 'CatchClause':
        if (n.param) this.anything(n.param as AstNode);
        break;
      case 'CallExpression': {
        const callee = n.callee as AstNode;
        const target = (n.arguments as AstNode[])[0];
        if (callee.type === 'MemberExpression' && /^(?:assign|definePropert)/.test(memberName(callee) ?? '') && target?.type === 'Identifier') this.unsure.add(target.name as string);
        break;
      }
      case 'MemberExpression':
        if (parent && isTest(n, parent)) this.tested.add(textOf(n));
        if (!(parent?.type === 'AssignmentExpression' && parent.left === n)) this.read.add(memberName(n) ?? '');
        break;
      case 'BinaryExpression':
        if (n.operator === 'in' && (n.left as AstNode).type === 'Literal') this.tested.add(`${textOf(n.right as AstNode)}.${String((n.left as AstNode).value)}`);
        break;
    }
  }

  private setTo(name: string, value: AstNode): void {
    if (value.type === 'Literal' && value.value === null) return;
    if (value.type === 'Identifier' && value.name === 'undefined') return;
    const list = this.values.get(name);
    if (list) list.push(value);
    else this.values.set(name, [value]);
  }

  /** Every name in a pattern may hold anything. */
  private anything(pattern: AstNode): void {
    visit(pattern, null, (n, parent) => {
      if (n.type === 'Identifier' && !(parent?.type === 'Property' && parent.key === n && parent.value !== n)) this.unsure.add(n.name as string);
    });
  }

  // ───────────────────────────── types ─────────────────────────────

  private typeOf(n: AstNode | null | undefined): string | null {
    if (!n) return null;
    const known = this.types.get(n);
    if (known !== undefined) return known;
    this.types.set(n, null);
    const type = this.infer(n);
    this.types.set(n, type);
    return type;
  }

  private infer(n: AstNode): string | null {
    switch (n.type) {
      case 'Identifier':
        return n.name === 'CV' ? 'CVApi' : this.localType(n.name as string);
      case 'ChainExpression':
        return this.typeOf(n.expression as AstNode);
      case 'AssignmentExpression':
        return n.operator === '=' ? this.typeOf(n.right as AstNode) : null;
      case 'AwaitExpression': {
        const t = this.typeOf(n.argument as AstNode);
        return t && (/^Promise<(.*)>$/s.exec(t)?.[1] ?? t);
      }
      case 'MemberExpression': {
        const o = n.object as AstNode;
        if (o.type === 'Identifier' && /^(?:window|globalThis|self)$/.test(o.name as string) && memberName(n) === 'CV') return 'CVApi';
        const m = this.memberOf(n);
        return m && !m.calls ? m.type : null;
      }
      case 'CallExpression': {
        const m = this.memberOf(n.callee as AstNode);
        if (!m?.calls) return null;
        if (!/^[A-Z]$/.test(m.type)) return m.type; // else generic: add<T>(node: T): T
        return this.typeOf((n.arguments as AstNode[])[m.params.indexOf(m.type)]);
      }
      default:
        return null;
    }
  }

  private localType(name: string): string | null {
    if (this.unsure.has(name)) return null;
    const known = this.locals.get(name);
    if (known !== undefined) return known;
    this.locals.set(name, null);
    const types = new Set((this.values.get(name) ?? []).map((v) => this.typeOf(v)));
    const type = types.size === 1 ? [...types][0] : null;
    this.locals.set(name, type);
    return type;
  }

  /** The declared member a `a.b` expression names, when that can be told. */
  private memberOf(n: AstNode): Member | null {
    if (n.type === 'ChainExpression') return this.memberOf(n.expression as AstNode);
    const name = n.type === 'MemberExpression' ? memberName(n) : null;
    const owner = name ? this.typeOf(n.object as AstNode) : null;
    return (owner && this.api.shapeOf(owner)?.members.get(name!)) || null;
  }

  // ───────────────────────────── checks ─────────────────────────────

  private check(n: AstNode, parent: AstNode | null): void {
    if (n.type === 'MemberExpression') this.checkName(n, parent);
    else if (n.type === 'CallExpression') this.checkCall(n);
    else if (n.type === 'AssignmentExpression' && (n.left as AstNode).type === 'MemberExpression') this.checkSet(n.left as AstNode);
    else if (n.type === 'VariableDeclarator' && (n.id as AstNode).type === 'ObjectPattern') {
      const type = this.typeOf(n.init as AstNode | null);
      const shape = type ? this.api.shapeOf(type) : null;
      if (!shape || shape.open) return;
      for (const p of (n.id as AstNode).properties as AstNode[]) {
        const key = p.type === 'Property' ? keyOf(p) : null;
        if (!key || shape.members.has(key) || this.added.has(key) || (p.value as AstNode).type === 'AssignmentPattern') continue;
        this.report(p, 'error', `${textOf(n.init as AstNode)} has no ${key}${this.instead(n.init as AstNode, shape, key, false)}`);
      }
    }
  }

  private checkName(n: AstNode, parent: AstNode | null): void {
    const name = memberName(n);
    if (!name || BUILT_IN.has(name) || this.added.has(name) || (parent && isTest(n, parent)) || this.tested.has(textOf(n))) return;
    const called = parent?.type === 'CallExpression' && parent.callee === n;
    const used = called || (parent?.type === 'MemberExpression' && parent.object === n);
    if (used && parent!.optional) return; // CV.maybe?.()
    const object = n.object as AstNode;

    const fn = this.memberOf(object);
    if (fn?.calls) {
      const has = this.api.shapeOf(fn.type)?.members.has(name);
      this.report(n, 'error', `${textOf(object)} is a function, so it has no .${name}${has ? `: write ${textOf(object)}(…).${name}` : called ? `: call ${textOf(object)}(…) itself` : ''}`);
      return;
    }
    const type = this.typeOf(object);
    const shape = type ? this.api.shapeOf(type) : null;
    if (!shape || shape.open || shape.members.has(name)) return;
    const what = `${textOf(n)}${called ? '()' : ''} doesn't exist`;
    this.report(n, used ? 'error' : 'warning', `${what}${this.instead(object, shape, name, called)}`);
  }

  /** `title.opacity = 0`: a habit from elsewhere sets a property nobody reads. */
  private checkSet(n: AstNode): void {
    const name = memberName(n);
    const type = name && !this.read.has(name) ? this.typeOf(n.object as AstNode) : null;
    const shape = type ? this.api.shapeOf(type) : null;
    if (!shape || shape.open || shape.members.has(name!)) return;
    const habit = habitIn(shape, name!);
    if (habit) this.report(n, 'warning', `Setting ${textOf(n)} changes nothing: use ${textOf(n.object as AstNode)}.${habit}`);
  }

  private checkCall(n: AstNode): void {
    const callee = n.callee as AstNode;
    const m = this.memberOf(callee);
    if (!m) return;
    const args = n.arguments as AstNode[];
    const where = textOf(callee);
    if (!m.calls) {
      const shape = this.api.shapeOf(m.type);
      if (shape && !shape.open) this.report(callee, 'error', `${where} is not a function${holds(shape)}`);
      else if (!shape && !this.tested.has(where) && /^(?:number|string|boolean)$/.test(m.type)) this.report(callee, 'error', `${where} is a ${m.type}, not a function: write ${where} without ()`);
      return;
    }
    if (args.some((a) => a.type === 'SpreadElement')) return;
    args.forEach((arg, i) => m.params[i] && this.checkOptions(arg, m.params[i], where));
    if (m.params[0] === 'object') this.checkAnimated(args, m, where);
  }

  /** Names in an options object that nothing reads. */
  private checkOptions(value: AstNode, type: string, where: string): void {
    if (value.type === 'ArrayExpression') {
      const item = this.api.itemOf(type);
      if (item) for (const el of value.elements as (AstNode | null)[]) if (el) this.checkOptions(el, item, where);
      return;
    }
    if (value.type !== 'ObjectExpression') return;
    const props = (value.properties as AstNode[]).filter((p) => p.type === 'Property' && keyOf(p) !== null);
    const tag = props.find((p) => keyOf(p) === 'type')?.value as AstNode | undefined;
    const kind = tag?.type === 'Literal' && typeof tag.value === 'string' ? tag.value : undefined;
    const shape = this.api.shapeOf(type, kind);
    if (!shape || shape.open) return;
    for (const p of props) {
      const key = keyOf(p)!;
      const m = shape.members.get(key);
      if (m) this.checkOptions(p.value as AstNode, m.type, where);
      else this.report(p, 'warning', `${where}: "${key}" isn't an option ${kind ? `of type '${kind}'` : 'here'}${this.option(shape, key)}`);
    }
  }

  /** tween(target, props), timeline.to(target, props)…: properties the target doesn't have. */
  private checkAnimated(args: AstNode[], m: Member, where: string): void {
    const type = this.typeOf(args[0]);
    const shape = type ? this.api.shapeOf(type) : null;
    if (!shape || shape.open) return;
    for (let i = 1; i < args.length; i++) {
      if (args[i].type !== 'ObjectExpression' || !m.params[i]?.startsWith('Record<')) continue;
      for (const p of args[i].properties as AstNode[]) {
        const key = p.type === 'Property' ? keyOf(p)?.split('.')[0] : undefined;
        if (!key || shape.members.has(key) || (this.added.has(key) && !habitIn(shape, key))) continue;
        this.report(p, 'warning', `${where}: ${textOf(args[0])} has no "${key}", so nothing visible changes${this.option(shape, key)}`);
      }
    }
  }

  // ───────────────────────────── what to write instead ─────────────────────────────

  private option(shape: Shape, key: string): string {
    const inside = (name: string) => [...shape.members].find(([, m]) => !m.calls && this.api.shapeOf(m.type)?.open === false && this.api.shapeOf(m.type)!.members.has(name))?.[0];
    const direct = habitIn(shape, key);
    if (direct) return `: use ${direct}`;
    for (const name of [key, ...(Object.hasOwn(HABITS, key) ? HABITS[key] : [])]) {
      const part = inside(name);
      if (part) return `: use ${part}: { ${name}: … }`;
    }
    const names = [...shape.members.keys()];
    const near = closest(key, names) || (key.length > 2 && names.find((n) => n.startsWith(key)));
    if (near) return `: use ${near}`;
    return names.length ? `. It takes ${names.slice(0, 24).join(', ')}${names.length > 24 ? ', …' : ''}` : '';
  }

  /** The best replacements for an unknown name, with their signatures. */
  private instead(object: AstNode, shape: Shape, name: string, callable: boolean): string {
    const path = apiPath(object);
    const own = [...shape.members].filter(([, m]) => !callable || m.calls);
    const show = (key: string) => signature(textOf(object), shape.members.get(key)!);
    const habit = habitIn(shape, name);
    if (habit) return `: use ${show(habit)}`;

    const usable = this.api.all.filter((x) => !callable || x.member.calls);
    const same = usable.filter((x) => x.path.at(-1) === name).map((x) => signature(['CV', ...x.path.slice(0, -1)].join('.'), x.member));
    if (path?.length === 0 && same.length) return `: use ${same.slice(0, 3).join(' or ')}`;

    const near = closest(name, own.map(([k]) => k));
    if (near) return `: use ${show(near)}`;

    // By the words in the name: "loadImage" → CV.load.image, "setVolume" → CV.audio.volume.
    const root = path !== null && !path.length;
    const pool = root ? this.api.all : [...shape.members].map(([k, member]) => ({ path: [k], member }));
    for (const candidates of [pool.filter((x) => x.member.calls), pool]) {
      const scored = candidates.map((x) => ({ x, score: likeness(words([name]), x.path) })).filter((s) => s.score >= (root ? 0.3 : 0.6));
      const best = Math.max(0, ...scored.map((s) => s.score));
      const found = scored.filter((s) => s.score === best).slice(0, 3);
      if (found.length) return `: use ${found.map(({ x }) => signature([textOf(object), ...x.path.slice(0, -1)].join('.'), x.member)).join(' or ')}`;
    }

    const list = root ? '' : `. ${textOf(object)}${holds(shape).replace(/^: it/, '')}`;
    return `${list}${same.length && !FILLER.has(name) ? `. There is also ${same[0]}` : ''}`;
  }
}

/** What another library's name for a thing is called here, when this object has it. */
function habitIn(shape: Shape, name: string): string | undefined {
  return Object.hasOwn(HABITS, name) ? HABITS[name].find((h) => shape.members.has(h)) : undefined;
}

/** The path of names from CV to here (`CV.math.vec2` → math, vec2), or null when it isn't one. */
function apiPath(n: AstNode): string[] | null {
  if (n.type === 'Identifier') return n.name === 'CV' ? [] : null;
  if (n.type !== 'MemberExpression') return null;
  const name = memberName(n);
  if (name === 'CV' && (n.object as AstNode).type === 'Identifier') return [];
  const owner = apiPath(n.object as AstNode);
  return owner && name ? [...owner, name] : null;
}

function isTest(n: AstNode, parent: AstNode): boolean {
  switch (parent.type) {
    case 'UnaryExpression':
      return parent.operator === 'typeof' || parent.operator === '!';
    case 'LogicalExpression':
      return true;
    case 'IfStatement':
    case 'ConditionalExpression':
      return parent.test === n;
    default:
      return false;
  }
}

function memberName(n: AstNode): string | null {
  const p = n.property as AstNode;
  if (!n.computed) return p.type === 'Identifier' ? (p.name as string) : null;
  return p.type === 'Literal' && typeof p.value === 'string' ? p.value : null;
}

function keyOf(p: AstNode): string | null {
  const k = p.key as AstNode;
  if (p.computed) return null;
  return k.type === 'Identifier' ? (k.name as string) : k.type === 'Literal' ? String(k.value) : null;
}

function textOf(n: AstNode): string {
  switch (n.type) {
    case 'Identifier':
      return n.name as string;
    case 'MemberExpression':
      return `${textOf(n.object as AstNode)}.${memberName(n) ?? '…'}`;
    case 'CallExpression':
      return `${textOf(n.callee as AstNode)}(…)`;
    case 'ChainExpression':
      return textOf(n.expression as AstNode);
    case 'AwaitExpression':
      return textOf(n.argument as AstNode);
    default:
      return 'it';
  }
}

function signature(owner: string, m: Member): string {
  const text = `${owner}.${m.text}`;
  return text.length > 220 ? `${text.slice(0, 219)}…` : text;
}

function holds(shape: Shape): string {
  const names = [...shape.members].map(([name, m]) => (m.calls ? `${name}()` : name));
  return names.length ? `: it has ${names.slice(0, 24).join(', ')}${names.length > 24 ? ', …' : ''}` : '';
}

/** "loadImages" → load, image; "entities" → entity. */
function words(path: string[]): string[] {
  return path.flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_$]+/)).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/ies$/, 'y').replace(/s$/, '') : w));
}

/** How well a name's words fit another name: 0–1, plus a little for the small words. */
function likeness(wanted: string[], path: string[]): number {
  const telling = (list: string[]) => new Set(list.filter((w) => !FILLER.has(w)));
  const a = telling(wanted);
  const all = words(path);
  const b = telling(all);
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared && shared / (a.size + b.size - shared) + wanted.filter((w) => all.includes(w)).length / 100;
}

/** A name one or two typing slips away (three in long names), or ''. */
function closest(name: string, candidates: string[]): string {
  const a = name.toLowerCase();
  let best = '';
  let bestD = Math.max(1, Math.min(3, Math.floor(a.length / 3))) + 1;
  for (const c of candidates) {
    const d = editDistance(a, c.toLowerCase(), bestD);
    if (d < bestD && d < Math.max(a.length, c.length) / 2) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) >= limit) return limit;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

function visit(node: unknown, parent: AstNode | null, fn: (n: AstNode, parent: AstNode | null) => void, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 400) return;
  if (Array.isArray(node)) {
    for (const child of node) visit(child, parent, fn, depth + 1);
    return;
  }
  const n = node as AstNode;
  if (typeof n.type !== 'string') return;
  fn(n, parent);
  for (const key in n) if (key !== 'loc' && key !== 'type') visit(n[key], n, fn, depth + 1);
}
