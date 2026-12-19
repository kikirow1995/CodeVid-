import type { AspectRatio, MediaCapability } from '../../types';
import { HIGH_RES_SIZES, SEEDREAM_SIZES, nearestAspect } from '../sizes';
import { audioTags } from '../style';
import { ELEVENLABS_VOICES, GEMINI_VOICES, KOKORO_VOICES, type VoiceProfile } from '../voices';
import { clamp } from './types';

/** Normalised request handed to a fal model adapter. Image inputs are data URIs. */
export interface FalInput {
  prompt: string;
  aspect: AspectRatio;
  references: string[];
  /** Start frame (image-to-video). */
  image?: string;
  durationSec?: number;
  withAudio?: boolean;
  text?: string;
  direction?: string;
  voice?: VoiceProfile;
  speed?: number;
  loop?: boolean;
  instrumental?: boolean;
}

export interface FalCall {
  endpoint: string;
  input: Record<string, unknown>;
}

export interface FalModel {
  /** Endpoint id stored in settings (`models["fal:<cap>"]`). */
  id: string;
  label: string;
  cap: MediaCapability;
  /** Conditions on reference images (through an /edit endpoint). */
  references?: boolean;
  /** Animates a start image (through an image-to-video endpoint). */
  imageToVideo?: boolean;
  /** Produces real alpha. */
  transparent?: boolean;
  voices?: VoiceProfile[];
  defaultVoice?: string;
  build(input: FalInput): FalCall;
}

/** Drops undefined fields so each endpoint's own defaults apply. */
function compact(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

const seconds = (value: number | undefined, min: number, max: number) =>
  value === undefined || !Number.isFinite(value) ? undefined : Math.round(clamp(value, min, max));

// Input/output schemas checked against @fal-ai/client 1.11.0 src/types/endpoints.d.ts.

const NANO_ASPECTS = ['21:9', '16:9', '4:3', '5:4', '1:1', '4:5', '3:4', '9:16'] as const;
const IDEOGRAM_ASPECTS = ['3:1', '2:1', '16:9', '16:10', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '10:16', '9:16', '1:2', '1:3'] as const;
const WIDE_SET = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const;

function flux(id: string, label: string): FalModel {
  return {
    id,
    label,
    cap: 'image',
    references: true,
    build(i) {
      const size = HIGH_RES_SIZES[i.aspect];
      const input = { prompt: i.prompt, image_size: { width: size.width, height: size.height }, output_format: 'jpeg', sync_mode: true };
      return i.references.length ? { endpoint: `${id}/edit`, input: { ...input, image_urls: i.references } } : { endpoint: id, input };
    },
  };
}

const IMAGE_MODELS: FalModel[] = [
  {
    id: 'google/nano-banana-2.1',
    label: 'Nano Banana 2.1 (Google) — any style, great edits',
    cap: 'image',
    references: true,
    build(i) {
      const input = {
        prompt: i.prompt,
        aspect_ratio: nearestAspect(i.aspect, NANO_ASPECTS),
        resolution: '2K',
        output_format: 'webp',
        num_images: 1,
        limit_generations: true,
        sync_mode: true,
      };
      return i.references.length
        ? { endpoint: 'google/nano-banana-2.1/edit', input: { ...input, image_urls: i.references } }
        : { endpoint: 'google/nano-banana-2.1', input };
    },
  },
  flux('fal-ai/flux-2-max', 'FLUX.2 [max] — top photorealism'),
  flux('fal-ai/flux-2-pro', 'FLUX.2 [pro] — photoreal, cheaper'),
  {
    id: 'bytedance/seedream/v5/lite/text-to-image',
    label: 'Seedream 5 Lite (ByteDance) — 2.5K+ detail, low cost',
    cap: 'image',
    references: true,
    build(i) {
      const size = SEEDREAM_SIZES[i.aspect];
      const input = { prompt: i.prompt, image_size: { width: size.width, height: size.height }, num_images: 1, output_format: 'jpeg', sync_mode: true };
      return i.references.length
        ? { endpoint: 'bytedance/seedream/v5/lite/edit', input: { ...input, image_urls: i.references } }
        : { endpoint: 'bytedance/seedream/v5/lite/text-to-image', input };
    },
  },
  {
    id: 'fal-ai/ideogram/v3/generate-transparent',
    label: 'Ideogram 3 Transparent — cut-outs, logos, stickers',
    cap: 'image',
    transparent: true,
    build(i) {
      return {
        endpoint: 'fal-ai/ideogram/v3/generate-transparent',
        input: { prompt: i.prompt, aspect_ratio: nearestAspect(i.aspect, IDEOGRAM_ASPECTS), rendering_speed: 'QUALITY', num_images: 1, sync_mode: true },
      };
    },
  },
];

const VIDEO_MODELS: FalModel[] = [
  {
    id: 'kling/v4/text-to-video',
    label: 'Kling 4 — cinematic realism, 3–30 s, 1080p',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      const duration = seconds(i.durationSec, 3, 30);
      if (i.image) return { endpoint: 'kling/v4/image-to-video', input: compact({ prompt: i.prompt, start_image_url: i.image, duration, resolution: '1080p' }) };
      return {
        endpoint: 'kling/v4/text-to-video',
        input: compact({ prompt: i.prompt, aspect_ratio: nearestAspect(i.aspect, ['16:9', '9:16', '1:1', '21:9'] as const), duration, resolution: '1080p' }),
      };
    },
  },
  {
    id: 'bytedance/seedance-2.5/us/text-to-video',
    label: 'Seedance 2.5 (ByteDance) — native sound and lip-sync, 4–30 s',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      const duration = seconds(i.durationSec, 4, 30);
      const common = { prompt: i.prompt, duration: duration === undefined ? 'auto' : String(duration), resolution: '1080p', generate_audio: i.withAudio ?? true, codec: 'H264' };
      if (i.image) return { endpoint: 'bytedance/seedance-2.5/us/image-to-video', input: { ...common, image_url: i.image } };
      return { endpoint: 'bytedance/seedance-2.5/us/text-to-video', input: { ...common, aspect_ratio: nearestAspect(i.aspect, WIDE_SET) } };
    },
  },
  {
    id: 'google/gemini-omni-flash/v1.1/text-to-video',
    label: 'Gemini Omni Flash 1.1 — native audio, up to 10 s',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      const common = compact({
        prompt: i.prompt,
        aspect_ratio: nearestAspect(i.aspect, ['16:9', '9:16'] as const),
        duration: seconds(i.durationSec, 3, 10),
        resolution: '1080p',
      });
      if (i.image) return { endpoint: 'google/gemini-omni-flash/v1.1/image-to-video', input: { ...common, image_url: i.image } };
      return { endpoint: 'google/gemini-omni-flash/v1.1/text-to-video', input: common };
    },
  },
  {
    id: 'minimax/h3-max/text-to-video',
    label: 'Hailuo H3 Max (MiniMax) — lifelike motion and physics',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      const common = compact({ prompt: i.prompt, prompt_expansion_mode: 'balanced', duration: seconds(i.durationSec, 2, 10), resolution: '1080P' });
      if (i.image) return { endpoint: 'minimax/h3-max/image-to-video', input: { ...common, image_url: i.image } };
      return { endpoint: 'minimax/h3-max/text-to-video', input: { ...common, aspect_ratio: nearestAspect(i.aspect, WIDE_SET) } };
    },
  },
  {
    id: 'alibaba/wan-3.0/text-to-video',
    label: 'Wan 3.0 (Alibaba) — 1080p with generated audio',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      const common = compact({ prompt: i.prompt, audio: i.withAudio ?? true, duration: seconds(i.durationSec, 2, 15), resolution: '1080p' });
      if (i.image) return { endpoint: 'alibaba/wan-3.0/image-to-video', input: { ...common, start_image_url: i.image } };
      return {
        endpoint: 'alibaba/wan-3.0/text-to-video',
        input: { ...common, aspect_ratio: nearestAspect(i.aspect, ['16:9', '4:3', '1:1', '3:4', '9:16'] as const) },
      };
    },
  },
  {
    id: 'lightricks/ltx-2.5/text-to-video/fast',
    label: 'LTX 2.5 Fast (Lightricks) — quick drafts with audio',
    cap: 'video',
    imageToVideo: true,
    build(i) {
      // LTX takes even durations from 6 to 20 s.
      const duration = i.durationSec === undefined || !Number.isFinite(i.durationSec) ? undefined : clamp(Math.round(i.durationSec / 2) * 2, 6, 20);
      const common = compact({ prompt: i.prompt, duration, generate_audio: i.withAudio ?? true, resolution: '1080p', fps: 25 });
      if (i.image) return { endpoint: 'lightricks/ltx-2.5/image-to-video/fast', input: { ...common, image_url: i.image, aspect_ratio: 'auto' } };
      return { endpoint: 'lightricks/ltx-2.5/text-to-video/fast', input: { ...common, aspect_ratio: nearestAspect(i.aspect, ['16:9', '9:16'] as const) } };
    },
  },
];

const SPEECH_MODELS: FalModel[] = [
  {
    id: 'elevenlabs/tts/eleven-v4',
    label: 'ElevenLabs v4 — most expressive voices',
    cap: 'speech',
    voices: ELEVENLABS_VOICES,
    defaultVoice: 'JBFqnCBsd6RMkjVDRZzb',
    build(i) {
      const text = i.text ?? '';
      const tagged = i.direction && !/^\s*\[/.test(text) ? `${audioTags(i.direction)}${text}` : text;
      return { endpoint: 'elevenlabs/tts/eleven-v4', input: { text: tagged, voice: i.voice?.name ?? 'George' } };
    },
  },
  {
    id: 'google/gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS — 30 voices with style direction',
    cap: 'speech',
    voices: GEMINI_VOICES,
    defaultVoice: 'Kore',
    build(i) {
      return {
        endpoint: 'google/gemini-3.8-flash-tts',
        input: compact({ prompt: i.text ?? '', style_instructions: i.direction || undefined, voice: i.voice?.id ?? 'Kore' }),
      };
    },
  },
  {
    id: 'fal-ai/kokoro/american-english',
    label: 'Kokoro — natural American English, very cheap',
    cap: 'speech',
    voices: KOKORO_VOICES,
    defaultVoice: 'af_heart',
    build(i) {
      const speed = i.speed === undefined || !Number.isFinite(i.speed) ? undefined : clamp(i.speed, 0.5, 2);
      return { endpoint: 'fal-ai/kokoro/american-english', input: compact({ prompt: i.text ?? '', voice: i.voice?.id ?? 'af_heart', speed }) };
    },
  },
];

const SOUND_MODELS: FalModel[] = [
  {
    id: 'elevenlabs/sound-effects/v3',
    label: 'ElevenLabs Sound Effects v3 — up to 30 s, loopable',
    cap: 'sound',
    build(i) {
      const duration = i.durationSec === undefined || !Number.isFinite(i.durationSec) ? undefined : clamp(i.durationSec, 0.5, 30);
      return {
        endpoint: 'elevenlabs/sound-effects/v3',
        input: compact({ text: i.prompt, duration_seconds: duration, loop: i.loop || undefined, prompt_influence: 0.3, output_format: 'mp3_44100_128' }),
      };
    },
  },
  {
    id: 'mirelo-ai/sfx2.0/text-to-audio',
    label: 'Mirelo SFX 2.0 — rich Foley and ambience',
    cap: 'sound',
    build(i) {
      return {
        endpoint: 'mirelo-ai/sfx2.0/text-to-audio',
        input: { prompt: i.prompt, duration: seconds(i.durationSec, 1, 30) ?? 10, num_samples: 1, upload_audio_format: 'mp3' },
      };
    },
  },
  {
    id: 'fal-ai/mmaudio-v2/text-to-audio',
    label: 'MMAudio v2 — open model, cheap',
    cap: 'sound',
    build(i) {
      return { endpoint: 'fal-ai/mmaudio-v2/text-to-audio', input: compact({ prompt: i.prompt, duration: seconds(i.durationSec, 1, 30) }) };
    },
  },
];

const MUSIC_MODELS: FalModel[] = [
  {
    id: 'elevenlabs/music/v2.5',
    label: 'Eleven Music v2.5 — songs or instrumentals, up to 10 min',
    cap: 'music',
    build(i) {
      const ms = i.durationSec === undefined || !Number.isFinite(i.durationSec) ? undefined : Math.round(clamp(i.durationSec, 3, 600) * 1000);
      return { endpoint: 'elevenlabs/music/v2.5', input: compact({ prompt: i.prompt, music_length_ms: ms, force_instrumental: i.instrumental || undefined }) };
    },
  },
  {
    id: 'google/lyria-3.5',
    label: 'Lyria 3.5 (Google) — vocals, lyrics, many languages',
    cap: 'music',
    build(i) {
      const parts = [i.prompt.trim()];
      if (i.durationSec) parts.push(`Length: about ${Math.round(clamp(i.durationSec, 5, 600))} seconds.`);
      if (i.instrumental) parts.push('Instrumental only, no vocals.');
      return { endpoint: 'google/lyria-3.5', input: { prompt: parts.join('\n\n') } };
    },
  },
  {
    id: 'fal-ai/ace-step/prompt-to-audio',
    label: 'ACE-Step — open model, cheap, up to 4 min',
    cap: 'music',
    build(i) {
      return {
        endpoint: 'fal-ai/ace-step/prompt-to-audio',
        input: compact({ prompt: i.prompt, duration: seconds(i.durationSec, 5, 240), instrumental: i.instrumental || undefined }),
      };
    },
  },
];

export const FAL_MODELS: readonly FalModel[] = [...IMAGE_MODELS, ...VIDEO_MODELS, ...SPEECH_MODELS, ...SOUND_MODELS, ...MUSIC_MODELS];

export const FAL_DEFAULTS: Record<MediaCapability, string> = {
  image: 'google/nano-banana-2.1',
  video: 'kling/v4/text-to-video',
  speech: 'elevenlabs/tts/eleven-v4',
  sound: 'elevenlabs/sound-effects/v3',
  music: 'elevenlabs/music/v2.5',
};

export const FAL_TRANSPARENT_MODEL = 'fal-ai/ideogram/v3/generate-transparent';

/**
 * Any other fal endpoint id typed into Settings gets a best-guess input with the common field
 * names; the curated models above use their exact schemas.
 */
export function genericFalModel(id: string, cap: MediaCapability): FalModel {
  return {
    id,
    label: id,
    cap,
    references: cap === 'image',
    imageToVideo: cap === 'video',
    build(i) {
      switch (cap) {
        case 'image':
          return { endpoint: id, input: compact({ prompt: i.prompt, aspect_ratio: i.aspect, num_images: 1, image_urls: i.references.length ? i.references : undefined }) };
        case 'video':
          return { endpoint: id, input: compact({ prompt: i.prompt, aspect_ratio: i.aspect, duration: seconds(i.durationSec, 1, 60), image_url: i.image }) };
        case 'speech':
          return { endpoint: id, input: compact({ text: i.text, prompt: i.text, voice: i.voice?.id }) };
        default:
          return { endpoint: id, input: compact({ prompt: i.prompt, duration: seconds(i.durationSec, 1, 600) }) };
      }
    },
  };
}

export function falModel(id: string | undefined, cap: MediaCapability): FalModel {
  const wanted = id?.trim() || FAL_DEFAULTS[cap];
  return FAL_MODELS.find((m) => m.id === wanted && m.cap === cap) ?? genericFalModel(wanted, cap);
}
