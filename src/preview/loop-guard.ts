/**
 * Endless-loop protection for preview code.
 *
 * The sandboxed frame has an opaque origin but, in WebKit and Android Chrome (and desktop Chromium
 * without sandboxed-frame process isolation), it still runs on the app's own thread. A loop that
 * never ends would freeze the whole app, and no host timer could ever fire to stop it. So every
 * while/for/do body of project scripts, inline index.html scripts and CV.lib code gets a cheap
 * guard call, and the guard (installed before the runtime, on real time) throws inside the looping
 * code once one uninterrupted stretch of work has run longer than LOOP_BUDGET_MS. The loop site
 * that tripped stays stopped for the rest of that document (it throws again at once when entered),
 * so a piece that loops forever on every frame cannot keep the app frozen frame after frame.
 *
 * Insertions never add line breaks: errors keep their original line numbers.
 */
import { parse } from 'acorn';

/** Global the instrumented code calls (defined once per document by loopGuardScript). */
export const LOOP_GUARD = '__cvLoopGuard__';
/** Longest uninterrupted stretch of looping work before the guard stops the loop. */
export const LOOP_BUDGET_MS = 2500;

const LOOP_TYPES = new Set(['WhileStatement', 'DoWhileStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement']);
const MAY_LOOP = /\b(?:for|while|do)\b/;

/** A JS string literal that is also safe inside an HTML <script> element. */
const literal = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

interface AstNode {
  type: string;
  start: number;
  end: number;
  loc?: { start: { line: number } };
  body?: AstNode;
}

/** Every node of the tree (iterative: deeply nested code cannot overflow the stack). */
function* nodes(root: AstNode): Generator<AstNode> {
  const stack: AstNode[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    yield node;
    for (const key of Object.keys(node)) {
      if (key === 'loc') continue;
      const value = (node as unknown as Record<string, unknown>)[key];
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          const child = value[i] as AstNode | null;
          if (child && typeof child.type === 'string') stack.push(child);
        }
      } else if (value && typeof (value as AstNode).type === 'string') {
        stack.push(value as AstNode);
      }
    }
  }
}

export interface InstrumentOptions {
  /** Shown in the guard's error ("the loop at main.js:12"). */
  file: string;
  module?: boolean;
  /** Added to line numbers (inline scripts inside index.html). */
  lineOffset?: number;
}

const CACHE_LIMIT = 200;
const cache = new Map<string, string>();

function instrument(code: string, opts: InstrumentOptions): string {
  let ast: AstNode;
  try {
    ast = parse(code, { ecmaVersion: 'latest', sourceType: opts.module ? 'module' : 'script', allowHashBang: true, locations: true }) as unknown as AstNode;
  } catch {
    // The syntax check reports it; code that cannot parse never runs, so it cannot loop either.
    return code;
  }
  const inserts: { at: number; text: string }[] = [];
  for (const node of nodes(ast)) {
    if (!LOOP_TYPES.has(node.type) || !node.body) continue;
    const site = `${opts.file}:${(node.loc?.start.line ?? 1) + (opts.lineOffset ?? 0)}`;
    const call = `${LOOP_GUARD}(${literal(site)});`;
    const body = node.body;
    if (body.type === 'BlockStatement') {
      inserts.push({ at: body.start + 1, text: call });
    } else {
      // A single-statement body becomes a block (a loop body can never be a declaration).
      inserts.push({ at: body.start, text: `{${call}` }, { at: body.end, text: '}' });
    }
  }
  if (!inserts.length) return code;
  inserts.sort((a, b) => a.at - b.at);
  let out = '';
  let from = 0;
  for (const ins of inserts) {
    out += code.slice(from, ins.at) + ins.text;
    from = ins.at;
  }
  return out + code.slice(from);
}

/** `code` with a guard call at the start of every loop body; unchanged when it has no loops or does not parse. */
export function instrumentLoops(code: string, opts: InstrumentOptions): string {
  if (!MAY_LOOP.test(code)) return code;
  const key = `${opts.module ? 'm' : 's'}\u0000${opts.file}\u0000${opts.lineOffset ?? 0}\u0000${code}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const out = instrument(code, opts);
  cache.set(key, out);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return out;
}

export interface LoopGuardOptions {
  budgetMs?: number;
}

/**
 * The guard installer: a classic script for the frame's <head>, before the runtime (which
 * virtualizes performance.now/Date.now for the piece; the guard keeps the real clock).
 *
 * A stretch starts at the first guard call after the thread was free and ends when a posted
 * message (a new task) runs, so microtask chains count as one stretch, like they block the page
 * as one. A gap of more than GAP between two checks also starts a new stretch (a frozen tab
 * resuming before the reset task ran). The clock is read about every STEP ms of looping: every
 * EVERY calls for fast loops, down to every call for slow iterations (calibrated from the calls
 * of the current stretch only). A single iteration slower than GAP is the one blind spot.
 */
export function loopGuardScript(opts: LoopGuardOptions = {}): string {
  const budget = Math.max(1, Math.round(opts.budgetMs ?? LOOP_BUDGET_MS));
  const seconds = Math.round(budget / 100) / 10;
  return `(function (w) {
  'use strict';
  if (typeof w.${LOOP_GUARD} === 'function') return;
  var perf = w.performance;
  var now = perf && typeof perf.now === 'function' ? perf.now.bind(perf) : Date.now;
  var BUDGET = ${budget}, EVERY = 64, STEP = 50, GAP = 1000;
  var left = 1, batch = 1, start = -1, last = -1, queued = false, stopped = null;
  var post;
  var reset = function () { start = -1; left = 1; queued = false; };
  try {
    var ch = new MessageChannel();
    ch.port1.onmessage = reset;
    post = function () { ch.port2.postMessage(0); };
  } catch (e) {
    var later = w.setTimeout;
    post = function () { later(reset, 0); };
  }
  function stop(site) {
    var err = new Error('Endless loop stopped: the loop at ' + site + ' ran for ${seconds} s without finishing, which would freeze the app. Make sure it always ends (or cap its iterations) and spread long work over several frames.');
    if (typeof Error.captureStackTrace === 'function') Error.captureStackTrace(err, guard);
    throw err;
  }
  function guard(site) {
    if (--left > 0) return;
    var t = now();
    if (stopped !== null && stopped[site] === true) { left = batch = 1; last = t; stop(site); }
    var gap = t - last;
    last = t;
    if (start < 0 || gap > GAP) {
      start = t;
      left = batch = 1;
      if (!queued) { queued = true; post(); }
      return;
    }
    var each = gap / batch;
    batch = stopped !== null ? 1 : each > 0 ? Math.max(1, Math.min(EVERY, Math.floor(STEP / each))) : EVERY;
    left = batch;
    if (t - start > BUDGET) {
      if (stopped === null) stopped = Object.create(null);
      stopped[site] = true;
      start = t;
      left = batch = 1;
      stop(site);
    }
  }
  try {
    Object.defineProperty(w, '${LOOP_GUARD}', { value: guard });
  } catch (e) {
    w.${LOOP_GUARD} = guard;
  }
})(window);`;
}
