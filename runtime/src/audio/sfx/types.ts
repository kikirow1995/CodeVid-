import type { SoundModel } from '../analysis/profile';
import type { SynthCtx } from './kit';

export interface SfxDef {
  /** Nominal length in seconds (scheduling, `ended`, analyser). Stretchable effects use SynthCtx.length. */
  dur: number;
  /** Default reverb send 0–1. */
  wet: number;
  /** Loudness trim (linear) so effects sit at consistent levels. */
  gain: number;
  /** Default seeded variation 0–1 (organic sounds vary a little on every trigger). */
  variation: number;
  /** Whether `length` stretches the effect (riser, drumroll, typing, wind-gust…). */
  stretch?: boolean;
  synth(s: SynthCtx): void;
  model: SoundModel;
}
