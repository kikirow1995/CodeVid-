/**
 * Saving a file from the app, by environment:
 *   Claude artifact → the host's `downloads` capability;
 *   phones/tablets  → the Web Share sheet with the file (Save to Photos/Files, AirDrop, apps);
 *   everywhere else → an <a download> object-URL link.
 * Web Share and `downloads.save` require a fresh user gesture, so nothing asynchronous happens
 * before they are called; a share refused for lack of a gesture reports 'needs-gesture' so the
 * caller can offer a button that retries inside a new tap.
 */
import { downloadErrorMessage, downloadsNow, prefetchDownloads } from './claude-host';
import { isTouchDevice } from './environment';
import { mimeFromName } from './paths';

export type SaveStrategy = 'claude-downloads' | 'web-share' | 'download-link';

export interface SaveEnvironment {
  inClaudeApp: boolean;
  /** navigator.canShare({ files }) is true for this file. */
  canShareFiles: boolean;
  /** Phone or tablet. */
  touch: boolean;
}

export function chooseSaveStrategy(env: SaveEnvironment): SaveStrategy {
  if (env.inClaudeApp) return 'claude-downloads';
  if (env.canShareFiles && env.touch) return 'web-share';
  return 'download-link';
}

export type SaveOutcome =
  | { outcome: 'saved'; message: string }
  | { outcome: 'shared' }
  | { outcome: 'downloaded' }
  | { outcome: 'cancelled'; message?: string }
  | { outcome: 'needs-gesture' }
  | { outcome: 'unavailable'; message: string }
  | { outcome: 'failed'; message: string };

/** Strip folders and characters file systems reject; keep the extension. */
export function safeFilename(name: string, fallback = 'codevid-export'): string {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^\.+/, '').trim().slice(0, 120);
  return cleaned || fallback;
}

export function toFile(blob: Blob, filename: string): File {
  const type = blob.type || mimeFromName(filename) || 'application/octet-stream';
  if (typeof File === 'function' && blob instanceof File && blob.name === filename && blob.type === type) return blob;
  return new File([blob], filename, { type });
}

export function canShareFile(file: File): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function downloadViaLink(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser time to start reading the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const errorName = (e: unknown) => (e && typeof e === 'object' ? String((e as { name?: unknown }).name ?? '') : '');

/** Save `blob` as `filename` using the best strategy for this environment. Never throws. */
export async function saveBlob(blob: Blob, filename: string, env: { inClaudeApp: boolean }): Promise<SaveOutcome> {
  const name = safeFilename(filename);
  if (env.inClaudeApp) {
    const downloads = downloadsNow() ?? (await prefetchDownloads());
    if (!downloads) {
      return { outcome: 'unavailable', message: "Saving files isn't available here. Open CodeVid Studio in your browser to download it." };
    }
    try {
      const result = await downloads.save({ filename: name, data: blob });
      return { outcome: 'saved', message: result?.status === 'delivered' ? `Sent ${name} to Claude for download.` : `Saved ${name}.` };
    } catch (e) {
      const { message, quiet } = downloadErrorMessage(e);
      return quiet ? { outcome: 'cancelled', message } : { outcome: 'failed', message };
    }
  }

  const file = toFile(blob, name);
  const strategy = chooseSaveStrategy({ inClaudeApp: false, canShareFiles: canShareFile(file), touch: isTouchDevice() });
  if (strategy === 'web-share') {
    try {
      await navigator.share({ files: [file], title: name });
      return { outcome: 'shared' };
    } catch (e) {
      const kind = errorName(e);
      if (kind === 'AbortError') return { outcome: 'cancelled' };
      if (kind === 'NotAllowedError') return { outcome: 'needs-gesture' };
      // Other failures (unsupported type, share target error): fall back to a download.
    }
  }
  try {
    downloadViaLink(blob, name);
    return { outcome: 'downloaded' };
  } catch {
    return { outcome: 'failed', message: "Couldn't save the file. Try again, or use a different browser." };
  }
}
