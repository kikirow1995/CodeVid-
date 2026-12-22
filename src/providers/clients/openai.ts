import type { MediaOutput } from '../../services';
import type { ImageRequest, SpeechRequest } from '../../types';
import { loadReferences, toPng, type LoadedImage } from '../assets';
import { base64ToBytes, extensionForMime } from '../bytes';
import { ProviderError, SCOPE_TEXT_RE, isProviderError, makeError } from '../errors';
import { sendBytes, sendJson } from '../http';
import { buildOutput } from '../output';
import { openaiImageSize } from '../sizes';
import { applyStyle } from '../style';
import { OPENAI_VOICES, matchVoice } from '../voices';
import { clamp, speechDirection, type ClientEnv, type ProviderClient } from './types';

export const OPENAI_BASE = 'https://api.openai.com/v1';
const MAX_SPEECH_CHARS = 4096;
const MAX_REFERENCES = 16;

const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

interface ImagesResponse {
  data?: { b64_json?: string; url?: string; revised_prompt?: string }[];
  output_format?: string;
  size?: string;
  quality?: string;
  usage?: unknown;
}

/** Image edits take PNG, WebP or JPEG only (openai@7.79.0 ImageEditParams.image). */
const EDIT_INPUT_TYPES = new Set(['image/png', 'image/webp', 'image/jpeg']);

/** Reference images in a format the edits endpoint takes: GIFs become PNGs, or are skipped with a warning. */
async function editReferences(env: ClientEnv, names: readonly string[] | undefined): Promise<LoadedImage[]> {
  const out: LoadedImage[] = [];
  for (const ref of await loadReferences(env.ctx, names, MAX_REFERENCES, env.warnings)) {
    const usable = EDIT_INPUT_TYPES.has(ref.mime) ? ref : await toPng(ref);
    if (usable) out.push(usable);
    else env.warnings.push(`Reference "${ref.name}" is a GIF, which OpenAI can't take, so it was skipped.`);
  }
  return out;
}

/** Only the gpt-4o-mini-tts family follows free-form delivery instructions. */
function supportsInstructions(model: string): boolean {
  return /^gpt-4o-mini-tts/.test(model) || /^gpt-.*tts/.test(model);
}

async function image(req: ImageRequest, env: ClientEnv): Promise<MediaOutput> {
  const aspect = req.aspect ?? '16:9';
  const refs = await editReferences(env, req.references);
  const format = req.transparent ? 'png' : 'webp';
  const params: Record<string, string> = {
    model: env.model,
    prompt: applyStyle(req.prompt, req.style),
    size: openaiImageSize(env.model, aspect),
    quality: 'high',
    output_format: format,
    background: req.transparent ? 'transparent' : 'auto',
    n: '1',
  };
  env.progress(undefined, refs.length ? 'OpenAI is painting from your references…' : 'OpenAI is painting the image…');

  let response: ImagesResponse;
  if (refs.length > 0) {
    const form = new FormData();
    for (const [name, value] of Object.entries(params)) form.append(name, value);
    refs.forEach((ref, i) => {
      const fileName = `reference-${i + 1}${extensionForMime(ref.mime) ?? '.png'}`;
      form.append('image[]', new File([ref.bytes], fileName, { type: ref.mime }));
    });
    response = await sendJson<ImagesResponse>(env.http, `${OPENAI_BASE}/images/edits`, {
      method: 'POST',
      body: form,
      headers: auth(env.key),
      signal: env.signal,
      retryRejected: true,
    });
  } else {
    response = await sendJson<ImagesResponse>(env.http, `${OPENAI_BASE}/images/generations`, {
      json: { ...params, n: 1 },
      headers: auth(env.key),
      signal: env.signal,
      retryRejected: true,
    });
  }

  const first = response.data?.[0];
  let bytes;
  if (first?.b64_json) bytes = base64ToBytes(first.b64_json);
  else if (first?.url) bytes = (await sendBytes(env.http, first.url, { signal: env.signal })).bytes;
  else throw makeError('unknown', 'openai', { detail: 'no image came back' });

  const outFormat = response.output_format ?? format;
  return buildOutput(bytes, {
    provider: 'openai',
    model: env.model,
    mime: `image/${outFormat === 'jpg' ? 'jpeg' : outFormat}`,
    meta: {
      revisedPrompt: first.revised_prompt,
      size: response.size ?? params.size,
      quality: response.quality ?? params.quality,
      references: refs.length || undefined,
      usage: response.usage,
    },
  });
}

async function speech(req: SpeechRequest, env: ClientEnv): Promise<MediaOutput> {
  const text = req.text.trim();
  if (!text) throw new ProviderError('invalid', 'There is nothing to say: the speech text is empty.', { provider: 'openai' });
  if (text.length > MAX_SPEECH_CHARS) {
    throw new ProviderError(
      'invalid',
      `OpenAI speech takes at most ${MAX_SPEECH_CHARS.toLocaleString('en-US')} characters per clip (this one has ${text.length.toLocaleString('en-US')}). Split the script into shorter lines.`,
      { provider: 'openai' },
    );
  }
  const voice = matchVoice(req.voice, OPENAI_VOICES, 'marin') ?? OPENAI_VOICES[0]!;
  const body: Record<string, unknown> = { model: env.model, input: text, voice: voice.id, response_format: 'mp3' };
  const direction = speechDirection(req.prompt, undefined);
  if (direction && supportsInstructions(env.model)) body.instructions = direction;
  if (req.speed !== undefined && Number.isFinite(req.speed)) body.speed = clamp(req.speed, 0.25, 4);

  env.progress(undefined, `OpenAI is recording ${voice.name}…`);
  const { bytes, mime } = await sendBytes(env.http, `${OPENAI_BASE}/audio/speech`, {
    json: body,
    headers: { ...auth(env.key), Accept: 'audio/mpeg' },
    signal: env.signal,
    retryRejected: true,
  });
  return buildOutput(bytes, {
    provider: 'openai',
    model: env.model,
    mime: mime ?? 'audio/mpeg',
    meta: { voice: voice.id, voiceName: voice.name, instructions: body.instructions },
  });
}

export const openaiClient: ProviderClient = {
  image,
  speech,
  async listVoices() {
    return OPENAI_VOICES;
  },
  async testKey(http, key, signal) {
    try {
      await sendJson(http, `${OPENAI_BASE}/models`, { headers: auth(key), signal, timeoutMs: 20_000 });
      return { ok: true, message: 'OpenAI key works.' };
    } catch (error) {
      // A restricted key can generate without "Models: Read" (api.model.read): it is valid, just scoped.
      if (isProviderError(error) && error.code === 'auth' && SCOPE_TEXT_RE.test(error.message)) {
        return {
          ok: true,
          message: 'OpenAI key is valid but restricted: it can’t list models, so this check can’t confirm the rest. Make sure it allows “Model capabilities” (images and speech).',
        };
      }
      throw error;
    }
  },
};
