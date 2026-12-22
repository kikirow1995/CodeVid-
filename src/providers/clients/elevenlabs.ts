import type { MediaOutput } from '../../services';
import type { MusicRequest, SoundRequest, SpeechRequest } from '../../types';
import { ProviderError, isProviderError } from '../errors';
import { sendBytes, sendJson, type HttpClient } from '../http';
import { buildOutput } from '../output';
import { audioTags } from '../style';
import { elevenLabsFallbackVoices, isElevenLabsDefaultVoice, looksLikeElevenLabsId, matchVoice, type VoiceProfile } from '../voices';
import { clamp, speechDirection, type ClientEnv, type ProviderClient } from './types';

export const ELEVENLABS_BASE = 'https://api.elevenlabs.io';
/** George: the preferred voice while the account's list has him (ElevenLabs' Default voices end on 31 Dec 2026). */
export const DEFAULT_ELEVENLABS_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
const SPEECH_FORMAT = 'mp3_44100_128';
const MAX_VOICE_PAGES = 5;

const auth = (key: string) => ({ 'xi-api-key': key });

/** Eleven v3/v4 understand inline audio tags such as [whispers] or [excited]. */
function supportsAudioTags(model: string): boolean {
  return /^eleven_v[3-9]/.test(model);
}

interface ElevenVoice {
  voice_id?: string;
  name?: string;
  category?: string;
  description?: string | null;
  preview_url?: string | null;
  labels?: Record<string, string | undefined> | null;
}

interface VoicesPage {
  voices?: ElevenVoice[];
  has_more?: boolean;
  next_page_token?: string | null;
}

function toProfile(voice: ElevenVoice): VoiceProfile | undefined {
  if (!voice.voice_id || !voice.name) return undefined;
  const labels = voice.labels ?? {};
  const age = labels.age?.replace(/_/g, '-');
  const description = [labels.description ?? labels.descriptive, voice.description, labels.use_case?.replace(/_/g, ' ')]
    .filter((part): part is string => !!part && part.trim().length > 0)
    .join(' · ');
  return {
    id: voice.voice_id,
    name: voice.name,
    description: description || undefined,
    gender: labels.gender,
    accent: labels.accent,
    age,
    previewUrl: voice.preview_url ?? undefined,
    traits: [labels.use_case, labels.descriptive, voice.category].filter((t): t is string => !!t),
  };
}

/** The account's voices (own clones and library voices first), newest API: GET /v2/voices. */
export async function fetchElevenLabsVoices(http: HttpClient, key: string, signal?: AbortSignal): Promise<VoiceProfile[]> {
  const out: VoiceProfile[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_VOICE_PAGES; page++) {
    const query = new URLSearchParams({ page_size: '100' });
    if (token) query.set('next_page_token', token);
    const res = await sendJson<VoicesPage>(http, `${ELEVENLABS_BASE}/v2/voices?${query}`, {
      headers: auth(key),
      signal,
      timeoutMs: 20_000,
    });
    for (const voice of res.voices ?? []) {
      const profile = toProfile(voice);
      if (profile) out.push(profile);
    }
    token = res.next_page_token ?? undefined;
    if (!res.has_more || !token) break;
  }
  const own = (v: VoiceProfile) => (v.traits?.some((t) => /^(cloned|professional|generated)$/.test(t)) ? 0 : 1);
  return out.sort((a, b) => own(a) - own(b));
}

/**
 * The voice list couldn't be read and there are no built-in voices left to stand in. A key without
 * "Voices: Read" gets the fix; any other failure (a blip, a bad key) is passed on as it is.
 */
export function voiceListUnavailable(error: unknown): unknown {
  if (!isProviderError(error) || error.code !== 'auth' || !/permission/i.test(error.message)) return error;
  return new ProviderError(
    'auth',
    'Your ElevenLabs key can’t read your voice list, and voice-overs need it now that ElevenLabs has retired its built-in voices. Enable “Voices: Read” on the key at elevenlabs.io (or ask for a voice id), then try again.',
    { provider: 'elevenlabs', status: error.status, cause: error },
  );
}

/** A built-in (Default) voice the account can't use: retired on 31 Dec 2026, never offered to accounts made since March 2026. */
function builtInVoiceUnavailable(error: unknown, voice: VoiceProfile): unknown {
  if (!isProviderError(error) || error.code !== 'invalid' || !isElevenLabsDefaultVoice(voice.id)) return error;
  if (error.status !== 404 && !/voice\b[^.]*\bnot found/i.test(error.message)) return error;
  return new ProviderError(
    'invalid',
    `ElevenLabs doesn’t offer its built-in voice ${voice.name} to this account. Use one of your own voices: make sure the ElevenLabs key has “Voices: Read” (elevenlabs.io → API keys) so the app can list them, or ask for a voice id from My Voices.`,
    { provider: 'elevenlabs', status: error.status, cause: error },
  );
}

const NO_VOICES_MESSAGE =
  'Your ElevenLabs account has no voices to read this with. Add one to My Voices at elevenlabs.io (for example from the Voice Library), then try again.';

async function speech(req: SpeechRequest, env: ClientEnv): Promise<MediaOutput> {
  const text = req.text.trim();
  if (!text) throw new ProviderError('invalid', 'There is nothing to say: the speech text is empty.', { provider: 'elevenlabs' });
  const requested = req.voice?.trim();
  const explicitId = requested && looksLikeElevenLabsId(requested) ? requested : undefined;
  // An explicit voice id doesn't need the account's list (a key without "Voices: Read", a failed request).
  const voices = await env.voices().catch((error: unknown) => {
    if (explicitId && !env.signal.aborted) return [];
    throw error;
  });
  const voice =
    explicitId && !voices.some((v) => v.id === explicitId) ? { id: explicitId, name: explicitId } : matchVoice(requested, voices, DEFAULT_ELEVENLABS_VOICE);
  // An empty list is the account's real list (no Default voices since March 2026): nothing to guess with.
  if (!voice) throw new ProviderError('invalid', NO_VOICES_MESSAGE, { provider: 'elevenlabs' });

  const direction = speechDirection(req.prompt, undefined);
  const tagged = supportsAudioTags(env.model) && direction && !/^\s*\[/.test(text) ? `${audioTags(direction)}${text}` : text;
  const body: Record<string, unknown> = { text: tagged, model_id: env.model };
  if (req.speed !== undefined && Number.isFinite(req.speed)) body.voice_settings = { speed: clamp(req.speed, 0.7, 1.2) };

  env.progress(undefined, `ElevenLabs is recording ${voice.name}…`);
  const url = `${ELEVENLABS_BASE}/v1/text-to-speech/${encodeURIComponent(voice.id)}?output_format=${SPEECH_FORMAT}`;
  const { bytes, mime } = await sendBytes(env.http, url, {
    json: body,
    headers: { ...auth(env.key), Accept: 'audio/mpeg' },
    signal: env.signal,
    retryRejected: true,
  }).catch((error: unknown) => {
    throw builtInVoiceUnavailable(error, voice);
  });
  return buildOutput(bytes, {
    provider: 'elevenlabs',
    model: env.model,
    mime: mime ?? 'audio/mpeg',
    meta: { voice: voice.id, voiceName: voice.name, direction: tagged !== text ? direction : undefined },
  });
}

async function sound(req: SoundRequest, env: ClientEnv): Promise<MediaOutput> {
  const body: Record<string, unknown> = { text: req.prompt.trim(), model_id: env.model, prompt_influence: 0.3 };
  if (req.durationSec !== undefined && Number.isFinite(req.durationSec)) body.duration_seconds = clamp(req.durationSec, 0.5, 30);
  if (req.loop) body.loop = true;
  env.progress(undefined, 'ElevenLabs is designing the sound…');
  const { bytes, mime } = await sendBytes(env.http, `${ELEVENLABS_BASE}/v1/sound-generation?output_format=${SPEECH_FORMAT}`, {
    json: body,
    headers: { ...auth(env.key), Accept: 'audio/mpeg' },
    signal: env.signal,
    retryRejected: true,
  });
  return buildOutput(bytes, {
    provider: 'elevenlabs',
    model: env.model,
    mime: mime ?? 'audio/mpeg',
    known: { duration: typeof body.duration_seconds === 'number' ? body.duration_seconds : undefined },
    meta: { loop: req.loop || undefined },
  });
}

async function music(req: MusicRequest, env: ClientEnv): Promise<MediaOutput> {
  const body: Record<string, unknown> = { prompt: req.prompt.trim(), model_id: env.model };
  if (req.durationSec !== undefined && Number.isFinite(req.durationSec)) {
    body.music_length_ms = Math.round(clamp(req.durationSec, 3, 600) * 1000);
  }
  if (req.instrumental) body.force_instrumental = true;
  env.progress(undefined, 'ElevenLabs is composing the music…');
  const { bytes, mime } = await sendBytes(env.http, `${ELEVENLABS_BASE}/v1/music`, {
    json: body,
    headers: { ...auth(env.key), Accept: 'audio/mpeg' },
    signal: env.signal,
    retryRejected: true,
  });
  return buildOutput(bytes, {
    provider: 'elevenlabs',
    model: env.model,
    mime: mime ?? 'audio/mpeg',
    meta: { instrumental: req.instrumental || undefined },
  });
}

export const elevenlabsClient: ProviderClient = {
  speech,
  sound,
  music,
  async listVoices(http, key, _model, signal) {
    if (!key) return elevenLabsFallbackVoices();
    // The account's own list, even when empty: accounts created since March 2026 have no Default voices to stand in.
    return fetchElevenLabsVoices(http, key, signal);
  },
  async testKey(http, key, signal) {
    try {
      await sendJson(http, `${ELEVENLABS_BASE}/v2/voices?page_size=1`, { headers: auth(key), signal, timeoutMs: 20_000 });
      return { ok: true, message: 'ElevenLabs key works.' };
    } catch (error) {
      // Restricted keys are valid but may lack the "Voices: Read" scope used for this check.
      if (error instanceof ProviderError && error.code === 'auth' && /permission/i.test(error.message)) {
        return {
          ok: true,
          message: 'ElevenLabs key works, but it can’t read your voice list. Enable “Voices: Read” on the key: voice-overs need it to use your account’s voices.',
        };
      }
      throw error;
    }
  },
};
