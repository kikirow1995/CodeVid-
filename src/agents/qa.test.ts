import { describe, expect, it } from 'vitest';
import type { CompleteResult } from '../services';
import { REVIEW_MAX_TOKENS, visionReview } from './qa';
import { API_CAPS, FakeConnection, TEST_MODELS, agentResult, completeResult, makeProject } from './testing/fakes';

const FRAME = { t: 2, image: { mime: 'image/jpeg' as const, base64: '/9j/AA==' } };

function review(onComplete: () => CompleteResult) {
  const connection = new FakeConnection(API_CAPS, (spec) => agentResult(spec), onComplete);
  const run = visionReview({ connection, model: 'claude-opus-5-5', models: TEST_MODELS, project: makeProject(), request: 'A neon title', kind: 'graphic', frames: [FRAME], signal: new AbortController().signal });
  return { connection, run };
}

describe('visionReview', () => {
  it('leaves room for thinking: the verdict shares max_tokens with it', async () => {
    const { connection, run } = review(() => completeResult({ pass: true, score: 8, issues: [], summary: 'Bold.' }, 'claude-opus-5-5'));
    expect(await run).toMatchObject({ pass: true, score: 8 });
    expect(connection.completeCalls[0].maxTokens).toBe(REVIEW_MAX_TOKENS);
    expect(REVIEW_MAX_TOKENS).toBeGreaterThanOrEqual(8_000);
  });

  it('fails instead of passing when the answer was cut off before its verdict', async () => {
    const cut = '{"pass": false, "score": 4, "issues": ["The title is clipped at the right edge';
    const { run } = review(() => ({ text: cut, usage: { input: 3000, output: 16_000, cacheRead: 0, cacheWrite: 0 }, modelUsed: 'claude-opus-5-5', stopReason: 'max_tokens' }));
    await expect(run).rejects.toThrow(/ran out of room/);
  });

  it('fails instead of passing when the answer has no verdict', async () => {
    const { run } = review(() => ({ text: 'Looks fine to me.', usage: { input: 3000, output: 10, cacheRead: 0, cacheWrite: 0 }, modelUsed: 'claude-opus-5-5', stopReason: 'end_turn' }));
    await expect(run).rejects.toThrow(/no usable verdict/);
  });
});
