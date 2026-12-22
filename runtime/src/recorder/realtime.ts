/**
 * Real-time recording: MediaRecorder captures what plays (canvas + CV.audio mix) as it plays.
 * Works without WebCodecs; frame timing follows the device (heavy pieces can drop frames).
 * With the export bundle loaded, the result is normalized to a fast-start H.264 MP4 (or, when
 * WebM is wanted or H.264 cannot be encoded, remuxed into a seekable WebM).
 */
import { containerOfMime, defaultVideoBitrate, type ExportBundleExt } from '../export/shared';
import type { Kernel } from '../kernel';
import type { FlowContext, RecordOutcome, SoundOutcome } from './flow';
import { tapAudio } from './audio-tap';
import { baseMime, pickRecorderMime } from './mime';
import { DOM_ONLY_MESSAGE, MirrorCanvas, prepareTarget, type CaptureTarget } from './source';
import { RecordError, audioApi, errorMessage, speechMissing, withTimeout } from './util';

export interface RealtimeOptions {
  /** Record mode: render the stage at the export height and play from the current (t = 0) frame. */
  boot: boolean;
  /** Output height; null = the live canvas height (capped at 1080). */
  outputHeight: number | null;
}

type CaptureCanvas = HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };

const AUDIO_BPS = 128000;
/** Real ms without a rendered frame (while playing and visible) after which the recording ends. */
const STALL_MS = 5000;
/** Real seconds allowed per recorded second: slow pieces render below real time (dt is clamped). */
const SLOWEST_RATE = 4;

/**
 * Ends a recording whose render loop stalled or crawls (a stuck piece, a throttled frame), so
 * recording never hangs. Paused or hidden time counts as neither stalling nor running.
 */
class Watchdog {
  private timer = 0;
  private lastFrame: number;
  private lastTick: number;
  private active = 0;

  constructor(
    private readonly k: Kernel,
    private readonly limitMs: number,
    private readonly onTrip: (reason: string) => void,
  ) {
    this.lastFrame = this.lastTick = k.real.now();
    this.timer = k.real.setTimeout(this.tick, 1000);
  }

  frame(): void {
    this.lastFrame = this.k.real.now();
  }

  private readonly tick = (): void => {
    this.timer = 0;
    const now = this.k.real.now();
    const running = this.k.clock.playing && !(typeof document !== 'undefined' && document.hidden);
    if (running) this.active += now - this.lastTick;
    else this.lastFrame = now;
    this.lastTick = now;
    if (running && now - this.lastFrame > STALL_MS) return this.onTrip('the piece stopped rendering');
    if (this.active > this.limitMs) return this.onTrip('the piece renders far slower than real time');
    this.timer = this.k.real.setTimeout(this.tick, 1000);
  };

  dispose(): void {
    if (this.timer) this.k.real.clearTimeout(this.timer);
    this.timer = 0;
  }
}

/** Everything a capture allocates, released by recordRealtime whatever happens. */
interface Owned {
  tracks: MediaStreamTrack[];
  disposers: (() => void)[];
}

/**
 * Adds a continuous tap of the CV.audio mix (see audio-tap.ts); the module's own nodes stay
 * untouched. True when the recording has a sound track.
 */
function attachAudio(ctx: FlowContext, stream: MediaStream, owned: Owned): boolean {
  const audio = audioApi(ctx.k);
  if (!audio) return false;
  const tap = tapAudio(audio, ctx.warn);
  if (!tap) return false;
  owned.disposers.push(() => tap.dispose());
  try {
    for (const track of tap.tracks) stream.addTrack(track);
  } catch (err) {
    ctx.warn(`[CodeVid] the audio mix could not be attached to the recording (${errorMessage(err)})`);
    return false;
  }
  try {
    // A suspended context records silence; resuming may still need a user gesture (then the clip is silent).
    if (!audio.unlocked) void Promise.resolve(audio.unlock()).catch(() => undefined);
  } catch {
    // the audio module unlocks on the next gesture by itself
  }
  return true;
}

/** Judged at the end: the context may have been unlocked, and the first sound played, meanwhile. */
function soundOf(ctx: FlowContext, attached: boolean): SoundOutcome {
  if (!ctx.req.includeAudio || !ctx.k.uses.audio) return 'none';
  return attached && audioApi(ctx.k)?.unlocked ? 'included' : 'unsupported';
}

function createRecorder(MR: typeof MediaRecorder, stream: MediaStream, mime: string, videoBitsPerSecond: number): MediaRecorder {
  try {
    return new MR(stream, { mimeType: mime || undefined, videoBitsPerSecond, audioBitsPerSecond: AUDIO_BPS });
  } catch {
    return new MR(stream);
  }
}

/** Runs MediaRecorder until the duration is reached, the piece ends, or a stop is requested. */
async function capture(
  ctx: FlowContext,
  opts: RealtimeOptions,
  target: CaptureTarget,
  mirror: MirrorCanvas,
  MR: typeof MediaRecorder,
  mime: string,
  owned: Owned,
): Promise<{ blob: Blob; elapsed: number; audio: SoundOutcome }> {
  const { k, req, progress, stop } = ctx;
  const canvas = mirror.canvas as CaptureCanvas;
  if (typeof canvas.captureStream !== 'function') {
    throw new RecordError('This browser cannot capture a canvas as video (canvas.captureStream is unavailable).');
  }
  mirror.paint();
  const stream = canvas.captureStream(req.fps);
  owned.tracks.push(...stream.getTracks());
  const attached = req.includeAudio && attachAudio(ctx, stream, owned);

  const bitrate = req.videoBitrate ?? defaultVideoBitrate(target.width, target.height, req.fps, mime.includes('mp4') ? 'avc' : 'vp9');
  const rec = createRecorder(MR, stream, mime, bitrate);
  const chunks: Blob[] = [];
  let recError: unknown = null;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (finish = resolve));
  const stopped = new Promise<void>((resolve) => rec.addEventListener('stop', () => resolve(), { once: true }));
  rec.addEventListener('dataavailable', (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  });
  rec.addEventListener('error', (e) => {
    recError = (e as Event & { error?: unknown }).error ?? new Error('MediaRecorder error');
    finish();
  });

  const startEngine = k.clock.engineTime;
  const endSlack = 0.25 / req.fps;
  let elapsed = 0;
  let tripped = false;
  let watchdog: Watchdog | null = null;
  const offs: (() => void)[] = [];
  try {
    offs.push(
      k.driver.onFrameEnd(() => {
        watchdog?.frame();
        mirror.paint();
        elapsed = k.clock.engineTime - startEngine;
        progress.report('video', elapsed / req.duration);
        if (elapsed >= req.duration - endSlack) finish();
      }),
      k.onEvent('end', finish),
      // Only playing time is recorded: pausing the piece pauses the recording.
      k.onEvent('pause', () => {
        if (rec.state === 'recording') rec.pause();
      }),
      k.onEvent('play', () => {
        if (rec.state === 'paused') rec.resume();
      }),
      stop.on(finish),
    );
    rec.start();
    progress.report('preparing', 1);
    watchdog = new Watchdog(k, req.duration * 1000 * SLOWEST_RATE + 10000, (reason) => {
      tripped = true;
      ctx.warn(`[CodeVid] ${reason}; the recording ends at ${elapsed.toFixed(1)} s`);
      finish();
    });
    if (opts.boot) k.driver.setManual(false);
    if (!k.clock.playing) k.clock.play();
    await done;
  } finally {
    for (const off of offs) off();
    watchdog?.dispose();
    if (rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // already stopping
      }
    }
  }
  await withTimeout(k, stopped, 10000, 'the recorder did not finish');
  if (recError) throw new RecordError(`Recording failed: ${errorMessage(recError)}`);
  if (tripped && elapsed <= 0) {
    throw new RecordError('Nothing was recorded: the piece did not render any frame (is it stuck, or was the preview hidden?).');
  }
  const blob = new Blob(chunks, { type: baseMime(rec.mimeType || mime) });
  if (blob.size === 0) {
    throw new RecordError(
      stop.requested
        ? 'The recording was stopped before anything was recorded.'
        : 'The recording came out empty (the browser produced no video data).',
    );
  }
  return { blob, elapsed: Math.max(0, Math.min(elapsed, req.duration)), audio: soundOf(ctx, attached) };
}

/**
 * MediaRecorder output is a WebM without duration/cues or a fragmented MP4 (Chromium's may even
 * hold VP9). Unless WebM was asked for, normalize it to a fast-start H.264 MP4 (copied when it
 * already is H.264, else re-encoded at a constant req.fps); whatever stays WebM is at least
 * remuxed to be seekable.
 */
async function postProcess(ctx: FlowContext, blob: Blob, bundle: ExportBundleExt | null): Promise<{ blob: Blob; mime: string }> {
  const { req, progress } = ctx;
  let out = { blob, mime: blob.type };
  progress.report('finalizing', 0);
  if (bundle) {
    if (req.container !== 'webm') {
      out = await bundle.toMp4(out.blob, { onProgress: (p) => progress.report('finalizing', p * 0.95), frameRate: req.fps });
    }
    if (containerOfMime(out.mime) === 'webm' && typeof bundle.fixWebm === 'function') out = await bundle.fixWebm(out.blob);
  }
  progress.report('finalizing', 1);
  return out;
}

export async function recordRealtime(ctx: FlowContext, opts: RealtimeOptions, bundle: ExportBundleExt | null): Promise<RecordOutcome> {
  const { k, req, progress } = ctx;
  progress.setAudioPass(false);
  progress.report('preparing', 0);

  const target = prepareTarget(k, { renderAtOutput: opts.boot, outputHeight: opts.outputHeight });
  if (!target) throw new RecordError(DOM_ONLY_MESSAGE);
  const MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined;
  const mime = pickRecorderMime(req.container, MR);
  if (!MR || mime === null) throw new RecordError('This browser cannot record video in real time (MediaRecorder is unavailable).');
  // Re-render the current frame at the export resolution so the first captured frame is not blank.
  if (opts.boot && k.driver.manual) await withTimeout(k, k.driver.step(0, true), 20000, 'rendering stalled');

  const mirror = new MirrorCanvas(target);
  const owned: Owned = { tracks: [], disposers: [] };
  let recorded: Awaited<ReturnType<typeof capture>>;
  try {
    recorded = await capture(ctx, opts, target, mirror, MR, mime, owned);
  } finally {
    for (const track of owned.tracks) track.stop();
    for (const dispose of owned.disposers) dispose();
    mirror.dispose();
  }
  const out = await postProcess(ctx, recorded.blob, bundle);
  return {
    blob: out.blob,
    mime: out.mime,
    duration: recorded.elapsed,
    width: target.width,
    height: target.height,
    method: 'realtime',
    fps: req.fps,
    audio: recorded.audio,
    ...speechMissing(ctx),
  };
}
