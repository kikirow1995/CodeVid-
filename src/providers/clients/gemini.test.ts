import { describe, expect, it } from 'vitest';
import type { ProviderSettings } from '../../types';
import { blobToBytes } from '../bytes';
import type { FetchLike } from '../http';
import { createProviderService, type ProviderServiceOptions } from '../service';
import {
  bytesResponse,
  contextWith,
  hang,
  jsonResponse,
  mockFetch,
  mp3Bytes,
  mp4Bytes,
  pngBytes,
  settingsWith,
  toBase64,
  type RecordedRequest,
} from '../testing/mock-fetch';
import { pcmToWav } from '../wav';

const KEY = 'AIzaSyTest0123456789abcdefghijklmnopqrs';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

function setup(
  handler: (req: RecordedRequest, index: number) => Response | Promise<Response>,
  providers: Partial<ProviderSettings> = {},
  options: ProviderServiceOptions = {},
) {
  const { fetch, calls } = mockFetch(handler);
  const service = createProviderService(() => settingsWith({ keys: { gemini: KEY }, ...providers }), {
    fetch: fetch as FetchLike,
    artifactBuild: false,
    timing: { pollInitialMs: 1, pollMaxMs: 5 },
    ...options,
  });
  return { service, calls };
}

const completed = (content: object[], extra: object = {}) => ({
  id: 'int_1',
  status: 'completed',
  steps: [
    { type: 'user_input', content: [{ type: 'text', text: 'prompt' }] },
    { type: 'model_output', content },
  ],
  ...extra,
});

/** One second of 24 kHz mono 16-bit silence-ish PCM. */
function pcmSecond(): Uint8Array<ArrayBuffer> {
  const pcm = new Uint8Array(48_000);
  for (let i = 0; i < pcm.length; i += 2) pcm[i] = i % 256;
  return pcm;
}

describe('Gemini images (Interactions API)', () => {
  it('sends the prompt, aspect and 2K size with the key in a header', async () => {
    const { service, calls } = setup(() =>
      jsonResponse(
        completed([
          { type: 'text', text: 'Here is your cabin.' },
          { type: 'image', data: toBase64(pngBytes(1152, 2048)), mime_type: 'image/png' },
        ]),
      ),
    );
    const out = await service.generateImage({ name: 'cover.jpg', prompt: 'A cozy cabin', aspect: '9:16', style: 'watercolor' }, contextWith());
    const call = calls[0]!;
    expect(call.url).toBe(`${BASE}/interactions`);
    expect(call.method).toBe('POST');
    expect(call.headers['x-goog-api-key']).toBe(KEY);
    expect(call.headers.authorization).toBeUndefined();
    expect(call.url).not.toContain(KEY);
    expect(call.body).toEqual({
      model: 'gemini-nano-banana-3',
      input: 'A cozy cabin\n\nStyle: watercolour painting, soft washes, visible paper texture, gentle bleeding edges.',
      response_format: { type: 'image', aspect_ratio: '9:16', image_size: '2K' },
      store: false,
    });
    expect(out).toMatchObject({ provider: 'gemini', mime: 'image/png', width: 1152, height: 2048 });
    expect(out.meta).toMatchObject({ text: 'Here is your cabin.', fileName: 'cover.png' });
  });

  it('sends references inline and asks Nano Banana 3 for a transparent PNG', async () => {
    const ref = pngBytes(32, 32);
    const { service, calls } = setup(() => jsonResponse(completed([{ type: 'image', data: toBase64(pngBytes(8, 8)), mime_type: 'image/png' }])));
    await service.generateImage(
      { name: 'sticker.png', prompt: 'This character waving', aspect: '1:1', transparent: true, references: ['char.png'] },
      contextWith({ 'char.png': new Blob([ref], { type: 'image/png' }) }),
    );
    expect(calls[0]?.body).toEqual({
      model: 'gemini-nano-banana-3',
      input: [
        { type: 'text', text: 'This character waving' },
        { type: 'image', data: toBase64(ref), mime_type: 'image/png' },
      ],
      response_format: { type: 'image', aspect_ratio: '1:1', image_size: '2K', background: 'transparent', mime_type: 'image/png' },
      store: false,
    });
  });

  it('warns instead of failing when the chosen model cannot do transparency', async () => {
    const { service, calls } = setup(() => jsonResponse(completed([{ type: 'image', data: toBase64(pngBytes(8, 8)) }])), {
      models: { 'gemini:image': 'gemini-3.1-flash-image' },
    });
    const out = await service.generateImage({ name: 'a.png', prompt: 'A logo', transparent: true }, contextWith());
    expect((calls[0]?.body as { response_format: object }).response_format).toEqual({ type: 'image', aspect_ratio: '16:9', image_size: '2K' });
    expect(out.meta?.warnings).toEqual(["gemini-3.1-flash-image can't make transparent backgrounds; pick Nano Banana 3 for cut-outs."]);
  });

  it('treats a text-only answer as a refusal and quotes it', async () => {
    const { service } = setup(() => jsonResponse(completed([{ type: 'text', text: "I can't create images of real people." }])));
    const error = await service.generateImage({ name: 'a.png', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'policy', provider: 'gemini' });
    expect((error as Error).message).toContain(`no image was made — "I can't create images of real people."`);
  });
});

describe('Gemini speech', () => {
  it('styles 3.8 TTS through a speech_metadata annotation measured in UTF-8 bytes', async () => {
    const { service, calls } = setup(() =>
      jsonResponse(completed([{ type: 'audio', data: toBase64(pcmSecond()), mime_type: 'audio/L16;codec=pcm;rate=24000' }])),
    );
    const out = await service.generateSpeech({ name: 'line.mp3', prompt: 'cheerful', text: 'Grüße!', voice: 'Puck', speed: 1.3 }, contextWith());
    expect(calls[0]?.body).toEqual({
      model: 'gemini-3.8-flash-tts',
      input: [
        {
          type: 'text',
          text: 'Grüße!',
          annotations: [{ type: 'speech_metadata', start_index: 0, end_index: 8, style: 'cheerful, brisk, fast-paced delivery' }],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: 'Puck' }] },
      store: false,
    });
    expect(out.mime).toBe('audio/wav');
    expect(out.duration).toBe(1);
    expect(out.meta).toMatchObject({ voice: 'Puck', fileName: 'line.wav' });

    // The PCM got a correct 44-byte RIFF/WAVE header.
    const wav = await blobToBytes(out.blob);
    const view = new DataView(wav.buffer);
    const ascii = (offset: number) => String.fromCharCode(...wav.subarray(offset, offset + 4));
    expect(wav.length).toBe(48_044);
    expect(ascii(0)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(48_036);
    expect(ascii(8)).toBe('WAVE');
    expect(ascii(12)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24_000);
    expect(view.getUint32(28, true)).toBe(48_000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36)).toBe('data');
    expect(view.getUint32(40, true)).toBe(48_000);
    expect(wav.subarray(44)).toEqual(pcmSecond());
  });

  it('keeps audio that is already a WAV file and picks a voice from a description', async () => {
    const wav = pcmToWav(pcmSecond(), { sampleRate: 24_000 });
    const { service, calls } = setup(() => jsonResponse(completed([{ type: 'audio', data: toBase64(wav), mime_type: 'audio/wav' }])));
    const out = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hello', voice: 'gravelly man' }, contextWith());
    expect((calls[0]?.body as { generation_config: unknown }).generation_config).toEqual({ speech_config: [{ voice: 'Algenib' }] });
    expect((calls[0]?.body as { input: unknown }).input).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(await blobToBytes(out.blob)).toEqual(wav);
  });

  it('wraps declared PCM even when its first samples look like an MP3 frame header', async () => {
    const pcm = pcmSecond();
    pcm.set([0xff, 0xfb, 0x90, 0x00]); // samples -1025, 144: a valid-looking MPEG-1 Layer III sync
    const { service } = setup(() => jsonResponse(completed([{ type: 'audio', data: toBase64(pcm), mime_type: 'audio/L16;codec=pcm;rate=24000' }])));
    const out = await service.generateSpeech({ name: 'x', prompt: '', text: 'Hi' }, contextWith());
    expect(out.mime).toBe('audio/wav');
    expect((await blobToBytes(out.blob)).subarray(44, 48)).toEqual(new Uint8Array([0xff, 0xfb, 0x90, 0x00]));
  });

  it('uses a spoken style prefix for older TTS models', async () => {
    const { service, calls } = setup(() => jsonResponse(completed([{ type: 'audio', data: toBase64(pcmSecond()), mime_type: 'audio/pcm' }])), {
      models: { 'gemini:speech': 'gemini-2.5-flash-preview-tts' },
    });
    await service.generateSpeech({ name: 'x', prompt: 'whispering', text: 'Hi' }, contextWith());
    expect((calls[0]?.body as { input: unknown }).input).toBe('Say this in a whispering way: Hi');
  });
});

describe('Gemini video (background interaction + polling)', () => {
  it('starts a background job, polls with progress and decodes the MP4', async () => {
    const video = mp4Bytes(8, 1920, 1080);
    const statuses = ['queued', 'in_progress'];
    const { service, calls } = setup((req) => {
      if (req.method === 'POST') return jsonResponse({ id: 'int_v', status: 'queued' });
      const status = statuses.shift();
      return jsonResponse(status ? { id: 'int_v', status } : completed([{ type: 'video', data: toBase64(video), mime_type: 'video/mp4' }], { id: 'int_v' }));
    });
    const progress: [number | undefined, string | undefined][] = [];
    const out = await service.generateVideo(
      { name: 'clip.mov', prompt: 'A drone shot over cliffs', aspect: '1:1', durationSec: 8, negativePrompt: 'text overlays' },
      contextWith({}, { onProgress: (p, m) => progress.push([p, m]) }),
    );
    expect(calls[0]?.body).toEqual({
      model: 'gemini-omni-1.2-flash',
      input: 'A drone shot over cliffs\n\nAvoid: text overlays.',
      response_format: { type: 'video', aspect_ratio: '16:9', duration: '8s', resolution: '1080p' },
      background: true,
    });
    expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${BASE}/interactions/int_v`,
      `GET ${BASE}/interactions/int_v`,
      `GET ${BASE}/interactions/int_v`,
    ]);
    expect(calls[1]?.headers['x-goog-api-key']).toBe(KEY);
    expect(out).toMatchObject({ mime: 'video/mp4', width: 1920, height: 1080, duration: 8, provider: 'gemini' });
    expect(out.meta).toMatchObject({ fileName: 'clip.mp4', nativeAudio: true, warnings: ['Gemini video is 16:9 or 9:16, so 16:9 was used instead of 1:1.'] });
    const messages = progress.map(([, m]) => m);
    expect(messages).toContain('Sending the shot to Gemini…');
    expect(messages).toContain('Gemini is rendering the video — queued at Google…');
    expect(messages.some((m) => m?.startsWith('Gemini is rendering the video… '))).toBe(true);
    expect(progress.at(-1)).toEqual([1, 'Done']);
  });

  it('animates a start image and clamps the length to the model limit', async () => {
    const still = pngBytes(64, 36);
    const { service, calls } = setup(() => jsonResponse(completed([{ type: 'video', data: toBase64(mp4Bytes(10, 1080, 1920)) }])), {
      models: { 'gemini:video': 'gemini-omni-1.1-flash' },
    });
    await service.generateVideo(
      { name: 'v', prompt: 'She turns and smiles', image: 'hero.png', aspect: '9:16', durationSec: 30 },
      contextWith({ 'hero.png': new Blob([still], { type: 'image/png' }) }),
    );
    expect(calls[0]?.body).toEqual({
      model: 'gemini-omni-1.1-flash',
      input: [
        { type: 'text', text: 'She turns and smiles' },
        { type: 'image', data: toBase64(still), mime_type: 'image/png' },
      ],
      response_format: { type: 'video', aspect_ratio: '9:16', duration: '10s', resolution: '1080p' },
      background: true,
      generation_config: { video_config: { task: 'image_to_video' } },
    });
  });

  it('fails fast when the start image is missing', async () => {
    const { service, calls } = setup(() => jsonResponse({}));
    await expect(service.generateVideo({ name: 'v', prompt: 'x', image: 'nope.png' }, contextWith())).rejects.toMatchObject({
      code: 'invalid',
      message: 'The start image "nope.png" isn\'t in this project. Generate or upload it first.',
    });
    expect(calls).toHaveLength(0);
  });

  it('maps a failed job with a safety error to a policy error', async () => {
    const { service } = setup((req) =>
      req.method === 'POST'
        ? jsonResponse({ id: 'int_v', status: 'in_progress' })
        : jsonResponse({ id: 'int_v', status: 'failed', errors: [{ code: 'SAFETY', message: 'The video was blocked by safety filters.' }] }),
    );
    const error = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'policy', provider: 'gemini' });
    expect((error as Error).message).toContain('The video was blocked by safety filters.');
  });

  it('downloads file URIs with the key only for Google API hosts', async () => {
    const video = mp4Bytes(4, 1280, 720);
    const { service, calls } = setup((req) => {
      if (req.url.endsWith('/interactions')) {
        return jsonResponse(completed([{ type: 'video', uri: `${BASE}/files/abc:download`, mime_type: 'video/mp4' }]));
      }
      return bytesResponse(video, 'video/mp4');
    });
    const out = await service.generateVideo({ name: 'v', prompt: 'x', durationSec: 4 }, contextWith());
    expect(calls[1]?.url).toBe(`${BASE}/files/abc:download?alt=media`);
    expect(calls[1]?.headers['x-goog-api-key']).toBe(KEY);
    expect(out.duration).toBe(4);

    const other = setup((req) =>
      req.url.endsWith('/interactions')
        ? jsonResponse(completed([{ type: 'video', uri: 'https://storage.googleapis.com/bucket/out.mp4' }]))
        : bytesResponse(video, 'video/mp4'),
    );
    await other.service.generateVideo({ name: 'v', prompt: 'x' }, contextWith());
    expect(other.calls[1]?.url).toBe('https://storage.googleapis.com/bucket/out.mp4');
    expect(other.calls[1]?.headers['x-goog-api-key']).toBeUndefined();
  });

  it('cancels the remote job when the user cancels', async () => {
    const controller = new AbortController();
    const { service, calls } = setup((req) => {
      if (req.url.endsWith('/cancel')) return jsonResponse({ id: 'int_v', status: 'cancelled' });
      if (req.method === 'POST') return jsonResponse({ id: 'int_v', status: 'queued' });
      queueMicrotask(() => controller.abort());
      return hang();
    });
    await expect(service.generateVideo({ name: 'v', prompt: 'x' }, contextWith({}, { signal: controller.signal }))).rejects.toMatchObject({
      code: 'cancelled',
      message: 'Cancelled.',
    });
    expect(calls.at(-1)).toMatchObject({ method: 'POST', url: `${BASE}/interactions/int_v/cancel` });
    expect(calls.at(-1)?.headers['x-goog-api-key']).toBe(KEY);
  });

  it('rides out a 504 while following the job and does not cancel it', async () => {
    let polls = 0;
    const video = mp4Bytes(4, 1280, 720);
    const { service, calls } = setup((req) => {
      if (req.url.endsWith('/cancel')) return jsonResponse({ id: 'int_v', status: 'cancelled' });
      if (req.method === 'POST') return jsonResponse({ id: 'int_v', status: 'in_progress' });
      if (++polls === 1) return new Response('upstream request timeout', { status: 504 });
      return jsonResponse(completed([{ type: 'video', data: toBase64(video), mime_type: 'video/mp4' }], { id: 'int_v' }));
    });
    const out = await service.generateVideo({ name: 'v', prompt: 'x', durationSec: 4 }, contextWith());
    expect(out).toMatchObject({ provider: 'gemini', mime: 'video/mp4' });
    expect(polls).toBe(2);
    expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
  });

  it('gives up at the overall deadline and cancels the remote job', async () => {
    const { service, calls } = setup(
      (req) => (req.method === 'POST' && !req.url.endsWith('/cancel') ? jsonResponse({ id: 'int_v', status: 'queued' }) : jsonResponse({ id: 'int_v', status: 'in_progress' })),
      {},
      { timeouts: { video: 60 } },
    );
    const error = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'timeout', provider: 'gemini' });
    expect((error as Error).message).toMatch(/Google Gemini took too long/);
    expect(calls.some((c) => c.url === `${BASE}/interactions/int_v/cancel`)).toBe(true);
  });
});

describe('Gemini music', () => {
  it('steers Lyria through the prompt and reads legacy outputs with lyrics', async () => {
    const { service, calls } = setup(() =>
      jsonResponse({
        id: 'int_m',
        status: 'completed',
        outputs: [
          { type: 'text', text: '[Instrumental]' },
          { type: 'audio', data: toBase64(mp3Bytes(30)), mime_type: 'audio/mpeg' },
        ],
      }),
    );
    const out = await service.generateMusic({ name: 'score', prompt: 'Epic orchestral trailer', durationSec: 150, instrumental: true }, contextWith());
    expect(calls[0]?.body).toEqual({
      model: 'lyria-4',
      input: 'Epic orchestral trailer\n\nLength: about 2 minutes 30 seconds.\n\nInstrumental only, no vocals.',
      response_format: { type: 'audio' },
      store: false,
    });
    expect(out.mime).toBe('audio/mpeg');
    expect(out.meta).toMatchObject({ lyrics: '[Instrumental]', instrumental: true, fileName: 'score.mp3' });
  });
});

describe('Gemini quota errors', () => {
  it('reports a free-tier zero limit as a billing problem, without retrying it', async () => {
    const { service, calls } = setup(() =>
      jsonResponse(
        {
          error: {
            code: 429,
            message:
              'You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-3\nPlease retry in 46.146518417s.',
            status: 'RESOURCE_EXHAUSTED',
          },
        },
        429,
      ),
    );
    const error = await service.generateImage({ name: 'a', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'quota', provider: 'gemini', status: 429 });
    expect((error as Error).message).toContain('Turn on billing');
    expect(calls).toHaveLength(1);
  });
});

describe('Gemini key check', () => {
  it('uses the cheapest authenticated call and explains invalid keys', async () => {
    const { service, calls } = setup(() =>
      jsonResponse(
        {
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            status: 'INVALID_ARGUMENT',
            details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
          },
        },
        400,
      ),
    );
    const result = await service.testKey('gemini', KEY);
    expect(calls[0]?.url).toBe(`${BASE}/models?pageSize=1`);
    expect(calls[0]?.headers['x-goog-api-key']).toBe(KEY);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Google Gemini rejected the API key');
    expect(result.message).toContain('https://aistudio.google.com/apikey');
    expect(result.message).not.toContain(KEY);
  });
});
