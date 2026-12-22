import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderSettings, Settings } from '../types';
import type { FetchLike } from './http';
import { createProviderService, type ProviderServiceOptions } from './service';
import { bytesResponse, contextWith, hang, jsonResponse, mockFetch, mp3Bytes, pngBytes, settingsWith, toBase64, type RecordedRequest } from './testing/mock-fetch';

const KEYS = {
  openai: 'sk-openai-test-0123456789',
  elevenlabs: 'sk_eleven_test_0123456789',
  gemini: 'AIzaGeminiTest0123456789',
  fal: 'fal-test:0123456789',
};

function setup(
  providers: Partial<ProviderSettings>,
  handler: (req: RecordedRequest) => Response | Promise<Response> = () => jsonResponse({}),
  options: ProviderServiceOptions = {},
) {
  const { fetch, calls } = mockFetch(handler);
  let settings: Settings = settingsWith(providers);
  const service = createProviderService(() => settings, { fetch: fetch as FetchLike, artifactBuild: false, ...options });
  return {
    service,
    calls,
    update(next: Partial<ProviderSettings>) {
      settings = settingsWith(next);
    },
  };
}

const openaiImage = () => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(16, 16)) }] });

/** Pins the clock: ElevenLabs' built-in voices end on 31 Dec 2026, OpenAI's speech models on 6 Jan 2027. */
function at(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('pick()', () => {
  it('returns null when nothing is configured', () => {
    const { service } = setup({});
    expect(service.pick('image')).toBeNull();
    expect(service.isAvailable('image')).toBe(false);
    expect(service.configured()).toEqual([]);
  });

  it('follows the automatic order of the best provider per capability', () => {
    const { service } = setup({ keys: { gemini: KEYS.gemini, elevenlabs: KEYS.elevenlabs, fal: KEYS.fal } });
    expect(service.pick('image')).toEqual({ provider: 'gemini', model: 'gemini-nano-banana-3' });
    expect(service.pick('video')).toEqual({ provider: 'gemini', model: 'gemini-omni-1.2-flash' });
    expect(service.pick('speech')).toEqual({ provider: 'elevenlabs', model: 'eleven_v4' });
    expect(service.pick('sound')).toEqual({ provider: 'elevenlabs', model: 'eleven_text_to_sound_v3' });
    expect(service.pick('music')).toEqual({ provider: 'elevenlabs', model: 'music_v2_5' });
  });

  it('honours preferred providers and model overrides', () => {
    const { service } = setup({
      keys: { gemini: KEYS.gemini, elevenlabs: KEYS.elevenlabs, fal: KEYS.fal },
      preferred: { speech: 'gemini', video: 'fal', image: 'auto' },
      models: { 'fal:video': '  bytedance/seedance-2.5/us/text-to-video ', 'gemini:speech': 'gemini-3.8-flash-lite-tts' },
    });
    expect(service.pick('speech')).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash-lite-tts' });
    expect(service.pick('video')).toEqual({ provider: 'fal', model: 'bytedance/seedance-2.5/us/text-to-video' });
    expect(service.pick('image')).toEqual({ provider: 'gemini', model: 'gemini-nano-banana-3' });
    expect(service.pick('image', 'fal')).toEqual({ provider: 'fal', model: 'google/nano-banana-2.1' });
  });

  it('skips preferred providers without a key, without the capability, or unknown', () => {
    const { service } = setup({
      keys: { gemini: KEYS.gemini, openai: '   ' },
      preferred: { image: 'openai', video: 'elevenlabs', music: 'midjourney' as never },
    });
    expect(service.configured()).toEqual(['gemini']);
    expect(service.pick('image')?.provider).toBe('gemini');
    expect(service.pick('video')?.provider).toBe('gemini');
    expect(service.pick('music')?.provider).toBe('gemini');
    expect(service.pick('sound')).toBeNull();
    expect(service.isAvailable('sound')).toBe(false);
  });

  it('stops offering OpenAI speech once OpenAI shuts its Speech API models down (6 Jan 2027)', async () => {
    const openaiOnly = setup({ keys: { openai: KEYS.openai } }, () => bytesResponse(mp3Bytes(10), 'audio/mpeg'));
    at('2027-01-05T23:59:00Z');
    expect(openaiOnly.service.pick('speech')).toEqual({ provider: 'openai', model: 'gpt-4o-mini-tts' });
    at('2027-01-06T00:00:00Z');
    expect(openaiOnly.service.pick('speech')).toBeNull();
    expect(openaiOnly.service.isAvailable('speech')).toBe(false);
    expect(openaiOnly.service.pick('image')?.provider).toBe('openai');
    await expect(openaiOnly.service.generateSpeech({ name: 'a', prompt: '', text: 'Hi', provider: 'openai', model: 'gpt-4o-mini-tts' }, contextWith())).rejects.toMatchObject({
      code: 'no_provider',
      message: 'No provider for voice-over is set up. Add an ElevenLabs, Google Gemini or fal.ai key in Settings → Providers.',
    });
    expect(openaiOnly.calls).toHaveLength(0);

    // A preference for OpenAI speech fails over to another configured provider.
    const both = setup({ keys: { openai: KEYS.openai, gemini: KEYS.gemini }, preferred: { speech: 'openai' } });
    expect(both.service.pick('speech')?.provider).toBe('gemini');
  });

  it('reads settings on every call', () => {
    at('2026-12-19T12:00:00Z');
    const ctx = setup({});
    expect(ctx.service.isAvailable('speech')).toBe(false);
    ctx.update({ keys: { openai: KEYS.openai } });
    expect(ctx.service.pick('speech')).toEqual({ provider: 'openai', model: 'gpt-4o-mini-tts' });
  });
});

describe('request routing', () => {
  const both = { keys: { gemini: KEYS.gemini, fal: KEYS.fal } };
  const falOrGemini = (req: RecordedRequest) =>
    req.url.includes('fal.run')
      ? req.url.endsWith('/status?logs=1')
        ? jsonResponse({ status: 'COMPLETED' })
        : req.method === 'POST'
          ? jsonResponse({ request_id: 'r' })
          : jsonResponse({ images: [{ url: `data:image/png;base64,${toBase64(pngBytes(4, 4))}` }] })
      : jsonResponse({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'image', data: toBase64(pngBytes(4, 4)) }] }] });

  it('uses the provider that owns a requested model', async () => {
    const { service } = setup(both, falOrGemini, { timing: { pollInitialMs: 1, pollMaxMs: 2 } });
    const out = await service.generateImage({ name: 'a', prompt: 'x', model: 'fal-ai/flux-2-pro' }, contextWith());
    expect(out).toMatchObject({ provider: 'fal', model: 'fal-ai/flux-2-pro' });
  });

  it('accepts custom model ids for an explicit provider', async () => {
    const { service, calls } = setup(both, falOrGemini, { timing: { pollInitialMs: 1, pollMaxMs: 2 } });
    await service.generateImage({ name: 'a', prompt: 'x', provider: 'fal', model: 'acme/my-image-model' }, contextWith());
    expect(calls[0]?.url).toBe('https://queue.fal.run/acme/my-image-model');
  });

  it("ignores a model that belongs to another provider and one whose provider isn't set up", async () => {
    const { service, calls } = setup(both, falOrGemini);
    const a = await service.generateImage({ name: 'a', prompt: 'x', provider: 'gemini', model: 'fal-ai/flux-2-pro' }, contextWith());
    expect(a).toMatchObject({ provider: 'gemini', model: 'gemini-nano-banana-3' });
    const b = await service.generateImage({ name: 'b', prompt: 'x', model: 'gpt-image-2.6-sunburst' }, contextWith());
    expect(b).toMatchObject({ provider: 'gemini', model: 'gemini-nano-banana-3' });
    expect(calls.every((c) => c.url.startsWith('https://generativelanguage.googleapis.com/'))).toBe(true);
  });

  it('routes through the CORS relay when one is set, keeping auth in headers', async () => {
    const { service, calls } = setup({ keys: { openai: KEYS.openai }, corsProxyUrl: 'https://relay.example.workers.dev/' }, openaiImage);
    await service.generateImage({ name: 'a', prompt: 'x' }, contextWith());
    expect(calls[0]?.url).toBe('https://relay.example.workers.dev/api.openai.com/v1/images/generations');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEYS.openai}`);
  });

  it('rejects an unsafe relay URL with a fix-it message', async () => {
    const { service, calls } = setup({ keys: { openai: KEYS.openai }, corsProxyUrl: 'http://relay.example.com' }, openaiImage);
    await expect(service.generateImage({ name: 'a', prompt: 'x' }, contextWith())).rejects.toMatchObject({
      code: 'invalid',
      message: 'The CORS relay URL in Settings must start with https://',
    });
    expect(calls).toHaveLength(0);
  });
});

describe('generation lifecycle', () => {
  it('explains which keys unlock a capability', async () => {
    const { service } = setup({ keys: { openai: KEYS.openai } });
    await expect(service.generateVideo({ name: 'v', prompt: 'x' }, contextWith())).rejects.toMatchObject({
      code: 'no_provider',
      message: 'No provider for video is set up. Add a Google Gemini or fal.ai key in Settings → Providers.',
    });
    await expect(service.generateSound({ name: 's', prompt: 'x' }, contextWith())).rejects.toMatchObject({
      message: 'No provider for sound effects is set up. Add an ElevenLabs or fal.ai key in Settings → Providers.',
    });
  });

  it('is unavailable in the artifact build even with keys', async () => {
    at('2026-12-19T12:00:00Z');
    const { service, calls } = setup({ keys: KEYS }, openaiImage, { artifactBuild: true });
    expect(service.isAvailable('image')).toBe(false);
    await expect(service.generateImage({ name: 'a', prompt: 'x' }, contextWith())).rejects.toMatchObject({ code: 'no_provider' });
    const check = await service.testKey('openai', KEYS.openai);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('artifact');
    expect((await service.listVoices('elevenlabs')).length).toBeGreaterThan(10);
    expect(calls).toHaveLength(0);
  });

  it('reports progress, survives a throwing progress callback and fixes the file extension', async () => {
    const { service } = setup({ keys: { openai: KEYS.openai } }, openaiImage);
    const seen: (number | undefined)[] = [];
    const out = await service.generateImage(
      { name: 'poster', prompt: 'x' },
      contextWith({}, {
        onProgress: (p) => {
          seen.push(p);
          throw new Error('UI bug');
        },
      }),
    );
    expect(out.meta?.fileName).toBe('poster.png');
    expect(seen[0]).toBeUndefined();
    expect(seen.at(-1)).toBe(1);
  });

  it('does not call the provider when already cancelled', async () => {
    const { service, calls } = setup({ keys: { openai: KEYS.openai } }, openaiImage);
    const controller = new AbortController();
    controller.abort();
    await expect(service.generateImage({ name: 'a', prompt: 'x' }, contextWith({}, { signal: controller.signal }))).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(calls).toHaveLength(0);
  });

  it('cancels an in-flight request', async () => {
    const controller = new AbortController();
    const { service } = setup({ keys: { openai: KEYS.openai } }, () => {
      queueMicrotask(() => controller.abort());
      return hang();
    });
    await expect(service.generateSpeech({ name: 'a', prompt: '', text: 'Hi' }, contextWith({}, { signal: controller.signal }))).rejects.toMatchObject({
      code: 'cancelled',
      message: 'Cancelled.',
    });
  });

  it('enforces the overall deadline', async () => {
    const { service } = setup({ keys: { openai: KEYS.openai } }, () => hang(), { timeouts: { speech: 20 } });
    const error = await service.generateSpeech({ name: 'a', prompt: '', text: 'Hi' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'timeout', provider: 'openai' });
    expect((error as Error).message).toBe('OpenAI took too long (over 1 min). Try again, or choose a faster model in Settings → Providers.');
  });

  it('never leaks the key in error messages', async () => {
    const { service } = setup({ keys: { openai: KEYS.openai } }, () =>
      jsonResponse({ error: { message: `Incorrect API key provided: ${KEYS.openai}.`, code: 'invalid_api_key' } }, 401),
    );
    const error = await service.generateImage({ name: 'a', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect((error as Error).message).toBe('OpenAI rejected the API key. Check your OpenAI key in Settings.');
    const bad = setup({ keys: { openai: KEYS.openai } }, () =>
      jsonResponse({ error: { message: `Model not found for key ${KEYS.openai}`, code: 'model_not_found' } }, 404),
    );
    const invalid = await bad.service.generateImage({ name: 'a', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect((invalid as Error).message).not.toContain(KEYS.openai);
    expect(invalid).toMatchObject({ code: 'invalid' });
  });
});

describe('listVoices()', () => {
  it('returns curated voices without network for OpenAI and Gemini', async () => {
    const { service, calls } = setup({});
    const openai = await service.listVoices('openai');
    expect(openai).toHaveLength(13);
    expect(openai[0]).toEqual({ id: 'marin', name: 'Marin', gender: 'female', description: 'Natural, polished and most lifelike (recommended)', accent: 'american' });
    expect(await service.listVoices('gemini')).toHaveLength(30);
    expect(calls).toHaveLength(0);
  });

  it('lists the voices of the configured fal speech model', async () => {
    const { service } = setup({ models: { 'fal:speech': 'fal-ai/kokoro/american-english' } });
    const voices = await service.listVoices('fal');
    expect(voices[0]?.id).toBe('af_heart');
  });

  it('loads ElevenLabs voices live, caches them, and falls back to the built-in list', async () => {
    at('2026-12-19T12:00:00Z');
    const { service, calls } = setup({ keys: { elevenlabs: KEYS.elevenlabs } }, () =>
      jsonResponse({ voices: [{ voice_id: 'v1', name: 'Mine', category: 'cloned' }] }),
    );
    expect((await service.listVoices('elevenlabs')).map((v) => v.name)).toEqual(['Mine']);
    expect((await service.listVoices('elevenlabs')).map((v) => v.name)).toEqual(['Mine']);
    expect(calls).toHaveLength(1);

    const failing = setup({ keys: { elevenlabs: KEYS.elevenlabs } }, () => jsonResponse({ detail: { status: 'invalid_api_key', message: 'bad' } }, 401));
    expect((await failing.service.listVoices('elevenlabs'))[0]?.name).toBe('George');
  });

  it('returns an empty list for unknown providers', async () => {
    const { service } = setup({});
    expect(await service.listVoices('acme' as never)).toEqual([]);
  });
});

describe('testKey()', () => {
  it('validates input without calling anyone', async () => {
    const { service, calls } = setup({});
    expect(await service.testKey('openai', '  ')).toEqual({ ok: false, message: 'Paste a key first.' });
    expect(await service.testKey('acme' as never, 'x')).toEqual({ ok: false, message: 'Unknown provider.' });
    expect(calls).toHaveLength(0);
  });

  it('confirms a working key with the cheapest call', async () => {
    const { service, calls } = setup({}, () => jsonResponse({ data: [] }));
    expect(await service.testKey('openai', KEYS.openai)).toEqual({ ok: true, message: 'OpenAI key works.' });
    expect(calls[0]).toMatchObject({ method: 'GET', url: 'https://api.openai.com/v1/models' });
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEYS.openai}`);
  });

  it('treats an out-of-credit key as valid but says why generation will fail', async () => {
    const { service } = setup({}, () =>
      jsonResponse({ error: { message: 'You exceeded your current quota, please check your plan and billing details.', code: 'insufficient_quota' } }, 429),
    );
    const result = await service.testKey('openai', KEYS.openai);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/^The key is valid, but: OpenAI says the account is out of credits/);
  });

  it('never throws, even when the network is down', async () => {
    const { service } = setup({}, () => Promise.reject(new TypeError('Failed to fetch')));
    const result = await service.testKey('gemini', KEYS.gemini);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Google Gemini/);
    expect(result.message).not.toContain(KEYS.gemini);
  });
});

describe('downloads', () => {
  it('decodes OpenAI audio and reports its duration', async () => {
    const { service } = setup({ keys: { openai: KEYS.openai } }, () => bytesResponse(mp3Bytes(100), 'audio/mpeg'));
    const out = await service.generateSpeech({ name: 'n.wav', prompt: '', text: 'Hello' }, contextWith());
    expect(out.duration).toBeCloseTo(2.61, 1);
    expect(out.meta?.fileName).toBe('n.mp3');
  });
});
