/**
 * Models API record → ModelInfo. Capability fields from the API win; the catalogue and
 * family defaults fill whatever a (possibly older or proxied) endpoint leaves out.
 */
import type { EffortLevel, ModelInfo } from '../types';
import { defaultCapabilities, knownModel, pricingFor } from './catalogue';
import { asFamily, displayNameFor, parseModelId, tierForFamily } from './model-id';

interface Support {
  supported?: boolean | null;
}

/** The parts of the SDK's ModelInfo this module reads (all optional: gateways may omit them). */
export interface ApiModelRecord {
  id: string;
  display_name?: string | null;
  created_at?: string | null;
  lifecycle?: string | null;
  line?: string | null;
  max_input_tokens?: number | null;
  max_tokens?: number | null;
  capabilities?: {
    effort?: ({ supported?: boolean | null } & Partial<Record<EffortLevel, Support | null>>) | null;
    thinking?: { supported?: boolean | null; types?: { adaptive?: Support | null } | null } | null;
    image_input?: Support | null;
    structured_outputs?: Support | null;
  } | null;
}

const EFFORT_ORDER: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export function mapApiModel(record: ApiModelRecord): ModelInfo {
  const parsed = parseModelId(record.id);
  // Prefer the API's `line` (authoritative); the id is only a fallback.
  const family = record.line ? asFamily(record.line) : parsed.family;
  const catalogued = knownModel(record.id);
  const defaults = defaultCapabilities(family, parsed.version);
  const caps = record.capabilities ?? undefined;

  let efforts: EffortLevel[];
  if (caps?.effort) {
    const effort = caps.effort;
    efforts = effort.supported ? EFFORT_ORDER.filter((level) => effort[level]?.supported === true) : [];
  } else {
    efforts = [...(catalogued?.efforts ?? defaults.efforts)];
  }

  const adaptiveThinking = caps?.thinking
    ? caps.thinking.supported === true && caps.thinking.types?.adaptive?.supported === true
    : (catalogued?.adaptiveThinking ?? defaults.adaptiveThinking);

  return {
    id: record.id,
    displayName: record.display_name?.trim() || catalogued?.displayName || displayNameFor(record.id),
    family,
    tier: tierForFamily(family),
    version: parsed.version,
    createdAt: record.created_at ?? undefined,
    lifecycle: asLifecycle(record.lifecycle),
    maxInputTokens: record.max_input_tokens ?? catalogued?.maxInputTokens ?? defaults.maxInputTokens,
    maxOutputTokens: record.max_tokens ?? catalogued?.maxOutputTokens ?? defaults.maxOutputTokens,
    efforts,
    adaptiveThinking,
    vision: supportFlag(caps?.image_input) ?? catalogued?.vision ?? defaults.vision,
    structuredOutputs: supportFlag(caps?.structured_outputs) ?? catalogued?.structuredOutputs ?? defaults.structuredOutputs,
    pricing: pricingFor(record.id),
    source: 'api',
  };
}

function supportFlag(s: Support | null | undefined): boolean | undefined {
  return s && typeof s.supported === 'boolean' ? s.supported : undefined;
}

function asLifecycle(value: string | null | undefined): ModelInfo['lifecycle'] {
  return value === 'deprecated' || value === 'retired' ? value : 'active';
}
