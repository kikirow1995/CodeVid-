import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import { assembleDocument } from './assemble';
import { LOOP_GUARD, instrumentLoops, loopGuardScript } from './loop-guard';

const G = (site: string) => `${LOOP_GUARD}(${JSON.stringify(site)});`;
const parses = (code: string, module = false) => {
  parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' });
  return true;
};
const lines = (s: string) => s.split('\n').length;

describe('instrumentLoops', () => {
  it('puts a guard call at the start of every loop body, keeping line numbers', () => {
    const code = 'let n = 0;\nwhile (n < 3) {\n  n++;\n}\nfor (const k in o) {}\nfor (const v of list) { use(v); }\ndo {\n  n--;\n} while (n > 0);';
    const out = instrumentLoops(code, { file: 'main.js' });
    expect(out).toContain(`while (n < 3) {${G('main.js:2')}`);
    expect(out).toContain(`for (const k in o) {${G('main.js:5')}}`);
    expect(out).toContain(`for (const v of list) {${G('main.js:6')} use(v); }`);
    expect(out).toContain(`do {${G('main.js:7')}`);
    expect(lines(out)).toBe(lines(code));
    expect(parses(out)).toBe(true);
  });

  it('wraps single-statement and empty bodies in a block (also with ASI and nesting)', () => {
    const code = 'for (;;) x++;\nwhile (busy());\ndo step()\nwhile (more())\nwhile (a) b++\nc()\nfor (;;) for (;;) inner();\nif (k) while (j) j--; else other();';
    const out = instrumentLoops(code, { file: 'a.js' });
    expect(out).toContain(`for (;;) {${G('a.js:1')}x++;}`);
    expect(out).toContain(`while (busy()){${G('a.js:2')};}`);
    expect(out).toContain(`do {${G('a.js:3')}step()}\nwhile (more())`);
    expect(out).toContain(`while (a) {${G('a.js:5')}b++}\nc()`);
    expect(out).toContain(`for (;;) {${G('a.js:7')}for (;;) {${G('a.js:7')}inner();}}`);
    expect(out).toContain(`if (k) while (j) {${G('a.js:8')}j--;} else other();`);
    expect(lines(out)).toBe(lines(code));
    expect(parses(out)).toBe(true);
  });

  it('handles labels, for await, generators, classes and modules', () => {
    const code = [
      'outer: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { if (j) continue outer; } }',
      'async function f(s) { for await (const c of s) { await c; } }',
      'function* g() { while (true) yield 1; }',
      'class K { static { for (const x of []) x; } m() { do ; while (0); } }',
      'export const z = () => { while (0) {} };',
    ].join('\n');
    const out = instrumentLoops(code, { file: 'm.js', module: true });
    expect(out.split(LOOP_GUARD).length - 1).toBe(7);
    expect(out).toContain(`while (true) {${G('m.js:3')}yield 1;}`);
    expect(parses(out, true)).toBe(true);
  });

  it('offsets lines for inline scripts and escapes the site for HTML', () => {
    const out = instrumentLoops('\nwhile (x) {}', { file: 'a</script>.js', lineOffset: 10 });
    expect(out).toContain(`${LOOP_GUARD}("a\\u003c/script>.js:12");`);
    expect(out).not.toContain('</script');
  });

  it('leaves code without loops, or that does not parse, untouched', () => {
    const plain = 'const fortune = "while"; // do';
    expect(instrumentLoops(plain, { file: 'a.js' })).toBe(plain);
    const broken = 'while (x) {';
    expect(instrumentLoops(broken, { file: 'a.js' })).toBe(broken);
  });
});

/** Runs loopGuardScript against a fake window: controllable clock and task queue. */
function guardHarness(budgetMs = 100) {
  let t = 1000;
  const tasks: (() => void)[] = [];
  class FakeChannel {
    port1: { onmessage: null | (() => void) } = { onmessage: null };
    port2 = { postMessage: () => tasks.push(() => this.port1.onmessage?.()) };
  }
  const win: Record<string, unknown> = { performance: { now: () => t } };
  new Function('window', 'MessageChannel', loopGuardScript({ budgetMs }))(win, FakeChannel);
  const guard = win[LOOP_GUARD] as (site: string) => void;
  let ticks = 0;
  const tick = (ms: number) => {
    // Safety net: a guard that never trips must fail the test, not hang it.
    if (++ticks > 5_000_000) throw new Error('test safety: the guard never stopped the loop');
    t += ms;
  };
  /** Runs instrumented code with `tick` in scope; returns how many loop iterations ran. */
  const run = (code: string, file = 'main.js'): { iterations: number; error?: Error } => {
    const scope = { iterations: 0 };
    const body = instrumentLoops(code, { file });
    try {
      new Function(LOOP_GUARD, 'tick', 'scope', body)(guard, tick, scope);
      return { iterations: scope.iterations };
    } catch (error) {
      return { iterations: scope.iterations, error: error as Error };
    }
  };
  /** A new task: the posted reset message runs. */
  const nextTask = () => tasks.splice(0).forEach((fn) => fn());
  return { run, tick, nextTask };
}

describe('loop guard (in the frame)', () => {
  it('stops a loop that never ends and names the site', () => {
    const h = guardHarness(100);
    const r = h.run('var i = 0;\nwhile (i < 10) { scope.iterations++; tick(0.01); }');
    expect(r.error?.message).toMatch(/^Endless loop stopped: the loop at main\.js:2 ran for 0\.1 s/);
    // ~100 ms of work at 0.01 ms per iteration, checked every 64 iterations.
    expect(r.iterations).toBeGreaterThan(9000);
    expect(r.iterations).toBeLessThan(11000);
  });

  it('keeps the stopped site stopped, even in later tasks, while other loops still run', () => {
    const h = guardHarness(100);
    const endless = 'for (;;) { scope.iterations++; tick(0.05); }';
    expect(h.run(endless).error).toBeDefined();
    h.nextTask();
    const again = h.run(endless);
    expect(again.error?.message).toMatch(/main\.js:1/);
    expect(again.iterations).toBe(0);
    h.nextTask();
    const other = h.run('for (var k = 0; k < 500; k++) { scope.iterations++; }', 'other.js');
    expect(other).toEqual({ iterations: 500 });
  });

  it('measures one uninterrupted stretch: finite loops in separate tasks never add up', () => {
    const h = guardHarness(100);
    const finite = 'for (var k = 0; k < 2000; k++) { scope.iterations++; tick(0.01); }'; // 20 ms each
    for (let i = 0; i < 20; i++) {
      expect(h.run(finite).error).toBeUndefined();
      h.nextTask();
    }
    // The same work without the thread getting free in between is one 400 ms stretch.
    let error: Error | undefined;
    for (let i = 0; i < 20 && !error; i++) error = h.run(finite).error;
    expect(error?.message).toMatch(/Endless loop stopped/);
  });

  it('starts a new stretch after a long idle gap (a frozen tab resuming before the reset task)', () => {
    const h = guardHarness(100);
    expect(h.run('for (var k = 0; k < 4000; k++) { tick(0.02); }').error).toBeUndefined(); // 80 ms
    h.tick(60_000);
    expect(h.run('for (var k = 0; k < 4000; k++) { tick(0.02); }').error).toBeUndefined();
  });

  it('catches slow iterations quickly (checks every call once calls got slow)', () => {
    const h = guardHarness(100);
    const r = h.run('while (true) { scope.iterations++; tick(30); }');
    expect(r.error).toBeDefined();
    expect(r.iterations).toBeLessThan(80);
  });
});

describe('assembleDocument — loop guard', () => {
  const doc = assembleDocument({
    title: 't',
    files: {
      'index.html': { content: '<body>\n<canvas></canvas>\n<script>\nwhile (go()) {}\n</script>\n<script type="x-shader/x-fragment">for (;;) {}</script>\n</body>' },
      'main.js': { content: 'CV.after(1, function () {\n  var i = 0;\n  while (i < 10) {}\n});' },
    },
    bundles: { core: '/*CORE*/' },
    libs: [{ name: 'spin', code: 'function (n) {\n  for (let i = 0; i < n; i++) {}\n}' }],
  });

  it('installs the guard before the runtime and guards project, inline and CV.lib loops', () => {
    const { html } = doc;
    expect(html.indexOf(`Object.defineProperty(w, '${LOOP_GUARD}'`)).toBeGreaterThan(0);
    expect(html.indexOf(LOOP_GUARD)).toBeLessThan(html.indexOf('/*CORE*/'));
    expect(html).toContain(`while (i < 10) {${G('main.js:3')}}`);
    expect(html).toContain(`while (go()) {${G('index.html:4')}}`);
    expect(html).toContain(`for (let i = 0; i < n; i++) {${G('lib/spin.js:2')}}`);
    // Non-JS script types are data: left alone.
    expect(html).toContain('<script type="x-shader/x-fragment">for (;;) {}</script>');
  });

  it('syntax-checks the original code', () => {
    expect(doc.scripts.map((s) => s.code).join('\n')).not.toContain(LOOP_GUARD);
  });
});

describe('assembleDocument — without the loop guard (standalone export)', () => {
  it('leaves the code exactly as written', () => {
    const main = 'while (more()) { step(); }';
    const { html } = assembleDocument({
      title: 't',
      files: { 'main.js': { content: main }, 'index.html': { content: '<body><script>for (;;) {}</script></body>' } },
      bundles: { core: '/*CORE*/' },
      libs: [{ name: 'spin', code: 'function () { do {} while (0); }' }],
      loopGuard: false,
    });
    expect(html).not.toContain(LOOP_GUARD);
    expect(html).toContain(main);
    expect(html).toContain('<script>for (;;) {}</script>');
  });
});
