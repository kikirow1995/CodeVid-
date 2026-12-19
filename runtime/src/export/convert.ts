/**
 * Post-processing of MediaRecorder output with mediabunny's Conversion:
 *   toMp4   — any recording → fast-start MP4 with H.264 (+ AAC, or Opus when AAC cannot be encoded).
 *             H.264 input is copied without re-encoding (this also turns MediaRecorder's fragmented
 *             MP4 into a regular one); VP8/VP9/AV1 input is transcoded, at a constant frame rate
 *             when one is given (MediaRecorder timestamps frames as they arrive, so its output is
 *             variable-rate, which some editors handle badly).
 *   fixWebm — remux a MediaRecorder WebM (no duration, no cues) into a seekable WebM, no re-encode
 * Both return the input unchanged on any failure: a playable original beats an error.
 */
import {
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  WEBM,
  WebMOutputFormat,
  type ConversionAudioOptions,
  type InputFormat,
} from 'mediabunny';
import { canAudio, canVideo } from './probe';
import { defaultAudioBitrate, defaultVideoBitrate, evenRound, exportWarn, type ToMp4Options } from './shared';

const INPUT_FORMATS = [MP4, QTFF, WEBM, MATROSKA];

type Result = { blob: Blob; mime: string };

function isIsobmff(format: InputFormat): boolean {
  return format === MP4 || format === QTFF;
}

/** The input as-is, labelled by its sniffed container when known (Blob.type can be empty). */
function passthrough(blob: Blob, format: InputFormat | null = null): Result {
  if (format) return { blob, mime: isIsobmff(format) ? 'video/mp4' : 'video/webm' };
  return { blob, mime: (blob.type || 'video/webm').split(';')[0]!.trim() };
}

/** Average frame rate from the stream's packets (MediaRecorder output is variable-rate). */
async function frameRateOf(input: Input): Promise<number> {
  try {
    const track = await input.getPrimaryVideoTrack();
    const fps = track ? (await track.computeFrameRateMetrics()).bestGuessFrameRate : NaN;
    return Number.isFinite(fps) && fps > 1 && fps < 241 ? fps : 30;
  } catch {
    return 30;
  }
}

/** A usable constant output rate, or null to keep the input's timing. */
function constantRate(fps: unknown): number | null {
  return typeof fps === 'number' && Number.isFinite(fps) && fps >= 1 && fps <= 240 ? fps : null;
}

export async function toMp4(blob: Blob, opts: ToMp4Options = {}): Promise<Result> {
  if (!(blob instanceof Blob) || blob.size === 0) return passthrough(blob);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const cfr = constantRate(opts.frameRate);
  const input = new Input({ source: new BlobSource(blob), formats: INPUT_FORMATS });
  let format: InputFormat | null = null;
  try {
    format = await input.getFormat();
    const video = await input.getPrimaryVideoTrack();
    if (!video) return passthrough(blob, format);
    const videoCodec = await video.getCodec();
    const displayWidth = await video.getDisplayWidth();
    const displayHeight = await video.getDisplayHeight();
    const width = evenRound(displayWidth);
    const height = evenRound(displayHeight);
    // H.264 at even dimensions is copied packet for packet (any quality/size option forces a re-encode).
    const copyVideo = videoCodec === 'avc' && width === displayWidth && height === displayHeight;
    const fps = copyVideo ? 30 : (cfr ?? (await frameRateOf(input)));
    // Without an H.264 encoder an "MP4" would hold VP8/VP9 and help nobody: keep the original.
    if (!copyVideo && !(await canVideo('avc', width, height, Math.round(fps)))) {
      return passthrough(blob, format);
    }

    const audioTrack = await input.getPrimaryAudioTrack();
    const sourceAudio = audioTrack ? await audioTrack.getCodec() : null;
    let audio: ConversionAudioOptions | undefined;
    if (audioTrack) {
      if (sourceAudio === 'aac') audio = {};
      else if (await canAudio('aac')) audio = { codec: 'aac', quality: new Quality({ bitrate: defaultAudioBitrate('aac') }) };
      else if (sourceAudio === 'opus') audio = {}; // MP4 holds Opus; copy it
      else if (await canAudio('opus')) audio = { codec: 'opus', quality: new Quality({ bitrate: defaultAudioBitrate('opus') }) };
      else audio = { discard: true };
    }

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: copyVideo
        ? {}
        : {
            codec: 'avc',
            width,
            height,
            fit: 'contain',
            quality: new Quality({ bitrate: defaultVideoBitrate(width, height, fps, 'avc') }),
            keyFrameInterval: 2,
            ...(cfr !== null ? { frameRate: cfr } : {}),
          },
      audio,
      showWarnings: false,
    });
    if (!conversion.isValid) return passthrough(blob, format);
    if (onProgress) {
      conversion.onProgress = (p) => {
        try {
          onProgress(Math.min(1, Math.max(0, p)));
        } catch {
          // a throwing progress callback must not fail the conversion
        }
      };
    }
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer || buffer.byteLength === 0) return passthrough(blob, format);
    return { blob: new Blob([buffer], { type: 'video/mp4' }), mime: 'video/mp4' };
  } catch (err) {
    exportWarn('MP4 conversion failed, keeping the original recording', err);
    return passthrough(blob, format);
  } finally {
    input.dispose();
  }
}

export async function fixWebm(blob: Blob): Promise<Result> {
  if (!(blob instanceof Blob) || blob.size === 0) return passthrough(blob);
  const input = new Input({ source: new BlobSource(blob), formats: INPUT_FORMATS });
  let format: InputFormat | null = null;
  try {
    format = await input.getFormat();
    if (isIsobmff(format)) return passthrough(blob, format);
    const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
    const conversion = await Conversion.init({ input, output, tracks: 'primary', copy: { mode: 'forced' }, showWarnings: false });
    if (!conversion.isValid) return passthrough(blob, format);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer || buffer.byteLength === 0) return passthrough(blob, format);
    return { blob: new Blob([buffer], { type: 'video/webm' }), mime: 'video/webm' };
  } catch (err) {
    exportWarn('WebM remux failed, keeping the original recording', err);
    return passthrough(blob, format);
  } finally {
    input.dispose();
  }
}
