/**
 * Smooth export: the piece is frame-stepped in virtual time (driver.step(1/fps)) and every
 * frame is encoded through WebCodecs, so the video is frame-exact whatever the device speed.
 * Audio is rendered offline after the video pass (every sound scheduled while stepping) and
 * muxed into the same file.
 */
import { AUDIO_SAMPLE_RATE, type ExportBundleExt, type FrameEncoderExt } from '../export/shared';
import type { FlowContext, RecordOutcome } from './flow';
import { frameCount } from './options';
import { DOM_ONLY_MESSAGE, prepareTarget } from './source';
import { RecordError, errorMessage, isSilent, offlineRenderer, speechMissing, withTimeout, yieldToHost } from './util';

/** Real ms between event-loop yields (keeps the host responsive on the same thread). */
const YIELD_EVERY_MS = 24;
/** A frame that takes longer than this to render or encode means the piece or encoder hung. */
const STEP_TIMEOUT_MS = 20000;
const ENCODE_TIMEOUT_MS = 30000;
/** Longest clock advance per pipeline step (clock.dt is clamped to 0.1 s). */
const MAX_STEP = 0.1;

/** Why smooth export cannot run here; the caller records in real time instead. */
export interface SmoothUnavailable {
  fallback: string;
}

async function renderAudio(ctx: FlowContext, seconds: number): Promise<AudioBuffer | null> {
  const render = offlineRenderer(ctx.k);
  if (!render) return null;
  try {
    const buf = await withTimeout(
      ctx.k,
      Promise.resolve(render(seconds, AUDIO_SAMPLE_RATE)),
      Math.max(30000, seconds * 4000),
      'audio rendering timed out',
    );
    return typeof AudioBuffer !== 'undefined' && buf instanceof AudioBuffer ? buf : null;
  } catch (err) {
    ctx.warn(`[CodeVid] audio could not be rendered for export (${errorMessage(err)}); the video will be silent`);
    return null;
  }
}

/** Advance the clock by dt and render once, splitting long steps so the clock never clamps. */
async function stepFrame(ctx: FlowContext, dt: number): Promise<void> {
  const { driver } = ctx.k;
  const parts = dt <= MAX_STEP ? 1 : Math.ceil(dt / MAX_STEP - 1e-9);
  for (let i = 1; i <= parts; i++) {
    await withTimeout(ctx.k, driver.step(dt / parts, i === parts), STEP_TIMEOUT_MS, `rendering stalled at ${ctx.k.clock.time.toFixed(2)} s`);
  }
}

export async function recordSmooth(ctx: FlowContext, bundle: ExportBundleExt): Promise<RecordOutcome | SmoothUnavailable> {
  const { k, req, progress } = ctx;
  progress.report('preparing', 0);

  const target = prepareTarget(k, { renderAtOutput: true, outputHeight: req.height });
  if (!target) throw new RecordError(DOM_ONLY_MESSAGE);

  const wantAudio = req.includeAudio && offlineRenderer(k) !== null;
  const config = await bundle.probe({ width: target.width, height: target.height, fps: req.fps, container: req.container, audio: wantAudio });
  if (!config) return { fallback: 'smooth export needs WebCodecs video encoding, which this browser lacks' };
  // Without any way to write sound the export stays frame-exact but silent: a real-time recording
  // would not reliably carry it either (the record frame has no user gesture to start an
  // AudioContext, and CV.audio renders smooth sessions offline only).
  const audioPass = wantAudio && !!config.audioCodec;
  progress.setAudioPass(audioPass);

  let encoder: FrameEncoderExt;
  try {
    encoder = await bundle.createEncoder({
      width: target.width,
      height: target.height,
      fps: req.fps,
      container: config.container,
      videoBitrate: req.videoBitrate,
      audioLater: audioPass,
      background: target.backdrop ?? undefined,
    });
  } catch (err) {
    // Nothing has been stepped yet, so real-time recording can still start from t = 0.
    return { fallback: `the video encoder could not start (${errorMessage(err)})` };
  }
  progress.report('preparing', 1);

  // A non-looping piece that reaches its end finishes the export there (same as real time).
  let ended = false;
  const offEnd = k.onEvent('end', () => (ended = true));
  try {
    k.driver.setManual(true);
    if (!k.clock.playing) k.clock.play();

    const total = frameCount(req.duration, req.fps);
    const dt = 1 / req.fps;
    let lastYield = k.real.now();
    for (let i = 0; i < total; i++) {
      if (ctx.stop.requested && i > 0) break;
      // Frame 0 re-renders the current (t = 0) state at the export resolution.
      await stepFrame(ctx, i === 0 ? 0 : dt);
      // The frame that reached the end lies at t = duration: frames 0 … n-1 already span it.
      if (ended && i > 0) break;
      const canvas = target.canvas();
      if (!canvas) throw new RecordError('The canvas disappeared during recording.');
      await withTimeout(k, encoder.addFrame(canvas, i * dt, dt), ENCODE_TIMEOUT_MS, 'the video encoder stopped responding');
      progress.report('video', (i + 1) / total);
      if (k.real.now() - lastYield > YIELD_EVERY_MS) {
        await yieldToHost(k);
        lastYield = k.real.now();
      }
    }

    const seconds = encoder.frames / req.fps;
    // Known only now: a piece that never made a sound gets a file without a sound track.
    let sounding = wantAudio && k.uses.audio;
    if (sounding && audioPass) {
      progress.report('audio', 0);
      const sound = await renderAudio(ctx, seconds);
      if (sound && isSilent(sound)) sounding = false;
      else encoder.setAudio(sound);
      progress.report('audio', 1);
    } else if (sounding) {
      ctx.warn('[CodeVid] this browser cannot write sound into a video; the exported video is silent');
    }

    progress.report('finalizing', 0);
    const blob = await encoder.finish();
    progress.report('finalizing', 1);
    return {
      blob,
      mime: encoder.mime,
      duration: seconds,
      width: encoder.width,
      height: encoder.height,
      method: 'smooth',
      fps: req.fps,
      audio: !sounding ? 'none' : encoder.audioCodec ? 'included' : 'unsupported',
      ...speechMissing(ctx),
    };
  } catch (err) {
    await encoder.cancel().catch(() => undefined);
    if (err instanceof RecordError) throw err;
    throw new RecordError(`Video export failed: ${errorMessage(err)}`);
  } finally {
    offEnd();
  }
}
