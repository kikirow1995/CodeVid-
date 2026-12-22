import type { MediaContext, MediaOutput } from '../../services';
import type { ImageRequest, MusicRequest, SoundRequest, SpeechRequest, VideoRequest } from '../../types';
import type { HttpClient } from '../http';
import type { VoiceProfile } from '../voices';

export interface Timing {
  /** First poll delay for long jobs (video, queued fal jobs). */
  pollInitialMs: number;
  /** Poll delay ceiling. */
  pollMaxMs: number;
}

export const DEFAULT_TIMING: Timing = { pollInitialMs: 2000, pollMaxMs: 10_000 };

/** Everything a client needs for one generation. Built per request by the service. */
export interface ClientEnv {
  http: HttpClient;
  key: string;
  model: string;
  /** Aborted on user cancel (ProviderError 'cancelled') or at the overall deadline ('timeout'). */
  signal: AbortSignal;
  /** Overall deadline for the job, for poll loops. */
  timeoutMs: number;
  ctx: MediaContext;
  timing: Timing;
  /** Safe progress reporter (never throws). */
  progress(fraction: number | undefined, message: string): void;
  /** Non-fatal notes for the caller (skipped references, substituted models). */
  warnings: string[];
  /**
   * The provider's voices (live list where there is an API, cached by the service). Throws when that list
   * can't be read and there are no built-in voices to stand in (ElevenLabs from 1 Jan 2027).
   */
  voices(): Promise<VoiceProfile[]>;
}

export interface ProviderClient {
  image?(req: ImageRequest, env: ClientEnv): Promise<MediaOutput>;
  video?(req: VideoRequest, env: ClientEnv): Promise<MediaOutput>;
  speech?(req: SpeechRequest, env: ClientEnv): Promise<MediaOutput>;
  sound?(req: SoundRequest, env: ClientEnv): Promise<MediaOutput>;
  music?(req: MusicRequest, env: ClientEnv): Promise<MediaOutput>;
  /** Voices for a speech model; may call the provider. */
  listVoices(http: HttpClient, key: string | undefined, model: string, signal?: AbortSignal): Promise<VoiceProfile[]>;
  /** Cheapest authenticated call; errors are mapped by the service. */
  testKey(http: HttpClient, key: string, signal?: AbortSignal): Promise<{ ok: boolean; message: string }>;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The delivery direction of a speech request (SpeechRequest.prompt), adjusted for a requested speed. */
export function speechDirection(prompt: string | undefined, speed: number | undefined): string {
  const parts = [prompt?.trim() ?? ''];
  if (speed !== undefined && Number.isFinite(speed)) {
    if (speed >= 1.15) parts.push('brisk, fast-paced delivery');
    else if (speed <= 0.85) parts.push('slow, unhurried delivery');
  }
  return parts.filter(Boolean).join(', ');
}
