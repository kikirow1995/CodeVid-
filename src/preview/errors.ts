/** Error helpers and the user-facing messages of the preview host. */

export const MESSAGES = {
  runtimeOffline: 'The preview runtime could not be downloaded. Check your connection, then try again.',
  runtimeMissing: (file: string, detail: string) =>
    `The preview runtime is missing from this installation (${file}: ${detail}). Reload the app to update it.`,
  frameNoAnswer: 'The preview runtime could not load. Check your connection, then tap Reload.',
  runtimeNoReady: 'The preview runtime did not start. Reload the app; if it keeps happening, clear the site data and reinstall it.',
  pieceNotStarted: 'The piece took too long to start. Check the errors below, then tap Reload.',
  pieceReloadLoop: 'The piece keeps reloading its own page. Remove location.reload() from the code and use the CV clock to restart instead.',
  pieceRestartLoop: 'The piece restarts itself as soon as it starts, over and over. Check what calls CV.clock.restart() or CV.clock.seek().',
  pieceNavigated: "The piece tried to open another web page, which the preview doesn't allow. Remove the location change or page refresh from the code.",
  captureTimeout: 'Capturing a frame took too long. Try again once the preview is playing.',
  closed: 'The preview was closed.',
  recordBusy: 'A recording is already running. Stop it first.',
  recordStalled: 'The export stopped responding. Try a shorter clip, a lower resolution or the real-time method.',
  recordFrameGone: 'The export frame stopped answering. Try again.',
  realtimeFallback: "Smooth export isn't supported on this device, so the video is recorded in real time instead.",
} as const;

export function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

/** The signal's reason when it is an Error, else a standard AbortError. */
export function abortReason(signal: AbortSignal): unknown {
  return signal.reason instanceof Error || signal.reason instanceof DOMException ? signal.reason : abortError();
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error || err instanceof DOMException) return err.message || err.name;
  return typeof err === 'string' ? err : 'Unknown error';
}

/** Run `fn` when `signal` aborts; returns the unsubscribe function. */
export function onAbort(signal: AbortSignal | undefined, fn: () => void): () => void {
  if (!signal) return () => {};
  if (signal.aborted) {
    fn();
    return () => {};
  }
  signal.addEventListener('abort', fn, { once: true });
  return () => signal.removeEventListener('abort', fn);
}

/** Reject with the abort reason as soon as `signal` aborts. */
export function raceAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const off = onAbort(signal, () => reject(abortReason(signal)));
    p.then(
      (v) => {
        off();
        resolve(v);
      },
      (e) => {
        off();
        reject(e);
      },
    );
  });
}
