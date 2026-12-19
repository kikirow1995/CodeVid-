/** Model list presentation: grouping by family, "newest" markers, context and price labels (pure; tested). */
import type { ModelFamily, ModelInfo } from '../../types';

export const FAMILY_ORDER: readonly ModelFamily[] = ['opus', 'sonnet', 'haiku', 'fable', 'mythos', 'other'];

export const FAMILY_LABEL: Record<ModelFamily, string> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  mythos: 'Mythos',
  other: 'Other models',
};

export const FAMILY_BLURB: Record<ModelFamily, string> = {
  opus: 'Most capable for big builds and long agent runs',
  sonnet: 'Fast and strong: great everyday builder',
  haiku: 'Quickest and cheapest: small edits and helpers',
  fable: 'Premium tier for the hardest productions',
  mythos: 'Premium tier (verified organizations)',
  other: '',
};

const versionOf = (m: ModelInfo) => (Number.isFinite(m.version) ? m.version : -Infinity);
const createdOf = (m: ModelInfo) => (m.createdAt ? Date.parse(m.createdAt) || 0 : 0);

/** Newest first: version, then release date, then id. */
export function compareNewest(a: ModelInfo, b: ModelInfo): number {
  return versionOf(b) - versionOf(a) || createdOf(b) - createdOf(a) || b.id.localeCompare(a.id);
}

export interface ModelGroup {
  family: ModelFamily;
  label: string;
  blurb: string;
  models: ModelInfo[];
  /** Id of the newest active model in the family. */
  newestId?: string;
}

/** Groups in FAMILY_ORDER, models newest first; retired models are dropped. */
export function groupModels(models: readonly ModelInfo[]): ModelGroup[] {
  const usable = models.filter((m) => m.lifecycle !== 'retired');
  return FAMILY_ORDER.map((family) => {
    const list = usable.filter((m) => m.family === family).sort(compareNewest);
    const newest = list.find((m) => m.lifecycle === 'active');
    return { family, label: FAMILY_LABEL[family], blurb: FAMILY_BLURB[family], models: list, newestId: newest?.id };
  }).filter((g) => g.models.length > 0);
}

export function newestPerFamily(models: readonly ModelInfo[]): ModelInfo[] {
  return groupModels(models)
    .map((g) => g.models.find((m) => m.id === g.newestId))
    .filter((m): m is ModelInfo => !!m);
}

/** 1000000 → "1M context", 200000 → "200K context". */
export function formatContext(tokens: number | undefined): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M context`;
  }
  return `${Math.round(tokens / 1000)}K context`;
}

function money(v: number): string {
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

/** "$4 / $20 per MTok" (input / output). */
export function formatPrice(p: ModelInfo['pricing']): string | null {
  if (!p || !Number.isFinite(p.input) || !Number.isFinite(p.output)) return null;
  return `${money(p.input)} / ${money(p.output)} per MTok`;
}

export function modelMeta(m: ModelInfo): string {
  return [formatContext(m.maxInputTokens), formatPrice(m.pricing)].filter(Boolean).join(' · ');
}

export function findModel(models: readonly ModelInfo[], id: string): ModelInfo | undefined {
  return models.find((m) => m.id === id);
}

export function isPremium(m: ModelInfo): boolean {
  return m.tier === 'premium' || m.family === 'fable' || m.family === 'mythos';
}
