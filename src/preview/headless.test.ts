import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HeadlessReport } from '../../runtime/src/bridge-protocol';
import { MESSAGES } from './errors';
import { createHeadlessRunner, finalizeReport } from './headless';
import { createLimiter } from './limiter';
import { type FakeFrame, fakeIframes, flush, frameSays, info, project, testContext } from './testing';

let iframes: ReturnType<typeof fakeIframes>;
beforeEach(() => {
  iframes = fakeIframes(document);
});
afterEach(() => {
  iframes.restore();
  for (const f of iframes.frames) f.el.remove();
});

const live = () => iframes.frames.filter((f) => f.el.isConnected);

function report(over: Partial<HeadlessReport> = {}): HeadlessReport {
  return {
    ok: true,
    info: info({ mode: 'headless' }) as HeadlessReport['info'],
    errors: [],
    logs: [{ level: 'log', text: 'hello', t: 0.5 }],
    frames: [{ t: 1, blob: new Blob(['jpg'], { type: 'image/jpeg' }), width: 640, height: 360 }],
    stats: { simulated: 6, frames: 180, avgFrameMs: 2, maxFrameMs: 9, realMs: 700, blankFrames: 0, startMs: 120 },
    timedOut: false,
    ...over,
  };
}

async function started(t: ReturnType<typeof testContext>, f: FakeFrame): Promise<void> {
  frameSays(t.manual.env, f, { type: 'cv:boot-ready' });
  await flush();
  frameSays(t.manual.env, f, { type: 'cv:ready', info: info({ mode: 'headless' }) });
  frameSays(t.manual.env, f, { type: 'cv:started', info: info({ mode: 'headless' }) });
}

describe('runHeadless', () => {
  it('runs in a hidden frame inside the viewport and resolves with the runtime report', async () => {
    const t = testContext();
    const run = createHeadlessRunner(t.ctx)(project(), { duration: 3, captureTimes: [1, 2] });
    await flush();
    const [f] = iframes.frames;
    expect(f.el.parentElement).toBe(document.body);
    expect(f.el.getAttribute('aria-hidden')).toBe('true');
    expect(f.el.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
    const s = f.el.style;
    expect([s.position, s.left, s.top, s.width, s.height, s.opacity, s.pointerEvents, s.zIndex]).toEqual(['fixed', '0px', '0px', '320px', '180px', '0', 'none', '-1']);
    await started(t, f);
    expect(t.builds[0].mode).toBe('headless');
    expect(f.win.boot).toMatchObject({
      mode: 'headless',
      muted: true,
      headless: { duration: 3, captureTimes: [1, 2], captureHeight: 360, format: 'image/jpeg', quality: 0.8, fps: 30, simulateInput: true, timeoutMs: 25000 },
    });
    const sent = report();
    frameSays(t.manual.env, f, { type: 'cv:headless-result', report: sent });
    const r = await run;
    expect(r).toMatchObject({ ok: true, timedOut: false, logs: sent.logs, stats: sent.stats });
    expect(r.frames[0].blob).toBe(sent.frames[0].blob);
    expect(f.el.isConnected).toBe(false);
    expect(t.manual.pendingTimers()).toBe(0);
  });

  it('puts precise syntax errors first and marks the report not ok', async () => {
    const t = testContext({ doc: { syntaxErrors: [{ file: 'main.js', line: 2, column: 11, message: 'SyntaxError: Unexpected token' }] } });
    const run = createHeadlessRunner(t.ctx)(project());
    await flush();
    await started(t, iframes.frames[0]);
    const errors = [
      { message: 'Uncaught SyntaxError: Unexpected token', kind: 'error' as const, t: 0 },
      { message: 'TypeError: CV.stage is not a function', kind: 'error' as const, source: 'scene.js', line: 4, t: 0 },
    ];
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:headless-result', report: report({ errors }) });
    const r = await run;
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([
      { message: 'SyntaxError: Unexpected token', kind: 'error', source: 'main.js', line: 2, column: 11, t: 0 },
      { message: 'TypeError: CV.stage is not a function', kind: 'error', source: 'scene.js', line: 4, t: 0 },
    ]);
  });

  it('returns a timed-out report with everything that arrived before the deadline', async () => {
    const t = testContext({ timings: { headlessMarginMs: 1000 } });
    const run = createHeadlessRunner(t.ctx)(project(), { timeoutMs: 2000 });
    await flush();
    const [f] = iframes.frames;
    await started(t, f);
    frameSays(t.manual.env, f, { type: 'cv:error', error: { message: 'boom', kind: 'error', t: 1 } });
    frameSays(t.manual.env, f, { type: 'cv:time', time: 1.5, duration: 6, playing: true, fps: 30, frame: 45 });
    t.manual.advance(3000);
    const r = await run;
    expect(r).toMatchObject({ ok: false, timedOut: true, frames: [], stats: { simulated: 1.5 } });
    expect(r.errors.map((e) => e.message)).toEqual(['boom', 'The headless check timed out after 3 s. Look for endless loops or work that never finishes.']);
    expect(r.info.version).toBe('test');
    expect(f.el.isConnected).toBe(false);
  });

  it('says when the piece never started', async () => {
    const t = testContext({ timings: { headlessMarginMs: 0 } });
    const run = createHeadlessRunner(t.ctx)(project(), { timeoutMs: 4000 });
    await flush();
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:boot-ready' });
    await flush();
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:ready', info: info() });
    t.manual.advance(4000);
    const r = await run;
    expect(r.timedOut).toBe(true);
    expect(r.errors.at(-1)?.message).toMatch(/timed out after 4 s before the piece started/);
    expect(r.stats.startMs).toBe(-1);
  });

  it('reports a piece that reloads its own page instead of hanging', async () => {
    const t = testContext();
    const run = createHeadlessRunner(t.ctx)(project());
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:boot-ready' });
    const r = await run;
    expect(r).toMatchObject({ ok: false, timedOut: false });
    expect(r.errors.at(-1)?.message).toMatch(/reloaded its own page/);
  });

  it('reports a piece that opens another page', async () => {
    const t = testContext();
    const run = createHeadlessRunner(t.ctx)(project());
    await flush();
    await started(t, iframes.frames[0]);
    expect(t.running).toEqual(['p1']);
    for (let i = 0; i < 3; i++) iframes.frames[0].el.dispatchEvent(new Event('load'));
    t.manual.advance(1000);
    const r = await run;
    expect(r).toMatchObject({ ok: false, timedOut: false });
    expect(r.errors.at(-1)?.message).toBe(MESSAGES.pieceNavigated);
    expect(t.running).toEqual([]);
  });

  it('rejects only when the preview itself cannot run', async () => {
    const silent = testContext();
    const run = createHeadlessRunner(silent.ctx)(project());
    await flush();
    silent.manual.advance(20000);
    await expect(run).rejects.toThrow(MESSAGES.frameNoAnswer);
    expect(live()).toHaveLength(0);

    const offline = testContext({ buildError: new Error(MESSAGES.runtimeOffline) });
    await expect(createHeadlessRunner(offline.ctx)(project())).rejects.toThrow(MESSAGES.runtimeOffline);
  });

  it('runs at most two checks at once and honours abort while waiting or running', async () => {
    const t = testContext();
    const runner = createHeadlessRunner(t.ctx);
    const a = runner(project({ id: 'a' }));
    const ac = new AbortController();
    const b = runner(project({ id: 'b' }), { signal: ac.signal });
    const queued = new AbortController();
    const c = runner(project({ id: 'c' }), { signal: queued.signal });
    const d = runner(project({ id: 'd' }));
    await flush();
    expect(live()).toHaveLength(2);
    expect(t.builds.map((b) => b.project.id)).toEqual(['a', 'b']);

    queued.abort();
    await expect(c).rejects.toMatchObject({ name: 'AbortError' });

    await started(t, iframes.frames[1]);
    ac.abort();
    await expect(b).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(t.builds.map((b) => b.project.id)).toEqual(['a', 'b', 'd']);
    expect(live()).toHaveLength(2);

    for (const f of live()) {
      await started(t, f);
      frameSays(t.manual.env, f, { type: 'cv:headless-result', report: report() });
    }
    await expect(a).resolves.toMatchObject({ ok: true });
    await expect(d).resolves.toMatchObject({ ok: true });
    expect(live()).toHaveLength(0);

    const pre = new AbortController();
    pre.abort();
    await expect(runner(project(), { signal: pre.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(t.builds).toHaveLength(3);
  });
});

describe('finalizeReport', () => {
  it('validates untrusted report data', () => {
    const r = finalizeReport({ ok: true, frames: [{ t: 1, blob: 'not a blob' }, null], errors: ['x', 'x'], stats: { frames: 'many' } }, [], 1234);
    expect(r.frames).toEqual([]);
    expect(r.errors).toEqual([{ message: 'x', kind: 'error', t: 0, count: 2 }]);
    expect(r.stats).toEqual({ simulated: 0, frames: 0, avgFrameMs: 0, maxFrameMs: 0, realMs: 1234, blankFrames: 0, startMs: -1 });
    expect(r.info.version).toBe('unknown');
    expect(finalizeReport(null, [], 0)).toMatchObject({ ok: false, timedOut: false });
  });

  it('validates the reported info, so QA never reads a forged shape', () => {
    const r = finalizeReport({ ok: true, info: { uses: 'all', assetsMissing: 'hero.png', fontsFailed: [1, 'Inter'] } }, [], 10);
    expect(r.info.uses.audio).toBe(false);
    expect(r.info.assetsMissing).toEqual([]);
    expect(r.info.fontsFailed).toEqual(['Inter']);
  });
});

describe('createLimiter', () => {
  it('grants slots in order and frees them once', async () => {
    const l = createLimiter(1);
    const first = await l.acquire();
    const order: string[] = [];
    const second = l.acquire().then((r) => (order.push('second'), r));
    const third = l.acquire().then((r) => (order.push('third'), r));
    expect([l.active, l.waiting]).toEqual([1, 2]);
    first();
    first();
    (await second)();
    (await third)();
    expect(order).toEqual(['second', 'third']);
    expect([l.active, l.waiting]).toEqual([0, 0]);
  });
});
