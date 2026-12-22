/**
 * Second half of a smooth export: the finished picture track, plus its sound, copied into the
 * final file. Both are only read and written a piece at a time.
 */
import {
  AudioBufferSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MATROSKA,
  MP4,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  WEBM,
  WebMOutputFormat,
  type OutputFormat,
} from 'mediabunny';
import { audioPieces } from './audio-pieces';
import { PartFile } from './part-file';
import { containerMime, defaultAudioBitrate, type AudioCodecName, type ContainerName, type VideoCodecName } from './shared';

/** Files up to this size are assembled in memory; larger ones go through Blobs. */
export const MEMORY_LIMIT = 32 * 1024 * 1024;
/** Sound is written this far ahead of the picture, so neither waits in memory for the other. */
const LEAD_SECONDS = 1;

/**
 * MP4/MOV with the index first ("fast start": plays while it downloads) while that fits in memory.
 * Longer files have it at the end, like the files phone cameras write.
 */
export function outputFormat(container: ContainerName, bytes: number): OutputFormat {
  if (container === 'webm') return new WebMOutputFormat();
  const options = { fastStart: bytes <= MEMORY_LIMIT ? ('in-memory' as const) : (false as const) };
  return container === 'mov' ? new MovOutputFormat(options) : new Mp4OutputFormat(options);
}

export interface MuxOptions {
  container: ContainerName;
  videoCodec: VideoCodecName;
  fps: number;
  /** Length of the picture track. */
  seconds: number;
  /** Null for a file without sound. */
  sound: { buffer: AudioBuffer; codec: AudioCodecName } | null;
}

export async function mux(picture: PartFile, o: MuxOptions): Promise<Blob> {
  const input = new Input({ source: picture.source(), formats: [MP4, WEBM, MATROSKA] });
  const file = new PartFile();
  const soundBytes = o.sound ? o.seconds * (o.sound.codec === 'pcm-s16' ? 192_000 : defaultAudioBitrate(o.sound.codec) / 8) : 0;
  const output = new Output({ format: outputFormat(o.container, picture.size + soundBytes), target: file.target() });
  try {
    const track = await input.getPrimaryVideoTrack();
    const decoderConfig = track ? await track.getDecoderConfig() : null;
    if (!track || !decoderConfig) throw new Error('the encoded video could not be read back');

    const video = new EncodedVideoPacketSource(o.videoCodec);
    output.addVideoTrack(video, { frameRate: o.fps });
    let audio: AudioBufferSource | null = null;
    if (o.sound) {
      const { codec } = o.sound;
      audio = new AudioBufferSource(codec === 'pcm-s16' ? { codec } : { codec, quality: new Quality({ bitrate: defaultAudioBitrate(codec) }) });
      output.addAudioTrack(audio);
    }
    await output.start();

    const pieces = o.sound ? audioPieces(o.sound.buffer, o.seconds) : null;
    let written = 0;
    const writeSound = async (until: number): Promise<void> => {
      while (audio && pieces && written < until) {
        const next = await pieces.next();
        if (next.done) {
          written = Infinity;
          return;
        }
        await audio.add(next.value);
        written += next.value.duration;
      }
    };

    let first = true;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await writeSound(packet.timestamp + LEAD_SECONDS);
      await video.add(packet, first ? { decoderConfig } : undefined);
      first = false;
    }
    video.close();
    await writeSound(Infinity);
    audio?.close();
    await output.finalize();
    return file.toBlob(containerMime(o.container));
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  } finally {
    input.dispose();
  }
}
