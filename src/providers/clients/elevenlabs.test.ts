import { describe, expect, it } from 'vitest';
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
    const { service, calls } = setup((req) =>
      req.url.includes('/v2/voices')
        ? jsonResponse({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read.' } }, 401)
        : audio(),
    );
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

  it('accepts restricted keys that lack the voices permission', async () => {
    const { service } = setup(() =>
      jsonResponse({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read.' } }, 401),
    );
    const result = await service.testKey('elevenlabs', KEY);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('Voices: Read');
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
