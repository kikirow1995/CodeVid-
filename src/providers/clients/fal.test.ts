import { describe, expect, it, vi } from 'vitest';
import type { ProviderSettings } from '../../types';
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
import { falAppId, findFalMedia, progressFromLogs } from './fal';

const KEY = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0:0123456789abcdef0123456789abcdef';
const QUEUE = 'https://queue.fal.run';

/**
 * A fake fal queue: submit → `statuses` (one per poll) → COMPLETED → `result` (or `resultResponse`).
 * Any other URL is treated as a CDN download of `download`.
 */
function falQueue(opts: {
  app: string;
  statuses?: object[];
  result?: object;
  resultResponse?: () => Response;
  download?: () => Response;
  onStatus?: () => void;
}) {
  const statuses = [...(opts.statuses ?? [])];
  return (req: RecordedRequest): Response | Promise<Response> => {
    const base = `${QUEUE}/${opts.app}/requests/req-1`;
    if (req.url === `${base}/status?logs=1`) {
      opts.onStatus?.();
      return jsonResponse(statuses.shift() ?? { status: 'COMPLETED' });
    }
    if (req.url === base) return opts.resultResponse?.() ?? jsonResponse(opts.result ?? {});
    if (req.url === `${base}/cancel`) return jsonResponse({ status: 'CANCELLATION_REQUESTED' });
    if (req.url.startsWith(QUEUE)) return jsonResponse({ request_id: 'req-1', status: 'IN_QUEUE' });
    return opts.download?.() ?? new Response('not found', { status: 404 });
  };
}

function setup(
  handler: (req: RecordedRequest) => Response | Promise<Response>,
  providers: Partial<ProviderSettings> = {},
  options: ProviderServiceOptions = {},
) {
  const { fetch, calls } = mockFetch(handler);
  const service = createProviderService(() => settingsWith({ keys: { fal: KEY }, ...providers }), {
    fetch: fetch as FetchLike,
    artifactBuild: false,
    timing: { pollInitialMs: 1, pollMaxMs: 5 },
    ...options,
  });
  return { service, calls };
}

const dataUri = (bytes: Uint8Array, mime: string) => `data:${mime};base64,${toBase64(bytes)}`;

describe('fal.ai queue', () => {
  it('submits with Key auth, follows the queue with progress, and decodes a data-URI result', async () => {
    const png = pngBytes(2048, 1152);
    const { service, calls } = setup(
      falQueue({
        app: 'google/nano-banana-2.1',
        statuses: [{ status: 'IN_QUEUE', queue_position: 1 }, { status: 'IN_PROGRESS', logs: [{ message: 'step 4/10' }, { message: 'Generating 40%' }] }],
        result: { images: [{ url: dataUri(png, 'image/png'), content_type: 'image/png', width: 2048, height: 1152 }], seed: 42 },
      }),
    );
    const progress: [number | undefined, string | undefined][] = [];
    const out = await service.generateImage(
      { name: 'still', prompt: 'A red bicycle', aspect: '16:9' },
      contextWith({}, { onProgress: (p, m) => progress.push([p, m]) }),
    );
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${QUEUE}/google/nano-banana-2.1` });
    expect(calls[0]?.headers.authorization).toBe(`Key ${KEY}`);
    expect(calls[0]?.body).toEqual({
      prompt: 'A red bicycle',
      aspect_ratio: '16:9',
      resolution: '2K',
      output_format: 'webp',
      num_images: 1,
      limit_generations: true,
      sync_mode: true,
    });
    expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${QUEUE}/google/nano-banana-2.1/requests/req-1/status?logs=1`,
      `GET ${QUEUE}/google/nano-banana-2.1/requests/req-1/status?logs=1`,
      `GET ${QUEUE}/google/nano-banana-2.1/requests/req-1/status?logs=1`,
      `GET ${QUEUE}/google/nano-banana-2.1/requests/req-1`,
    ]);
    expect(calls.every((c) => c.headers.authorization === `Key ${KEY}`)).toBe(true);
    expect(progress).toContainEqual([undefined, 'Waiting in the fal.ai queue (position 2)…']);
    expect(progress.some(([p]) => p === 0.4)).toBe(true);
    expect(out).toMatchObject({ provider: 'fal', model: 'google/nano-banana-2.1', mime: 'image/png', width: 2048, height: 1152 });
    expect(out.meta).toMatchObject({ endpoint: 'google/nano-banana-2.1', seed: 42, fileName: 'still.png' });
  });

  it('animates a start image with Kling 4 and downloads from the CDN without credentials', async () => {
    const still = pngBytes(64, 36);
    const { service, calls } = setup(
      falQueue({
        app: 'kling/v4',
        result: { video: { url: 'https://v3.fal.media/files/abc/out.mp4', content_type: 'video/mp4' } },
        download: () => bytesResponse(mp4Bytes(10, 1920, 1080), 'video/mp4'),
      }),
    );
    const out = await service.generateVideo(
      { name: 'shot', prompt: 'The hero runs', image: 'hero.png', durationSec: 40, negativePrompt: 'blur' },
      contextWith({ 'hero.png': new Blob([still], { type: 'image/png' }) }),
    );
    expect(calls[0]?.url).toBe(`${QUEUE}/kling/v4/image-to-video`);
    expect(calls[0]?.body).toEqual({
      prompt: 'The hero runs\n\nAvoid: blur.',
      start_image_url: dataUri(still, 'image/png'),
      duration: 30,
      resolution: '1080p',
    });
    expect(calls[1]?.url).toBe(`${QUEUE}/kling/v4/requests/req-1/status?logs=1`);
    const download = calls.at(-1)!;
    expect(download.url).toBe('https://v3.fal.media/files/abc/out.mp4');
    expect(download.headers.authorization).toBeUndefined();
    expect(out).toMatchObject({ mime: 'video/mp4', width: 1920, height: 1080, duration: 10 });
    expect(out.meta).toMatchObject({ endpoint: 'kling/v4/image-to-video', imageToVideo: true, fileName: 'shot.mp4' });
  });

  it('switches to Ideogram for transparent images and says so', async () => {
    const { service, calls } = setup(
      falQueue({
        app: 'fal-ai/ideogram',
        result: { images: [{ url: 'https://v3.fal.media/files/x.png' }] },
        download: () => bytesResponse(pngBytes(1024, 1024), 'image/png'),
      }),
    );
    const out = await service.generateImage(
      { name: 'logo.png', prompt: 'A fox logo', aspect: '1:1', transparent: true, references: ['ref.png'] },
      contextWith({ 'ref.png': new Blob([pngBytes(8, 8)], { type: 'image/png' }) }),
    );
    expect(calls[0]?.url).toBe(`${QUEUE}/fal-ai/ideogram/v3/generate-transparent`);
    expect(calls[0]?.body).toEqual({ prompt: 'A fox logo', aspect_ratio: '1:1', rendering_speed: 'QUALITY', num_images: 1, sync_mode: true });
    expect(calls[1]?.url).toBe(`${QUEUE}/fal-ai/ideogram/requests/req-1/status?logs=1`);
    expect(out.model).toBe('fal-ai/ideogram/v3/generate-transparent');
    expect(out.meta?.warnings).toEqual([
      "Nano Banana 2.1 (Google) can't make transparent images, so Ideogram 3 Transparent was used.",
      "Ideogram 3 Transparent doesn't take reference images, so they were ignored.",
    ]);
  });

  it('sends references to the edit endpoint as data URIs', async () => {
    const ref = pngBytes(16, 16);
    const { service, calls } = setup(
      falQueue({ app: 'fal-ai/flux-2-max', result: { images: [{ url: dataUri(pngBytes(8, 8), 'image/png') }] } }),
      { models: { 'fal:image': 'fal-ai/flux-2-max' } },
    );
    await service.generateImage({ name: 'a', prompt: 'Same person on a beach', aspect: '9:16', references: ['me.png'] }, contextWith({ 'me.png': new Blob([ref]) }));
    expect(calls[0]?.url).toBe(`${QUEUE}/fal-ai/flux-2-max/edit`);
    expect(calls[0]?.body).toEqual({
      prompt: 'Same person on a beach',
      image_size: { width: 1152, height: 2048 },
      output_format: 'jpeg',
      sync_mode: true,
      image_urls: [dataUri(ref, 'image/png')],
    });
  });

  it('maps a content-policy result to a policy error with the reason', async () => {
    const { service } = setup(
      falQueue({
        app: 'kling/v4',
        resultResponse: () =>
          jsonResponse(
            { detail: [{ loc: ['body', 'prompt'], msg: 'The content was flagged by a content checker.', type: 'content_policy_violation' }] },
            422,
          ),
      }),
    );
    const error = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'policy', provider: 'fal', status: 422 });
    expect((error as Error).message).toContain('prompt: The content was flagged by a content checker.');
  });

  it('treats an empty result with a model description as a refusal', async () => {
    const { service } = setup(falQueue({ app: 'google/nano-banana-2.1', result: { images: [], description: 'I cannot make that.' } }));
    await expect(service.generateImage({ name: 'a', prompt: 'x' }, contextWith())).rejects.toMatchObject({ code: 'policy' });
  });

  it('cancels the queued job when the user cancels', async () => {
    const controller = new AbortController();
    const { service, calls } = setup((req) => {
      if (req.url.endsWith('/status?logs=1')) {
        queueMicrotask(() => controller.abort());
        return hang();
      }
      if (req.url.endsWith('/cancel')) return jsonResponse({ status: 'CANCELLATION_REQUESTED' });
      return jsonResponse({ request_id: 'req-9' });
    });
    await expect(service.generateVideo({ name: 'v', prompt: 'x' }, contextWith({}, { signal: controller.signal }))).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: `${QUEUE}/kling/v4/requests/req-9/cancel` });
    expect(calls.at(-1)?.headers.authorization).toBe(`Key ${KEY}`);
  });

  it('rides out a 504 on one status check without failing or cancelling the job', async () => {
    let polls = 0;
    const { service, calls } = setup((req) => {
      const base = `${QUEUE}/kling/v4/requests/req-1`;
      if (req.url === `${base}/status?logs=1`) {
        polls++;
        if (polls === 1) return jsonResponse({ status: 'IN_PROGRESS', logs: [] });
        if (polls === 2) return new Response('<html><body>504 Gateway Time-out</body></html>', { status: 504, headers: { 'Content-Type': 'text/html' } });
        return jsonResponse({ status: 'COMPLETED' });
      }
      if (req.url === base) return jsonResponse({ video: { url: dataUri(mp4Bytes(5, 640, 360), 'video/mp4') } });
      if (req.url.endsWith('/cancel')) return jsonResponse({ status: 'CANCELLATION_REQUESTED' });
      return jsonResponse({ request_id: 'req-1' });
    });
    const out = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith());
    expect(out).toMatchObject({ provider: 'fal', mime: 'video/mp4' });
    expect(polls).toBe(3);
    expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
  });

  it('retries a status check that stalls past its own time limit', async () => {
    vi.useFakeTimers();
    try {
      let polls = 0;
      const { service, calls } = setup((req) => {
        const base = `${QUEUE}/kling/v4/requests/req-1`;
        if (req.url === `${base}/status?logs=1`) return ++polls === 1 ? hang() : jsonResponse({ status: 'COMPLETED' });
        if (req.url === base) return jsonResponse({ video: { url: dataUri(mp4Bytes(5, 640, 360), 'video/mp4') } });
        if (req.url.endsWith('/cancel')) return jsonResponse({ status: 'CANCELLATION_REQUESTED' });
        return jsonResponse({ request_id: 'req-1' });
      });
      const pending = service.generateVideo({ name: 'v', prompt: 'x' }, contextWith());
      await vi.advanceTimersByTimeAsync(31_000);
      const out = await pending;
      expect(out.mime).toBe('video/mp4');
      expect(polls).toBe(2);
      expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries fetching the result of a finished job after a transient failure', async () => {
    let results = 0;
    const { service, calls } = setup(
      falQueue({
        app: 'kling/v4',
        resultResponse: () =>
          ++results === 1
            ? jsonResponse({ detail: 'Bad gateway' }, 502)
            : jsonResponse({ video: { url: dataUri(mp4Bytes(5, 640, 360), 'video/mp4') } }),
      }),
    );
    const out = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith());
    expect(out.mime).toBe('video/mp4');
    expect(results).toBe(2);
    expect(calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
  });

  it("reports a finished job's own failure (HTTP 500 result) without retrying it", async () => {
    let results = 0;
    const { service } = setup(falQueue({ app: 'kling/v4', resultResponse: () => (results++, jsonResponse({ detail: 'Model crashed' }, 500)) }));
    const error = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'unknown', provider: 'fal', status: 500 });
    expect(results).toBe(1);
  });

  it('cancels the queued job at the overall deadline', async () => {
    const { service, calls } = setup(falQueue({ app: 'kling/v4', statuses: Array.from({ length: 500 }, () => ({ status: 'IN_PROGRESS' })) }), {}, { timeouts: { video: 60 } });
    const error = await service.generateVideo({ name: 'v', prompt: 'x' }, contextWith()).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'timeout', provider: 'fal' });
    await vi.waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: `${QUEUE}/kling/v4/requests/req-1/cancel` }));
  });

  it('rejects malformed custom model ids before calling fal', async () => {
    const { service, calls } = setup(() => jsonResponse({}), { models: { 'fal:image': 'not a model' } });
    await expect(service.generateImage({ name: 'a', prompt: 'x' }, contextWith())).rejects.toMatchObject({ code: 'invalid' });
    expect(calls).toHaveLength(0);
  });

  it('gives custom model ids a best-guess input', async () => {
    const { service, calls } = setup(
      falQueue({ app: 'acme/new-video', result: { video: { url: dataUri(mp4Bytes(5, 640, 360), 'video/mp4') } } }),
      { models: { 'fal:video': 'acme/new-video/text-to-video' } },
    );
    await service.generateVideo({ name: 'v', prompt: 'Waves', aspect: '9:16', durationSec: 5 }, contextWith());
    expect(calls[0]?.url).toBe(`${QUEUE}/acme/new-video/text-to-video`);
    expect(calls[0]?.body).toEqual({ prompt: 'Waves', aspect_ratio: '9:16', duration: 5 });
  });
});

describe('fal.ai audio models', () => {
  it('voices ElevenLabs v4 by name with audio tags', async () => {
    const { service, calls } = setup(
      falQueue({
        app: 'elevenlabs/tts',
        result: { audio: { url: 'https://v3.fal.media/files/a.mp3', content_type: 'audio/mpeg' } },
        download: () => bytesResponse(mp3Bytes(20), 'audio/mpeg'),
      }),
    );
    const out = await service.generateSpeech({ name: 'vo', prompt: 'excited', text: 'We did it!', voice: 'deep american narrator' }, contextWith());
    expect(calls[0]?.url).toBe(`${QUEUE}/elevenlabs/tts/eleven-v4`);
    expect(calls[0]?.body).toEqual({ text: '[excited] We did it!', voice: 'Brian' });
    expect(out.meta).toMatchObject({ voice: 'nPczCjzI2devNBz1zQrb', voiceName: 'Brian', fileName: 'vo.mp3' });
  });

  it('passes Gemini TTS style instructions including the speed', async () => {
    const { service, calls } = setup(
      falQueue({ app: 'google/gemini-3.8-flash-tts', result: { audio: { url: dataUri(mp3Bytes(5), 'audio/mpeg') } } }),
      { models: { 'fal:speech': 'google/gemini-3.8-flash-tts' } },
    );
    await service.generateSpeech({ name: 'vo', prompt: 'calm', text: 'Breathe in.', speed: 0.8 }, contextWith());
    expect(calls[0]?.body).toEqual({ prompt: 'Breathe in.', style_instructions: 'calm, slow, unhurried delivery', voice: 'Kore' });
  });

  it('clamps Kokoro speed and keeps its voice ids', async () => {
    const { service, calls } = setup(
      falQueue({ app: 'fal-ai/kokoro', result: { audio: { url: dataUri(mp3Bytes(5), 'audio/mpeg') } } }),
      { models: { 'fal:speech': 'fal-ai/kokoro/american-english' } },
    );
    await service.generateSpeech({ name: 'vo', prompt: '', text: 'Quick!', voice: 'deep man', speed: 3 }, contextWith());
    expect(calls[0]?.body).toEqual({ prompt: 'Quick!', voice: 'am_fenrir', speed: 2 });
  });

  it('reads audio arrays (Mirelo) and defaults the effect length', async () => {
    const { service, calls } = setup(
      falQueue({
        app: 'mirelo-ai/sfx2.0',
        result: { audio: [{ url: 'https://v3.fal.media/files/s.mp3', content_type: 'audio/mpeg' }] },
        download: () => bytesResponse(mp3Bytes(10), 'audio/mpeg'),
      }),
      { models: { 'fal:sound': 'mirelo-ai/sfx2.0/text-to-audio' } },
    );
    const out = await service.generateSound({ name: 'door', prompt: 'A creaking door' }, contextWith());
    expect(calls[0]?.body).toEqual({ prompt: 'A creaking door', duration: 10, num_samples: 1, upload_audio_format: 'mp3' });
    expect(out.mime).toBe('audio/mpeg');
  });

  it('builds ElevenLabs music on fal with the length in ms', async () => {
    const { service, calls } = setup(falQueue({ app: 'elevenlabs/music', result: { audio: { url: dataUri(mp3Bytes(5), 'audio/mpeg') } } }));
    await service.generateMusic({ name: 'm', prompt: 'Lo-fi beat', durationSec: 45, instrumental: true }, contextWith());
    expect(calls[0]?.url).toBe(`${QUEUE}/elevenlabs/music/v2.5`);
    expect(calls[0]?.body).toEqual({ prompt: 'Lo-fi beat', music_length_ms: 45_000, force_instrumental: true });
  });
});

describe('fal.ai helpers and key check', () => {
  it('derives queue app ids like @fal-ai/client', () => {
    expect(falAppId('fal-ai/flux-2-pro/edit')).toBe('fal-ai/flux-2-pro');
    expect(falAppId('bytedance/seedream/v5/lite/edit')).toBe('bytedance/seedream');
    expect(falAppId('workflows/me/my-flow/run')).toBe('workflows/me/my-flow');
  });

  it('reads progress percentages from logs', () => {
    expect(progressFromLogs([{ message: '30%' }, { message: 'denoising 45.5 %' }])).toBe(0.455);
    expect(progressFromLogs([{ message: 'loading model' }])).toBeUndefined();
    expect(progressFromLogs(null)).toBeUndefined();
  });

  it('finds media under each family’s field names', () => {
    expect(findFalMedia({ images: [{ url: 'https://a/1.png' }] }, 'image')?.url).toBe('https://a/1.png');
    expect(findFalMedia({ video: { url: 'https://a/v.mp4' } }, 'video')?.url).toBe('https://a/v.mp4');
    expect(findFalMedia({ audio_file: { url: 'https://a/s.wav' } }, 'sound')?.url).toBe('https://a/s.wav');
    expect(findFalMedia({ audio_url: 'https://a/m.mp3' }, 'music')?.url).toBe('https://a/m.mp3');
    expect(findFalMedia({ text: 'nothing' }, 'image')).toBeUndefined();
  });

  it('checks the key by minting a short-lived token', async () => {
    const { service, calls } = setup(() => jsonResponse('token-abc'));
    expect(await service.testKey('fal', KEY)).toEqual({ ok: true, message: 'fal.ai key works.' });
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://rest.fal.ai/tokens/' });
    expect(calls[0]?.headers.authorization).toBe(`Key ${KEY}`);
    expect(calls[0]?.body).toEqual({ allowed_apps: ['nano-banana-2.1'], token_expiration: 120 });
  });

  it('explains rejected keys without echoing them', async () => {
    const { service } = setup(() => jsonResponse({ detail: 'Invalid key' }, 401));
    const result = await service.testKey('fal', KEY);
    expect(result.ok).toBe(false);
    expect(result.message).toBe('fal.ai rejected the API key. Copy a fresh key from https://fal.ai/dashboard/keys');
  });
});
