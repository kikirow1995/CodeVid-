/**
 * Built-in model knowledge: the offline catalogue (KNOWN_MODELS), prices, per-family capability
 * defaults for models the catalogue doesn't know yet, and the server-side refusal-fallback list.
 * Live data from the Models API always wins; this only fills gaps.
 */
import type { EffortLevel, ModelFamily, ModelInfo } from '../types';
import { baseModelId, displayNameFor, parseModelId, tierForFamily } from './model-id';

export const DEFAULT_MODEL_ID = 'claude-opus-5-5';

type Pricing = NonNullable<ModelInfo['pricing']>;

const ALL_EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** USD per million tokens, first-party API, standard speed. cacheWrite = 5-minute writes (1.25× input). */
const PRICING: Record<string, Pricing> = {
  'claude-fable-5-2': price(8, 40, 0.2),
  'claude-mythos-5-2': price(8, 40, 0.2),
  'claude-fable-5-1': price(10, 50, 0.25),
  'claude-mythos-5-1': price(10, 50, 0.25),
  'claude-fable-5': price(10, 50, 1),
  'claude-mythos-5': price(10, 50, 1),
  'claude-opus-5-5': price(4, 20, 0.2),
  'claude-opus-5': price(5, 25, 0.5),
  'claude-opus-4-8': price(5, 25, 0.5),
  'claude-opus-4-7': price(5, 25, 0.5),
  'claude-opus-4-6': price(5, 25, 0.5),
  'claude-sonnet-5-5': price(2, 10, 0.1),
  'claude-sonnet-5': price(2, 10, 0.2),
  'claude-sonnet-4-6': price(3, 15, 0.3),
  // Prompts up to 100K tokens; longer prompts are billed at LONG_PROMPT_PRICING.
  'claude-haiku-5-5': price(0.1, 0.5, 0.01),
  'claude-haiku-4-5': price(1, 5, 0.1),
};

function price(input: number, output: number, cacheRead: number): Pricing {
  return { input, output, cacheRead, cacheWrite: Math.round(input * 1.25 * 1000) / 1000 };
}

export function pricingFor(modelId: string): Pricing | undefined {
  const p = PRICING[modelId] ?? PRICING[baseModelId(modelId)];
  return p ? { ...p } : undefined;
}

/**
 * Rate cards chosen by prompt length: a request whose prompt (input, cache reads and cache writes)
 * is longer than `above` tokens is billed at `pricing` for the whole request.
 */
const LONG_PROMPT_PRICING: Record<string, { above: number; pricing: Pricing }> = {
  'claude-haiku-5-5': { above: 100_000, pricing: price(0.5, 2.5, 0.05) },
};

export function longPromptPricingFor(modelId: string): { above: number; pricing: Pricing } | undefined {
  const p = LONG_PROMPT_PRICING[modelId] ?? LONG_PROMPT_PRICING[baseModelId(modelId)];
  return p ? { above: p.above, pricing: { ...p.pricing } } : undefined;
}

/**
 * Models that accept the server-side refusal fallback (`fallbacks: 'default'`, beta
 * server-side-fallback-2026-07-01). Others reject the parameter, so keep this list exact.
 */
const SERVER_FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2']);

export function supportsServerFallback(modelId: string): boolean {
  return SERVER_FALLBACK_MODELS.has(baseModelId(modelId));
}

export interface Capabilities {
  efforts: EffortLevel[];
  adaptiveThinking: boolean;
  vision: boolean;
  structuredOutputs: boolean;
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

/** What a model of this family/version most likely supports when nothing better is known. */
export function defaultCapabilities(family: ModelFamily, version: number): Capabilities {
  const unknownVersion = !Number.isFinite(version);
  const modern: Capabilities = {
    efforts: [...ALL_EFFORTS],
    adaptiveThinking: true,
    vision: true,
    structuredOutputs: true,
  };
  const legacy: Capabilities = { efforts: [], adaptiveThinking: false, vision: true, structuredOutputs: version >= 4.5 };
  switch (family) {
    case 'fable':
    case 'mythos':
      return { ...modern, maxInputTokens: 1_000_000, maxOutputTokens: 128_000 };
    case 'opus':
      if (unknownVersion || version >= 4.7) return modern;
      if (version >= 4.6) return { ...modern, efforts: ['low', 'medium', 'high', 'max'] };
      if (version >= 4.5) return { ...legacy, efforts: ['low', 'medium', 'high'] };
      return legacy;
    case 'sonnet':
      if (unknownVersion || version >= 5) return modern;
      if (version >= 4.6) return { ...modern, efforts: ['low', 'medium', 'high', 'max'] };
      return legacy;
    case 'haiku':
      return unknownVersion || version >= 5 ? modern : legacy;
    default:
      return unknownVersion || version >= 5 ? modern : legacy;
  }
}

function known(id: string, displayName: string, overrides: Partial<Capabilities> = {}): ModelInfo {
  const parsed = parseModelId(id);
  return {
    id,
    displayName,
    family: parsed.family,
    tier: tierForFamily(parsed.family),
    version: parsed.version,
    lifecycle: 'active',
    maxInputTokens: 1_000_000,
    maxOutputTokens: 128_000,
    efforts: [...ALL_EFFORTS],
    adaptiveThinking: true,
    vision: true,
    structuredOutputs: true,
    ...overrides,
    pricing: pricingFor(id),
    source: 'known',
  };
}

/** Offline catalogue (Claude-app mode, or before the Models API answered). Newest first per family. */
export const KNOWN_MODELS: ModelInfo[] = [
  known('claude-fable-5-2', 'Claude Fable 5.2'),
  known('claude-fable-5-1', 'Claude Fable 5.1'),
  known('claude-opus-5-5', 'Claude Opus 5.5'),
  known('claude-opus-5', 'Claude Opus 5'),
  known('claude-opus-4-8', 'Claude Opus 4.8'),
  known('claude-sonnet-5-5', 'Claude Sonnet 5.5'),
  known('claude-sonnet-5', 'Claude Sonnet 5'),
  known('claude-haiku-5-5', 'Claude Haiku 5.5'),
  // Budget-only thinking (no adaptive), no effort parameter.
  known('claude-haiku-4-5', 'Claude Haiku 4.5', { efforts: [], adaptiveThinking: false, maxInputTokens: 200_000, maxOutputTokens: 64_000 }),
];

export function knownModel(modelId: string): ModelInfo | undefined {
  const base = baseModelId(modelId);
  return KNOWN_MODELS.find((m) => m.id === modelId) ?? KNOWN_MODELS.find((m) => m.id === base);
}

/**
 * Best description of a model id: the live list, then the catalogue, then family defaults
 * (so a brand-new `claude-opus-6` still gets adaptive thinking and effort).
 */
export function modelInfoFor(modelId: string, models: readonly ModelInfo[] = []): ModelInfo {
  const listed = models.find((m) => m.id === modelId);
  if (listed) return listed;
  const catalogued = knownModel(modelId);
  if (catalogued) return { ...catalogued, id: modelId };
  const parsed = parseModelId(modelId);
  const caps = defaultCapabilities(parsed.family, parsed.version);
  return {
    id: modelId,
    displayName: displayNameFor(modelId),
    family: parsed.family,
    tier: tierForFamily(parsed.family),
    version: parsed.version,
    lifecycle: 'active',
    ...caps,
    pricing: pricingFor(modelId),
    source: 'known',
  };
}
