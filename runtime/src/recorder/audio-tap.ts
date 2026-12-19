/**
 * Audio for real-time recording: a recorder-owned tap of the CV.audio mix.
 *
 * Chromium's MediaRecorder skips the silent stretches of an audio track whose Web Audio graph has
 * gone idle (no node producing samples), so the gaps between sounds vanish and the soundtrack ends
 * up squashed and ahead of the picture. The tap re-routes CV.audio.stream into a private
 * MediaStreamAudioDestinationNode that a zero-valued ConstantSourceNode keeps running, which makes
 * the recorded track continuous (measured: beeps 1 s apart stay 1 s apart; ~10 ms extra latency).
 * The audio module's nodes are only read from, never rewired.
 */
import type { AudioApi } from '../api';
import { errorMessage } from './util';

export interface AudioTap {
  /** Tracks to add to the recorded MediaStream (owned by the tap). */
  readonly tracks: MediaStreamTrack[];
  /** Stops the tracks and detaches the private nodes. Idempotent. */
  dispose(): void;
}

function silently(fn: () => void): void {
  try {
    fn();
  } catch {
    // node already stopped / disconnected
  }
}

function graphTap(audio: AudioApi, source: MediaStream): AudioTap {
  const ac = audio.ctx;
  const dest = ac.createMediaStreamDestination();
  const input = ac.createMediaStreamSource(source);
  const keepAlive = ac.createConstantSource();
  keepAlive.offset.value = 0;
  input.connect(dest);
  keepAlive.connect(dest);
  keepAlive.start();
  const tracks = dest.stream.getAudioTracks();
  let disposed = false;
  return {
    tracks,
    dispose() {
      if (disposed) return;
      disposed = true;
      silently(() => keepAlive.stop());
      silently(() => keepAlive.disconnect());
      silently(() => input.disconnect());
      for (const t of tracks) silently(() => t.stop());
    },
  };
}

/** Plain clones of the mix tracks: no keep-alive, but better than no sound. */
function cloneTap(source: MediaStream): AudioTap {
  const tracks = source.getAudioTracks().map((t) => t.clone());
  return {
    tracks,
    dispose() {
      for (const t of tracks) silently(() => t.stop());
    },
  };
}

/** Null when there is no mix to record (no audio module, or a stream without audio tracks). */
export function tapAudio(audio: AudioApi, warn: (message: string) => void): AudioTap | null {
  let source: MediaStream | null = null;
  try {
    source = audio.stream;
    if (!source || typeof source.getAudioTracks !== 'function' || source.getAudioTracks().length === 0) return null;
  } catch {
    return null;
  }
  const ac = audio.ctx as AudioContext | undefined;
  const canRoute =
    !!ac &&
    ac.state !== 'closed' &&
    typeof ac.createMediaStreamDestination === 'function' &&
    typeof ac.createMediaStreamSource === 'function' &&
    typeof ac.createConstantSource === 'function';
  if (canRoute) {
    try {
      return graphTap(audio, source);
    } catch (err) {
      warn(`[CodeVid] recording audio directly from CV.audio.stream (${errorMessage(err)}); quiet gaps may be shortened`);
    }
  }
  try {
    return cloneTap(source);
  } catch (err) {
    warn(`[CodeVid] the audio mix could not be attached to the recording (${errorMessage(err)})`);
    return null;
  }
}
