/**
 * Pure helpers and extension types shared by the export bundle (codevid-export.js) and the
 * recorder (codevid.js). Keep this file free of mediabunny imports: the recorder imports it
 * and must not pull the encoder library into the always-loaded runtime bundle.
 */
import type { ExportBundle, ExportVideoOptions, FrameEncoder } from '../kernel';

/** 'mov' (QuickTime) is only used with uncompressed sound, where the browser has no audio encoder. */
export type ContainerName = 'mp4' | 'mov' | 'webm';
export type VideoCodecName = 'avc' | 'hevc' | 'vp9' | 'vp8' | 'av1';
export type AudioCodecName = 'aac' | 'opus' | 'vorbis' | 'pcm-s16';

/** Output sample rate for muxed audio (the video-industry standard). */
export const AUDIO_SAMPLE_RATE = 48000;
/** Longest side of an encoded frame. Larger requests are scaled down (H.264 level limits). */
export const MAX_ENCODE_SIDE = 3840;

/** Nearest even integer to n (min 2): H.264/HEVC need even dimensions. Same rounding as the stage. */
export function evenRound(n: number): number {
  const v = Math.round((Number.isFinite(n) ? n : 2) / 2) * 2;
  return Math.max(2, v);
}

/**
 * Even output size for a target height and aspect (width / height), with the long side capped
 * at MAX_ENCODE_SIDE.
 */
export function outputSize(height: number, aspect: number): { width: number; height: number } {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  let h = Number.isFinite(height) && height > 0 ? height : 1080;
  let w = h * a;
  const long = Math.max(w, h);
  if (long > MAX_ENCODE_SIDE) {
    const s = MAX_ENCODE_SIDE / long;
    w *= s;
    h *= s;
  }
  return { width: evenRound(w), height: evenRound(h) };
}

/** Relative bits needed per codec for the same visual quality (H.264 = 1). */
const CODEC_EFFICIENCY: Record<VideoCodecName, number> = {
  avc: 1,
  hevc: 0.7,
  vp9: 0.75,
  av1: 0.6,
  vp8: 1.15,
};

/**
 * Default video bitrate: ≈ 8 Mbps for H.264 1080p30, scaled by pixel count (exponent 0.85, so
 * small sizes keep enough bits for gradients and particles) and frame rate (exponent 0.8),
 * adjusted per codec and clamped to 0.8–60 Mbps.
 */
export function defaultVideoBitrate(width: number, height: number, fps: number, codec: string = 'avc'): number {
  const px = Math.max(1, width * height) / (1920 * 1080);
  const rate = Math.max(1, Number.isFinite(fps) ? fps : 30) / 30;
  const eff = CODEC_EFFICIENCY[codec as VideoCodecName] ?? 1;
  const bps = 8_000_000 * Math.pow(px, 0.85) * Math.pow(rate, 0.8) * eff;
  return Math.round(Math.min(60_000_000, Math.max(800_000, bps)) / 1000) * 1000;
}

/** Default audio bitrate for a codec (stereo). */
export function defaultAudioBitrate(codec: string): number {
  return codec === 'aac' ? 160_000 : 128_000;
}

/** Base MIME type for a container. */
export function containerMime(container: ContainerName): string {
  return container === 'mov' ? 'video/quicktime' : `video/${container}`;
}

/** Container implied by a MIME type (null when it is neither MP4/QuickTime nor WebM/Matroska). */
export function containerOfMime(mime: string): ContainerName | null {
  const m = mime.toLowerCase();
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm') || m.includes('matroska')) return 'webm';
  return null;
}

// ───────────────────────── Extensions of the kernel ExportBundle contract ─────────────────────────

export interface ProbeResult {
  container: ContainerName;
  videoCodec: VideoCodecName;
  audioCodec: AudioCodecName | null;
}

export interface EncoderOptions extends ExportVideoOptions {
  /**
   * Reserve an audio track whose samples arrive later through FrameEncoderExt.setAudio()
   * (the recorder renders audio after the video pass). Ignored when `audio` is given.
   */
  audioLater?: boolean;
  /** Seconds between key frames. Default 2. */
  keyFrameInterval?: number;
  /** CSS color painted behind every frame (for transparent canvases). Default none (black). */
  background?: string;
}

export interface FrameEncoderExt extends FrameEncoder {
  readonly width: number;
  readonly height: number;
  readonly videoCodec: VideoCodecName;
  /** Null when the file has no audio track (settled once finish() is done). */
  readonly audioCodec: AudioCodecName | null;
  readonly videoBitrate: number;
  /** Frames added so far. */
  readonly frames: number;
  /**
   * Audio to mux at finish(). Only meaningful when the encoder has an audio codec; it is trimmed
   * or padded with silence to the video length. null = no sound (the file gets no audio track).
   */
  setAudio(buffer: AudioBuffer | null): void;
}

export interface ToMp4Options {
  /** Conversion progress 0–1. */
  onProgress?: (p: number) => void;
  /**
   * Constant output frame rate when the video has to be re-encoded anyway (frames are repeated or
   * dropped to fit). Copied H.264 keeps its original timing. Default: keep the input's timing.
   */
  frameRate?: number;
}

export interface ExportBundleExt extends ExportBundle {
  readonly version: string;
  probe(opts: { width: number; height: number; fps: number; container: ContainerName | 'auto'; audio: boolean }): Promise<ProbeResult | null>;
  createEncoder(opts: EncoderOptions): Promise<FrameEncoderExt>;
  toMp4(blob: Blob, opts?: ToMp4Options): Promise<{ blob: Blob; mime: string }>;
  /**
   * Remux a MediaRecorder WebM (which lacks duration and cues) into a seekable WebM without
   * re-encoding. Returns the input when that fails.
   */
  fixWebm(blob: Blob): Promise<{ blob: Blob; mime: string }>;
}

/** The export bundle with its extensions, if loaded and of a compatible build. */
export function exportBundle(): ExportBundleExt | null {
  const b = (typeof window !== 'undefined' ? window.__CV_EXPORT__ : undefined) as Partial<ExportBundleExt> | undefined;
  if (!b || typeof b.probe !== 'function' || typeof b.createEncoder !== 'function' || typeof b.toMp4 !== 'function') return null;
  return b as ExportBundleExt;
}

/** Warn through the runtime's log bridge when the kernel is present (else the console). */
export function exportWarn(message: string, err?: unknown): void {
  const detail = err === undefined ? '' : `: ${err instanceof Error ? err.message : String(err)}`;
  try {
    const k = typeof window !== 'undefined' ? window.__CV_KERNEL__ : undefined;
    if (k) k.log('warn', `[CodeVid export] ${message}${detail}`);
    else console.warn(`[CodeVid export] ${message}${detail}`);
  } catch {
    // logging must never break an export
  }
}
