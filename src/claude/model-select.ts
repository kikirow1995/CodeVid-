/**
 * Choosing models: newest per family, tier picks for the router, pinned-model resolution,
 * effort clamping and cost estimates.
 */
import type { EffortLevel, ModelFamily, ModelInfo, ModelTier, TokenUsage } from '../types';
import { EFFORT_LEVELS } from '../types';
import { KNOWN_MODELS, longPromptPricingFor, pricingFor } from './catalogue';
import { compareVersionsDesc, parseModelId } from './model-id';

const FAMILY_ORDER: ModelFamily[] = ['fable', 'mythos', 'opus', 'sonnet', 'haiku', 'other'];

/** Newest first: "newest of its tier" entries, then by parsed version, release time and id. */
export function compareNewestFirst(a: ModelInfo, b: ModelInfo): number {
  if (!a.newestOfTier !== !b.newestOfTier) return a.newestOfTier ? -1 : 1;
  const byVersion = compareVersionsDesc(parseModelId(a.id), parseModelId(b.id));
  if (byVersion !== 0) return byVersion;
  const at = a.createdAt ? Date.parse(a.createdAt) : NaN;
  const bt = b.createdAt ? Date.parse(b.createdAt) : NaN;
  if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return bt - at;
  // Undated aliases (`claude-opus-5-5`) before dated snapshots of the same version.
  return a.id.length - b.id.length || a.id.localeCompare(b.id);
}

/** Families in a stable order (Fable, Mythos, Opus, Sonnet, Haiku, other), newest first within each. */
export function sortModels(models: readonly ModelInfo[]): ModelInfo[] {
  return [...models].sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family) || compareNewestFirst(a, b));
}

/** Newest usable model of a family: active ones first, then deprecated; never retired. */
export function latestModel(models: readonly ModelInfo[], family: ModelFamily): ModelInfo | undefined {
  const ofFamily = models.filter((m) => m.family === family && m.lifecycle !== 'retired').sort(compareNewestFirst);
  return ofFamily.find((m) => m.lifecycle === 'active') ?? ofFamily[0];
}

const TIER_FAMILIES: Record<ModelTier, ModelFamily[]> = {
  fast: ['haiku'],
  balanced: ['sonnet'],
  max: ['opus'],
  premium: ['fable', 'mythos'],
};

/** When a tier's family isn't available to the key, the nearest tiers to try instead. */
const TIER_FALLBACKS: Record<ModelTier, ModelTier[]> = {
  fast: ['balanced', 'max'],
  balanced: ['max', 'fast'],
  max: ['balanced', 'fast'],
  premium: ['max', 'balanced', 'fast'],
};

/**
 * fast → newest Haiku, balanced → newest Sonnet, max → newest Opus,
 * premium → newest Fable (Mythos) when allowPremium, else newest Opus.
 * Falls back to neighbouring tiers when a family is missing; undefined only for an empty list.
 */
export function pickModelForTier(models: readonly ModelInfo[], tier: ModelTier, opts: { allowPremium?: boolean } = {}): ModelInfo | undefined {
  const wanted: ModelTier = tier === 'premium' && !opts.allowPremium ? 'max' : tier;
  for (const t of [wanted, ...TIER_FALLBACKS[wanted]]) {
    for (const family of TIER_FAMILIES[t]) {
      const found = latestModel(models, family);
      if (found) return found;
    }
  }
  return latestModel(models, 'other');
}

/**
 * Resolves the user's model preference to a usable model:
 * 'auto' → the tier pick; a pinned id → that model, or the newest of its family when the
 * pinned one disappeared or retired. An empty list falls back to the built-in catalogue.
 */
export function resolveModel(
  models: readonly ModelInfo[],
  idOrAuto: string,
  tier: ModelTier,
  opts: { allowPremium?: boolean } = {},
): ModelInfo | undefined {
  const pool = models.length ? models : KNOWN_MODELS;
  const id = idOrAuto.trim();
  if (!id || id === 'auto') return pickModelForTier(pool, tier, opts);
  const exact = pool.find((m) => m.id === id);
  if (exact && exact.lifecycle !== 'retired') return exact;
  const { family } = parseModelId(id);
  return (family !== 'other' ? latestModel(pool, family) : undefined) ?? pickModelForTier(pool, tier, opts);
}

/**
 * The effort to send for a model: the requested level when supported, else the nearest
 * supported level below it (above only when nothing lower exists); undefined = omit effort.
 * Unknown model → the request unchanged.
 */
export function clampEffort(model: ModelInfo | undefined, effort: EffortLevel): EffortLevel | undefined {
  if (!model) return effort;
  const supported = model.efforts;
  if (supported.length === 0) return undefined;
  if (supported.includes(effort)) return effort;
  const index = EFFORT_LEVELS.indexOf(effort);
  for (let i = index - 1; i >= 0; i--) if (supported.includes(EFFORT_LEVELS[i])) return EFFORT_LEVELS[i];
  for (let i = index + 1; i < EFFORT_LEVELS.length; i++) if (supported.includes(EFFORT_LEVELS[i])) return EFFORT_LEVELS[i];
  return undefined;
}

/** Effort levels to offer for a model; for "auto" (or an unlisted model) every level some listed model takes. */
export function effortChoices(models: readonly ModelInfo[], modelId: string): EffortLevel[] {
  const model = models.find((m) => m.id === modelId);
  if (model) return [...model.efforts];
  const offered = EFFORT_LEVELS.filter((level) => models.some((m) => m.efforts.includes(level)));
  return offered.length ? offered : [...EFFORT_LEVELS];
}

/**
 * The usage of ONE request had a prompt long enough for the model's long-prompt rate card
 * (Claude Haiku 5.5 above 100K tokens).
 */
export function isLongPrompt(modelId: string, usage: TokenUsage): boolean {
  const long = longPromptPricingFor(modelId);
  return !!long && usage.input + usage.cacheRead + usage.cacheWrite > long.above;
}

/**
 * USD for the usage at the model's list price; undefined when the price is unknown. `longPrompt`:
 * the usage comes from requests priced at the long-prompt rate card (see isLongPrompt).
 */
export function estimateCostUsd(modelId: string, usage: TokenUsage, models: readonly ModelInfo[], opts: { longPrompt?: boolean } = {}): number | undefined {
  const long = opts.longPrompt ? longPromptPricingFor(modelId)?.pricing : undefined;
  const pricing = long ?? models.find((m) => m.id === modelId)?.pricing ?? pricingFor(modelId);
  if (!pricing) return undefined;
  const cacheRead = pricing.cacheRead ?? pricing.input * 0.1;
  const cacheWrite = pricing.cacheWrite ?? pricing.input * 1.25;
  const total = usage.input * pricing.input + usage.output * pricing.output + usage.cacheRead * cacheRead + usage.cacheWrite * cacheWrite;
  return total / 1_000_000;
}
