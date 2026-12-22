/** Media provider display data. Live ProviderInfo comes from src/providers (PROVIDERS); this adds UI copy and a fallback. */
import type { LucideIcon } from 'lucide-preact';
import { AudioLines, Clapperboard, Image, Mic, Music } from 'lucide-preact';
import { PROVIDERS } from '../../providers';
import type { MediaCapability, ProviderId, ProviderInfo } from '../../types';

export const PROVIDER_ORDER: readonly ProviderId[] = ['openai', 'elevenlabs', 'gemini', 'fal'];
export const CAPABILITIES: readonly MediaCapability[] = ['image', 'video', 'speech', 'sound', 'music'];

export const CAPABILITY_LABEL: Record<MediaCapability, { label: string; icon: LucideIcon; noun: string }> = {
  image: { label: 'Images', icon: Image, noun: 'images' },
  video: { label: 'Video', icon: Clapperboard, noun: 'video clips' },
  speech: { label: 'Voices', icon: Mic, noun: 'voices' },
  sound: { label: 'Sound effects', icon: AudioLines, noun: 'sound effects' },
  music: { label: 'Music', icon: Music, noun: 'music' },
};

export interface ProviderCopy {
  tagline: string;
  /** Short mark for the provider tile (no third-party logos). */
  mark: string;
  tint: string;
  /** Rough key format, for a gentle warning only. */
  keyPattern?: RegExp;
  keyPlaceholder: string;
}

export const PROVIDER_COPY: Record<ProviderId, ProviderCopy> = {
  openai: { tagline: 'Precise images with readable text, plus voices', mark: 'OA', tint: '#19c39c', keyPattern: /^sk-/, keyPlaceholder: 'sk-…' },
  elevenlabs: { tagline: 'Lifelike voices, sound effects and music', mark: '11', tint: '#e9ecef', keyPlaceholder: 'Paste your ElevenLabs key' },
  gemini: { tagline: 'Images, video with sound, voices and music on one key', mark: 'G', tint: '#5b9cff', keyPattern: /^AIza/, keyPlaceholder: 'AIza…' },
  fal: { tagline: 'Hundreds of image, video and audio models', mark: 'fal', tint: '#b388ff', keyPlaceholder: 'key-id:key-secret' },
};

/** Used until (or if) the providers module publishes its catalogue. */
export const FALLBACK_PROVIDERS: readonly ProviderInfo[] = [
  { id: 'openai', name: 'OpenAI', capabilities: ['image', 'speech'], defaultModels: {}, models: {}, keyUrl: 'https://platform.openai.com/api-keys', needsProxy: false },
  { id: 'elevenlabs', name: 'ElevenLabs', capabilities: ['speech', 'sound', 'music'], defaultModels: {}, models: {}, keyUrl: 'https://elevenlabs.io/app/settings/api-keys', needsProxy: false },
  { id: 'gemini', name: 'Google Gemini', capabilities: ['image', 'video', 'speech', 'music'], defaultModels: {}, models: {}, keyUrl: 'https://aistudio.google.com/apikey', needsProxy: false },
  { id: 'fal', name: 'fal', capabilities: ['image', 'video', 'speech', 'sound', 'music'], defaultModels: {}, models: {}, keyUrl: 'https://fal.ai/dashboard/keys', needsProxy: false },
];

/** Live catalogue in our display order (unknown ids last); falls back per provider. */
export function mergeProviderCatalog(live: readonly ProviderInfo[]): ProviderInfo[] {
  const byId = new Map<string, ProviderInfo>(FALLBACK_PROVIDERS.map((p) => [p.id, p]));
  for (const p of live) byId.set(p.id, p);
  const rank = (id: string) => {
    const i = (PROVIDER_ORDER as readonly string[]).indexOf(id);
    return i < 0 ? PROVIDER_ORDER.length : i;
  };
  return [...byId.values()].sort((a, b) => rank(a.id) - rank(b.id));
}

export function providerCatalog(): ProviderInfo[] {
  return mergeProviderCatalog(Array.isArray(PROVIDERS) ? PROVIDERS : []);
}

/** Providers that can serve a capability. */
export function providersFor(cap: MediaCapability, catalog: readonly ProviderInfo[]): ProviderInfo[] {
  return catalog.filter((p) => p.capabilities.includes(cap));
}

const KNOWN_KEY_PREFIXES = ['sk-ant-', 'sk-proj-', 'sk-', 'sk_'];

/** "sk-ant-…9xQ2": enough to recognise a key, never enough to use it. */
export function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return '•'.repeat(Math.max(4, k.length));
  if (k.length < 16) return `${'•'.repeat(6)}${k.slice(-2)}`;
  // Only well-known public prefixes are shown in full; otherwise 4 characters.
  const prefix = KNOWN_KEY_PREFIXES.find((p) => k.startsWith(p)) ?? k.slice(0, 4);
  return `${prefix}…${k.slice(-4)}`;
}

export const ANTHROPIC_KEY_URL = 'https://platform.claude.com/keys/api-keys';
/** Which Claude plans include API credits, and how to claim them. */
export const API_CREDITS_URL = 'https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers';

export function looksLikeAnthropicKey(key: string): boolean {
  return /^sk-ant-[A-Za-z0-9_-]{8,}$/.test(key.trim());
}

/** "a fal.ai key", "an OpenAI key", "an ElevenLabs key". */
export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** Model labels carry a description after " — "; menus show the name only where space is short. */
export function shortModelLabel(label: string): string {
  return label.split(' — ')[0].trim();
}
