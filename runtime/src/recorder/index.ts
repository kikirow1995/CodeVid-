/**
 * CV.recorder and the record-mode flow.
 *
 *   boot.mode === 'record' → after 'started': smooth (frame-stepped WebCodecs export, default) or
 *   realtime (MediaRecorder) per boot.record; posts cv:record-progress … cv:record-result or
 *   cv:record-error. host:record-stop (or CV.recorder.stop()) ends the recording early and still
 *   delivers what was recorded.
 *
 *   CV.recorder.record() from project code in an interactive session records what is playing,
 *   in real time, from the current moment (see runtime/docs/recorder.md).
 */
import type { RecorderApi } from '../api';
import type { Kernel } from '../kernel';
import { exportBundle } from '../export/shared';
import type { FlowContext, RecordOutcome } from './flow';
import { resolveDuration, resolveRecordOptions, type ResolvedRecord } from './options';
import { ProgressReporter, type RecordStage } from './progress';
import { recordRealtime } from './realtime';
import { recordSmooth } from './smooth';
import { RecordError, StopSignal, errorMessage, yieldToHost } from './util';

type RecordOptions = NonNullable<Parameters<RecorderApi['record']>[0]>;
type RecordResult = Awaited<ReturnType<RecorderApi['record']>>;

/** Give up waiting for 'started' after this long (the core's own start timeout is shorter). */
const BOOT_START_TIMEOUT_MS = 60000;

function publicResult(o: RecordOutcome): RecordResult {
  return { blob: o.blob, mime: o.mime, duration: o.duration, width: o.width, height: o.height };
}

class Recorder {
  private active: { stop: StopSignal; promise: Promise<RecordOutcome> } | null = null;
  private readonly warned = new Set<string>();
  private bootResult: Promise<RecordOutcome> | null = null;
  /** A stop that arrived before the record-mode export started (it then ends right away). */
  private stopEarly = false;
  private resolveBoot: ((o: RecordOutcome) => void) | null = null;
  private rejectBoot: ((err: unknown) => void) | null = null;

  readonly api: RecorderApi;

  constructor(private readonly k: Kernel) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.api = Object.freeze({
      get recording(): boolean {
        return self.recording;
      },
      record: (opts?: RecordOptions) => self.record(opts),
      stop: () => self.stop(),
    });
  }

  get recording(): boolean {
    return this.active !== null;
  }

  warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.k.log('warn', message);
  }

  stop(): void {
    if (this.active) this.active.stop.request();
    else if (this.bootResult) this.stopEarly = true;
  }

  private context(req: ResolvedRecord, stop: StopSignal, emit: (p: number, stage: RecordStage) => void): FlowContext {
    return {
      k: this.k,
      req,
      stop,
      progress: new ProgressReporter(emit),
      warn: (m) => this.warn(m),
    };
  }

  // ───────────────────────────── record mode (the app's Export) ─────────────────────────────

  armBoot(): void {
    const k = this.k;
    this.bootResult = new Promise<RecordOutcome>((resolve, reject) => {
      this.resolveBoot = resolve;
      this.rejectBoot = reject;
    });
    // Project code may never consume it; a failed export is reported to the host instead.
    this.bootResult.catch(() => undefined);
    let begun = false;
    const timer = k.real.setTimeout(() => {
      if (begun) return;
      begun = true;
      this.fail('The piece did not start, so nothing could be recorded. Check the errors in the console.');
    }, BOOT_START_TIMEOUT_MS);
    k.started.then(
      () => {
        if (begun) return;
        begun = true;
        k.real.clearTimeout(timer);
        void this.runBoot();
      },
      (err: unknown) => {
        if (begun) return;
        begun = true;
        k.real.clearTimeout(timer);
        this.fail(`The piece failed to start (${errorMessage(err)}), so nothing could be recorded.`);
      },
    );
  }

  private fail(message: string): void {
    const k = this.k;
    k.log('warn', `[CodeVid] ${message}`);
    k.post({ type: 'cv:record-error', channel: k.boot.channel, message });
    this.rejectBoot?.(new Error(message));
  }

  private async runBoot(): Promise<void> {
    const k = this.k;
    // Let the core finish its own start-up work before taking over the frame driver.
    await yieldToHost(k);
    const req = resolveRecordOptions(
      k.boot.record,
      { clockDuration: k.clock.duration, durationHint: k.boot.durationHint },
      (m) => this.warn(`[CodeVid] ${m}`),
    );
    const stop = new StopSignal();
    if (this.stopEarly) stop.request();
    const ctx = this.context(req, stop, (progress, stage) =>
      k.post({ type: 'cv:record-progress', channel: k.boot.channel, progress, stage }),
    );
    const promise = (async (): Promise<RecordOutcome> => {
      const bundle = exportBundle();
      if (req.method === 'smooth') {
        if (!bundle) {
          this.warn('[CodeVid] smooth export is unavailable (the export bundle is not loaded); recording in real time instead');
        } else {
          const out = await recordSmooth(ctx, bundle);
          if (!('fallback' in out)) return out;
          this.warn(`[CodeVid] ${out.fallback}; recording in real time instead`);
        }
      }
      return recordRealtime(ctx, { boot: true, outputHeight: req.height }, bundle);
    })();
    this.active = { stop, promise };
    try {
      const out = await promise;
      k.post({ type: 'cv:record-result', channel: k.boot.channel, ...out });
      this.resolveBoot?.(out);
    } catch (err) {
      this.fail(err instanceof RecordError ? err.message : `Recording failed: ${errorMessage(err)}`);
    } finally {
      this.active = null;
      // Leave the document quiet: nothing should keep playing (or sounding) after an export.
      try {
        k.clock.pause();
        k.driver.setManual(false);
      } catch (err) {
        k.log('debug', `[CodeVid] recorder cleanup: ${errorMessage(err)}`);
      }
    }
  }

  // ───────────────────────────── CV.recorder.record() from project code ─────────────────────────────

  record(opts?: RecordOptions): Promise<RecordResult> {
    const k = this.k;
    if (k.mode === 'record' && this.bootResult) {
      // The app is already exporting this document; hand back that export.
      return this.bootResult.then(publicResult);
    }
    if (this.active) {
      this.warn('[CodeVid] CV.recorder.record(): a recording is already running; returning that one');
      return this.active.promise.then(publicResult);
    }
    if (k.mode === 'headless') {
      this.warn('[CodeVid] CV.recorder.record() does not record during headless checks; it resolves with an empty video');
      return Promise.resolve({ blob: new Blob([], { type: 'video/webm' }), mime: 'video/webm', duration: 0, width: 0, height: 0 });
    }
    const o: RecordOptions = opts && typeof opts === 'object' ? opts : {};
    if (o.method === 'smooth') {
      this.warn('[CodeVid] CV.recorder.record(): smooth (frame-exact) export runs from the app\'s Export button; recording in real time');
    }
    const warn = (m: string): void => this.warn(`[CodeVid] CV.recorder.record(): ${m}`);
    const req = resolveRecordOptions(
      { method: 'realtime', fps: o.fps, height: o.height, includeAudio: o.includeAudio, container: 'auto' },
      {},
      warn,
    );
    req.duration = resolveDuration(o.duration, k.clock.duration, k.boot.durationHint, warn);
    const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
    const stop = new StopSignal();
    const ctx = this.context(req, stop, (p) => {
      if (!onProgress) return;
      try {
        onProgress(p);
      } catch (err) {
        k.reportError(err);
      }
    });
    const promise = recordRealtime(ctx, { boot: false, outputHeight: o.height === undefined ? null : req.height }, exportBundle());
    const entry = { stop, promise };
    this.active = entry;
    const clear = (): void => {
      if (this.active === entry) this.active = null;
    };
    promise.then(clear, clear);
    return promise.then(publicResult, (err: unknown) => {
      throw new Error(err instanceof RecordError ? err.message : `Recording failed: ${errorMessage(err)}`);
    });
  }
}

export function installRecorder(k: Kernel): void {
  const recorder = new Recorder(k);
  k.define('recorder', recorder.api);
  k.onHost('host:record-stop', () => recorder.stop());
  if (k.mode === 'record') recorder.armBoot();
}
