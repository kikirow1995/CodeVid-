/**
 * Audio module: CV.audio and CV.voice; provides services.voiceLevel.
 *
 * Everything audible is logged as a record on the master clock (see records.ts). Interactive
 * previews and realtime recordings play the log live through Web Audio; headless runs and
 * smooth exports never make a sound but keep the same timing, captions and analyser estimates,
 * and renderOffline() replays the full log into an OfflineAudioContext for the export.
 */
import type { Kernel } from '../kernel';
import { createAudioApi } from './api-audio';
import { AudioEngine } from './engine';
import { createVoiceApi } from './voice';

/** Before user updates (0) so beat callbacks lead visuals; after the game step (−100). */
const AUDIO_UPDATE_ORDER = -50;

export function installAudio(k: Kernel): void {
  const engine = new AudioEngine(k);
  const audio = createAudioApi(engine);
  const voice = createVoiceApi(engine);
  k.define('audio', audio);
  k.define('voice', voice);

  k.on(
    'update',
    (_ctx, t, dt) => {
      try {
        engine.frame(t, dt);
      } catch (err) {
        k.reportError(err, 'runtime');
      }
    },
    AUDIO_UPDATE_ORDER,
  );
  for (const ev of ['started', 'restart', 'seek', 'play', 'pause', 'end', 'ffstart', 'ffend'] as const) {
    k.onEvent(ev, () => {
      try {
        engine.onClock(ev);
      } catch (err) {
        k.reportError(err, 'runtime');
      }
    });
  }
}
