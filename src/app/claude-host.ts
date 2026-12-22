/**
 * The Claude artifact host's `downloads` capability — the only way to save a file from an
 * artifact. `claude.use()` can take a long time (or never answer outside a viewer), so the
 * namespace is requested once at startup and cached; save() must then be called directly in
 * the user's click.
 */
import { hasClaudeHost } from './environment';

export interface ClaudeDownloads {
  save(file: { filename: string; data: Blob }): Promise<{ status: 'saved' | 'delivered' | string }>;
}

type ClaudeWindow = Window & { claude?: { use(name: string): Promise<unknown> } };

let request: Promise<ClaudeDownloads | null> | null = null;
let resolved: ClaudeDownloads | null | undefined;

function isDownloads(v: unknown): v is ClaudeDownloads {
  return !!v && (typeof v === 'object' || typeof v === 'function') && typeof (v as ClaudeDownloads).save === 'function';
}

/** Start asking for the downloads capability (idempotent). */
export function prefetchDownloads(): Promise<ClaudeDownloads | null> {
  if (request) return request;
  if (!hasClaudeHost()) {
    resolved = null;
    request = Promise.resolve(null);
    return request;
  }
  request = (window as ClaudeWindow)
    .claude!.use('downloads')
    .then((ns) => (isDownloads(ns) ? ns : null))
    .catch(() => null)
    .then((ns) => {
      resolved = ns;
      return ns;
    });
  return request;
}

/** The capability if it has already answered (undefined = still waiting). */
export function downloadsNow(): ClaudeDownloads | null | undefined {
  return resolved;
}

/** Human-readable message for a `downloads.save` rejection code. */
export function downloadErrorMessage(e: unknown): { message: string; quiet: boolean } {
  const code = e && typeof e === 'object' ? String((e as { code?: unknown }).code ?? '') : '';
  switch (code) {
    case 'declined':
      return { message: 'Download cancelled.', quiet: true };
    case 'too_large':
      return { message: 'That file is too large to save from Claude. Export a shorter or smaller version.', quiet: false };
    case 'not_signed': // a .mov made by the app itself: older iPhones make those (no MP4 sound encoder)
      return { message: "Claude can't save MOV videos. Export again with the Real-time method to get an MP4.", quiet: false };
    case 'rejected_extension':
    case 'extension_not_enabled':
      return { message: "Claude can't save this file type.", quiet: false };
    case 'host_unavailable':
      return { message: "This version of the Claude app can't save files. Open CodeVid in a browser or on a computer to save it.", quiet: false };
    case 'rate_limited':
      return { message: 'Too many downloads at once. Wait a moment and try again.', quiet: false };
    default:
      return { message: "Couldn't save the file from Claude. Try again in a moment.", quiet: false };
  }
}

/** For tests. */
export function resetDownloadsForTests(): void {
  request = null;
  resolved = undefined;
}
