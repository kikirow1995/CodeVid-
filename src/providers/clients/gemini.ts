import type { MediaOutput } from '../../services';
import type { ImageRequest, MusicRequest, SpeechRequest, VideoRequest } from '../../types';
import { loadReferences, loadStartImage } from '../assets';
import { base64ToBytes, bytesToBase64, sniffMime, utf8ByteLength, type Bytes } from '../bytes';
import { ProviderError, classifyHttpError, cleanDetail, makeError } from '../errors';
import { sendBytes, sendJson } from '../http';
import { buildOutput } from '../output';
import { poll } from '../poll';
import { nearestAspect } from '../sizes';
import { applyStyle, withAvoid } from '../style';
import { GEMINI_VOICES, matchVoice } from '../voices';
import { parsePcmMime, pcmToWav } from '../wav';
import { clamp, speechDirection, type ClientEnv, type ProviderClient } from './types';

/** v1beta is the superset (preview models live only there). */
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_HOST = 'generativelanguage.googleapis.com';
const MAX_REFERENCES = 14;

const auth = (key: string) => ({ 'x-goog-api-key': key });

// ─────────────────────────── Interactions API shapes (subset) ───────────────────────────

interface Content {
  type?: string;
  text?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
  sample_rate?: number;
  channels?: number;
}

interface Step {
  type?: string;
  content?: Content[];
  error?: { code?: number; message?: string };
}

export interface Interaction {
  id?: string;
  status?: string;
  steps?: Step[];
  /** Legacy Lyria responses. */
  outputs?: Content[];
  errors?: { code?: string; message?: string }[];
}

const PENDING = new Set(['queued', 'in_progress']);

function allSteps(interaction: Interaction): Step[] {
  if (Array.isArray(interaction.steps) && interaction.steps.length) return interaction.steps;
  if (Array.isArray(interaction.outputs)) return [{ type: 'model_output', content: interaction.outputs }];
  return [];
}

/** Latest generated block of a type, scanning back to the last user input (mirrors @google/genai). */
export function findOutput(interaction: Interaction, type: 'image' | 'audio' | 'video'): Content | undefined {
  const steps = allSteps(interaction);
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!;
    if (step.type === 'user_input') break;
    if (step.type !== 'model_output' || !step.content) continue;
    for (let j = step.content.length - 1; j >= 0; j--) {
      const content = step.content[j]!;
      if (content.type === type && (content.data || content.uri)) return content;
    }
  }
  return undefined;
}

function outputText(interaction: Interaction): string | undefined {
  const texts: string[] = [];
  for (const step of allSteps(interaction)) {
    if (step.type !== 'model_output') continue;
    for (const content of step.content ?? []) if (content.type === 'text' && content.text) texts.push(content.text);
  }
  return texts.join(' ').trim() || undefined;
}

/** Turns a finished-but-unsuccessful interaction into a friendly error. */
function interactionFailure(interaction: Interaction, env: ClientEnv, what: string): ProviderError {
  const stepError = allSteps(interaction).find((s) => s.error)?.error;
  const message = interaction.errors?.find((e) => e.message)?.message ?? stepError?.message;
  const code = interaction.errors?.find((e) => e.code)?.code;
  const secrets = env.http.secrets;
  if (message || code) {
    // Classified like a client error so safety/quota wording is recognised; anything else is "unexpected".
    const parsed = classifyHttpError(400, { error: { message, status: code } });
    return makeError(parsed.code === 'invalid' ? 'unknown' : parsed.code, 'gemini', { detail: cleanDetail(message ?? code, secrets) });
  }
  const text = outputText(interaction);
  if (text) {
    // The model answered in words instead of media: usually a refusal.
    return makeError('policy', 'gemini', { detail: cleanDetail(`no ${what} was made — "${text}"`, secrets) });
  }
  const status = interaction.status ?? 'unknown';
  if (status === 'budget_exceeded') return makeError('quota', 'gemini');
  if (status === 'cancelled') return makeError('cancelled', 'gemini');
  return makeError('unknown', 'gemini', { detail: `no ${what} came back (status ${status})` });
}

async function createInteraction(env: ClientEnv, body: Record<string, unknown>): Promise<Interaction> {
  return sendJson<Interaction>(env.http, `${GEMINI_BASE}/interactions`, {
    json: body,
    headers: auth(env.key),
    signal: env.signal,
    retryRejected: true,
  });
}

function cancelRemote(env: ClientEnv, id: string): void {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  sendJson(env.http, `${GEMINI_BASE}/interactions/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    json: {},
    headers: auth(env.key),
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

/** Polls a background interaction until it leaves queued/in_progress. */
async function awaitInteraction(env: ClientEnv, started: Interaction, label: string): Promise<Interaction> {
  if (!started.status || !PENDING.has(started.status)) return started;
  const id = started.id;
  if (!id) throw makeError('unknown', 'gemini', { detail: 'the job has no id to follow' });
  try {
    return await poll<Interaction>(
      async () => {
        const current = await sendJson<Interaction>(env.http, `${GEMINI_BASE}/interactions/${encodeURIComponent(id)}`, {
          headers: auth(env.key),
          signal: env.signal,
          timeoutMs: 60_000,
        });
        if (current.status && PENDING.has(current.status)) {
          return { done: false, message: current.status === 'queued' ? `${label} — queued at Google…` : undefined };
        }
        return { done: true, value: current };
      },
      {
        provider: 'gemini',
        signal: env.signal,
        timeoutMs: env.timeoutMs,
        initialDelayMs: env.timing.pollInitialMs,
        maxDelayMs: env.timing.pollMaxMs,
        factor: 1.3,
        label,
        onProgress: env.progress,
      },
    );
  } catch (error) {
    // The app stops following a job that may still be running (a user cancel, the overall deadline, or a
    // failure that outlasted poll()'s retries): stop it at Google too. One slow or failed check never gets here.
    cancelRemote(env, id);
    throw error;
  }
}

/** Decodes inline data, or downloads a Files API URI (the key is only ever sent to Google's API host). */
async function contentBytes(content: Content, env: ClientEnv): Promise<{ bytes: Bytes; mime?: string }> {
  if (content.data) return { bytes: base64ToBytes(content.data), mime: content.mime_type };
  const uri = content.uri ?? '';
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw makeError('unknown', 'gemini', { detail: 'the result link is not a web address' });
  }
  if (url.protocol !== 'https:') throw makeError('unknown', 'gemini', { detail: 'the result was stored somewhere this app cannot download from' });
  const headers = url.hostname === GEMINI_HOST ? auth(env.key) : undefined;
  if (url.hostname === GEMINI_HOST && !url.searchParams.has('alt')) url.searchParams.set('alt', 'media');
  const downloaded = await sendBytes(env.http, url.toString(), {
    headers,
    signal: env.signal,
    onProgress: (f) => env.progress(f, 'Downloading…'),
  });
  return { bytes: downloaded.bytes, mime: content.mime_type ?? downloaded.mime };
}

// ─────────────────────────── capabilities ───────────────────────────

const IMAGE_SIZE_MODELS = /nano-banana|gemini-3(\.\d+)?-(pro|flash)-image/;
const TRANSPARENT_MODELS = /nano-banana-3/;

async function image(req: ImageRequest, env: ClientEnv): Promise<MediaOutput> {
  const refs = await loadReferences(env.ctx, req.references, MAX_REFERENCES, env.warnings);
  const prompt = applyStyle(req.prompt, req.style);
  const input = refs.length
    ? [{ type: 'text', text: prompt }, ...refs.map((r) => ({ type: 'image', data: bytesToBase64(r.bytes), mime_type: r.mime }))]
    : prompt;
  const format: Record<string, unknown> = { type: 'image', aspect_ratio: req.aspect ?? '16:9' };
  if (IMAGE_SIZE_MODELS.test(env.model)) format.image_size = '2K';
  if (req.transparent) {
    if (TRANSPARENT_MODELS.test(env.model)) {
      format.background = 'transparent';
      format.mime_type = 'image/png';
    } else {
      env.warnings.push(`${env.model} can't make transparent backgrounds; pick Nano Banana 3 for cut-outs.`);
    }
  }
  env.progress(undefined, refs.length ? 'Gemini is painting from your references…' : 'Gemini is painting the image…');
  const interaction = await createInteraction(env, { model: env.model, input, response_format: format, store: false });
  const content = findOutput(interaction, 'image');
  if (!content) throw interactionFailure(interaction, env, 'image');
  const { bytes, mime } = await contentBytes(content, env);
  return buildOutput(bytes, {
    provider: 'gemini',
    model: env.model,
    mime,
    meta: { text: outputText(interaction), references: refs.length || undefined },
  });
}

/** Omni 1.2 renders up to 15 s; earlier Omni models up to 10 s. */
function maxVideoSeconds(model: string): number {
  return /omni-1\.[2-9]|omni-[2-9]/.test(model) ? 15 : 10;
}

async function video(req: VideoRequest, env: ClientEnv): Promise<MediaOutput> {
  const seconds = Math.round(clamp(req.durationSec ?? 8, 3, maxVideoSeconds(env.model)));
  const aspect = nearestAspect(req.aspect ?? '16:9', ['16:9', '9:16'] as const);
  const start = req.image ? await loadStartImage(env.ctx, req.image, 'gemini') : undefined;
  const prompt = withAvoid(req.prompt, req.negativePrompt);
  const body: Record<string, unknown> = {
    model: env.model,
    input: start ? [{ type: 'text', text: prompt }, { type: 'image', data: bytesToBase64(start.bytes), mime_type: start.mime }] : prompt,
    response_format: {
      type: 'video',
      aspect_ratio: aspect,
      duration: `${seconds}s`,
      resolution: /preview/.test(env.model) ? '720p' : '1080p',
    },
    background: true,
  };
  if (start) body.generation_config = { video_config: { task: 'image_to_video' } };
  if (req.aspect && req.aspect !== aspect) env.warnings.push(`Gemini video is 16:9 or 9:16, so ${aspect} was used instead of ${req.aspect}.`);

  env.progress(undefined, 'Sending the shot to Gemini…');
  const started = await createInteraction(env, body);
  const finished = await awaitInteraction(env, started, 'Gemini is rendering the video');
  const content = findOutput(finished, 'video');
  if (!content) throw interactionFailure(finished, env, 'video');
  const { bytes, mime } = await contentBytes(content, env);
  return buildOutput(bytes, {
    provider: 'gemini',
    model: env.model,
    mime: mime ?? 'video/mp4',
    known: { duration: seconds },
    meta: { aspect, seconds, imageToVideo: start ? true : undefined, nativeAudio: true },
  });
}

/** Gemini TTS answers with WAV, or raw 16-bit PCM (audio/L16) that needs a header. */
function toPlayableAudio(bytes: Bytes, content: Content): { bytes: Bytes; mime?: string } {
  const pcm = parsePcmMime(content.mime_type);
  const sniffed = sniffMime(bytes);
  // Raw PCM has no header, so a declared PCM type wins over sniffing (unless it is already a WAV file).
  if (pcm ? sniffed === 'audio/wav' : sniffed) return { bytes, mime: sniffed };
  return {
    bytes: pcmToWav(bytes, {
      sampleRate: content.sample_rate ?? pcm?.sampleRate ?? 24000,
      channels: content.channels ?? pcm?.channels ?? 1,
      bitsPerSample: 16,
    }),
    mime: 'audio/wav',
  };
}

/** 3.8-generation TTS reads input verbatim; style goes into a speech_metadata annotation. */
function usesSpeechAnnotations(model: string): boolean {
  return !/gemini-(2\.|3\.[0-7])/.test(model);
}

async function speech(req: SpeechRequest, env: ClientEnv): Promise<MediaOutput> {
  const text = req.text.trim();
  if (!text) throw new ProviderError('invalid', 'There is nothing to say: the speech text is empty.', { provider: 'gemini' });
  const voice = matchVoice(req.voice, GEMINI_VOICES, 'Kore') ?? GEMINI_VOICES[0]!;
  const style = speechDirection(req.prompt, req.speed);
  let input: unknown;
  if (usesSpeechAnnotations(env.model)) {
    const block: Record<string, unknown> = { type: 'text', text };
    if (style) block.annotations = [{ type: 'speech_metadata', start_index: 0, end_index: utf8ByteLength(text), style }];
    input = [block];
  } else {
    input = style ? `Say this in a ${style} way: ${text}` : text;
  }
  env.progress(undefined, `Gemini is recording ${voice.name}…`);
  const interaction = await createInteraction(env, {
    model: env.model,
    input,
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice: voice.id }] },
    store: false,
  });
  const content = findOutput(interaction, 'audio');
  if (!content) throw interactionFailure(interaction, env, 'audio');
  const raw = await contentBytes(content, env);
  const audio = toPlayableAudio(raw.bytes, { ...content, mime_type: content.mime_type ?? raw.mime });
  return buildOutput(audio.bytes, {
    provider: 'gemini',
    model: env.model,
    mime: audio.mime,
    meta: { voice: voice.id, voiceName: voice.name, style: style || undefined },
  });
}

function formatLength(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 90) return `${s} seconds`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} minutes ${rest} seconds` : `${m} minutes`;
}

async function music(req: MusicRequest, env: ClientEnv): Promise<MediaOutput> {
  const parts = [req.prompt.trim()];
  // Lyria has no length/instrumental parameters: they are steered through the prompt.
  if (req.durationSec && !/clip/.test(env.model)) parts.push(`Length: about ${formatLength(clamp(req.durationSec, 5, 600))}.`);
  if (req.instrumental) parts.push('Instrumental only, no vocals.');
  env.progress(undefined, 'Lyria is composing the music…');
  const interaction = await createInteraction(env, {
    model: env.model,
    input: parts.join('\n\n'),
    response_format: { type: 'audio' },
    store: false,
  });
  const content = findOutput(interaction, 'audio');
  if (!content) throw interactionFailure(interaction, env, 'music');
  const raw = await contentBytes(content, env);
  const audio = toPlayableAudio(raw.bytes, { ...content, mime_type: content.mime_type ?? raw.mime });
  return buildOutput(audio.bytes, {
    provider: 'gemini',
    model: env.model,
    mime: audio.mime ?? 'audio/mpeg',
    meta: { lyrics: outputText(interaction), instrumental: req.instrumental || undefined },
  });
}

export const geminiClient: ProviderClient = {
  image,
  video,
  speech,
  music,
  async listVoices() {
    return GEMINI_VOICES;
  },
  async testKey(http, key, signal) {
    await sendJson(http, `${GEMINI_BASE}/models?pageSize=1`, { headers: auth(key), signal, timeoutMs: 20_000 });
    return { ok: true, message: 'Gemini key works. (Image, video and music models need billing turned on for the project.)' };
  },
};
