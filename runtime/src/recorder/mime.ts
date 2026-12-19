/** MediaRecorder MIME selection for real-time recording. */
import type { ContainerPref } from './options';

const MP4_TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4'];
const WEBM_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

/** Preference order: MP4 (H.264/AAC) first unless WebM was asked for explicitly. */
export function mimePreference(container: ContainerPref): string[] {
  return container === 'webm' ? [...WEBM_TYPES, ...MP4_TYPES] : [...MP4_TYPES, ...WEBM_TYPES];
}

/**
 * First supported type, '' when the browser cannot tell (let it choose its default), or null
 * when MediaRecorder itself is missing.
 */
export function pickRecorderMime(
  container: ContainerPref,
  recorder: { isTypeSupported?: (type: string) => boolean } | undefined,
): string | null {
  if (!recorder) return null;
  if (typeof recorder.isTypeSupported !== 'function') return '';
  for (const type of mimePreference(container)) {
    try {
      if (recorder.isTypeSupported(type)) return type;
    } catch {
      // some engines throw on codec strings they do not parse
    }
  }
  return '';
}

/** Base MIME without parameters ("video/webm;codecs=vp9" → "video/webm"). */
export function baseMime(mime: string, fallback = 'video/webm'): string {
  const m = (mime || '').split(';')[0]!.trim().toLowerCase();
  return m || fallback;
}
