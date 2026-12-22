import type { MediaCapability, ProviderId, ProviderInfo } from '../types';
import { FAL_DEFAULTS, FAL_MODELS } from './clients/fal-models';

const falModels = (cap: MediaCapability) => FAL_MODELS.filter((m) => m.cap === cap).map((m) => ({ id: m.id, label: m.label }));

/**
 * Provider metadata for Settings. Model ids were checked against the official SDKs listed in
 * src/providers/README.md (openai 7.79.0, @google/genai 3.12.0, @elevenlabs/elevenlabs-js 2.85.0,
 * @fal-ai/client 1.11.0). Prices are rough guides; each provider's pricing page is authoritative.
 */
export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    capabilities: ['image', 'speech'],
    defaultModels: { image: 'gpt-image-2.6-sunburst', speech: 'gpt-4o-mini-tts' },
    models: {
      image: [
        { id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst — finest detail' },
        { id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare — fast drafts' },
        { id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 Sunburst' },
        { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare' },
      ],
      speech: [
        { id: 'gpt-4o-mini-tts', label: 'GPT-4o mini TTS — follows delivery directions (retires 6 Jan 2027)' },
        { id: 'gpt-4o-mini-tts-2025-12-15', label: 'GPT-4o mini TTS, Dec 2025 snapshot (retires 6 Jan 2027)' },
        { id: 'tts-1-hd', label: 'TTS-1 HD (retires 6 Jan 2027)' },
      ],
    },
    keyUrl: 'https://platform.openai.com/api-keys',
    needsProxy: false,
    notes:
      'Best for precise, prompt-faithful images in any style — readable text, edits from up to 16 reference images, true transparent PNGs. ' +
      'About $0.05–0.25 per ~2K image at high quality (image output $30 per 1M tokens). ' +
      'Speech: 13 voices that follow delivery directions, but OpenAI retires its text-to-speech endpoint models on 6 Jan 2027. ' +
      'No video: OpenAI shut the Sora video API down on 24 Sep 2026.',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    capabilities: ['speech', 'sound', 'music'],
    defaultModels: { speech: 'eleven_v4', sound: 'eleven_text_to_sound_v3', music: 'music_v2_5' },
    models: {
      speech: [
        { id: 'eleven_v4', label: 'Eleven v4 — most expressive, audio tags, 90+ languages' },
        { id: 'eleven_v4_turbo', label: 'Eleven v4 Turbo — faster, audio tags' },
        { id: 'eleven_v3', label: 'Eleven v3 — expressive' },
        { id: 'eleven_multilingual_v2', label: 'Multilingual v2 — steady long-form narration' },
        { id: 'eleven_flash_v2_5', label: 'Flash v2.5 — cheapest, lowest latency' },
      ],
      sound: [
        { id: 'eleven_text_to_sound_v3', label: 'Sound Effects v3 — up to 30 s, loopable' },
        { id: 'eleven_text_to_sound_v2', label: 'Sound Effects v2' },
      ],
      music: [
        { id: 'music_v2_5', label: 'Eleven Music v2.5 — songs or instrumentals, up to 10 min' },
        { id: 'music_v2', label: 'Eleven Music v2' },
      ],
    },
    keyUrl: 'https://elevenlabs.io/app/settings/api-keys',
    needsProxy: false,
    notes:
      'Best for the most natural, emotional voices — including your own cloned and Voice Library voices, matched from descriptions like "deep male narrator" — ' +
      'plus sound effects and full songs or instrumentals. Billed in plan credits (about 1 credit per character for v4 speech, half on Flash); music needs a paid plan. ' +
      'ElevenLabs does not document browser (CORS) access: if calls fail with a CORS error, set up the relay.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    capabilities: ['image', 'video', 'speech', 'music'],
    defaultModels: { image: 'gemini-nano-banana-3', video: 'gemini-omni-1.2-flash', speech: 'gemini-3.8-flash-tts', music: 'lyria-4' },
    models: {
      image: [
        { id: 'gemini-nano-banana-3', label: 'Nano Banana 3 — up to 8K, transparent backgrounds' },
        { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
        { id: 'gemini-3-pro-image', label: 'Gemini 3 Pro Image' },
        { id: 'gemini-3.1-flash-image', label: 'Gemini 3.1 Flash Image — fast' },
      ],
      video: [
        { id: 'gemini-omni-1.2-flash', label: 'Gemini Omni 1.2 Flash — up to 15 s, native sound' },
        { id: 'gemini-omni-1.1-flash', label: 'Gemini Omni 1.1 Flash — up to 10 s' },
      ],
      speech: [
        { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS — studio quality, style direction' },
        { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash-Lite TTS — faster, cheaper' },
      ],
      music: [
        { id: 'lyria-4', label: 'Lyria 4 — full songs with vocals' },
        { id: 'lyria-3.5', label: 'Lyria 3.5' },
        { id: 'lyria-3-clip-preview', label: 'Lyria 3 Clip — 30-second clips' },
      ],
    },
    keyUrl: 'https://aistudio.google.com/apikey',
    needsProxy: false,
    notes:
      'One key for images, video, voices and music. Nano Banana 3 images (about $0.03 at 1K, $0.05 at 2K), Gemini Omni video with native sound ' +
      '(text- or image-to-video, rendered in the background, usually 1–5 min), expressive TTS with 30 voices and style direction, and Lyria music. ' +
      'Most media models need billing enabled on the key’s Google Cloud project.',
  },
  {
    id: 'fal',
    name: 'fal.ai',
    capabilities: ['image', 'video', 'speech', 'sound', 'music'],
    defaultModels: { ...FAL_DEFAULTS },
    models: {
      image: falModels('image'),
      video: falModels('video'),
      speech: falModels('speech'),
      sound: falModels('sound'),
      music: falModels('music'),
    },
    keyUrl: 'https://fal.ai/dashboard/keys',
    needsProxy: false,
    notes:
      'The widest choice on one balance: Kling 4, Seedance 2.5, Hailuo H3, Wan 3.0, LTX 2.5 and Gemini Omni video (text- and image-to-video), ' +
      'FLUX.2, Nano Banana, Seedream and transparent Ideogram images, ElevenLabs/Gemini/Kokoro voices, sound effects and music. ' +
      'Pay per use; video is the expensive part (roughly $0.05–0.50 per second depending on model and resolution).',
  },
];

/**
 * "Auto" order per capability: the strongest generally available option first. OpenAI speech is
 * last because its models retire on 6 Jan 2027 (from then on supports() drops it entirely).
 */
export const AUTO_ORDER: Record<MediaCapability, ProviderId[]> = {
  image: ['gemini', 'openai', 'fal'],
  video: ['gemini', 'fal'],
  speech: ['elevenlabs', 'gemini', 'fal', 'openai'],
  sound: ['elevenlabs', 'fal'],
  music: ['elevenlabs', 'gemini', 'fal'],
};

export function providerInfo(id: ProviderId): ProviderInfo {
  const info = PROVIDERS.find((p) => p.id === id);
  if (!info) throw new Error(`Unknown provider ${id}`);
  return info;
}

/**
 * Capabilities that end on a known date (UTC). OpenAI shuts every Speech API model (tts-1, tts-1-hd,
 * gpt-4o-mini-tts and its snapshots) down on 6 Jan 2027, and its replacement is the Realtime API
 * (openai@7.79.0 resources/audio/speech.d.ts), which this app doesn't use.
 */
const ENDS: Partial<Record<`${ProviderId}:${MediaCapability}`, number>> = {
  'openai:speech': Date.UTC(2027, 0, 6),
};

/** Whether a provider can serve a capability now (PROVIDERS lists what it offers, minus what has ended). */
export function supports(id: ProviderId, cap: MediaCapability, now: number = Date.now()): boolean {
  const end = ENDS[`${id}:${cap}`];
  return providerInfo(id).capabilities.includes(cap) && (end === undefined || now < end);
}

/** Overall deadline per capability (video ≤ 15 min). */
export const TIMEOUTS: Record<MediaCapability, number> = {
  image: 5 * 60_000,
  video: 15 * 60_000,
  speech: 3 * 60_000,
  sound: 3 * 60_000,
  music: 10 * 60_000,
};
