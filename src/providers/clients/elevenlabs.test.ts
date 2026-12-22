import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderSettings } from '../../types';
import type { FetchLike } from '../http';
import { createProviderService } from '../service';
import { bytesResponse, contextWith, jsonResponse, mockFetch, mp3Bytes, settingsWith, type RecordedRequest } from '../testing/mock-fetch';

const KEY = 'sk_elevenlabs_test_0123456789abcdef0123';

const LIVE_VOICES = {
  voices: [
    {
      voice_id: 'pNInz6obpgDQGcFmaJgB',
      name: 'Adam',
      category: 'premade',
      labels: { gender: 'male', accent: 'american', descriptive: 'deep', use_case: 'narrative_story', age: 'middle_aged' },
      preview_url: 'https://storage.googleapis.com/eleven-public-prod/adam.mp3',
    },
    {
      voice_id: 'Gr4ndp4J0e0123456789',
      name: 'Grandpa Joe',
      category: 'cloned',
      labels: { gender: 'male', age: 'old', accent: 'british', descriptive: 'raspy' },
    },
    { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', category: 'premade', labels: { gender: 'female', descriptive: 'soft' } },
  ],
  has_more: false,
};

function setup(handler: (req: RecordedRequest) => Response, providers: Partial<ProviderSettings> = {}) {
  const { fetch, calls } = mockFetch(handler);
  const service = createProviderService(() => settingsWith({ keys: { elevenlabs: KEY }, ...providers }), {
    fetch: fetch as FetchLike,
    artifactBuild: false,
  });
  return { service, calls };
}

const audio = () => bytesResponse(mp3Bytes(20), 'audio/mpeg');
const MISSING_VOICES_READ = { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read.' } };

/** ElevenLabs' Default (built-in) voices stop working after 31 Dec 2026: pin the clock on either side. */
function at(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}
const BEFORE_RETIREMENT = '2026-12-19T12:00:00Z';
const AFTER_RETIREMENT = '2027-01-02T12:00:00Z';

afterEach(() => {
  vi.useRealTimers();
});

describe('ElevenLabs speech', () => {
  it('matches a described voice from the account list and adds audio tags for v4', async () => {
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse(LIVE_VOICES) : audio()));
    const out = await service.generateSpeech(
      { name: 'intro', prompt: 'warm, excited', text: 'Hello there!', voice: 'deep male narrator', speed: 1.5 },
      contextWith(),
    );
    expect(calls[0]?.url).toBe('https://api.elevenlabs.io/v2/voices?page_size=100');
    expect(calls[0]?.headers['xi-api-key']).toBe(KEY);
    const tts = calls[1]!;
    expect(tts.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB?output_format=mp3_44100_128');
    expect(tts.method).toBe('POST');
    expect(tts.headers['xi-api-key']).toBe(KEY);
    expect(tts.headers.authorization).toBeUndefined();
    expect(tts.body).toEqual({ text: '[warm] [excited] Hello there!', model_id: 'eleven_v4', voice_settings: { speed: 1.2 } });
    expect(out).toMatchObject({ provider: 'elevenlabs', model: 'eleven_v4', mime: 'audio/mpeg' });
    expect(out.meta).toMatchObject({ voice: 'pNInz6obpgDQGcFmaJgB', voiceName: 'Adam', fileName: 'intro.mp3' });
  });

  it('passes raw voice ids through, keeps explicit tags and caches the voice list', async () => {
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse(LIVE_VOICES) : audio()));
    await service.generateSpeech({ name: 'a', prompt: 'calm', text: '[whispers] Psst.', voice: 'ZZZZZZZZZZ0123456789' }, contextWith());
    await service.generateSpeech({ name: 'b', prompt: '', text: 'Again.', voice: 'Grandpa Joe' }, contextWith());
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.elevenlabs.io/v2/voices?page_size=100',
      'https://api.elevenlabs.io/v1/text-to-speech/ZZZZZZZZZZ0123456789?output_format=mp3_44100_128',
      'https://api.elevenlabs.io/v1/text-to-speech/Gr4ndp4J0e0123456789?output_format=mp3_44100_128',
    ]);
    expect((calls[1]?.body as { text: string }).text).toBe('[whispers] Psst.');
    expect((calls[2]?.body as { text: string }).text).toBe('Again.');
  });

  it('falls back to the built-in voices when the key cannot read voices', async () => {
    at(BEFORE_RETIREMENT);
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse(MISSING_VOICES_READ, 401) : audio()));
    const out = await service.generateSpeech({ name: 'x', prompt: '', text: 'Once upon a time.', voice: 'warm british narrator' }, contextWith());
    expect(calls[1]?.url).toContain('/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb?');
    expect(out.meta?.voiceName).toBe('George');
    // The missing scope is remembered: the next line goes straight to text-to-speech.
    await service.generateSpeech({ name: 'y', prompt: '', text: 'The end.', voice: 'Rachel' }, contextWith());
    expect(calls.map((c) => c.url.split('?')[0])).toEqual([
      'https://api.elevenlabs.io/v2/voices',
      'https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb',
      'https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM',
    ]);
  });

  it('falls back instead of failing when the voice list is slow or the gateway answers 504', async () => {
    at(BEFORE_RETIREMENT);
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? new Response('Gateway Timeout', { status: 504 }) : audio()));
    const out = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hello.' }, contextWith());
    expect(out.meta?.voiceName).toBe('George');
    expect(calls.map((c) => c.url.split('?')[0])).toEqual(['https://api.elevenlabs.io/v2/voices', 'https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb']);
  });

  it('explains a built-in voice the account does not have instead of a bare "not found"', async () => {
    at(BEFORE_RETIREMENT);
    // Accounts created since March 2026 never had ElevenLabs' Default voices.
    const { service } = setup((req) =>
      req.url.includes('/v2/voices')
        ? jsonResponse(MISSING_VOICES_READ, 401)
        : jsonResponse({ detail: { status: 'voice_not_found', message: 'A voice with the voice_id JBFqnCBsd6RMkjVDRZzb was not found.' } }, 404),
    );
    const error = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hello.' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalid', provider: 'elevenlabs', status: 404 });
    expect((error as Error).message).toContain('Voices: Read');
  });

  it('stops guessing built-in voices once ElevenLabs has retired them', async () => {
    at(AFTER_RETIREMENT);
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse(MISSING_VOICES_READ, 401) : audio()));
    const error = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hello.', voice: 'warm female narrator' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'auth', provider: 'elevenlabs' });
    expect((error as Error).message).toContain('Voices: Read');
    expect(calls.every((c) => c.url.includes('/v2/voices'))).toBe(true);

    // An explicit voice id needs no list.
    const out = await service.generateSpeech({ name: 'y', prompt: '', text: 'Hello.', voice: 'ZZZZZZZZZZ0123456789' }, contextWith());
    expect(out.meta?.voice).toBe('ZZZZZZZZZZ0123456789');
    expect(calls.at(-1)?.url).toContain('/v1/text-to-speech/ZZZZZZZZZZ0123456789?');
  });

  it('does not substitute built-in voices for an account whose list is empty', async () => {
    at(BEFORE_RETIREMENT);
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse({ voices: [], has_more: false }) : audio()));
    const error = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hello.' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'invalid', provider: 'elevenlabs' });
    expect((error as Error).message).toMatch(/no voices/i);
    expect(calls.some((c) => c.url.includes('/text-to-speech/'))).toBe(false);
    expect(await service.listVoices('elevenlabs')).toEqual([]);
  });

  it('fails a line on a voice-list blip after the retirement, unless the voice is an explicit id', async () => {
    at(AFTER_RETIREMENT);
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? new Response('Gateway Timeout', { status: 504 }) : audio()));
    await expect(service.generateSpeech({ name: 'x', prompt: '', text: 'Hello.' }, contextWith())).rejects.toMatchObject({ provider: 'elevenlabs' });
    expect(calls.some((c) => c.url.includes('/text-to-speech/'))).toBe(false);
    const out = await service.generateSpeech({ name: 'y', prompt: '', text: 'Hello.', voice: 'ZZZZZZZZZZ0123456789' }, contextWith());
    expect(out.meta?.voice).toBe('ZZZZZZZZZZ0123456789');
  });

  it('does not add audio tags for models that would read them aloud', async () => {
    const { service, calls } = setup((req) => (req.url.includes('/v2/voices') ? jsonResponse(LIVE_VOICES) : audio()), {
      models: { 'elevenlabs:speech': 'eleven_multilingual_v2' },
    });
    await service.generateSpeech({ name: 'x', prompt: 'excited', text: 'Plain words.', voice: 'Sarah' }, contextWith());
    expect(calls[1]?.body).toEqual({ text: 'Plain words.', model_id: 'eleven_multilingual_v2' });
  });

  it('maps quota_exceeded (sent as 401) to a quota error with the billing hint', async () => {
    const { service } = setup((req) =>
      req.url.includes('/v2/voices')
        ? jsonResponse(LIVE_VOICES)
        : jsonResponse({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }, 401),
    );
    const error = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hi' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'quota', provider: 'elevenlabs', status: 401 });
    expect((error as Error).message).toContain('Upgrade the plan');
    expect((error as Error).message).not.toContain(KEY);
  });
});

describe('ElevenLabs sound and music', () => {
  it('builds a sound-effect request with clamped duration and looping', async () => {
    const { service, calls } = setup(() => audio());
    const out = await service.generateSound({ name: 'rain.wav', prompt: 'Heavy rain on a tin roof', durationSec: 45, loop: true }, contextWith());
    expect(calls[0]?.url).toBe('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128');
    expect(calls[0]?.body).toEqual({
      text: 'Heavy rain on a tin roof',
      model_id: 'eleven_text_to_sound_v3',
      prompt_influence: 0.3,
      duration_seconds: 30,
      loop: true,
    });
    expect(out.meta).toMatchObject({ loop: true, fileName: 'rain.mp3' });
  });

  it('builds a music request with the length in ms and forced instrumental', async () => {
    const { service, calls } = setup(() => audio());
    await service.generateMusic({ name: 'theme', prompt: 'Uplifting synthwave', durationSec: 90, instrumental: true }, contextWith());
    expect(calls[0]?.url).toBe('https://api.elevenlabs.io/v1/music');
    expect(calls[0]?.body).toEqual({
      prompt: 'Uplifting synthwave',
      model_id: 'music_v2_5',
      music_length_ms: 90_000,
      force_instrumental: true,
    });
  });
});

describe('ElevenLabs voices and key checks', () => {
  it('lists the account voices as VoiceInfo, own voices first', async () => {
    const { service } = setup(() => jsonResponse(LIVE_VOICES));
    const voices = await service.listVoices('elevenlabs');
    expect(voices.map((v) => v.name)).toEqual(['Grandpa Joe', 'Adam', 'Sarah']);
    expect(voices[1]).toEqual({
      id: 'pNInz6obpgDQGcFmaJgB',
      name: 'Adam',
      description: 'deep · narrative story',
      gender: 'male',
      accent: 'american',
      previewUrl: 'https://storage.googleapis.com/eleven-public-prod/adam.mp3',
    });
  });

  it('accepts restricted keys that lack the voices permission, saying voice-overs need it', async () => {
    const { service } = setup(() => jsonResponse(MISSING_VOICES_READ, 401));
    const result = await service.testKey('elevenlabs', KEY);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('Voices: Read');
    expect(result.message).toMatch(/voice-overs need it/);
  });

  it('offers the built-in voices only while ElevenLabs still serves them', async () => {
    const { service } = setup(() => jsonResponse(MISSING_VOICES_READ, 401), { keys: {} });
    at(BEFORE_RETIREMENT);
    expect((await service.listVoices('elevenlabs'))[0]?.name).toBe('George');
    at(AFTER_RETIREMENT);
    expect(await service.listVoices('elevenlabs')).toEqual([]);
  });

  it('reports invalid keys with where to get a new one', async () => {
    const { service, calls } = setup(() => jsonResponse({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }, 401));
    const result = await service.testKey('elevenlabs', ` ${KEY} `);
    expect(calls[0]?.url).toBe('https://api.elevenlabs.io/v2/voices?page_size=1');
    expect(calls[0]?.headers['xi-api-key']).toBe(KEY);
    expect(result).toEqual({
      ok: false,
      message: 'ElevenLabs rejected the API key. Copy a fresh key from https://elevenlabs.io/app/settings/api-keys',
    });
  });
});
