/** Assets tab helpers: usage snippets, generated names, capability metadata. */
import type { AssetMeta, MediaCapability } from '../../../types';
import { formatBytes, formatDuration } from '../../kit/format';

export const UPLOAD_ACCEPT = 'image/*,audio/*,video/*';

/** Code that uses the asset in a project (copied from the asset menu). */
export function usageSnippet(asset: Pick<AssetMeta, 'name' | 'kind'>): string {
  const name = JSON.stringify(asset.name).slice(1, -1).replace(/'/g, "\\'");
  switch (asset.kind) {
    case 'image':
      return `CV.draw.image('${name}', 0, 0, CV.current.width, CV.current.height, { fit: 'cover' });`;
    case 'audio':
      return `CV.audio.play('${name}');`;
    case 'video':
      return `CV.load.video('${name}', { loop: true, muted: true }).then((video) => video.play());`;
    default:
      return `CV.asset('${name}')`;
  }
}

export const CAPABILITY_LABELS: Record<MediaCapability, string> = {
  image: 'Image',
  video: 'Video',
  speech: 'Voice',
  sound: 'Sound effect',
  music: 'Music',
};

export const CAPABILITY_EXT: Record<MediaCapability, string> = {
  image: 'png',
  video: 'mp4',
  speech: 'mp3',
  sound: 'mp3',
  music: 'mp3',
};

/** Seconds: [min, max, default] per capability (undefined = no duration control). */
export const CAPABILITY_DURATION: Partial<Record<MediaCapability, [number, number, number]>> = {
  video: [4, 8, 6],
  sound: [1, 22, 4],
  music: [10, 120, 30],
};

/** "neon-city-skyline.png" from a prompt; unique against existing names. */
export function suggestAssetName(prompt: string, cap: MediaCapability, existing: readonly string[] = []): string {
  const words = prompt
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w))
    .slice(0, 4);
  const base = words.join('-').replace(/-+/g, '-').slice(0, 40).replace(/-$/, '') || CAPABILITY_LABELS[cap].toLowerCase().replace(/\s+/g, '-');
  return uniqueName(`${base}.${CAPABILITY_EXT[cap]}`, existing);
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'with', 'and', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'very', 'some', 'that', 'this', 'is', 'are']);

/** "hero.png" → "hero-2.png" while taken. */
export function uniqueName(name: string, existing: readonly string[]): string {
  if (!existing.includes(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem}-${i}${ext}`;
    if (!existing.includes(candidate)) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

/** Validate a (re)name: no slashes at the ends, no "..", unique. */
export function validateAssetName(raw: string, existing: readonly string[], current?: string): string | null {
  const name = raw.trim();
  if (!name) return 'Enter a name, e.g. hero.png';
  if (name.startsWith('/') || name.endsWith('/') || name.split('/').includes('..')) return 'Use a simple name like hero.png';
  if (!/^[\w.\- /]+$/.test(name)) return 'Use letters, numbers, dashes, dots and underscores';
  if (name !== current && existing.includes(name)) return 'Another asset already has that name';
  return null;
}

/** "Image · 1.2 MB", "Audio · 0:12 · 240 KB". */
export function assetMetaLine(a: Pick<AssetMeta, 'kind' | 'size' | 'duration' | 'width' | 'height' | 'status'>): string {
  const kind = a.kind === 'other' ? 'File' : a.kind[0].toUpperCase() + a.kind.slice(1);
  const parts = [kind];
  if (a.duration) parts.push(formatDuration(a.duration));
  if (a.width && a.height && a.kind !== 'audio') parts.push(`${a.width}×${a.height}`);
  if (a.status === 'ready' && a.size > 0) parts.push(formatBytes(a.size));
  return parts.join(' · ');
}

/** "openai:gpt-image-1" → "OpenAI"; unknown → the raw prefix. */
export function providerLabel(provider: string | undefined, names: Partial<Record<string, string>> = {}): string | undefined {
  if (!provider) return undefined;
  const id = provider.split(':')[0];
  return names[id] ?? DEFAULT_PROVIDER_NAMES[id] ?? id;
}

const DEFAULT_PROVIDER_NAMES: Record<string, string> = { openai: 'OpenAI', elevenlabs: 'ElevenLabs', gemini: 'Gemini', fal: 'fal' };

/** Paths of project files whose text mentions the asset by name (quoted), e.g. CV.asset('hero.png'). */
export function assetUsages(files: Readonly<Record<string, { content: string }>>, name: string): string[] {
  if (!name) return [];
  const quoted = [`'${name}'`, `"${name}"`, `\`${name}\``];
  return Object.keys(files)
    .filter((path) => {
      const text = files[path]?.content ?? '';
      return quoted.some((q) => text.includes(q));
    })
    .sort();
}

/** Best guess at the capability that produced an asset (to retry a failed generation). */
export function guessCapability(asset: Pick<AssetMeta, 'kind' | 'name' | 'prompt' | 'provider'>): MediaCapability {
  if (asset.kind === 'image') return 'image';
  if (asset.kind === 'video') return 'video';
  const hint = `${asset.name} ${asset.prompt ?? ''} ${asset.provider ?? ''}`.toLowerCase();
  if (/\b(music|song|track|beat|loop|melody|soundtrack|bgm|lyria)\b/.test(hint)) return 'music';
  if (/\b(voice|narrat\w*|speech|says?|spoken|dialog\w*|line|tts|vo)\b/.test(hint)) return 'speech';
  return 'sound';
}

/** "Uploaded", "Generated with OpenAI · gpt-image-1", "Recorded", "Exported". */
export function sourceLabel(asset: Pick<AssetMeta, 'source' | 'provider'>, names: Partial<Record<string, string>> = {}): string {
  switch (asset.source) {
    case 'upload':
      return 'Uploaded';
    case 'recording':
      return 'Recorded';
    case 'export':
      return 'Exported';
    default: {
      const who = providerLabel(asset.provider, names);
      const model = asset.provider?.includes(':') ? asset.provider.slice(asset.provider.indexOf(':') + 1) : '';
      return who ? `Generated with ${who}${model ? ` · ${model}` : ''}` : 'Generated';
    }
  }
}

/** Assets newest first, but keep in-flight generations at the top. */
export function sortAssets<T extends Pick<AssetMeta, 'status' | 'createdAt'>>(assets: readonly T[]): T[] {
  const rank = (a: T) => (a.status === 'pending' ? 0 : a.status === 'failed' ? 1 : 2);
  return [...assets].sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt);
}
