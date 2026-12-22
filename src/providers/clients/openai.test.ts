import { afterEach, describe, expect, it, vi } from 'vitest';
import { isProviderError } from '../errors';
import type { FetchLike } from '../http';
import { createProviderService } from '../service';
import { bytesResponse, contextWith, jsonResponse, mockFetch, mp3Bytes, pngBytes, settingsWith, toBase64 } from '../testing/mock-fetch';

const KEY = 'sk-test-openai-0123456789abcdef';

function service(fetch: FetchLike) {
  return createProviderService(() => settingsWith({ keys: { openai: KEY } }), { fetch, artifactBuild: false });
}

/** Minimal GIF: signature + logical screen size (enough for sniffing and size probing). */
function gifBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(13);
  out.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const view = new DataView(out.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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

  it('re-encodes GIF references as PNG, since edits take PNG, WebP or JPEG only', async () => {
    const converted = pngBytes(32, 32);
    vi.stubGlobal('createImageBitmap', async () => ({ width: 32, height: 32, close() {} }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return { drawImage() {} };
        }
        async convertToBlob(options?: { type?: string }) {
          return new Blob([converted], { type: options?.type ?? 'image/png' });
        }
      },
    );
    const { fetch, calls } = mockFetch(() => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(16, 16)) }] }));
    const out = await service(fetch).generateImage(
      { name: 'poster.png', prompt: 'A poster with this logo', references: ['logo.gif', 'hero.png'] },
      contextWith({ 'logo.gif': new Blob([gifBytes(32, 32)], { type: 'image/gif' }), 'hero.png': new Blob([pngBytes(64, 64)], { type: 'image/png' }) }),
    );
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/images/edits');
    const images = (calls[0]?.body as FormData).getAll('image[]') as File[];
    expect(images.map((file) => [file.name, file.type])).toEqual([
      ['reference-1.png', 'image/png'],
      ['reference-2.png', 'image/png'],
    ]);
    expect(new Uint8Array(await images[0]!.arrayBuffer())).toEqual(converted);
    expect(out.meta?.warnings).toBeUndefined();
  });

  it('skips a GIF reference it cannot convert, with a warning, instead of failing the edit', async () => {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new Error('cannot decode');
    });
    const { fetch, calls } = mockFetch(() => jsonResponse({ data: [{ b64_json: toBase64(pngBytes(16, 16)) }] }));
    const out = await service(fetch).generateImage(
      { name: 'poster.png', prompt: 'A poster with this logo', references: ['logo.gif'] },
      contextWith({ 'logo.gif': new Blob([gifBytes(32, 32)], { type: 'image/gif' }) }),
    );
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/images/generations');
    expect(out.meta?.warnings).toEqual([`Reference "logo.gif" is a GIF, which OpenAI can't take, so it was skipped.`]);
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

describe('OpenAI key check', () => {
  // A least-privilege restricted key: Model capabilities = Write (images, audio), Models = None.
  const missingScope = (scope: string) => ({
    error: {
      message: `You have insufficient permissions for this operation. Missing scopes: ${scope}. Check that you have the correct role in your organization (Reader, Writer, Owner) and project (Member, Owner), and if you're using a restricted API key, that it has the necessary scopes.`,
      type: 'invalid_request_error',
      param: null,
      code: null,
    },
  });

  it.each([401, 403])('accepts a restricted key that may not list models (HTTP %i)', async (status) => {
    const { fetch } = mockFetch(() => jsonResponse(missingScope('api.model.read'), status));
    const result = await service(fetch).testKey('openai', KEY);
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/restricted/);
    expect(result.message).toMatch(/Model capabilities/);
  });

  it('still rejects an invalid key', async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ error: { message: 'Incorrect API key provided: sk-test***cdef.', type: 'invalid_request_error', code: 'invalid_api_key' } }, 401),
    );
    expect(await service(fetch).testKey('openai', KEY)).toEqual({
      ok: false,
      message: 'OpenAI rejected the API key. Copy a fresh key from https://platform.openai.com/api-keys',
    });
  });

  it('keeps the missing scope in the error when a restricted key cannot generate', async () => {
    const { fetch } = mockFetch(() => jsonResponse(missingScope('api.model.images.request'), 401));
    const error = await service(fetch).generateImage({ name: 'a.png', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'auth', provider: 'openai', status: 401 });
    expect((error as Error).message).toContain('Missing scopes: api.model.images.request');
  });
});
