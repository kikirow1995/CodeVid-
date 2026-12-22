/**
 * Rendered sound in one-second pieces for muxing: 48 kHz stereo, exactly the video's length
 * (trimmed or padded with silence), non-finite samples zeroed so a buggy graph cannot corrupt the
 * encoder. Piecewise, so a long soundtrack is never held twice.
 */
import { AUDIO_SAMPLE_RATE } from './shared';

const CHANNELS = 2;

/** Resample / remix through the browser's own (high-quality) resampler. */
async function render(src: AudioBuffer): Promise<AudioBuffer> {
  const Ctx: typeof OfflineAudioContext | undefined =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctx) throw new Error('the audio cannot be converted to 48 kHz here');
  const ctx = new Ctx(CHANNELS, Math.max(1, Math.ceil(src.duration * AUDIO_SAMPLE_RATE)), AUDIO_SAMPLE_RATE);
  const node = ctx.createBufferSource();
  node.buffer = src;
  node.connect(ctx.destination);
  node.start(0);
  return ctx.startRendering();
}

function pieceOf(src: AudioBuffer, from: number, length: number): AudioBuffer {
  const out = new AudioBuffer({ length, numberOfChannels: CHANNELS, sampleRate: AUDIO_SAMPLE_RATE });
  for (let c = 0; c < CHANNELS; c++) {
    const d = out.getChannelData(c);
    d.set(src.getChannelData(c).subarray(from, from + length));
    for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) d[i] = 0;
  }
  return out;
}

export async function* audioPieces(buffer: AudioBuffer, seconds: number): AsyncGenerator<AudioBuffer, void> {
  const total = Math.max(1, Math.round(Math.max(0, seconds) * AUDIO_SAMPLE_RATE));
  const src = buffer.sampleRate === AUDIO_SAMPLE_RATE && buffer.numberOfChannels === CHANNELS ? buffer : await render(buffer);
  for (let at = 0; at < total; at += AUDIO_SAMPLE_RATE) yield pieceOf(src, at, Math.min(AUDIO_SAMPLE_RATE, total - at));
}
