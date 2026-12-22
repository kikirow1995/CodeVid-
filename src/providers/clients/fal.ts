import type { MediaOutput } from '../../services';
import type { ImageRequest, MediaCapability, MusicRequest, SoundRequest, SpeechRequest, VideoRequest } from '../../types';
import { loadReferences, loadStartImage } from '../assets';
import { base64ToBytes, parseDataUrl, toDataUrl, type Bytes } from '../bytes';
import { ProviderError, isTransient, makeError } from '../errors';
import { sendBytes, sendJson, type HttpClient } from '../http';
import { buildOutput } from '../output';
import { poll, type PollOptions } from '../poll';
import { applyStyle, withAvoid } from '../style';
import { matchVoice } from '../voices';
import { FAL_TRANSPARENT_MODEL, falModel, type FalInput, type FalModel } from './fal-models';
import { speechDirection, type ClientEnv, type ProviderClient } from './types';

export const FAL_QUEUE = 'https://queue.fal.run';
export const FAL_REST = 'https://rest.fal.ai';
const MAX_REFERENCES = 10;

const auth = (key: string) => ({ Authorization: `Key ${key}` });

/** owner/alias (namespace kept) — queue status/result/cancel URLs drop the endpoint sub-path, as in @fal-ai/client. */
export function falAppId(endpoint: string): string {
  const parts = endpoint.split('/').filter(Boolean);
  return parts.slice(0, parts[0] === 'workflows' || parts[0] === 'comfy' ? 3 : 2).join('/');
}

function assertEndpoint(endpoint: string): void {
  if (!/^[A-Za-z0-9][\w.-]*(\/[\w.-]+)+$/.test(endpoint)) {
    throw new ProviderError('invalid', `"${endpoint}" isn't a fal.ai model id (expected owner/model[/path]). Check the fal model in Settings.`, {
      provider: 'fal',
    });
  }
}

interface QueueStatus {
  status?: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | string;
  queue_position?: number;
  logs?: { message?: string }[] | null;
}

/** Last "NN%" in the model's log lines, when the model reports progress there. */
export function progressFromLogs(logs: QueueStatus['logs']): number | undefined {
  if (!Array.isArray(logs)) return undefined;
  for (let i = logs.length - 1; i >= 0; i--) {
    const match = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(logs[i]?.message ?? '');
    if (match) {
      const value = Number(match[1]) / 100;
      if (value >= 0 && value <= 1) return value;
    }
  }
  return undefined;
}

function cancelRemote(env: ClientEnv, app: string, requestId: string): void {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  sendJson(env.http, `${FAL_QUEUE}/${app}/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'PUT',
    headers: auth(env.key),
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

/** Queue API: submit → poll status → fetch result. Cancels the remote job when the app stops following it. */
export async function runQueued(env: ClientEnv, endpoint: string, input: Record<string, unknown>, label: string): Promise<Record<string, unknown>> {
  assertEndpoint(endpoint);
  env.progress(undefined, 'Sending the job to fal.ai…');
  const submitted = await sendJson<{ request_id?: string }>(env.http, `${FAL_QUEUE}/${endpoint}`, {
    json: input,
    headers: auth(env.key),
    signal: env.signal,
    retryRejected: true,
  });
  const requestId = submitted.request_id;
  if (!requestId) throw makeError('unknown', 'fal', { detail: 'the queue did not return a request id' });
  const app = falAppId(endpoint);
  const base = `${FAL_QUEUE}/${app}/requests/${encodeURIComponent(requestId)}`;
  const follow: PollOptions = {
    provider: 'fal',
    signal: env.signal,
    timeoutMs: env.timeoutMs,
    initialDelayMs: env.timing.pollInitialMs,
    maxDelayMs: env.timing.pollMaxMs,
    factor: 1.4,
    label,
    onProgress: env.progress,
  };
  try {
    await poll(async () => {
      const status = await sendJson<QueueStatus>(env.http, `${base}/status?logs=1`, {
        headers: auth(env.key),
        signal: env.signal,
        timeoutMs: 30_000,
      });
      if (status.status === 'COMPLETED') return { done: true, value: status };
      if (status.status === 'IN_QUEUE') {
        const position = typeof status.queue_position === 'number' ? ` (position ${status.queue_position + 1})` : '';
        return { done: false, message: `Waiting in the fal.ai queue${position}…` };
      }
      return { done: false, progress: progressFromLogs(status.logs) };
    }, follow);
  } catch (error) {
    // The app stops following a job that may still be running (a user cancel, the overall deadline, or a
    // failure that outlasted poll()'s retries): stop it at fal too. One slow or failed check never gets here.
    cancelRemote(env, app, requestId);
    throw error;
  }
  // A failed job reports COMPLETED; its result request then carries the error (mapped by sendJson).
  // The job is done and paid for, so the result fetch rides out blips too, like @fal-ai/client
  // (transport failures, slow responses, 429/502/503/504; a 500 here is the job's own failure).
  return poll(
    async () => ({
      done: true,
      value: await sendJson<Record<string, unknown>>(env.http, base, { headers: auth(env.key), signal: env.signal, timeoutMs: 120_000 }),
    }),
    { ...follow, label: 'Fetching the result', maxErrors: 3, retryable: (error) => isTransient(error) && error.status !== 500 },
  );
}

interface FalFile {
  url?: string;
  content_type?: string;
  file_data?: string;
  width?: number;
  height?: number;
  duration?: number;
}

function asFile(value: unknown): FalFile | undefined {
  if (typeof value === 'string') return { url: value };
  if (Array.isArray(value)) return asFile(value[0]);
  if (value && typeof value === 'object') {
    const file = value as FalFile;
    if (typeof file.url === 'string' || typeof file.file_data === 'string') return file;
  }
  return undefined;
}

/** Finds the produced file in a fal result (field names differ per model family). */
export function findFalMedia(output: Record<string, unknown>, cap: MediaCapability): FalFile | undefined {
  const keys =
    cap === 'image'
      ? ['images', 'image', 'output']
      : cap === 'video'
        ? ['video', 'videos', 'output']
        : ['audio', 'audio_file', 'audio_url', 'audios', 'output'];
  for (const key of keys) {
    const file = asFile(output[key]);
    if (file) return file;
  }
  return undefined;
}

/** Decodes data URIs/file_data locally; downloads URLs without credentials (fal CDN links are public). */
async function fileBytes(file: FalFile, env: ClientEnv, what: string): Promise<{ bytes: Bytes; mime?: string }> {
  if (file.file_data) return { bytes: base64ToBytes(file.file_data), mime: file.content_type };
  const url = file.url ?? '';
  if (url.startsWith('data:')) {
    const parsed = parseDataUrl(url);
    if (!parsed) throw makeError('unknown', 'fal', { detail: `the ${what} came back in a format the app can't read` });
    return { bytes: parsed.bytes, mime: file.content_type ?? parsed.mime };
  }
  if (!/^https:\/\//i.test(url)) throw makeError('unknown', 'fal', { detail: `no ${what} link came back` });
  const downloaded = await sendBytes(env.http, url, {
    signal: env.signal,
    onProgress: (fraction) => env.progress(fraction, `Downloading the ${what}…`),
  });
  return { bytes: downloaded.bytes, mime: file.content_type ?? downloaded.mime };
}

async function generate(
  env: ClientEnv,
  model: FalModel,
  cap: MediaCapability,
  input: FalInput,
  label: string,
  meta: Record<string, unknown> = {},
): Promise<MediaOutput> {
  const call = model.build(input);
  const output = await runQueued(env, call.endpoint, call.input, label);
  const what = cap === 'image' ? 'image' : cap === 'video' ? 'video' : 'audio';
  const file = findFalMedia(output, cap);
  if (!file) {
    const description = typeof output.description === 'string' ? output.description : undefined;
    throw makeError(description ? 'policy' : 'unknown', 'fal', { detail: description ? `no ${what} was made — "${description}"` : `no ${what} came back` });
  }
  const { bytes, mime } = await fileBytes(file, env, what);
  const seed = typeof output.seed === 'number' ? output.seed : undefined;
  return buildOutput(bytes, {
    provider: 'fal',
    model: model.id,
    mime,
    known: {
      width: file.width,
      height: file.height,
      duration: file.duration ?? (typeof output.duration === 'number' ? output.duration : undefined),
    },
    meta: { ...meta, endpoint: call.endpoint, seed, lyrics: typeof output.lyrics === 'string' ? output.lyrics : undefined },
  });
}

function baseInput(prompt: string, aspect: FalInput['aspect']): FalInput {
  return { prompt, aspect, references: [] };
}

async function image(req: ImageRequest, env: ClientEnv): Promise<MediaOutput> {
  let model = falModel(env.model, 'image');
  if (req.transparent && !model.transparent) {
    env.warnings.push(`${model.label.split(' — ')[0]} can't make transparent images, so Ideogram 3 Transparent was used.`);
    model = falModel(FAL_TRANSPARENT_MODEL, 'image');
  }
  const input = baseInput(applyStyle(req.prompt, req.style), req.aspect ?? '16:9');
  if (req.references?.length) {
    if (model.references) {
      const refs = await loadReferences(env.ctx, req.references, MAX_REFERENCES, env.warnings);
      input.references = refs.map((r) => toDataUrl(r.bytes, r.mime));
    } else {
      env.warnings.push(`${model.label.split(' — ')[0]} doesn't take reference images, so they were ignored.`);
    }
  }
  return generate(env, model, 'image', input, 'fal.ai is painting the image', { references: input.references.length || undefined });
}

async function video(req: VideoRequest, env: ClientEnv): Promise<MediaOutput> {
  const model = falModel(env.model, 'video');
  const input = baseInput(withAvoid(req.prompt, req.negativePrompt), req.aspect ?? '16:9');
  input.durationSec = req.durationSec;
  input.withAudio = req.withAudio;
  if (req.image) {
    const start = await loadStartImage(env.ctx, req.image, 'fal');
    input.image = toDataUrl(start.bytes, start.mime);
  }
  return generate(env, model, 'video', input, 'fal.ai is rendering the video', { imageToVideo: input.image ? true : undefined });
}

async function speech(req: SpeechRequest, env: ClientEnv): Promise<MediaOutput> {
  const text = req.text.trim();
  if (!text) throw new ProviderError('invalid', 'There is nothing to say: the speech text is empty.', { provider: 'fal' });
  const model = falModel(env.model, 'speech');
  const voice = model.voices ? matchVoice(req.voice, model.voices, model.defaultVoice) : req.voice ? { id: req.voice, name: req.voice } : undefined;
  const input = baseInput(req.prompt, '16:9');
  input.text = text;
  input.direction = speechDirection(req.prompt, model.id.includes('kokoro') ? undefined : req.speed);
  input.voice = voice;
  input.speed = req.speed;
  return generate(env, model, 'speech', input, 'fal.ai is recording the voice', { voice: voice?.id, voiceName: voice?.name });
}

async function sound(req: SoundRequest, env: ClientEnv): Promise<MediaOutput> {
  const model = falModel(env.model, 'sound');
  const input = baseInput(req.prompt.trim(), '16:9');
  input.durationSec = req.durationSec;
  input.loop = req.loop;
  return generate(env, model, 'sound', input, 'fal.ai is designing the sound', { loop: req.loop || undefined });
}

async function music(req: MusicRequest, env: ClientEnv): Promise<MediaOutput> {
  const model = falModel(env.model, 'music');
  const input = baseInput(req.prompt.trim(), '16:9');
  input.durationSec = req.durationSec;
  input.instrumental = req.instrumental;
  return generate(env, model, 'music', input, 'fal.ai is composing the music', { instrumental: req.instrumental || undefined });
}

export const falClient: ProviderClient = {
  image,
  video,
  speech,
  sound,
  music,
  async listVoices(_http: HttpClient, _key, model) {
    return falModel(model, 'speech').voices ?? [];
  },
  async testKey(http, key, signal) {
    // Mints a 2-minute realtime token: free, authenticated, and leaves nothing behind.
    await sendJson(http, `${FAL_REST}/tokens/`, {
      json: { allowed_apps: ['nano-banana-2.1'], token_expiration: 120 },
      headers: auth(key),
      signal,
      timeoutMs: 20_000,
    });
    return { ok: true, message: 'fal.ai key works.' };
  },
};
