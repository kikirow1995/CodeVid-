import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../app/defaults';
import type { ModelInfo, ProviderInfo, StyleId } from '../../types';
import { agentsExplanation, DURATION_PRESETS, EFFORT_HINTS, nearestPreset, shortDuration, STYLES, styleName, usageShare } from './catalog';
import { normalizeEndpoint, validateEndpoint } from './endpoint';
import { findModel, formatContext, formatPrice, groupModels, isPremium, modelMeta, newestPerFamily } from './model-groups';
import { FALLBACK_PROVIDERS, looksLikeAnthropicKey, maskKey, mergeProviderCatalog, providersFor } from './providers-catalog';

const model = (id: string, patch: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  displayName: id,
  family: 'sonnet',
  tier: 'balanced',
  version: 5,
  lifecycle: 'active',
  efforts: ['low', 'medium', 'high'],
  adaptiveThinking: true,
  vision: true,
  structuredOutputs: true,
  source: 'api',
  ...patch,
});

describe('model groups', () => {
  const list = [
    model('claude-sonnet-5', { version: 5 }),
    model('claude-sonnet-5-5', { version: 5.5 }),
    model('claude-opus-5-5', { family: 'opus', tier: 'max', version: 5.5, maxInputTokens: 1_000_000, pricing: { input: 4, output: 20 } }),
    model('claude-opus-4', { family: 'opus', tier: 'max', version: 4, lifecycle: 'retired' }),
    model('claude-haiku-5', { family: 'haiku', tier: 'fast', version: 5, lifecycle: 'deprecated' }),
    model('claude-fable-5-2', { family: 'fable', tier: 'premium', version: 5.2, pricing: { input: 8, output: 40 } }),
  ];

  it('groups by family in a fixed order, newest first, without retired models', () => {
    const groups = groupModels(list);
    expect(groups.map((g) => g.family)).toEqual(['opus', 'sonnet', 'haiku', 'fable']);
    expect(groups[0].models.map((m) => m.id)).toEqual(['claude-opus-5-5']);
    expect(groups[1].models.map((m) => m.id)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5']);
    expect(groups[1].newestId).toBe('claude-sonnet-5-5');
    // A family with only deprecated models has no "newest" badge.
    expect(groups[2].newestId).toBeUndefined();
  });

  it('lists the newest model per family', () => {
    expect(newestPerFamily(list).map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);
  });

  it('formats context and prices', () => {
    expect(formatContext(1_000_000)).toBe('1M context');
    expect(formatContext(1_500_000)).toBe('1.5M context');
    expect(formatContext(200_000)).toBe('200K context');
    expect(formatContext(undefined)).toBeNull();
    expect(formatPrice({ input: 4, output: 20 })).toBe('$4 / $20 per MTok');
    expect(formatPrice({ input: 0.1, output: 0.5 })).toBe('$0.10 / $0.50 per MTok');
    expect(formatPrice(undefined)).toBeNull();
    expect(modelMeta(list[2])).toBe('1M context · $4 / $20 per MTok');
    expect(modelMeta(list[0])).toBe('');
  });

  it('finds models and premium tiers', () => {
    expect(findModel(list, 'claude-opus-5-5')?.family).toBe('opus');
    expect(findModel(list, 'nope')).toBeUndefined();
    expect(isPremium(list[5])).toBe(true);
    expect(isPremium(list[2])).toBe(false);
  });
});

describe('provider catalogue', () => {
  it('merges live provider info over the fallback, in display order', () => {
    const live: ProviderInfo = { ...FALLBACK_PROVIDERS[2], name: 'Gemini (live)', models: { image: [{ id: 'imagen', label: 'Imagen' }] } };
    const merged = mergeProviderCatalog([live]);
    expect(merged.map((p) => p.id)).toEqual(['openai', 'elevenlabs', 'gemini', 'fal']);
    expect(merged[2].name).toBe('Gemini (live)');
    expect(mergeProviderCatalog([])).toHaveLength(4);
  });

  it('filters providers by capability', () => {
    expect(providersFor('sound', FALLBACK_PROVIDERS).map((p) => p.id)).toEqual(['elevenlabs', 'fal']);
  });

  it('masks keys so they can be recognised but not used', () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789-XYZ9';
    expect(maskKey(key)).toBe('sk-ant-…XYZ9');
    expect(maskKey(key)).not.toContain('abcdefgh');
    expect(maskKey('AIzaSyD-1234567890abcdef')).toBe('AIza…cdef');
    expect(maskKey('sk-proj-1234567890abcdefgh')).toBe('sk-proj-…efgh');
    expect(maskKey('sk_0123456789abcdef0123456789')).toBe('sk_…6789');
    expect(maskKey('shortkey')).toBe('••••••••');
    expect(maskKey('0123456789ab')).toBe('••••••ab');
  });

  it('recognises Anthropic key shapes', () => {
    expect(looksLikeAnthropicKey('sk-ant-api03-abcdefghijkl')).toBe(true);
    expect(looksLikeAnthropicKey(' sk-ant-api03-abcdefghijkl ')).toBe(true);
    expect(looksLikeAnthropicKey('sk-proj-abcdefghijkl')).toBe(false);
    expect(looksLikeAnthropicKey('sk-ant-')).toBe(false);
  });
});

describe('catalog', () => {
  it('has a named swatch for every style id', () => {
    const ids = STYLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_SETTINGS.defaults.style);
    expect(styleName('pixel-art')).toBe('Pixel art');
    expect(styleName('unknown' as StyleId)).toBe('unknown');
  });

  it('formats short durations', () => {
    expect(shortDuration(15)).toBe('15s');
    expect(shortDuration(60)).toBe('1 min');
    expect(shortDuration(90)).toBe('1:30');
    expect(shortDuration(300)).toBe('5 min');
  });

  it('snaps durations to presets', () => {
    expect(DURATION_PRESETS[nearestPreset(15)]).toBe(15);
    expect(DURATION_PRESETS[nearestPreset(25)]).toBe(20);
    expect(DURATION_PRESETS[nearestPreset(1)]).toBe(5);
    expect(DURATION_PRESETS[nearestPreset(3600)]).toBe(300);
  });

  it('explains team sizes and efforts in plain words', () => {
    expect(agentsExplanation('auto')).toMatch(/Claude decides/);
    expect(agentsExplanation(1)).toMatch(/One builder/);
    expect(agentsExplanation(2)).toMatch(/one specialist/);
    expect(agentsExplanation(3)).toMatch(/2 specialists/);
    expect(agentsExplanation(8)).toMatch(/7 specialists/);
    for (const level of ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const) expect(EFFORT_HINTS[level].hint.length).toBeGreaterThan(10);
  });

  it('describes storage share without rounding to zero', () => {
    expect(usageShare(5, 1000)).toBe('under 1%');
    expect(usageShare(0, 1000)).toBe('0%');
    expect(usageShare(250, 1000)).toBe('25%');
    expect(usageShare(5, 0)).toBe('');
  });
});

describe('endpoint fields', () => {
  it('accepts https and local http, or empty for the default', () => {
    expect(validateEndpoint('')).toBeNull();
    expect(validateEndpoint('https://relay.example.workers.dev')).toBeNull();
    expect(validateEndpoint('https://gateway.example.com/anthropic/')).toBeNull();
    expect(validateEndpoint('http://localhost:8787')).toBeNull();
  });

  it('rejects anything that would leak or break requests', () => {
    expect(validateEndpoint('relay.example.com')).toMatch(/full URL/);
    expect(validateEndpoint('http://relay.example.com')).toMatch(/https/);
    expect(validateEndpoint('https://user:pass@relay.example.com')).toMatch(/credentials/);
    expect(validateEndpoint('https://relay.example.com/?key=1')).toMatch(/\?/);
    expect(validateEndpoint('ftp://relay.example.com')).toMatch(/https/);
  });

  it('normalises trailing slashes and spaces', () => {
    expect(normalizeEndpoint('  https://relay.example.com///  ')).toBe('https://relay.example.com');
  });
});
