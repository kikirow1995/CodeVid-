/**
 * Frame-exact encoder: canvas frames → WebCodecs (through mediabunny) → a picture-only file kept in
 * parts, which finish() muxes with the rendered sound into the final MP4, MOV or WebM.
 */
import { Output, Quality, VideoSample, VideoSampleSource } from 'mediabunny';
import { MEMORY_LIMIT, mux, outputFormat, type MuxOptions } from './mux';
import { PartFile } from './part-file';
import { probe } from './probe';
import {
  containerMime,
  defaultVideoBitrate,
  evenRound,
  exportWarn,
  type AudioCodecName,
  type ContainerName,
  type EncoderOptions,
  type FrameEncoderExt,
  type ProbeResult,
} from './shared';

/** Source and destination aspects closer than this are stretched instead of letterboxed. */
const STRETCH_TOLERANCE = 0.01;

interface EncoderSetup extends ProbeResult {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  keyFrameInterval: number;
  audio: AudioBuffer | null;
  background: string | null;
}

class Encoder implements FrameEncoderExt {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly videoCodec: ProbeResult['videoCodec'];
  readonly videoBitrate: number;
  /** Settled by finish(): a file that ends up without sound needs no sound track (nor MOV). */
  audioCodec: AudioCodecName | null;
  container: ContainerName;
  private readonly picture = new PartFile(MEMORY_LIMIT);
  private readonly output: Output;
  private readonly video: VideoSampleSource;
  private scratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  private pendingAudio: AudioBuffer | null;
  private readonly background: string | null;
  private endTime = 0;
  private added = 0;
  private state: 'open' | 'finishing' | 'done' | 'canceled' = 'open';

  constructor(o: EncoderSetup) {
    this.width = o.width;
    this.height = o.height;
    this.fps = o.fps;
    this.videoCodec = o.videoCodec;
    this.videoBitrate = o.videoBitrate;
    this.audioCodec = o.audioCodec;
    this.container = o.container;
    this.background = o.background;
    this.pendingAudio = o.audio;
    // The picture goes straight into the parts file, with its index at the end.
    this.output = new Output({ format: outputFormat(o.container === 'webm' ? 'webm' : 'mp4', Infinity), target: this.picture.target() });
    this.video = new VideoSampleSource({
      codec: o.videoCodec,
      quality: new Quality({ bitrate: o.videoBitrate, bitrateMode: 'variable' }),
      keyFrameInterval: o.keyFrameInterval,
      latencyMode: 'quality',
      // Frames are always fitted to width × height before encoding; this only guards against surprises.
      sizeChangeBehavior: 'contain',
    });
    this.output.addVideoTrack(this.video, { frameRate: o.fps });
  }

  get mime(): string {
    return containerMime(this.container);
  }

  get frames(): number {
    return this.added;
  }

  start(): Promise<void> {
    return this.output.start();
  }

  setAudio(buffer: AudioBuffer | null): void {
    this.pendingAudio = buffer;
  }

  async addFrame(canvas: HTMLCanvasElement, timestamp: number, duration: number): Promise<void> {
    if (this.state !== 'open') throw new Error(`encoder is ${this.state}`);
    const ts = Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : this.endTime;
    const dur = Number.isFinite(duration) && duration > 0 ? duration : 1 / this.fps;
    const sample = new VideoSample(this.frameSource(canvas), { timestamp: ts, duration: dur });
    try {
      await this.video.add(sample);
    } finally {
      sample.close();
    }
    this.added++;
    this.endTime = Math.max(this.endTime, ts + dur);
  }

  async finish(): Promise<Blob> {
    if (this.state !== 'open') throw new Error(`encoder is ${this.state}`);
    if (this.added === 0) throw new Error('no frames were added');
    this.state = 'finishing';
    try {
      this.video.close();
      await this.output.finalize();
      const blob = (await this.withSound()) ?? (await this.pictureOnly());
      if (blob.size === 0) throw new Error('encoder produced no data');
      this.state = 'done';
      return blob;
    } catch (err) {
      await this.cancel();
      throw err;
    } finally {
      this.release();
    }
  }

  /** Null when there is no sound, or it cannot be added: the picture took minutes and is worth keeping. */
  private async withSound(): Promise<Blob | null> {
    const buffer = this.pendingAudio;
    const codec = this.audioCodec;
    this.pendingAudio = null;
    if (!buffer || !codec) return null;
    try {
      return await this.mux({ buffer, codec });
    } catch (err) {
      exportWarn('the sound could not be added to the video', err);
      return null;
    }
  }

  private async pictureOnly(): Promise<Blob> {
    this.audioCodec = null;
    if (this.container === 'mov') this.container = 'mp4';
    // A long file (or any WebM) is complete as it is; a short MP4 gets its index moved to the front.
    if (this.container === 'webm' || this.picture.size > MEMORY_LIMIT) return this.picture.toBlob(this.mime);
    return this.mux(null);
  }

  private mux(sound: MuxOptions['sound']): Promise<Blob> {
    return mux(this.picture, { container: this.container, videoCodec: this.videoCodec, fps: this.fps, seconds: this.endTime, sound });
  }

  async cancel(): Promise<void> {
    if (this.state === 'done' || this.state === 'canceled') return;
    this.state = 'canceled';
    this.pendingAudio = null;
    this.release();
    try {
      await this.output.cancel();
    } catch {
      // already torn down
    }
  }

  private release(): void {
    if (this.scratch) {
      this.scratch.canvas.width = this.scratch.canvas.height = 0;
      this.scratch = null;
    }
  }

  /**
   * The canvas itself when it already has the output size (and no backdrop is needed); otherwise a
   * scratch canvas with the frame stretched (aspect within 1%) or letterboxed over the backdrop
   * (default black). Empty canvases encode as the backdrop.
   */
  private frameSource(canvas: HTMLCanvasElement): HTMLCanvasElement {
    const sw = canvas?.width | 0;
    const sh = canvas?.height | 0;
    if (!this.background && sw === this.width && sh === this.height) return canvas;
    if (!this.scratch) {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.height;
      const ctx = c.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('2D canvas unavailable');
      this.scratch = { canvas: c, ctx };
    }
    const { canvas: out, ctx } = this.scratch;
    const W = this.width;
    const H = this.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    if (this.background) ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, W, H);
    if (sw > 0 && sh > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const sa = sw / sh;
      const da = W / H;
      if (Math.abs(sa / da - 1) <= STRETCH_TOLERANCE) {
        ctx.drawImage(canvas, 0, 0, W, H);
      } else {
        const dw = sa > da ? W : H * sa;
        const dh = sa > da ? W / sa : H;
        ctx.drawImage(canvas, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
    }
    ctx.restore();
    return out;
  }
}

export async function createEncoder(opts: EncoderOptions): Promise<FrameEncoderExt> {
  const width = evenRound(opts.width);
  const height = evenRound(opts.height);
  const fps = Number.isFinite(opts.fps) && opts.fps > 0 ? Math.min(opts.fps, 240) : 30;
  const wantAudio = !!opts.audio || !!opts.audioLater;
  const config = await probe({ width, height, fps, container: opts.container ?? 'auto', audio: wantAudio });
  if (!config) throw new Error('WebCodecs video encoding is not available on this device');
  const bitrate =
    Number.isFinite(opts.videoBitrate) && (opts.videoBitrate as number) > 0
      ? Math.round(opts.videoBitrate as number)
      : defaultVideoBitrate(width, height, fps, config.videoCodec);
  const enc = new Encoder({
    container: config.container,
    videoCodec: config.videoCodec,
    audioCodec: wantAudio ? config.audioCodec : null,
    width,
    height,
    fps,
    videoBitrate: bitrate,
    keyFrameInterval: Number.isFinite(opts.keyFrameInterval) && (opts.keyFrameInterval as number) > 0 ? (opts.keyFrameInterval as number) : 2,
    audio: opts.audio ?? null,
    background: typeof opts.background === 'string' && opts.background ? opts.background : null,
  });
  try {
    await enc.start();
  } catch (err) {
    await enc.cancel();
    throw err;
  }
  return enc;
}
