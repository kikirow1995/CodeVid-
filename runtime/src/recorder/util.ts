/** Small async helpers for the record flows. Real time only (k.real): never the virtual clock. */
import type { AudioApi, CVApi } from '../api';
import type { Kernel } from '../kernel';
import type { FlowContext } from './flow';

/** A failure whose message is shown to the user as is. */
export class RecordError extends Error {
  override name = 'RecordError';
}

/** Resolves on the next macrotask so the host (often the same thread) can process input and paint. */
export function yieldToHost(k: Kernel): Promise<void> {
  return new Promise((resolve) => k.real.setTimeout(resolve, 0));
}

/** Rejects with `message` if `p` does not settle within `ms` real milliseconds. */
export function withTimeout<T>(k: Kernel, p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = k.real.setTimeout(() => reject(new RecordError(message)), ms);
    p.then(
      (v) => {
        k.real.clearTimeout(id);
        resolve(v);
      },
      (err) => {
        k.real.clearTimeout(id);
        reject(err);
      },
    );
  });
}

/** Cooperative stop request shared by a recording, CV.recorder.stop() and host:record-stop. */
export class StopSignal {
  private listeners = new Set<() => void>();
  requested = false;

  request(): void {
    if (this.requested) return;
    this.requested = true;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // a listener must not block the others
      }
    }
    this.listeners.clear();
  }

  on(fn: () => void): () => void {
    if (this.requested) {
      fn();
      return () => {};
    }
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** CV.audio when the audio module installed (it is optional). */
export function audioApi(k: Kernel): AudioApi | null {
  try {
    const a = (k.cv as Partial<CVApi>).audio;
    return a && typeof a === 'object' ? a : null;
  } catch {
    return null;
  }
}

/** CV.audio.renderOffline (bound) when the audio module provides it. */
export function offlineRenderer(k: Kernel): AudioApi['renderOffline'] | null {
  const audio = audioApi(k);
  try {
    const fn = audio?.renderOffline;
    return typeof fn === 'function' ? fn.bind(audio) : null;
  } catch {
    return null;
  }
}

/** Nothing audible in the whole buffer (below about -80 dB). */
export function isSilent(buffer: AudioBuffer): boolean {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    if (buffer.getChannelData(c).some((v) => v > 1e-4 || v < -1e-4)) return false;
  }
  return true;
}

/** Outcome flag: lines spoken by the device's own voice are missing from the file. */
export function speechMissing({ k, req }: FlowContext): { speechMissing?: true } {
  return req.includeAudio && k.uses.speech ? { speechMissing: true } : {};
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return typeof err === 'string' ? err : 'unknown error';
}
