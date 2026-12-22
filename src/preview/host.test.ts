import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameMessage } from '../../runtime/src/bridge-protocol';
import type { MountOptions, PreviewProject, PreviewState } from '../services';
import { MESSAGES } from './errors';
import { FRAME_ALLOW, FRAME_SANDBOX, type FrameEnv } from './frame';
import { PreviewHost, samePreviewInputs } from './host';
import { type FakeFrame, fakeIframes, flush, frameSays, info, messageEvent, project, testContext } from './testing';

let iframes: ReturnType<typeof fakeIframes>;
let container: HTMLDivElement;

beforeEach(() => {
  iframes = fakeIframes(document);
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  iframes.restore();
  container.remove();
});

const frame = (i = -1): FakeFrame => iframes.frames.at(i)!;

function setup(opts: MountOptions = {}, ctxOpts: Parameters<typeof testContext>[0] = {}, p: PreviewProject = project()) {
  const t = testContext(ctxOpts);
  const states: PreviewState[] = [];
  const recordFallback = vi.fn(async () => ({ blob: new Blob(['v']), mime: 'video/webm', duration: 1, width: 1, height: 1 }));
  const host = new PreviewHost(t.ctx, container, p, { onState: (s) => states.push(s), ...opts }, recordFallback);
  const env: FrameEnv = t.manual.env;
  return { ...t, env, host, states, recordFallback };
}

/** preview.html announces itself; the host posts host:load once the document is built. */
async function boot(env: FrameEnv, f = frame()): Promise<string> {
  frameSays(env, f, { type: 'cv:boot-ready' });
  await flush();
  const channel = f.win.boot?.channel;
  if (!channel) throw new Error('host:load was not posted');
  return channel;
}

async function start(env: FrameEnv, f = frame(), i = info()): Promise<string> {
  const channel = await boot(env, f);
  frameSays(env, f, { type: 'cv:ready', info: i });
  frameSays(env, f, { type: 'cv:started', info: i });
  return channel;
}

const errorsOf = (h: PreviewHost) => h.state.errors.map((e) => e.message);
const tick = (time: number, playing = true, duration = 8): Partial<FrameMessage> & { type: 'cv:time' } => ({ type: 'cv:time', time, duration, playing, fps: 60, frame: Math.round(time * 60) });

describe('mount and handshake', () => {
  it('mounts one sandboxed frame (no allow-same-origin) in a letterboxed stage', () => {
    const { host } = setup();
    expect(iframes.frames).toHaveLength(1);
    const el = frame().el;
    expect(el.getAttribute('sandbox')).toBe(FRAME_SANDBOX);
    expect(el.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(el.getAttribute('allow')).toBe(FRAME_ALLOW);
    expect(el.getAttribute('title')).toBe('Test piece – preview');
    expect(frame().win.url).toBe('http://app.test/preview.html');
    expect(frame().win.navigations).toBe(1);
    expect(host.iframe).toBe(el);
    const stage = container.querySelector<HTMLElement>('.cv-preview-stage')!;
    expect(stage.style.getPropertyValue('aspect-ratio')).toBe('16 / 9');
    expect(stage.contains(el)).toBe(true);
  });

  it('defers the first state notification until mount() has returned', async () => {
    const { states } = setup();
    expect(states).toHaveLength(0);
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({ status: 'loading', loadCount: 1, playing: true });
  });

  it('posts host:load only to its own frame, after that frame says boot-ready', async () => {
    const { env } = setup({}, { assets: [{ name: 'tone.wav', bytes: [1, 2, 3] }] });
    await flush();
    expect(frame().win.posted).toHaveLength(0);
    // Another window (the piece of an old frame, an extension…) cannot trigger the load.
    (env.win as unknown as EventTarget).dispatchEvent(messageEvent({}, { type: 'cv:boot-ready', v: 1 }));
    expect(frame().win.posted).toHaveLength(0);
    const channel = await boot(env);
    const [load] = frame().win.posted;
    expect(load.msg).toMatchObject({ type: 'host:load', html: '<!doctype html><title>interactive</title>' });
    expect(channel).toMatch(/^cv[0-9a-f]{24}$/);
    const b = frame().win.boot!;
    expect(b).toMatchObject({ mode: 'interactive', autoplay: true, muted: false, aspect: '16:9', seed: 42, durationHint: 8 });
    expect(load.transfer).toEqual([b.assets[0].buffer]);
  });

  it('accepts later messages only from that frame and with its channel', async () => {
    const { env, host } = setup();
    const channel = await boot(env);
    const f = frame();
    frameSays(env, f, { type: 'cv:ready', info: info({ version: 'wrong-channel' }) }, 'cv-other');
    (env.win as unknown as EventTarget).dispatchEvent(messageEvent({}, { type: 'cv:ready', channel, info: info({ version: 'other-window' }) }));
    (env.win as unknown as EventTarget).dispatchEvent(messageEvent(f.win, 'cv:ready'));
    (env.win as unknown as EventTarget).dispatchEvent(messageEvent(f.win, { type: 'cv:ready', info: info() }));
    expect(host.state.info).toBeUndefined();
    frameSays(env, f, { type: 'cv:ready', info: info() });
    expect(host.state.info?.version).toBe('test');
    expect(host.state.status).toBe('loading');
    frameSays(env, f, { type: 'cv:started', info: info() });
    expect(host.state.status).toBe('running');
  });

  it('also loads when the document is ready before the frame', async () => {
    const { env } = setup();
    await flush();
    frameSays(env, frame(), { type: 'cv:boot-ready' });
    expect(frame().win.load?.type).toBe('host:load');
  });
});

describe('state notifications', () => {
  it('throttles time updates to about 15 per second but reports play-state changes at once', async () => {
    const { env, manual, states, host } = setup();
    await start(env);
    const before = states.length;
    for (let i = 1; i <= 10; i++) {
      manual.advance(10);
      frameSays(env, frame(), tick(i / 100));
    }
    manual.advance(100);
    const timeUpdates = states.length - before;
    expect(timeUpdates).toBeGreaterThanOrEqual(1);
    expect(timeUpdates).toBeLessThanOrEqual(3);
    expect(host.state.time).toBeCloseTo(0.1);
    const n = states.length;
    frameSays(env, frame(), tick(0.2, false));
    expect(states).toHaveLength(n + 1);
    expect(states.at(-1)!.playing).toBe(false);
  });

  it('keeps notifying when an onState handler throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { env, host } = setup({ onState: () => { throw new Error('ui bug'); } });
    await start(env);
    expect(host.state.status).toBe('running');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('controls', () => {
  it('waits for cv:started, then applies the preferences that changed since the boot', async () => {
    const { env, host } = setup();
    const channel = await boot(env);
    host.pause();
    host.setMuted(true);
    host.setVolume(0.5);
    host.setRate(2);
    expect(frame().win.commands()).toEqual([]);
    expect(host.state).toMatchObject({ playing: false, muted: true });
    frameSays(env, frame(), { type: 'cv:ready', info: info() });
    frameSays(env, frame(), { type: 'cv:started', info: info() });
    expect(frame().win.commands()).toEqual([
      { type: 'host:control', action: 'pause', channel },
      { type: 'host:control', action: 'mute', channel },
      { type: 'host:control', action: 'volume', value: 0.5, channel },
      { type: 'host:control', action: 'rate', value: 2, channel },
    ]);
    host.play();
    host.setRate(100);
    expect(frame().win.commands().slice(-2)).toEqual([
      { type: 'host:control', action: 'play', channel },
      { type: 'host:control', action: 'rate', value: 16, channel },
    ]);
  });

  it('ignores a contradicting cv:time right after a local play/pause', async () => {
    const { env, manual, host } = setup();
    await start(env);
    manual.advance(1000);
    host.pause();
    frameSays(env, frame(), tick(1, true));
    expect(host.state.playing).toBe(false);
    manual.advance(500);
    frameSays(env, frame(), tick(1.5, true));
    expect(host.state.playing).toBe(true);
  });

  it('seeks forward in place and backward by reloading in a fresh frame', async () => {
    const { env, host, builds } = setup();
    const first = await start(env);
    frameSays(env, frame(), tick(2));
    host.seek(5);
    expect(frame().win.commands().at(-1)).toEqual({ type: 'host:control', action: 'seek', value: 5, channel: first });
    expect(host.state).toMatchObject({ time: 5, loadCount: 1 });
    expect(iframes.frames).toHaveLength(1);

    host.seek(1);
    expect(iframes.frames).toHaveLength(2);
    const [old, next] = iframes.frames;
    expect(old.win.commands().at(-1)).toEqual({ type: 'host:control', action: 'pause', channel: first });
    expect(next.el.style.opacity).toBe('0');
    expect(old.el.isConnected).toBe(true); // the old picture stays until the new frame starts
    expect(host.state).toMatchObject({ status: 'loading', time: 1, loadCount: 2 });

    const second = await start(env, next);
    expect(second).not.toBe(first);
    expect(next.win.boot!.startAt).toBe(1);
    expect(builds).toHaveLength(1); // same document, new boot
    expect(old.el.isConnected).toBe(false);
    expect(next.el.style.opacity).toBe('');
    expect(host.iframe).toBe(next.el);
    // A message carrying the old channel is ignored even when it comes from the new frame.
    frameSays(env, next, tick(7), first);
    expect(host.state.time).toBe(1);
  });

  it('clamps seeks to the duration and restarts from 0 when playing after the end', async () => {
    const { env, host } = setup();
    await start(env);
    frameSays(env, frame(), tick(7.5));
    host.seek(99);
    expect(frame().win.commands().at(-1)).toMatchObject({ action: 'seek', value: 8 });
    frameSays(env, frame(), { type: 'cv:ended' });
    expect(host.state).toMatchObject({ playing: false, time: 8 });
    host.play();
    expect(iframes.frames).toHaveLength(2);
    await boot(env);
    expect(frame().win.boot).toMatchObject({ autoplay: true });
    expect(frame().win.boot!.startAt).toBeUndefined();
  });

  it('reloads when the piece asks for it', async () => {
    const { env, host } = setup();
    await start(env);
    frameSays(env, frame(), { type: 'cv:request-reload', startAt: 2.5, paused: true });
    expect(host.state.loadCount).toBe(2);
    await boot(env);
    expect(frame().win.boot).toMatchObject({ startAt: 2.5, paused: true, autoplay: false });
  });
});

describe('capture', () => {
  it('sends the request once the piece runs and resolves with the frame', async () => {
    const { env, host } = setup();
    const pending = host.capture({ height: 360, format: 'image/png' });
    const channel = await start(env);
    const req = frame().win.commands().find((c) => c.type === 'host:capture');
    expect(req).toMatchObject({ type: 'host:capture', height: 360, format: 'image/png', channel });
    const blob = new Blob(['png'], { type: 'image/png' });
    frameSays(env, frame(), { type: 'cv:capture-result', id: (req as { id: string }).id, frame: { t: 1, blob, width: 640, height: 360 } });
    await expect(pending).resolves.toEqual({ t: 1, blob, width: 640, height: 360 });
  });

  it('rejects with the frame error or after the timeout', async () => {
    const { env, manual, host } = setup();
    await start(env);
    const failing = host.capture();
    const id = (frame().win.commands().at(-1) as { id: string }).id;
    frameSays(env, frame(), { type: 'cv:capture-result', id, error: 'The canvas is tainted.' });
    await expect(failing).rejects.toThrow('The canvas is tainted.');
    const slow = host.capture();
    manual.advance(15000);
    await expect(slow).rejects.toThrow(MESSAGES.captureTimeout);
  });
});

describe('failures', () => {
  it('reports a frame that never announces itself', async () => {
    const { manual, host } = setup();
    manual.advance(20000);
    expect(host.state.status).toBe('error');
    expect(host.state.errors.at(-1)).toMatchObject({ message: MESSAGES.frameNoAnswer, source: 'preview' });
    await expect(host.capture()).rejects.toThrow(MESSAGES.frameNoAnswer);
  });

  it('gives a loaded page without cv:boot-ready a shorter grace period', () => {
    const { manual, host } = setup();
    frame().el.dispatchEvent(new Event('load'));
    manual.advance(5000);
    expect(host.state.errors.at(-1)?.message).toBe(MESSAGES.frameNoAnswer);
  });

  it('reports a runtime that never posts cv:ready and a piece that never starts', async () => {
    const a = setup();
    await boot(a.env);
    a.manual.advance(20000);
    expect(a.host.state.errors.at(-1)?.message).toBe(MESSAGES.runtimeNoReady);
    a.host.destroy();

    const b = setup();
    await boot(b.env);
    frameSays(b.env, frame(), { type: 'cv:ready', info: info() });
    b.manual.advance(45000);
    expect(b.host.state).toMatchObject({ status: 'error', playing: false });
    expect(b.host.state.errors.at(-1)?.message).toBe(MESSAGES.pieceNotStarted);
  });

  it('shows why the document could not be built', async () => {
    const { host } = setup({}, { buildError: new Error(MESSAGES.runtimeOffline) });
    await flush();
    expect(host.state.status).toBe('error');
    expect(host.state.errors.at(-1)).toMatchObject({ message: MESSAGES.runtimeOffline, kind: 'start', source: 'preview' });
  });

  it('stops a piece that keeps reloading its own page', async () => {
    const { env, host } = setup();
    await start(env);
    for (let i = 0; i < 3; i++) {
      frameSays(env, frame(), { type: 'cv:boot-ready' }); // the piece navigated its frame
      await boot(env);
    }
    expect(host.state.loadCount).toBe(4);
    frameSays(env, frame(), { type: 'cv:boot-ready' });
    expect(host.state.status).toBe('error');
    expect(host.state.errors.at(-1)?.message).toBe(MESSAGES.pieceReloadLoop);
  });

  it('stops a piece that restarts itself as soon as it starts, but not one restarted by its player', async () => {
    const t = setup();
    const { env, host } = t;
    await start(env);
    // A game played for a while and restarted, again and again: fine.
    for (let i = 0; i < 6; i++) {
      t.manual.advance(4000);
      frameSays(env, frame(), { type: 'cv:request-reload', startAt: 0, paused: false });
      await start(env);
    }
    expect(host.state.status).toBe('running');
    for (let i = 0; i < 4; i++) {
      t.manual.advance(50);
      frameSays(env, frame(), { type: 'cv:request-reload', startAt: 0, paused: false });
      await start(env);
    }
    expect(host.state.status).toBe('running');
    t.manual.advance(50);
    frameSays(env, frame(), { type: 'cv:request-reload', startAt: 0, paused: false });
    expect(host.state.status).toBe('error');
    expect(host.state.errors.at(-1)).toMatchObject({ message: MESSAGES.pieceRestartLoop, kind: 'runtime' });

    host.restart();
    await start(env);
    expect(host.state.status).toBe('running');
  });

  it('removes the frame of a piece that opened another page, and starts clean on restart', async () => {
    const t = setup();
    const { env, host } = t;
    const channel = await start(env);
    const el = frame().el;
    el.dispatchEvent(new Event('load')); // preview.html
    el.dispatchEvent(new Event('load')); // the written document
    t.manual.advance(1000);
    expect(host.state.status).toBe('running');

    el.dispatchEvent(new Event('load')); // …and somewhere else
    t.manual.advance(1000);
    expect(host.state.status).toBe('error');
    expect(host.state.errors.at(-1)).toMatchObject({ message: MESSAGES.pieceNavigated, kind: 'runtime' });
    expect(el.isConnected).toBe(false);
    // The other page may know the channel: nothing it says counts.
    frameSays(env, iframes.frames[0], { type: 'cv:started', info: info() }, channel);
    expect(host.state.status).toBe('error');

    host.restart();
    await start(env);
    expect(host.state.status).toBe('running');
    expect(host.iframe.isConnected).toBe(true);
  });

  it('treats a reloaded page as a reload, not as another page', async () => {
    const t = setup();
    await start(t.env);
    for (let i = 0; i < 3; i++) frame().el.dispatchEvent(new Event('load'));
    frameSays(t.env, frame(), { type: 'cv:boot-ready' }); // location.reload() landed on preview.html again
    t.manual.advance(1000);
    expect(errorsOf(t.host)).toEqual([]);
    expect(t.host.state.loadCount).toBe(2);
  });

  it('notes which project runs, until the player is destroyed', async () => {
    const t = setup();
    expect(t.running).toEqual(['p1']);
    t.host.update(project({ id: 'p2' }));
    expect(t.running).toEqual(['p2']);
    t.host.destroy();
    expect(t.running).toEqual([]);
  });

  it('lists acorn syntax errors and drops the browser duplicates', async () => {
    const { env, host } = setup({}, { doc: { syntaxErrors: [{ file: 'main.js', line: 2, column: 11, message: 'SyntaxError: Unexpected token' }] } });
    await boot(env);
    expect(host.state.errors).toEqual([{ message: 'SyntaxError: Unexpected token', kind: 'error', source: 'main.js', line: 2, column: 11, t: 0 }]);
    frameSays(env, frame(), { type: 'cv:error', error: { message: 'Uncaught SyntaxError: Unexpected token', kind: 'error', t: 0 } });
    frameSays(env, frame(), { type: 'cv:error', error: { message: 'ReferenceError: foo is not defined', kind: 'error', source: 'other.js', line: 1, t: 0 } });
    expect(host.state.errors.map((e) => e.message)).toEqual(['SyntaxError: Unexpected token', 'ReferenceError: foo is not defined']);
  });

  it('logs assets that could not be read', async () => {
    const t = setup();
    t.ctx.bootAssets = async () => ({ assets: [], failed: ['hero.png'] });
    t.host.reload();
    await boot(t.env);
    expect(t.host.state.logs.at(-1)?.text).toMatch(/Asset "hero.png" could not be read/);
  });
});

describe('update', () => {
  it('keeps the frame for cosmetic changes, reloads at the playhead for code changes and at 0 for another project', async () => {
    const p = project();
    const { env, host, builds } = setup({}, {}, p);
    await start(env);
    host.pause();
    frameSays(env, frame(), tick(3, false));

    host.update({ ...p, title: 'Renamed' });
    expect(host.state.loadCount).toBe(1);
    expect(frame().el.getAttribute('title')).toBe('Renamed – preview');
    expect(samePreviewInputs(p, { ...p, files: { ...p.files } })).toBe(true);

    const changed = { ...p, files: { 'main.js': { path: 'main.js', content: 'CV.onDraw(() => { /* v2 */ });', updatedAt: 1 } } };
    host.update(changed);
    expect(host.state.loadCount).toBe(2);
    await boot(env);
    expect(builds.at(-1)!.project).toBe(changed);
    expect(frame().win.boot).toMatchObject({ startAt: 3, paused: true, autoplay: false });

    host.update(project({ id: 'p2', aspect: '9:16' }));
    await boot(env);
    expect(frame().win.boot!.startAt).toBeUndefined();
    expect(container.querySelector<HTMLElement>('.cv-preview-stage')!.style.getPropertyValue('aspect-ratio')).toBe('9 / 16');
  });
});

describe('recordRealtime', () => {
  const result = (blob: Blob): Partial<FrameMessage> & { type: 'cv:record-result' } => ({
    type: 'cv:record-result',
    blob,
    mime: 'video/webm',
    duration: 2,
    width: 1280,
    height: 720,
    method: 'realtime',
    fps: 30,
  });

  it('records in the visible frame, can stop early and returns to the paused player', async () => {
    const { env, host, builds } = setup();
    await start(env);
    const progress: number[] = [];
    const recording = host.recordRealtime({ duration: 4, onProgress: (p) => progress.push(p) });
    expect(iframes.frames).toHaveLength(2);
    const channel = await start(env);
    expect(builds.at(-1)!.mode).toBe('record');
    expect(frame().win.boot).toMatchObject({ mode: 'record', muted: false, autoplay: true, record: { method: 'realtime', duration: 4, fps: 30, height: 1080, includeAudio: true } });
    frameSays(env, frame(), { type: 'cv:record-progress', progress: 0.5, stage: 'video' });
    expect(progress).toEqual([0.5]);
    await expect(host.recordRealtime({})).rejects.toThrow(MESSAGES.recordBusy);
    host.stopRecording();
    expect(frame().win.commands().at(-1)).toEqual({ type: 'host:record-stop', channel });
    const blob = new Blob(['webm'], { type: 'video/webm' });
    frameSays(env, frame(), result(blob));
    await expect(recording).resolves.toEqual({ blob, mime: 'video/webm', duration: 2, width: 1280, height: 720, method: 'realtime', fps: 30 });
    expect(iframes.frames).toHaveLength(3);
    await boot(env);
    expect(frame().win.boot).toMatchObject({ mode: 'interactive', paused: true, autoplay: false });
  });

  it('applies an update that arrives while recording afterwards', async () => {
    const { env, host, builds } = setup();
    await start(env);
    const recording = host.recordRealtime({});
    await start(env);
    const next = project({ title: 'v2', durationSec: 5 });
    host.update(next);
    expect(iframes.frames).toHaveLength(2);
    frameSays(env, frame(), result(new Blob(['x'])));
    await recording;
    await boot(env);
    expect(builds.at(-1)).toMatchObject({ project: next, mode: 'interactive' });
  });

  it('sends host:record-stop and rejects when aborted', async () => {
    const { env, host } = setup();
    await start(env);
    const ac = new AbortController();
    const recording = host.recordRealtime({ signal: ac.signal });
    const channel = await start(env);
    ac.abort();
    await expect(recording).rejects.toMatchObject({ name: 'AbortError' });
    expect(iframes.frames[1].win.commands()).toContainEqual({ type: 'host:record-stop', channel });
  });

  it('fails a recording whose frame goes silent or reports an error', async () => {
    const a = setup();
    await start(a.env);
    const silent = a.host.recordRealtime({});
    await start(a.env);
    a.manual.advance(90000);
    await expect(silent).rejects.toThrow(MESSAGES.recordStalled);
    a.host.destroy();

    const b = setup();
    await start(b.env);
    const failing = b.host.recordRealtime({});
    await start(b.env);
    frameSays(b.env, frame(), { type: 'cv:record-error', message: 'Nothing to record: this piece does not draw on a canvas.' });
    await expect(failing).rejects.toThrow('Nothing to record');
  });

  it('records in a hidden frame when the player is not on screen', async () => {
    const { host, recordFallback } = setup();
    container.remove();
    await host.recordRealtime({ duration: 2 });
    expect(recordFallback).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), expect.objectContaining({ method: 'realtime', duration: 2 }));
  });
});

describe('destroy', () => {
  it('removes the frame, stops every timer and rejects pending work', async () => {
    const { env, manual, host, states } = setup();
    await start(env);
    const capture = host.capture();
    const recording = host.recordRealtime({});
    host.destroy();
    await expect(capture).rejects.toThrow(MESSAGES.closed);
    await expect(recording).rejects.toThrow(MESSAGES.closed);
    expect(container.childElementCount).toBe(0);
    expect(iframes.frames.every((f) => !f.el.isConnected)).toBe(true);
    expect(manual.pendingTimers()).toBe(0);
    const n = states.length;
    frameSays(env, iframes.frames[0], tick(3));
    host.play();
    host.seek(1);
    expect(states).toHaveLength(n);
    await expect(host.capture()).rejects.toThrow(MESSAGES.closed);
  });
});
