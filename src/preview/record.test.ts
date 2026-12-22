import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameMessage } from '../../runtime/src/bridge-protocol';
import { MESSAGES } from './errors';
import { recordVideo, smoothUnavailable } from './record';
import { type FakeFrame, fakeIframes, flush, frameSays, info, project, testContext } from './testing';

let iframes: ReturnType<typeof fakeIframes>;
beforeEach(() => {
  iframes = fakeIframes(document);
});
afterEach(() => {
  iframes.restore();
  for (const f of iframes.frames) f.el.remove();
});

const result = (blob: Blob, method: 'smooth' | 'realtime' = 'smooth'): Partial<FrameMessage> & { type: 'cv:record-result' } => ({
  type: 'cv:record-result',
  blob,
  mime: 'video/mp4',
  duration: 8,
  width: 1920,
  height: 1080,
  method,
  fps: 30,
});

async function started(t: ReturnType<typeof testContext>, f: FakeFrame): Promise<string> {
  frameSays(t.manual.env, f, { type: 'cv:boot-ready' });
  await flush();
  frameSays(t.manual.env, f, { type: 'cv:ready', info: info({ mode: 'record' }) });
  frameSays(t.manual.env, f, { type: 'cv:started', info: info({ mode: 'record' }) });
  return f.win.boot!.channel;
}

describe('record', () => {
  it('exports in a hidden record-mode frame and reports progress by stage', async () => {
    const t = testContext();
    const progress: [number, string][] = [];
    const run = recordVideo(t.ctx, project(), { onProgress: (p, stage) => progress.push([p, stage]) });
    await flush();
    const [f] = iframes.frames;
    expect(f.el.style.opacity).toBe('0');
    await started(t, f);
    expect(t.builds[0].mode).toBe('record');
    expect(f.win.boot).toMatchObject({ mode: 'record', muted: false, autoplay: true, durationHint: 8, record: { method: 'smooth', fps: 30, height: 1080, includeAudio: true, container: 'auto' } });
    expect(f.win.boot!.record!.duration).toBeUndefined(); // the runtime uses CV.duration, then durationHint
    frameSays(t.manual.env, f, { type: 'cv:record-progress', progress: 0.25, stage: 'video' });
    frameSays(t.manual.env, f, { type: 'cv:record-progress', progress: 7, stage: 'finalizing' });
    const blob = new Blob(['mp4'], { type: 'video/mp4' });
    frameSays(t.manual.env, f, result(blob));
    await expect(run).resolves.toEqual({ blob, mime: 'video/mp4', duration: 8, width: 1920, height: 1080, method: 'smooth', fps: 30 });
    expect(progress).toEqual([
      [0.25, 'video'],
      [1, 'finalizing'],
    ]);
    expect(f.el.isConnected).toBe(false);
    expect(t.manual.pendingTimers()).toBe(0);
  });

  it('says when the file lacks the sound of the piece', async () => {
    const t = testContext();
    const run = recordVideo(t.ctx, project(), {});
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], { ...result(new Blob(['v'])), audio: 'unsupported', speechMissing: true });
    await expect(run).resolves.toMatchObject({ audio: 'unsupported', speechMissing: true });
  });

  it('passes explicit options through to boot.record', async () => {
    const t = testContext();
    void recordVideo(t.ctx, project(), { method: 'realtime', duration: 6, fps: 60, height: 720, includeAudio: false, container: 'webm' }).catch(() => {});
    await flush();
    await started(t, iframes.frames[0]);
    expect(iframes.frames[0].win.boot).toMatchObject({ muted: true, record: { method: 'realtime', duration: 6, fps: 60, height: 720, includeAudio: false, container: 'webm' } });
  });

  it('retries a smooth export in real time when the encoder fails, and says so', async () => {
    const t = testContext();
    const onProgress = vi.fn();
    const run = recordVideo(t.ctx, project(), { onProgress });
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:record-error', message: 'Video export failed: VideoEncoder configuration is not supported' });
    await flush();
    expect(onProgress).toHaveBeenCalledWith(0, MESSAGES.realtimeFallback);
    expect(iframes.frames).toHaveLength(2);
    const second = iframes.frames[1];
    await started(t, second);
    expect(second.win.boot!.record!.method).toBe('realtime');
    const blob = new Blob(['webm'], { type: 'video/webm' });
    frameSays(t.manual.env, second, { ...result(blob, 'realtime'), mime: 'video/webm' });
    await expect(run).resolves.toMatchObject({ blob, mime: 'video/webm' });
  });

  it('relays the runtime switching to real time by itself', async () => {
    const t = testContext();
    const onProgress = vi.fn();
    void recordVideo(t.ctx, project(), { onProgress }).catch(() => {});
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:log', entry: { level: 'warn', text: '[CV.record] WebCodecs is unavailable; recording in real time instead', t: 0 } });
    expect(onProgress).toHaveBeenCalledWith(0, MESSAGES.realtimeFallback);
  });

  it('does not retry problems of the piece', async () => {
    const t = testContext();
    const run = recordVideo(t.ctx, project(), {});
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], { type: 'cv:record-error', message: 'Nothing to record: this piece does not draw on a canvas (DOM-only).' });
    await expect(run).rejects.toThrow(/Nothing to record/);
    expect(iframes.frames).toHaveLength(1);
  });

  it('rejects empty results and silent frames', async () => {
    const t = testContext();
    const empty = recordVideo(t.ctx, project(), {});
    await flush();
    await started(t, iframes.frames[0]);
    frameSays(t.manual.env, iframes.frames[0], result(new Blob([])));
    await expect(empty).rejects.toThrow(/came out empty/);

    const stalled = recordVideo(t.ctx, project(), {});
    await flush();
    await started(t, iframes.frames[1]);
    t.manual.advance(90000);
    await expect(stalled).rejects.toThrow(MESSAGES.recordStalled);
  });

  it('asks the frame to stop and tears down when aborted', async () => {
    const t = testContext();
    const ac = new AbortController();
    const run = recordVideo(t.ctx, project(), { signal: ac.signal });
    await flush();
    const f = iframes.frames[0];
    const channel = await started(t, f);
    ac.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.win.commands()).toEqual([{ type: 'host:record-stop', channel }]);
    expect(f.el.isConnected).toBe(false);
    expect(iframes.frames).toHaveLength(1); // no real-time retry after an abort
  });
});

describe('smoothUnavailable', () => {
  it('separates encoder trouble from problems of the piece', () => {
    expect(smoothUnavailable(new Error('Video export failed: EncodingError'))).toBe(true);
    expect(smoothUnavailable(new Error('the video encoder stopped responding'))).toBe(true);
    expect(smoothUnavailable(new Error('VideoEncoder is not defined'))).toBe(true);
    expect(smoothUnavailable(new Error('Nothing to record: this piece does not draw on a canvas (DOM-only)'))).toBe(false);
    expect(smoothUnavailable(new Error('The piece did not start, so nothing could be recorded'))).toBe(false);
    expect(smoothUnavailable(new Error('ReferenceError: x is not defined'))).toBe(false);
  });
});
