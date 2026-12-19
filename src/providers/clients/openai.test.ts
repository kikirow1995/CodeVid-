import { describe, expect, it } from 'vitest';
import { isProviderError } from '../errors';
import type { FetchLike } from '../http';
import { createProviderService } from '../service';
import { bytesResponse, contextWith, jsonResponse, mockFetch, mp3Bytes, pngBytes, settingsWith, toBase64 } from '../testing/mock-fetch';

const KEY = 'sk-test-openai-0123456789abcdef';

function service(fetch: FetchLike) {
  return createProviderService(() => settingsWith({ keys: { openai: KEY } }), { fetch, artifactBuild: false });
}

describe('OpenAI images', () => {
  it('builds a generations request with the aspect size, quality and style', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(2048, 1152)) }], output_format: 'png', size: '2048x1152' }));
    const out = await service(fetch).generateImage(
      { name: 'hero.webp', prompt: 'A lighthouse at dusk', aspect: '16:9', style: 'cinematic' },
      contextWith(),
    );
    const call = calls[0]!;
    expect(call.url).toBe('https://api.openai.com/v1/images/generations');
    expect(call.method).toBe('POST');
    expect(call.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.body).toMatchObject({
      model: 'gpt-image-2.6-sunburst',
      size: '2048x1152',
      quality: 'high',
      output_format: 'webp',
      background: 'auto',
      n: 1,
    });
    expect((call.body as { prompt: string }).prompt).toMatch(/^A lighthouse at dusk\n\nStyle: cinematic film still/);
    expect(out).toMatchObject({ mime: 'image/png', provider: 'openai', model: 'gpt-image-2.6-sunburst', width: 2048, height: 1152 });
    expect(out.meta?.fileName).toBe('hero.png');
  });

  it('asks for a transparent PNG and the right portrait size', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(1280, 1600)) }] }));
    await service(fetch).generateImage({ name: 'logo', prompt: 'A fox mascot', aspect: '4:5', transparent: true }, contextWith());
    expect(calls[0]?.body).toMatchObject({ size: '1280x1600', output_format: 'png', background: 'transparent' });
  });

  it('sends reference images to the edits endpoint as multipart image[] parts', async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(16, 16)) }] }));
    const assets = {
      'hero.png': new Blob([pngBytes(64, 64)], { type: 'image/png' }),
      'notes.txt': new Blob(['hello'], { type: 'text/plain' }),
    };
    const out = await service(fetch).generateImage(
      { name: 'shot.png', prompt: 'Same hero, now running', references: ['hero.png', 'missing.png', 'notes.txt'] },
      contextWith(assets),
    );
    const call = calls[0]!;
    expect(call.url).toBe('https://api.openai.com/v1/images/edits');
    expect(call.headers['content-type']).toBeUndefined(); // the browser sets the multipart boundary
    const form = call.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('model')).toBe('gpt-image-2.6-sunburst');
    expect(form.get('size')).toBe('2048x1152');
    const images = form.getAll('image[]');
    expect(images).toHaveLength(1);
    expect((images[0] as File).type).toBe('image/png');
    expect((images[0] as File).name).toBe('reference-1.png');
    expect(out.meta?.warnings).toEqual([
      `Reference "missing.png" isn't in this project, so it was skipped.`,
      `Reference "notes.txt" isn't a PNG, JPEG, WebP or GIF image, so it was skipped.`,
    ]);
  });

  it('surfaces safety refusals with the reason', async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ error: { message: 'Your request was rejected as a result of our safety system.', code: 'moderation_blocked' } }, 400),
    );
    await expect(service(fetch).generateImage({ name: 'x.png', prompt: 'bad' }, contextWith())).rejects.toMatchObject({
      code: 'policy',
      provider: 'openai',
    });
  });
});

describe('OpenAI speech', () => {
  it('matches a descriptive voice and passes delivery instructions', async () => {
    const { fetch, calls } = mockFetch(() => bytesResponse(mp3Bytes(40), 'audio/mpeg'));
    const out = await service(fetch).generateSpeech(
      { name: 'line-1.wav', prompt: 'warm, excited', text: 'Welcome to the show!', voice: 'deep male narrator', speed: 9 },
      contextWith(),
    );
    const call = calls[0]!;
    expect(call.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(call.headers.accept).toBe('audio/mpeg');
    expect(call.body).toEqual({
      model: 'gpt-4o-mini-tts',
      input: 'Welcome to the show!',
      voice: 'onyx',
      response_format: 'mp3',
      instructions: 'warm, excited',
      speed: 4,
    });
    expect(out.mime).toBe('audio/mpeg');
    expect(out.duration).toBeGreaterThan(1);
    expect(out.meta).toMatchObject({ voice: 'onyx', fileName: 'line-1.mp3' });
  });

  it('refuses scripts over the 4,096-character limit before calling the API', async () => {
    const { fetch, calls } = mockFetch(() => bytesResponse(mp3Bytes(1), 'audio/mpeg'));
    const error = await service(fetch)
      .generateSpeech({ name: 'long', prompt: '', text: 'a'.repeat(5000) }, contextWith())
      .catch((e: unknown) => e);
    expect(isProviderError(error) && error.code).toBe('invalid');
    expect(calls).toHaveLength(0);
  });
});
