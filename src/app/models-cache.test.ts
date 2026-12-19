import { describe, expect, it } from 'vitest';
import { familyFromId, isFresh, MODELS_TTL_MS, newestOfFamily, pinnedModelNotice } from './models-cache';
import type { ModelInfo } from '../types';

const model = (id: string, family: ModelInfo['family'], version: number, lifecycle: ModelInfo['lifecycle'] = 'active'): ModelInfo => ({
  id,
  displayName: `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}`,
  family,
  tier: 'max',
  version,
  lifecycle,
  efforts: [],
  adaptiveThinking: true,
  vision: true,
  structuredOutputs: true,
  source: 'api',
});

describe('models cache', () => {
  it('is fresh for six hours of live data only', () => {
    const now = 10 * MODELS_TTL_MS;
    expect(isFresh({ fetchedAt: now - 1000, source: 'api', models: [model('a', 'opus', 5)] }, now)).toBe(true);
    expect(isFresh({ fetchedAt: now - MODELS_TTL_MS - 1, source: 'api', models: [model('a', 'opus', 5)] }, now)).toBe(false);
    expect(isFresh({ fetchedAt: now, source: 'known', models: [model('a', 'opus', 5)] }, now)).toBe(false);
    expect(isFresh(undefined, now)).toBe(false);
  });

  it('derives families from ids and finds the newest active one', () => {
    expect(familyFromId('claude-sonnet-4-5')).toBe('sonnet');
    expect(familyFromId('claude-mythos-1')).toBe('mythos');
    expect(familyFromId('gpt')).toBe('other');
    const list = [model('claude-opus-4-1', 'opus', 4.1), model('claude-opus-5-5', 'opus', 5.5), model('claude-opus-6', 'opus', 6, 'retired')];
    expect(newestOfFamily(list, 'opus')?.id).toBe('claude-opus-5-5');
  });

  it('explains what happens when the pinned model goes away, keeping quiet otherwise', () => {
    const next = [model('claude-opus-5-5', 'opus', 5.5), model('claude-opus-4-1', 'opus', 4.1, 'retired')];
    const prev = [model('claude-opus-4-1', 'opus', 4.1), model('claude-opus-3', 'opus', 3)];
    expect(pinnedModelNotice('auto', next, prev)).toBeNull();
    expect(pinnedModelNotice('claude-opus-5-5', next, prev)).toBeNull();
    expect(pinnedModelNotice('claude-opus-4-1', next, prev)).toContain('has been retired');
    const gone = pinnedModelNotice('claude-opus-3', next, prev)!;
    expect(gone).toContain('is no longer available');
    expect(gone).toContain('Claude Opus 5.5');
    expect(pinnedModelNotice('claude-haiku-9', next, [])).toContain('Pick another model');
  });
});
