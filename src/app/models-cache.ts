/** Model list caching (kv, 6 h) and the "pinned model went away" check. */
import { latestModel } from '../claude';
import type { ModelFamily, ModelInfo } from '../types';

export const MODELS_KV_KEY = 'models';
export const MODELS_TTL_MS = 6 * 60 * 60 * 1000;

export interface CachedModels {
  fetchedAt: number;
  source: 'api' | 'known';
  models: ModelInfo[];
}

export function isCachedModels(v: unknown): v is CachedModels {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as CachedModels).fetchedAt === 'number' &&
    Array.isArray((v as CachedModels).models) &&
    ((v as CachedModels).source === 'api' || (v as CachedModels).source === 'known')
  );
}

export const isFresh = (cache: CachedModels | undefined, now: number): boolean =>
  !!cache && cache.source === 'api' && cache.models.length > 0 && now - cache.fetchedAt >= 0 && now - cache.fetchedAt < MODELS_TTL_MS;

const FAMILY_LABEL: Record<ModelFamily, string> = {
  fable: 'Fable',
  mythos: 'Mythos',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  other: 'Claude',
};

export function familyFromId(id: string): ModelFamily {
  const m = /(fable|mythos|opus|sonnet|haiku)/i.exec(id);
  return m ? (m[1].toLowerCase() as ModelFamily) : 'other';
}

/** Newest usable model of a family (src/claude decides; local fallback while it is a stub). */
export function newestOfFamily(all: ModelInfo[], family: ModelFamily): ModelInfo | undefined {
  const list = all.filter((m) => !m.newestOfTier);
  try {
    const picked = latestModel(list, family);
    if (picked) return picked;
  } catch {
    // fall through to the local rule
  }
  return list
    .filter((m) => m.family === family && m.lifecycle !== 'retired')
    .sort((a, b) => (b.version || 0) - (a.version || 0) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
}

/**
 * When the pinned model disappeared from the live list or was retired, describe what runs will
 * use instead (the pin is kept so it comes back if the model returns). Null when all is well.
 */
export function pinnedModelNotice(pinned: string, next: ModelInfo[], previous: ModelInfo[]): string | null {
  if (!pinned || pinned === 'auto') return null;
  const entry = next.find((m) => m.id === pinned);
  if (entry && entry.lifecycle !== 'retired') return null;
  const known = entry ?? previous.find((m) => m.id === pinned);
  const family = known?.family ?? familyFromId(pinned);
  const name = known?.displayName ?? pinned;
  const fallback = newestOfFamily(next, family);
  const why = entry ? 'has been retired' : 'is no longer available';
  if (!fallback) return `${name} ${why}. Pick another model in Settings → Models.`;
  return `${name} ${why}. Runs will use ${fallback.displayName}, the newest ${FAMILY_LABEL[family]} model, until you pick another in Settings → Models.`;
}
