/**
 * Picks the best encodable configuration on this device using mediabunny's WebCodecs
 * encodability checks: MP4 (H.264 + AAC) first for compatibility, then WebM (VP9/VP8/AV1 + Opus),
 * then QuickTime (H.264 + uncompressed sound), which needs no audio encoder: iPhones had none
 * before Safari 26, and play it everywhere.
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
  container: ContainerName | 'auto';
  audio: boolean;
}

interface Choice {
  container: ContainerName;
  video: VideoCodecName[];
  audio: AudioCodecName[];
}

/** 'auto' sticks to what plays everywhere: no HEVC, no Opus in MP4. */
const AUTO_MP4: Choice = { container: 'mp4', video: ['avc'], audio: ['aac'] };
const AUTO_MOV: Choice = { container: 'mov', video: ['avc'], audio: ['pcm-s16'] };
const MP4: Choice = { container: 'mp4', video: ['avc', 'hevc'], audio: ['aac', 'opus'] };
const MOV: Choice = { container: 'mov', video: ['avc', 'hevc'], audio: ['pcm-s16'] };
const WEBM: Choice = { container: 'webm', video: ['vp9', 'vp8', 'av1'], audio: ['opus', 'vorbis'] };

/** Best first. A choice without sound only counts once none of them can carry it. */
const ORDER: Record<ProbeOptions['container'], Choice[]> = {
  auto: [AUTO_MP4, WEBM, AUTO_MOV],
  mp4: [MP4, MOV, WEBM],
  mov: [MOV, MP4],
  webm: [WEBM, MP4, MOV],
};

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
  if (codec === 'pcm-s16') return Promise.resolve(true); // written as it is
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
 * With `audio: true` a config whose audioCodec is null means the picture can be encoded here but
 * the sound cannot; the caller decides what to do.
 */
export async function probe(opts: ProbeOptions): Promise<ProbeResult | null> {
  if (!hasVideoEncoder()) return null;
  const { w, h, fps } = sanitize(opts);
  const order = ORDER[opts.container] ?? ORDER.auto;
  if (opts.audio) {
    for (const c of order) {
      const videoCodec = await firstVideo(c.video, w, h, fps);
      const audioCodec = videoCodec ? await firstAudio(c.audio) : null;
      if (videoCodec && audioCodec) return { container: c.container, videoCodec, audioCodec };
    }
  }
  for (const c of order) {
    const videoCodec = await firstVideo(c.video, w, h, fps);
    if (videoCodec) return { container: c.container === 'mov' ? 'mp4' : c.container, videoCodec, audioCodec: null };
  }
  return null;
}
