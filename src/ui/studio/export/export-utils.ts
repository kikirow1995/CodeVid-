/** Export sheet helpers: output size, size estimates, remembered choices, browser support. */
import type { AspectRatio, RecordResult } from '../../../types';
import { aspectValue } from '../lib/player-layout';

export type Quality = 720 | 1080;
export type ExportFps = 30 | 60;
export type ExportMethod = 'smooth' | 'realtime';
export type ExportContainer = 'auto' | 'mp4' | 'webm';

export interface ExportPrefs {
  quality: Quality;
  fps: ExportFps;
  method: ExportMethod;
  container: ExportContainer;
  includeAudio: boolean;
}

export const DEFAULT_EXPORT_PREFS: ExportPrefs = { quality: 1080, fps: 30, method: 'smooth', container: 'auto', includeAudio: true };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** "1080p" means the short side: 1920×1080 for 16:9, 1080×1920 for 9:16, 1080×1350 for 4:5. */
export function exportDims(aspect: AspectRatio | string, quality: number): { width: number; height: number } {
  const ratio = aspectValue(aspect);
  return ratio >= 1 ? { width: even(quality * ratio), height: even(quality) } : { width: even(quality), height: even(quality / ratio) };
}

/** Rough H.264-ish size for a hint ("about 9 MB"). */
export function estimateBytes(dims: { width: number; height: number }, fps: number, seconds: number): number {
  const bitsPerPixel = fps > 30 ? 0.065 : 0.1;
  const bitsPerSecond = Math.min(24e6, Math.max(1e6, dims.width * dims.height * fps * bitsPerPixel));
  return Math.round((bitsPerSecond * Math.max(0, seconds)) / 8);
}

/** "about 2 min left" from progress after a few percent; undefined while too early to tell. */
export function etaLabel(progress: number, elapsedMs: number): string | undefined {
  if (!(progress > 0.04) || progress >= 1 || elapsedMs < 1500) return undefined;
  const left = (elapsedMs / progress) * (1 - progress);
  const s = Math.round(left / 1000);
  if (s < 5) return 'almost done';
  if (s < 60) return `about ${Math.max(5, Math.round(s / 5) * 5)} s left`;
  const m = Math.round(s / 60);
  return `about ${m} min left`;
}

export function sanitizePrefs(raw: unknown): ExportPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ExportPrefs, unknown>>;
  return {
    quality: r.quality === 720 || r.quality === 1080 ? r.quality : DEFAULT_EXPORT_PREFS.quality,
    fps: r.fps === 30 || r.fps === 60 ? r.fps : DEFAULT_EXPORT_PREFS.fps,
    method: r.method === 'smooth' || r.method === 'realtime' ? r.method : DEFAULT_EXPORT_PREFS.method,
    container: r.container === 'auto' || r.container === 'mp4' || r.container === 'webm' ? r.container : DEFAULT_EXPORT_PREFS.container,
    includeAudio: typeof r.includeAudio === 'boolean' ? r.includeAudio : DEFAULT_EXPORT_PREFS.includeAudio,
  };
}

const PREFS_KEY = 'codevid.studio.export';

export function loadExportPrefs(): ExportPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY);
    return sanitizePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_EXPORT_PREFS };
  }
}

export function saveExportPrefs(prefs: ExportPrefs): void {
  try {
    globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(sanitizePrefs(prefs)));
  } catch {
    /* private mode / storage disabled: choices just aren't remembered */
  }
}

/** Frame-perfect export renders through WebCodecs. */
export function canSmoothExport(): boolean {
  return typeof (globalThis as { VideoEncoder?: unknown }).VideoEncoder === 'function';
}

/** Without it, a smooth export with sound becomes a QuickTime file (its sound needs no encoder). */
export function canEncodeAudio(): boolean {
  return typeof (globalThis as { AudioEncoder?: unknown }).AudioEncoder === 'function';
}

/** Real-time export records the canvas with MediaRecorder. */
export function canRealtimeExport(): boolean {
  return typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder === 'function';
}

type EncoderLike = { isConfigSupported(cfg: { codec: string; width: number; height: number; framerate?: number }): Promise<{ supported?: boolean }> };
type RecorderLike = { isTypeSupported(type: string): boolean };

/** Whether this browser can write MP4 with the chosen method (resolves false on any doubt). */
export async function canWriteMp4(method: ExportMethod, dims: { width: number; height: number }, fps: number): Promise<boolean> {
  try {
    if (method === 'smooth') {
      const enc = (globalThis as { VideoEncoder?: EncoderLike }).VideoEncoder;
      if (!enc?.isConfigSupported) return false;
      for (const codec of ['avc1.640033', 'avc1.4d0033', 'avc1.42003e']) {
        const res = await enc.isConfigSupported({ codec, width: dims.width, height: dims.height, framerate: fps });
        if (res?.supported) return true;
      }
      return false;
    }
    const rec = (globalThis as { MediaRecorder?: RecorderLike }).MediaRecorder;
    if (!rec?.isTypeSupported) return false;
    return ['video/mp4;codecs=avc1', 'video/mp4;codecs=avc1.42E01E', 'video/mp4'].some((t) => rec.isTypeSupported(t));
  } catch {
    return false;
  }
}

/** What the finished video lacks and what to do about it; null when all its sound is there. */
export function missingSound(r: Pick<RecordResult, 'audio' | 'speechMissing' | 'method'>, inClaudeApp = false): { text: string; voice: boolean } | null {
  if (r.audio === 'unsupported') {
    const advice = r.method === 'realtime' ? 'Try the Smooth method, or another browser.' : 'Try the Real-time method, or another browser.';
    return { text: `This video has no sound, because this browser couldn’t add it. ${advice}`, voice: false };
  }
  if (r.speechMissing) {
    const advice = inClaudeApp ? 'Upload a recording and ask Claude to use it, or use CodeVid in your browser with a voice service.' : 'Add a voice service, then ask for the narration again.';
    return { text: `The narration isn’t in this video. Your device’s own voice spoke it, and that can’t be recorded. ${advice}`, voice: true };
  }
  return null;
}

/** The line under the Format choice: what file this will be, and what to do when that's a problem. */
export function formatHint(o: {
  container: ExportContainer;
  method: ExportMethod;
  /** Whether MP4 can be written this way (null: not known yet). */
  mp4: boolean | null;
  /** Smooth export with sound where the browser can't encode audio: a MOV file (older iPhones). */
  mov: boolean;
  inClaudeApp: boolean;
  realtimeOk: boolean;
}): string {
  if (o.container === 'webm') return 'WebM is smaller but some apps (and iPhones) can’t play it.';
  if (o.mp4 === false) {
    return o.container === 'mp4'
      ? 'This browser can’t write MP4 with this method. Try the other method, or pick Auto to get WebM.'
      : 'This browser can’t write MP4 here, so you’ll get WebM.';
  }
  if (o.mov && o.inClaudeApp) {
    return `With sound, Smooth writes a MOV file on this device, and Claude can’t save those. ${o.realtimeOk ? 'Pick Real-time to get an MP4.' : 'Turn off “Include audio”, or export with CodeVid open in your browser.'}`;
  }
  if (o.mov) return 'With sound, this browser writes a MOV file. Photos and most apps open it.';
  return 'MP4 plays everywhere and is best for sharing.';
}

/** "MP4" / "WebM" from a mime type. */
export function formatName(mime: string): string {
  if (/mp4/i.test(mime)) return 'MP4';
  if (/quicktime/i.test(mime)) return 'MOV';
  if (/webm/i.test(mime)) return 'WebM';
  if (/html/i.test(mime)) return 'HTML';
  return mime.split('/')[1]?.split(';')[0]?.toUpperCase() || 'File';
}
