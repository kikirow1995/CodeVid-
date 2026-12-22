/**
 * Model choice helpers on top of src/claude: tier picking with local fallbacks (the catalogue
 * may be empty or partial), id validation against the live list, effort clamping to what both
 * the model and the connection accept.
 */
import { DEFAULT_MODEL_ID, KNOWN_MODELS, clampEffort, displayNameFor, latestModel, pickModelForTier } from '../claude';
import type { EffortLevel, ModelFamily, ModelInfo, ModelTier } from '../types';
import { EFFORT_LEVELS } from '../types';

/** The live list when available, else the built-in catalogue. */
export function catalogue(models: ModelInfo[]): ModelInfo[] {
  const usable = models.filter((m) => m.lifecycle !== 'retired');
  if (usable.length) return usable;
  return KNOWN_MODELS.filter((m) => m.lifecycle !== 'retired');
}

export function findModel(models: ModelInfo[], id: string | undefined): ModelInfo | undefined {
  if (!id) return undefined;
  return catalogue(models).find((m) => m.id === id) ?? KNOWN_MODELS.find((m) => m.id === id);
}

/** Is `id` usable? Unknown ids are accepted only when there is no list to check against. */
export function isUsableModel(models: ModelInfo[], id: string): boolean {
  const list = catalogue(models);
  if (!list.length) return true;
  return list.some((m) => m.id === id);
}

const TIER_FALLBACK: Record<ModelTier, ModelTier[]> = {
  premium: ['premium', 'max', 'balanced', 'fast'],
  max: ['max', 'balanced', 'premium', 'fast'],
  balanced: ['balanced', 'max', 'fast', 'premium'],
  fast: ['fast', 'balanced', 'max', 'premium'],
};

function newestFirst(a: ModelInfo, b: ModelInfo): number {
  const life = (m: ModelInfo) => (m.lifecycle === 'active' ? 0 : 1);
  if (life(a) !== life(b)) return life(a) - life(b);
  const va = Number.isFinite(a.version) ? a.version : -1;
  const vb = Number.isFinite(b.version) ? b.version : -1;
  if (va !== vb) return vb - va;
  return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
}

/** Newest model of a tier (premium only when allowed), falling back to neighbouring tiers. */
export function modelForTier(models: ModelInfo[], tier: ModelTier, allowPremium: boolean): string {
  const list = catalogue(models);
  for (const t of TIER_FALLBACK[tier]) {
    if (t === 'premium' && !allowPremium) continue;
    const viaClaude = safePick(list, t, allowPremium);
    if (viaClaude && viaClaude.tier === t) return viaClaude.id;
    const local = list.filter((m) => m.tier === t).sort(newestFirst)[0];
    if (local) return local.id;
  }
  return list.find((m) => m.id === DEFAULT_MODEL_ID)?.id ?? list.filter((m) => allowPremium || m.tier !== 'premium').sort(newestFirst)[0]?.id ?? DEFAULT_MODEL_ID;
}

function safePick(list: ModelInfo[], tier: ModelTier, allowPremium: boolean): ModelInfo | undefined {
  try {
    return pickModelForTier(list, tier, { allowPremium });
  } catch {
    return undefined;
  }
}

/** Newest model of the first family that exists (e.g. ['haiku', 'sonnet']). */
export function modelOfFamilies(models: ModelInfo[], families: ModelFamily[], fallback: string): string {
  const list = catalogue(models);
  for (const f of families) {
    let m: ModelInfo | undefined;
    try {
      m = latestModel(list, f);
    } catch {
      m = undefined;
    }
    m ??= list.filter((x) => x.family === f).sort(newestFirst)[0];
    if (m) return m.id;
  }
  return fallback;
}

/** Vision support; unknown models are assumed to see (every current Claude model does). */
export function hasVision(models: ModelInfo[], id: string): boolean {
  return findModel(models, id)?.vision ?? true;
}

/**
 * Effort to send: nearest level the model supports (src/claude clampEffort), then nearest the
 * connection can pass. undefined = omit the parameter.
 */
export function resolveEffort(models: ModelInfo[], modelId: string, effort: EffortLevel | undefined, connectionEfforts: EffortLevel[]): EffortLevel | undefined {
  if (!effort) return undefined;
  const info = findModel(models, modelId);
  let e: EffortLevel | undefined = effort;
  if (info) {
    try {
      e = clampEffort(info, effort);
    } catch {
      e = info.efforts.length ? nearest(effort, info.efforts) : undefined;
    }
    if (e && info.efforts.length && !info.efforts.includes(e)) e = nearest(e, info.efforts);
    if (info.efforts.length === 0) e = undefined;
  }
  if (e && connectionEfforts.length && !connectionEfforts.includes(e)) e = nearest(e, connectionEfforts);
  return e;
}

/** Nearest effort in `allowed` (ties go to the lower level: cheaper). */
export function nearest(effort: EffortLevel, allowed: readonly EffortLevel[]): EffortLevel | undefined {
  if (!allowed.length) return undefined;
  const idx = EFFORT_LEVELS.indexOf(effort);
  let best = allowed[0];
  let bestD = Infinity;
  for (const a of allowed) {
    const d = Math.abs(EFFORT_LEVELS.indexOf(a) - idx);
    if (d < bestD || (d === bestD && EFFORT_LEVELS.indexOf(a) < EFFORT_LEVELS.indexOf(best))) {
      best = a;
      bestD = d;
    }
  }
  return best;
}

export function modelLabel(models: ModelInfo[], id: string): string {
  return findModel(models, id)?.displayName ?? displayNameFor(id);
}
