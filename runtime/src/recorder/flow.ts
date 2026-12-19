/** Shared types of the record flows. */
import type { Kernel } from '../kernel';
import type { ResolvedRecord, RecordMethod } from './options';
import type { ProgressReporter } from './progress';
import type { StopSignal } from './util';

export interface RecordOutcome {
  blob: Blob;
  mime: string;
  /** Seconds actually recorded. */
  duration: number;
  width: number;
  height: number;
  method: RecordMethod;
  fps: number;
}

export interface FlowContext {
  k: Kernel;
  req: ResolvedRecord;
  stop: StopSignal;
  progress: ProgressReporter;
  /** Warn once per distinct message (shown in the app's console). */
  warn: (message: string) => void;
}
