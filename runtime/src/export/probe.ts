/**
 * Picks the best encodable configuration on this device using mediabunny's WebCodecs
 * encodability checks: MP4 (H.264 + AAC) first for compatibility, then WebM (VP9/VP8/AV1 + Opus).
 */
import { Quality, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import {
  AUDIO_SAMPLE_RATE,
  defaultAudioBitrate,
  defaultVideoBitrate,
  evenRound,
  type AudioCodecName,
  type ContainerName,
  type ProbeResult,
  type VideoCodecName,
} from './shared';

export interface ProbeOptions {
  width: number;
  height: number;
  fps: number;
  container: 'mp4' | 'webm' | 'auto';
  audio: boolean;
}

const MP4_VIDEO: VideoCodecName[] = ['avc', 'hevc'];
const WEBM_VIDEO: VideoCodecName[] = ['vp9', 'vp8', 'av1'];
const MP4_AUDIO: AudioCodecName[] = ['aac', 'opus'];
const WEBM_AUDIO: AudioCodecName[] = ['opus', 'vorbis'];

const videoMemo = new Map<string, Promise<boolean>>();
const audioMemo = new Map<string, Promise<boolean>>();

/** True when WebCodecs video encoding exists here (it needs a secure context). */
export function hasVideoEncoder(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

export function hasAudioEncoder(): boolean {
  return typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';
}

export function canVideo(codec: VideoCodecName, width: number, height: number, fps: number): Promise<boolean> {
  if (!hasVideoEncoder()) return Promise.resolve(false);
  const key = `${codec}:${width}x${height}@${fps}`;
  let p = videoMemo.get(key);
  if (!p) {
    p = canEncodeVideo(codec, {
      width,
      height,
      frameRate: fps,
      quality: new Quality({ bitrate: defaultVideoBitrate(width, height, fps, codec) }),
    }).catch(() => false);
    videoMemo.set(key, p);
  }
  return p;
}

export function canAudio(codec: AudioCodecName, sampleRate = AUDIO_SAMPLE_RATE, channels = 2): Promise<boolean> {
  if (!hasAudioEncoder()) return Promise.resolve(false);
  const key = `${codec}:${sampleRate}:${channels}`;
  let p = audioMemo.get(key);
  if (!p) {
    p = canEncodeAudio(codec, {
      sampleRate,
      numberOfChannels: channels,
      quality: new Quality({ bitrate: defaultAudioBitrate(codec) }),
    }).catch(() => false);
    audioMemo.set(key, p);
  }
  return p;
}

async function firstVideo(codecs: VideoCodecName[], w: number, h: number, fps: number): Promise<VideoCodecName | null> {
  for (const c of codecs) if (await canVideo(c, w, h, fps)) return c;
  return null;
}

async function firstAudio(codecs: AudioCodecName[]): Promise<AudioCodecName | null> {
  for (const c of codecs) if (await canAudio(c)) return c;
  return null;
}

function sanitize(opts: ProbeOptions): { w: number; h: number; fps: number } {
  const fps = Number.isFinite(opts.fps) && opts.fps > 0 ? Math.min(opts.fps, 240) : 30;
  return { w: evenRound(opts.width), h: evenRound(opts.height), fps };
}

/**
 * Best encodable config, or null when WebCodecs video encoding is unavailable.
 * With `audio: true` a config whose audioCodec is null means video can be encoded here but
 * no audio codec can (e.g. iOS Safari before AudioEncoder) — the caller decides what to do.
 */
export async function probe(opts: ProbeOptions): Promise<ProbeResult | null> {
  if (!hasVideoEncoder()) return null;
  const { w, h, fps } = sanitize(opts);
  const want = opts.container === 'mp4' || opts.container === 'webm' ? opts.container : 'auto';

  const pick = async (container: ContainerName, strictAudio: boolean): Promise<ProbeResult | null> => {
    // 'auto' only accepts H.264 for MP4: HEVC MP4 is not universally playable.
    const videos = container === 'mp4' ? (want === 'auto' ? ['avc' as const] : MP4_VIDEO) : WEBM_VIDEO;
    const videoCodec = await firstVideo(videos, w, h, fps);
    if (!videoCodec) return null;
    if (!opts.audio) return { container, videoCodec, audioCodec: null };
    // 'auto' keeps MP4 to H.264 + AAC; an explicit container accepts any audio it can hold.
    const audios = container === 'mp4' ? (want === 'auto' ? ['aac' as const] : MP4_AUDIO) : WEBM_AUDIO;
    const audioCodec = await firstAudio(audios);
    if (!audioCodec && strictAudio) return null;
    return { container, videoCodec, audioCodec };
  };

  if (want === 'mp4') return (await pick('mp4', false)) ?? (await pick('webm', false));
  if (want === 'webm') return (await pick('webm', false)) ?? (await pick('mp4', false));
  // auto: a complete MP4, else a complete WebM, else the best video-only config.
  return (await pick('mp4', true)) ?? (await pick('webm', true)) ?? (await pick('mp4', false)) ?? (await pick('webm', false));
}
