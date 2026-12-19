/**
 * Frame-exact encoder: canvas frames → WebCodecs (through mediabunny) → in-memory fast-start MP4
 * or WebM, with an optional audio track muxed from a rendered AudioBuffer.
 */
import {
  AudioBufferSource,
  BufferTarget,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny';
import { fitAudio } from './audio-fit';
import { probe } from './probe';
import {
  containerMime,
  defaultAudioBitrate,
  defaultVideoBitrate,
  evenRound,
  type AudioCodecName,
  type ContainerName,
  type EncoderOptions,
  type FrameEncoderExt,
  type VideoCodecName,
} from './shared';

/** Source and destination aspects closer than this are stretched instead of letterboxed. */
const STRETCH_TOLERANCE = 0.01;

class Encoder implements FrameEncoderExt {
  readonly mime: string;
  private readonly output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget>;
  private readonly video: VideoSampleSource;
  private readonly audioSource: AudioBufferSource | null;
  private scratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  private pendingAudio: AudioBuffer | null;
  private readonly background: string | null;
  private endTime = 0;
  private added = 0;
  private state: 'open' | 'finishing' | 'done' | 'canceled' = 'open';

  constructor(
    readonly container: ContainerName,
    readonly width: number,
    readonly height: number,
    readonly fps: number,
    readonly videoCodec: VideoCodecName,
    readonly audioCodec: AudioCodecName | null,
    readonly videoBitrate: number,
    keyFrameInterval: number,
    audio: AudioBuffer | null,
    background: string | null,
  ) {
    this.mime = containerMime(container);
    this.background = background;
    this.pendingAudio = audio;
    const format = container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat();
    this.output = new Output({ format, target: new BufferTarget() });
    this.video = new VideoSampleSource({
      codec: videoCodec,
      quality: new Quality({ bitrate: videoBitrate, bitrateMode: 'variable' }),
      keyFrameInterval,
      latencyMode: 'quality',
      // Frames are always fitted to width × height before encoding; this only guards against surprises.
      sizeChangeBehavior: 'contain',
    });
    this.output.addVideoTrack(this.video, { frameRate: fps });
    if (audioCodec) {
      this.audioSource = new AudioBufferSource({
        codec: audioCodec,
        quality: new Quality({ bitrate: defaultAudioBitrate(audioCodec) }),
      });
      this.output.addAudioTrack(this.audioSource);
    } else {
      this.audioSource = null;
    }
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
      if (this.audioSource) {
        await this.audioSource.add(await fitAudio(this.pendingAudio, this.endTime));
        this.audioSource.close();
      }
      this.pendingAudio = null;
      await this.output.finalize();
      const buffer = this.output.target.buffer;
      if (!buffer) throw new Error('encoder produced no data');
      this.state = 'done';
      return new Blob([buffer], { type: this.mime });
    } catch (err) {
      await this.cancel();
      throw err;
    } finally {
      this.release();
    }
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
  const keyInterval = Number.isFinite(opts.keyFrameInterval) && (opts.keyFrameInterval as number) > 0 ? (opts.keyFrameInterval as number) : 2;
  const enc = new Encoder(
    config.container,
    width,
    height,
    fps,
    config.videoCodec,
    wantAudio ? config.audioCodec : null,
    bitrate,
    keyInterval,
    opts.audio ?? null,
    typeof opts.background === 'string' && opts.background ? opts.background : null,
  );
  try {
    await enc.start();
  } catch (err) {
    await enc.cancel();
    throw err;
  }
  return enc;
}
