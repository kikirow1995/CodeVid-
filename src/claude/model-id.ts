/**
 * Model id parsing. Ids look like `claude-<family>-<major>[-<minor>][-<yyyymmdd>]`
 * (older ones `claude-<major>[-<minor>]-<family>`). Unknown future ids such as
 * `claude-opus-6` or `claude-sonnet-6-1` parse too, so new releases sort correctly.
 */
import type { ModelFamily, ModelTier } from '../types';

export interface ParsedModelId {
  family: ModelFamily;
  /** NaN when the id carries no version. */
  major: number;
  minor: number;
  /** major.minor as a number (5.5); NaN when unknown. */
  version: number;
}

const FAMILIES: readonly ModelFamily[] = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'];

// A minor version is one or two digits followed by a non-digit (so `-20250514` dates never count).
const CURRENT_SCHEME = /(?:^|[^a-z0-9])claude-([a-z]+)-(\d{1,3})(?:-(\d{1,2})(?!\d))?(?!\d)/;
const LEGACY_SCHEME = /(?:^|[^a-z0-9])claude-(\d{1,3})(?:-(\d{1,2})(?!\d))?-([a-z]+)/;

export function asFamily(word: string | null | undefined): ModelFamily {
  const w = (word ?? '').toLowerCase();
  return (FAMILIES as readonly string[]).includes(w) ? (w as ModelFamily) : 'other';
}

export function parseModelId(id: string): ParsedModelId {
  const s = id.trim().toLowerCase();
  const current = CURRENT_SCHEME.exec(s);
  if (current) return parsed(asFamily(current[1]), Number(current[2]), current[3] ? Number(current[3]) : 0);
  const legacy = LEGACY_SCHEME.exec(s);
  if (legacy) return parsed(asFamily(legacy[3]), Number(legacy[1]), legacy[2] ? Number(legacy[2]) : 0);
  const family = FAMILIES.find((f) => s.includes(f)) ?? 'other';
  return { family, major: NaN, minor: 0, version: NaN };
}

function parsed(family: ModelFamily, major: number, minor: number): ParsedModelId {
  const version = Math.round((major + (minor < 10 ? minor / 10 : minor / 100)) * 100) / 100;
  return { family, major, minor, version };
}

/** Compares versions newest first (negative when `a` is newer). NaN versions sort last. */
export function compareVersionsDesc(a: ParsedModelId, b: ParsedModelId): number {
  const aKnown = Number.isFinite(a.major);
  const bKnown = Number.isFinite(b.major);
  if (aKnown !== bKnown) return aKnown ? -1 : 1;
  if (!aKnown) return 0;
  return b.major - a.major || b.minor - a.minor;
}

export function tierForFamily(family: ModelFamily): ModelTier {
  switch (family) {
    case 'haiku':
      return 'fast';
    case 'opus':
      return 'max';
    case 'fable':
    case 'mythos':
      return 'premium';
    default:
      return 'balanced';
  }
}

/** `claude-haiku-4-5-20251001` → `claude-haiku-4-5`; also drops `@…` platform suffixes. */
export function baseModelId(id: string): string {
  return id.trim().replace(/@.*$/, '').replace(/-\d{8}$/, '');
}

/**
 * Claude-account mode has no live model list, so for a model the app chose itself it asks for a
 * tier and Claude answers with its newest model there. Ids `claude-app:<tier>` stand for that.
 */
const APP_TIERS = { quick: 'Newest quick model', default: 'Newest standard model', complex: 'Newest strong model' } as const;
export type AppTier = keyof typeof APP_TIERS;

export function appTierId(tier: string): string {
  return `claude-app:${tier}`;
}

export function appTierOf(id: string): AppTier | undefined {
  const tier = /^claude-app:(\w+)$/.exec(id)?.[1];
  return tier && tier in APP_TIERS ? (tier as AppTier) : undefined;
}

/** Readable name for ids the Models API didn't describe: `claude-opus-6` → "Claude Opus 6". */
export function displayNameFor(id: string): string {
  const tier = appTierOf(id);
  if (tier) return APP_TIERS[tier];
  const p = parseModelId(id);
  if (p.family === 'other' || !Number.isFinite(p.major)) return id;
  const family = p.family.charAt(0).toUpperCase() + p.family.slice(1);
  const version = p.minor ? `${p.major}.${p.minor}` : `${p.major}`;
  return `Claude ${family} ${version}`;
}
