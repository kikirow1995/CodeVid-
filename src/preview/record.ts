/**
 * record: export a video from a hidden frame in 'record' mode. 'smooth' renders frame-exactly
 * (WebCodecs) and 'realtime' records live playback (MediaRecorder). The runtime already falls
 * back to real time when WebCodecs is missing; if a smooth export still fails on the encoder,
 * it is retried once in real time and the caller is told through onProgress's stage.
 */
import type { FrameMessage } from '../../runtime/src/bridge-protocol';
import type { PreviewProject } from '../services';
import type { RecordResult } from '../types';
import { createBoot, recordBootOptions } from './boot';
import type { PreviewContext, RecordRequest } from './context';
import { MESSAGES, abortReason, errorMessage, isAbortError, onAbort, throwIfAborted } from './errors';
import { FrameLoader, createHiddenFrame } from './frame';

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** A smooth export failed because of the encoder (worth retrying in real time), not because of the piece. */
export function smoothUnavailable(err: unknown): boolean {
  const m = errorMessage(err);
  if (/nothing to record|did not start|DOM-only/i.test(m)) return false;
  return /webcodecs|videoencoder|audioencoder|encoder|codec|video export failed/i.test(m);
}

export function toRecordResult(m: Extract<FrameMessage, { type: 'cv:record-result' }>): RecordResult {
  if (!(m.blob instanceof Blob) || m.blob.size === 0) throw new Error('The export came out empty. Try again, or try the other export method.');
  return {
    blob: m.blob,
    mime: typeof m.mime === 'string' && m.mime ? m.mime : m.blob.type || 'video/webm',
    duration: num(m.duration),
    width: num(m.width),
    height: num(m.height),
    ...recordedHow(m),
  };
}

type RecordedHow = Pick<RecordResult, 'method' | 'fps' | 'audio' | 'speechMissing'>;

/** The runtime reports how it recorded (it may fall back to real time by itself, or lack the sound). */
export function recordedHow(m: { method?: unknown; fps?: unknown; audio?: unknown; speechMissing?: unknown }): RecordedHow {
  const out: RecordedHow = {};
  if (m.method === 'smooth' || m.method === 'realtime') out.method = m.method;
  if (typeof m.fps === 'number' && Number.isFinite(m.fps) && m.fps > 0) out.fps = m.fps;
  if (m.audio === 'included' || m.audio === 'none' || m.audio === 'unsupported') out.audio = m.audio;
  if (m.speechMissing === true) out.speechMissing = true;
  return out;
}

export async function recordVideo(ctx: PreviewContext, project: PreviewProject, opts: RecordRequest): Promise<RecordResult> {
  const method = opts.method === 'realtime' ? 'realtime' : 'smooth';
  try {
    return await recordOnce(ctx, project, opts, method);
  } catch (err) {
    if (method === 'smooth' && !isAbortError(err) && !opts.signal?.aborted && smoothUnavailable(err)) {
      report(opts, 0, MESSAGES.realtimeFallback);
      return recordOnce(ctx, project, opts, 'realtime');
    }
    throw err;
  }
}

function report(opts: RecordRequest, p: number, stage: string): void {
  try {
    opts.onProgress?.(p, stage);
  } catch (err) {
    console.error('[preview] onProgress handler failed', err);
  }
}

async function recordOnce(ctx: PreviewContext, project: PreviewProject, opts: RecordRequest, method: 'smooth' | 'realtime'): Promise<RecordResult> {
  const { env } = ctx;
  const signal = opts.signal;
  throwIfAborted(signal);
  const doc = await ctx.build(project, 'record', { signal });
  const { assets } = await ctx.bootAssets(project, signal);
  throwIfAborted(signal);
  const record = recordBootOptions(opts, method);
  const boot = createBoot(project, { mode: 'record', muted: !record.includeAudio, volume: 1, autoplay: true, libs: doc.libs, assets, record });
  const iframe = createHiddenFrame(ctx.doc, 'CodeVid video export');
  const stopRunning = ctx.running(project.id);

  return new Promise<RecordResult>((resolve, reject) => {
    let done = false;
    let idle: unknown = null;
    let lastProgress = 0;
    let offAbort = () => {};
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      if (idle !== null) env.clearTimeout(idle);
      offAbort();
      loader.dispose();
      iframe.remove();
      stopRunning();
      settle();
    };
    const armIdle = () => {
      if (idle !== null) env.clearTimeout(idle);
      idle = env.setTimeout(() => {
        idle = null;
        finish(() => reject(new Error(MESSAGES.recordStalled)));
      }, ctx.timings.recordIdleMs);
    };

    const loader = new FrameLoader(iframe, env, ctx.timings, {
      message: (m) => {
        armIdle();
        switch (m.type) {
          case 'cv:record-progress':
            lastProgress = Math.min(1, Math.max(0, num(m.progress)));
            report(opts, lastProgress, typeof m.stage === 'string' ? m.stage : 'video');
            break;
          case 'cv:record-result':
            finish(() => {
              try {
                resolve(toRecordResult(m));
              } catch (err) {
                reject(err);
              }
            });
            break;
          case 'cv:record-error':
            finish(() => reject(new Error(typeof m.message === 'string' && m.message ? m.message : 'The video export failed.')));
            break;
          case 'cv:log':
            // The runtime switched to real time on its own (no WebCodecs / audio encoder here).
            if (m.entry?.level === 'warn' && /recording in real time instead/i.test(String(m.entry.text))) report(opts, lastProgress, MESSAGES.realtimeFallback);
            break;
          default:
            break;
        }
      },
      failure: (f) => finish(() => reject(new Error(f.message))),
      rebooted: () => finish(() => reject(new Error('The piece reloaded its own page during the export, so it could not be recorded.'))),
    });

    armIdle();
    offAbort = onAbort(signal, () => {
      loader.send({ type: 'host:record-stop' });
      finish(() => reject(abortReason(signal!)));
    });
    loader.start(ctx.previewUrl(), Promise.resolve({ html: doc.html, boot }));
    if (!done) (ctx.doc.body ?? ctx.doc.documentElement).appendChild(iframe);
  });
}
