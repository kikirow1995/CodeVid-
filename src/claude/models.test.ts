import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../types';
import { KNOWN_MODELS, modelInfoFor, pricingFor, supportsServerFallback } from './catalogue';
import { parseModelId } from './model-id';
import { mapApiModel, type ApiModelRecord } from './model-map';
import { clampEffort, effortChoices, estimateCostUsd, isLongPrompt, latestModel, pickModelForTier, resolveModel, sortModels } from './model-select';

function model(id: string, extra: Partial<ModelInfo> = {}): ModelInfo {
  return { ...modelInfoFor(id), source: 'api', ...extra };
}

const support = (supported: boolean) => ({ supported });

function record(id: string, extra: Partial<ApiModelRecord> = {}): ApiModelRecord {
  return { id, display_name: id, created_at: '2026-01-01T00:00:00Z', lifecycle: 'active', line: null, max_input_tokens: null, max_tokens: null, capabilities: null, ...extra };
}

describe('parseModelId', () => {
  it.each([
    ['claude-opus-5-5', 'opus', 5.5],
    ['claude-opus-5', 'opus', 5],
    ['claude-fable-5-2', 'fable', 5.2],
    ['claude-haiku-4-5-20251001', 'haiku', 4.5],
    ['claude-sonnet-4-20250514', 'sonnet', 4],
    ['claude-3-5-sonnet-20241022', 'sonnet', 3.5],
    ['claude-3-opus-20240229', 'opus', 3],
    ['claude-opus-6', 'opus', 6],
    ['claude-sonnet-6-1', 'sonnet', 6.1],
    ['claude-mythos-7-12', 'mythos', 7.12],
    ['us.anthropic.claude-opus-4-5-20251101-v1:0', 'opus', 4.5],
    ['claude-nova-7', 'other', 7],
  ])('%s → %s %s', (id, family, version) => {
    const parsed = parseModelId(id);
    expect(parsed.family).toBe(family);
    expect(parsed.version).toBe(version);
  });

  it('marks unversioned ids with NaN', () => {
    expect(parseModelId('gpt-thing').version).toBeNaN();
    expect(parseModelId('claude-sonnet-latest').family).toBe('sonnet');
  });
});

describe('catalogue', () => {
  it('has the expected models, prices and Haiku 4.5 limits', () => {
    expect(KNOWN_MODELS.map((m) => m.id)).toEqual([
      'claude-fable-5-2',
      'claude-fable-5-1',
      'claude-opus-5-6',
      'claude-opus-5-5',
      'claude-opus-5',
      'claude-opus-4-8',
      'claude-sonnet-5-6',
      'claude-sonnet-5-5',
      'claude-sonnet-5',
      'claude-haiku-5-5',
      'claude-haiku-4-5',
    ]);
    const byId = Object.fromEntries(KNOWN_MODELS.map((m) => [m.id, m]));
    expect(byId['claude-fable-5-2'].pricing).toMatchObject({ input: 8, output: 40, cacheRead: 0.2 });
    for (const id of ['claude-opus-5-6', 'claude-opus-5-5']) expect(byId[id].pricing).toMatchObject({ input: 4, output: 20, cacheRead: 0.2 });
    for (const id of ['claude-sonnet-5-6', 'claude-sonnet-5-5']) expect(byId[id].pricing).toMatchObject({ input: 2, output: 10, cacheRead: 0.1 });
    expect(byId['claude-haiku-5-5'].pricing).toMatchObject({ input: 0.1, output: 0.5 });
    expect(byId['claude-haiku-4-5']).toMatchObject({ efforts: [], adaptiveThinking: false, maxInputTokens: 200_000, maxOutputTokens: 64_000 });
    expect(byId['claude-fable-5-2']).toMatchObject({ tier: 'premium', family: 'fable', version: 5.2, source: 'known' });
    expect(KNOWN_MODELS.every((m) => m.lifecycle === 'active')).toBe(true);
  });

  it('knows which models take the server-side refusal fallback', () => {
    for (const id of ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-fable-5', 'claude-fable-5-2', 'claude-mythos-5-1']) {
      expect(supportsServerFallback(id), id).toBe(true);
    }
    // Releases newer than this catalogue: tried, and dropped again if the API says no.
    for (const id of ['claude-opus-6', 'claude-sonnet-6-1']) expect(supportsServerFallback(id), id).toBe(true);
    for (const id of ['claude-haiku-5-5', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-mythos-5', 'some-model']) {
      expect(supportsServerFallback(id), id).toBe(false);
    }
  });

  it('describes unknown future models with family defaults', () => {
    const opus6 = modelInfoFor('claude-opus-6');
    expect(opus6).toMatchObject({ family: 'opus', tier: 'max', version: 6, adaptiveThinking: true, displayName: 'Claude Opus 6' });
    expect(opus6.efforts).toContain('xhigh');
    expect(opus6.pricing).toBeUndefined();
    expect(modelInfoFor('claude-haiku-4-5-20251001')).toMatchObject({ adaptiveThinking: false, efforts: [] });
    expect(pricingFor('claude-haiku-4-5-20251001')).toMatchObject({ input: 1, output: 5 });
  });
});

describe('mapApiModel', () => {
  it('reads capabilities from the Models API', () => {
    const info = mapApiModel(
      record('claude-sonnet-6-1', {
        display_name: 'Claude Sonnet 6.1',
        line: 'sonnet',
        max_input_tokens: 2_000_000,
        max_tokens: 256_000,
        capabilities: {
          effort: { supported: true, low: support(true), medium: support(true), high: support(true), xhigh: null, max: support(true) },
          thinking: { supported: true, types: { adaptive: support(true) } },
          image_input: support(true),
          structured_outputs: support(false),
        },
      }),
    );
    expect(info).toMatchObject({
      id: 'claude-sonnet-6-1',
      displayName: 'Claude Sonnet 6.1',
      family: 'sonnet',
      tier: 'balanced',
      version: 6.1,
      maxInputTokens: 2_000_000,
      maxOutputTokens: 256_000,
      efforts: ['low', 'medium', 'high', 'max'],
      adaptiveThinking: true,
      vision: true,
      structuredOutputs: false,
      source: 'api',
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(info.pricing).toBeUndefined();
  });

  it('falls back to the catalogue, then family defaults, when capabilities are missing', () => {
    const haiku = mapApiModel(record('claude-haiku-4-5-20251001', { line: 'haiku' }));
    expect(haiku).toMatchObject({ efforts: [], adaptiveThinking: false, maxOutputTokens: 64_000, pricing: { input: 1, output: 5 } });
    const opus = mapApiModel(record('claude-opus-5-5', { lifecycle: 'deprecated' }));
    expect(opus).toMatchObject({ family: 'opus', lifecycle: 'deprecated', pricing: { input: 4, output: 20 } });
    const unknown = mapApiModel(record('claude-opus-7'));
    expect(unknown).toMatchObject({ family: 'opus', version: 7, adaptiveThinking: true, displayName: 'claude-opus-7' });
  });

  it('prefers the API line over the id', () => {
    expect(mapApiModel(record('claude-nova-1', { line: 'opus' })).family).toBe('opus');
    expect(mapApiModel(record('claude-opus-9', { line: 'newline' })).family).toBe('other');
  });

  it('treats an effort capability without support as no effort', () => {
    const info = mapApiModel(record('claude-opus-5', { capabilities: { effort: { supported: false } } }));
    expect(info.efforts).toEqual([]);
  });
});

describe('sorting and picking', () => {
  const list = [
    model('claude-haiku-4-5'),
    model('claude-sonnet-5'),
    model('claude-opus-5'),
    model('claude-sonnet-5-5'),
    model('claude-opus-5-5'),
    model('claude-haiku-5-5'),
    model('claude-fable-5-1'),
    model('claude-fable-5-2'),
  ];

  it('sorts families in order, newest first within each', () => {
    expect(sortModels([...list, model('claude-opus-6')]).map((m) => m.id)).toEqual([
      'claude-fable-5-2',
      'claude-fable-5-1',
      'claude-opus-6',
      'claude-opus-5-5',
      'claude-opus-5',
      'claude-sonnet-5-5',
      'claude-sonnet-5',
      'claude-haiku-5-5',
      'claude-haiku-4-5',
    ]);
  });

  it('orders two-digit minor versions correctly', () => {
    const sorted = sortModels([model('claude-sonnet-6-9'), model('claude-sonnet-6-12'), model('claude-sonnet-6-1')]);
    expect(sorted.map((m) => m.id)).toEqual(['claude-sonnet-6-12', 'claude-sonnet-6-9', 'claude-sonnet-6-1']);
  });

  it('picks the newest model per tier', () => {
    expect(pickModelForTier(list, 'fast')?.id).toBe('claude-haiku-5-5');
    expect(pickModelForTier(list, 'balanced')?.id).toBe('claude-sonnet-5-5');
    expect(pickModelForTier(list, 'max')?.id).toBe('claude-opus-5-5');
    expect(pickModelForTier(list, 'premium')?.id).toBe('claude-opus-5-5');
    expect(pickModelForTier(list, 'premium', { allowPremium: true })?.id).toBe('claude-fable-5-2');
  });

  it('picks a newly released model automatically', () => {
    expect(pickModelForTier([...list, model('claude-opus-6')], 'max')?.id).toBe('claude-opus-6');
  });

  it('prefers active models and never returns retired ones', () => {
    const withLifecycles = [
      model('claude-opus-6', { lifecycle: 'retired' }),
      model('claude-opus-5-5', { lifecycle: 'deprecated' }),
      model('claude-opus-5'),
    ];
    expect(latestModel(withLifecycles, 'opus')?.id).toBe('claude-opus-5');
    expect(latestModel([model('claude-opus-5-5', { lifecycle: 'deprecated' })], 'opus')?.id).toBe('claude-opus-5-5');
    expect(latestModel([model('claude-opus-5-5', { lifecycle: 'retired' })], 'opus')).toBeUndefined();
  });

  it('falls back to neighbouring tiers when a family is missing', () => {
    const noHaiku = list.filter((m) => m.family !== 'haiku');
    expect(pickModelForTier(noHaiku, 'fast')?.id).toBe('claude-sonnet-5-5');
    expect(pickModelForTier([model('claude-haiku-5-5')], 'max')?.id).toBe('claude-haiku-5-5');
    expect(pickModelForTier([], 'max')).toBeUndefined();
  });

  it('resolves pinned and auto preferences', () => {
    expect(resolveModel(list, 'auto', 'balanced')?.id).toBe('claude-sonnet-5-5');
    expect(resolveModel(list, 'claude-opus-5', 'balanced')?.id).toBe('claude-opus-5');
    // A pinned model that disappeared → newest of its family.
    expect(resolveModel(list, 'claude-opus-4-1', 'balanced')?.id).toBe('claude-opus-5-5');
    expect(resolveModel([model('claude-opus-5', { lifecycle: 'retired' }), model('claude-opus-5-5')], 'claude-opus-5', 'fast')?.id).toBe('claude-opus-5-5');
    // Unknown family → tier pick; empty list → catalogue.
    expect(resolveModel(list, 'some-other-model', 'fast')?.id).toBe('claude-haiku-5-5');
    expect(resolveModel([], 'auto', 'max')?.id).toBe('claude-opus-5-6');
  });
});

describe('clampEffort', () => {
  const opus = model('claude-opus-5-5');
  const opus46 = model('claude-opus-4-6', { efforts: ['low', 'medium', 'high', 'max'] });
  const haiku45 = model('claude-haiku-4-5');
  const highOnly = model('claude-x-1', { efforts: ['high', 'max'] });

  it('keeps supported levels', () => expect(clampEffort(opus, 'xhigh')).toBe('xhigh'));
  it('steps down to the nearest supported level', () => expect(clampEffort(opus46, 'xhigh')).toBe('high'));
  it('steps up only when nothing lower exists', () => expect(clampEffort(highOnly, 'low')).toBe('high'));
  it('omits effort for models without it', () => expect(clampEffort(haiku45, 'high')).toBeUndefined());
  it('passes through for unknown models', () => expect(clampEffort(undefined, 'max')).toBe('max'));
});

describe('effortChoices', () => {
  const list = [model('claude-opus-4-6', { efforts: ['low', 'medium', 'high', 'max'] }), model('claude-x-1', { efforts: ['high'] })];

  it("offers a model's own levels", () => expect(effortChoices(list, 'claude-x-1')).toEqual(['high']));
  it('offers for Auto what some listed model takes, in order', () => expect(effortChoices(list, 'auto')).toEqual(['low', 'medium', 'high', 'max']));
  it('offers everything while no model is listed', () => expect(effortChoices([], 'auto')).toEqual(['low', 'medium', 'high', 'xhigh', 'max']));
});

describe('estimateCostUsd', () => {
  it('prices input, output and cache tokens', () => {
    const usage = { input: 1_000_000, output: 100_000, cacheRead: 2_000_000, cacheWrite: 400_000 };
    // 4 + 2 + 0.4 + 2 (write = 1.25 × input = $5/MTok)
    expect(estimateCostUsd('claude-opus-5-5', usage, [])).toBeCloseTo(8.4, 6);
  });

  it('uses the price on the model list first', () => {
    const custom = model('claude-opus-5-5', { pricing: { input: 1, output: 1 } });
    expect(estimateCostUsd('claude-opus-5-5', { input: 1_000_000, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }, [custom])).toBeCloseTo(1.1, 6);
  });

  it('returns undefined for unknown prices', () => {
    expect(estimateCostUsd('claude-opus-9', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, [])).toBeUndefined();
  });

  it('prices Claude Haiku 5.5 requests with prompts over 100K tokens at the long-prompt rate card', () => {
    const short = { input: 60_000, output: 1_000, cacheRead: 40_000, cacheWrite: 0 };
    const long = { input: 60_000, output: 1_000, cacheRead: 40_001, cacheWrite: 0 };
    expect(isLongPrompt('claude-haiku-5-5', short)).toBe(false);
    expect(isLongPrompt('claude-haiku-5-5', long)).toBe(true);
    expect(isLongPrompt('claude-opus-5-5', long)).toBe(false);
    const usage = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 };
    expect(estimateCostUsd('claude-haiku-5-5', usage, [])).toBeCloseTo(0.1 + 0.5 + 0.01, 6);
    expect(estimateCostUsd('claude-haiku-5-5', usage, [], { longPrompt: true })).toBeCloseTo(0.5 + 2.5 + 0.05, 6);
    // Models without a long-prompt card keep their price.
    expect(estimateCostUsd('claude-opus-5-5', usage, [], { longPrompt: true })).toBeCloseTo(4 + 20 + 0.2, 6);
  });
});
