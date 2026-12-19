/**
 * Overall record progress (0–1, monotonic across stages) throttled to ~2% steps so the host
 * gets a smooth bar without a message per frame.
 */
export type RecordStage = 'preparing' | 'video' | 'audio' | 'finalizing';

/** Share of the overall bar each stage covers, by whether an audio pass follows the video. */
const SPANS: Record<'withAudio' | 'videoOnly', Record<RecordStage, readonly [number, number]>> = {
  withAudio: { preparing: [0, 0.02], video: [0.02, 0.9], audio: [0.9, 0.96], finalizing: [0.96, 1] },
  videoOnly: { preparing: [0, 0.02], video: [0.02, 0.96], audio: [0.96, 0.96], finalizing: [0.96, 1] },
};

export class ProgressReporter {
  private last = -1;
  private lastStage: RecordStage | null = null;
  private spans = SPANS.videoOnly;

  constructor(
    private readonly emit: (progress: number, stage: RecordStage) => void,
    private readonly step = 0.02,
  ) {}

  /** Re-map the stage spans once it is known whether an audio pass follows. */
  setAudioPass(on: boolean): void {
    this.spans = on ? SPANS.withAudio : SPANS.videoOnly;
  }

  /** Report progress `p` (0–1) within `stage`. */
  report(stage: RecordStage, p: number): void {
    const [a, b] = this.spans[stage];
    const local = Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;
    const overall = Math.max(this.last, a + (b - a) * local);
    const stageChanged = stage !== this.lastStage;
    if (!stageChanged && overall - this.last < this.step && !(overall >= 1 && this.last < 1)) return;
    this.last = overall;
    this.lastStage = stage;
    this.emit(Math.round(overall * 1000) / 1000, stage);
  }
}
