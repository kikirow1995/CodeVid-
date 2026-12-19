/**
 * Shapes rendered audio for muxing: 48 kHz stereo, exactly the video's length (trimmed or padded
 * with silence), non-finite samples zeroed so a buggy graph cannot corrupt the encoder.
 */
import { AUDIO_SAMPLE_RATE } from './shared';

const CHANNELS = 2;

function silent(length: number): AudioBuffer {
  return new AudioBuffer({ length, numberOfChannels: CHANNELS, sampleRate: AUDIO_SAMPLE_RATE });
}

function scrub(buf: AudioBuffer): void {
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) d[i] = 0;
  }
}

/** Copy (trim/pad) a 48 kHz stereo buffer to `length` frames. */
function resize(src: AudioBuffer, length: number): AudioBuffer {
  if (src.length === length) return src;
  const out = silent(length);
  const n = Math.min(length, src.length);
  for (let c = 0; c < CHANNELS; c++) out.getChannelData(c).set(src.getChannelData(c).subarray(0, n));
  return out;
}

/** Resample / remix through the browser's own (high-quality) resampler. */
async function render(src: AudioBuffer, length: number): Promise<AudioBuffer> {
  const Ctx: typeof OfflineAudioContext | undefined =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctx) return silent(length);
  const ctx = new Ctx(CHANNELS, length, AUDIO_SAMPLE_RATE);
  const node = ctx.createBufferSource();
  node.buffer = src;
  node.connect(ctx.destination);
  node.start(0);
  return ctx.startRendering();
}

export async function fitAudio(buffer: AudioBuffer | null | undefined, seconds: number): Promise<AudioBuffer> {
  const length = Math.max(1, Math.round(Math.max(0, seconds) * AUDIO_SAMPLE_RATE));
  if (!buffer || buffer.length === 0) return silent(length);
  const out =
    buffer.sampleRate === AUDIO_SAMPLE_RATE && buffer.numberOfChannels === CHANNELS
      ? resize(buffer, length)
      : await render(buffer, length);
  scrub(out);
  return out;
}
