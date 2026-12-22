/** Shared types of the record flows. */
import type { Kernel } from '../kernel';
import type { ResolvedRecord, RecordMethod } from './options';
import type { ProgressReporter } from './progress';
import type { StopSignal } from './util';

/** Whether the file has the piece's sound: 'unsupported' = it should, but this browser could not add it. */
export type SoundOutcome = 'included' | 'none' | 'unsupported';

export interface RecordOutcome {
  blob: Blob;
  mime: string;
  /** Seconds actually recorded. */
  duration: number;
  width: number;
  height: number;
  method: RecordMethod;
  fps: number;
  audio: SoundOutcome;
  /** Some lines were spoken by the device's own voice, which no recording can contain. */
  speechMissing?: boolean;
}

export interface FlowContext {
  k: Kernel;
  req: ResolvedRecord;
  stop: StopSignal;
  progress: ProgressReporter;
  /** Warn once per distinct message (shown in the app's console). */
  warn: (message: string) => void;
}
