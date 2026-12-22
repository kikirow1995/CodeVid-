import { describe, expect, it, vi } from 'vitest';
import type { CompleteRequest, ConnectionCapabilities } from '../services';
import type { ModelInfo, RunRequest } from '../types';
import { ClaudeAppConnection, ClaudeError } from '../claude';
import { decideRun, heuristicClassify, sanitizeClassification, wantsRouterCall } from './router';
import { API_CAPS, APP_CAPS, FakeConnection, TEST_MODELS, agentResult, completeResult, makeProject, makeRequest, makeSettings } from './testing/fakes';

function input(o: { request?: Partial<RunRequest>; caps?: ConnectionCapabilities; answer?: (req: CompleteRequest) => unknown; models?: ModelInfo[]; timeoutMs?: number }) {
  const project = makeProject();
  const calls: CompleteRequest[] = [];
  const connection = new FakeConnection(o.caps ?? API_CAPS, (spec) => agentResult(spec), async (req) => {
    calls.push(req);
    const out = o.answer?.(req);
    if (out instanceof Error) throw out;
    if (out instanceof Promise) return out as never;
    return completeResult(out);
  });
  const request = makeRequest(project, o.request);
  const logs: string[] = [];
  return {
    calls,
    logs,
    run: () =>
      decideRun({
        request,
        project,
        connection,
        models: o.models ?? TEST_MODELS,
        settings: makeSettings(),
        mediaAvailable: {},
        signal: new AbortController().signal,
        log: (_l, m) => logs.push(m),
        timeoutMs: o.timeoutMs,
      }),
  };
}

const CLASSIFIED = { kind: 'game', complexity: 'complex', agents: 5, needs: { threeD: false, game: true, voice: false, music: true, sfx: true, realisticMedia: false }, explanation: 'A full platformer with levels.' };

describe('decideRun', () => {
  it('uses a quick Haiku call for the automatic parts and maps complexity to the team', async () => {
    const t = input({ answer: () => CLASSIFIED });
    const out = await t.run();
    expect(out.routedBy).toBe('model');
    expect(t.calls[0]).toMatchObject({ model: 'claude-haiku-5-5', thinking: false, effort: 'low' });
    expect(t.calls[0].jsonSchema).toBeDefined();
    expect(out.decision).toMatchObject({
      kind: 'game',
      complexity: 'complex',
      agents: 5,
      leadModel: 'claude-opus-5-5', // premium not allowed → max tier
      workerModel: 'claude-opus-5-5',
      leadEffort: 'high',
      workerEffort: 'high',
      auto: { model: true, effort: true, agents: true, kind: true },
    });
    expect(out.decision.reasoning).toMatch(/^A full platformer with levels\. A team of 5 agents/);
  });

  it('leaves the exact model to Claude in Claude-account mode, unless the user picked one', async () => {
    const models = await new ClaudeAppConnection().listModels();
    const auto = input({ caps: APP_CAPS, models, answer: () => CLASSIFIED });
    const { decision } = await auto.run();
    expect(auto.calls[0].model).toBe('claude-app:quick');
    expect(decision).toMatchObject({ leadModel: 'claude-app:complex', workerModel: 'claude-app:complex' });
    expect(decision.reasoning).toContain('Newest strong model');

    const prefs = { model: 'claude-opus-5-5', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true } as const;
    const picked = input({ caps: APP_CAPS, models, request: { prefs }, answer: () => CLASSIFIED });
    expect((await picked.run()).decision.leadModel).toBe('claude-opus-5-5');
  });

  it('picks premium leads only when allowed', async () => {
    const t = input({ request: { prefs: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: true, refusalFallback: true } }, answer: () => CLASSIFIED });
    expect((await t.run()).decision.leadModel).toBe('claude-fable-5-2');
  });

  it('balanced models and one agent for simple work', async () => {
    const t = input({ answer: () => ({ ...CLASSIFIED, kind: 'graphic', complexity: 'simple', agents: 3 }) });
    const d = (await t.run()).decision;
    expect(d).toMatchObject({ kind: 'graphic', complexity: 'simple', agents: 1, leadModel: 'claude-sonnet-5-5', leadEffort: 'medium' });
  });

  it('respects explicit choices and skips the routing call when nothing is automatic', async () => {
    const t = input({ request: { kind: 'movie', prefs: { model: 'claude-sonnet-5-5', effort: 'max', agents: 3, allowPremium: false, refusalFallback: true } } });
    const out = await t.run();
    expect(t.calls).toHaveLength(0);
    expect(out.routedBy).toBe('user');
    expect(out.decision).toMatchObject({ kind: 'movie', agents: 3, leadModel: 'claude-sonnet-5-5', workerModel: 'claude-sonnet-5-5', leadEffort: 'max', auto: { model: false, effort: false, agents: false, kind: false } });
  });

  it('explicit kind wins over the classification', async () => {
    const t = input({ request: { kind: 'scene' }, answer: () => CLASSIFIED });
    const d = (await t.run()).decision;
    expect(d.kind).toBe('scene');
    expect(d.auto.kind).toBe(false);
  });

  it('a pinned model that is not available falls back to automatic choice', async () => {
    const t = input({ request: { prefs: { model: 'claude-gone-1', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true } }, answer: () => CLASSIFIED });
    const out = await t.run();
    expect(out.decision.leadModel).toBe('claude-opus-5-5');
    expect(out.decision.auto.model).toBe(true);
    expect(t.logs.join('\n')).toMatch(/isn't available/);
  });

  it('falls back to the heuristic when the call fails, returns junk or is slow', async () => {
    for (const answer of [() => new ClaudeError('overloaded', 'Overloaded'), () => ({ nonsense: true }), () => new Promise(() => {})]) {
      const t = input({ request: { prompt: 'Make a platformer game with 3 levels and a boss' }, answer, timeoutMs: 50 });
      const out = await t.run();
      expect(out.routedBy).toBe('heuristic');
      expect(out.decision.kind).toBe('game');
      expect(out.decision.needs.game).toBe(true);
    }
  });

  it("waits for Claude's permission question in Claude-account mode", async () => {
    vi.useFakeTimers();
    try {
      const late = () => new Promise((resolve) => setTimeout(() => resolve(completeResult(CLASSIFIED)), 60_000));
      const routedBy = async (caps: ConnectionCapabilities) => {
        const run = input({ caps, answer: late }).run();
        await vi.advanceTimersByTimeAsync(61_000);
        return (await run).routedBy;
      };
      expect(await routedBy(APP_CAPS)).toBe('model');
      expect(await routedBy(API_CAPS)).toBe('heuristic');
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps the team in Claude-account mode', async () => {
    const t = input({ caps: APP_CAPS, answer: () => ({ ...CLASSIFIED, complexity: 'epic', agents: 6 }) });
    const d = (await t.run()).decision;
    expect(d.agents).toBe(APP_CAPS.maxParallel + 1);
    // Claude-account efforts stop at high.
    expect(d.leadEffort).toBe('high');
  });

  it('rethrows cancellation', async () => {
    const project = makeProject();
    const controller = new AbortController();
    const connection = new FakeConnection(API_CAPS, (spec) => agentResult(spec), () => new Promise(() => {}));
    const p = decideRun({ request: makeRequest(project), project, connection, models: TEST_MODELS, settings: makeSettings(), mediaAvailable: {}, signal: controller.signal });
    controller.abort();
    await expect(p).rejects.toMatchObject({ name: 'CancelledError' });
  });
});

describe('wantsRouterCall', () => {
  it('is false only when every choice is explicit and valid', () => {
    const project = makeProject();
    expect(wantsRouterCall(makeRequest(project), TEST_MODELS)).toBe(true);
    const explicit = makeRequest(project, { kind: 'video', prefs: { model: 'claude-opus-5-5', effort: 'high', agents: 1, allowPremium: false, refusalFallback: true } });
    expect(wantsRouterCall(explicit, TEST_MODELS)).toBe(false);
    expect(wantsRouterCall({ ...explicit, prefs: { ...explicit.prefs, model: 'nope' } }, TEST_MODELS)).toBe(true);
  });
});

describe('heuristicClassify', () => {
  const req = (prompt: string, patch: Partial<RunRequest> = {}) => makeRequest(makeProject(), { prompt, ...patch });

  it('recognizes kinds', () => {
    expect(heuristicClassify(req('a platformer where a fox collects coins')).kind).toBe('game');
    expect(heuristicClassify(req('a 3D forest I can fly through')).kind).toBe('environment');
    expect(heuristicClassify(req('a short film about a robot who finds a flower, with dialogue')).kind).toBe('movie');
    expect(heuristicClassify(req('a cozy rainy window lofi scene')).kind).toBe('scene');
    expect(heuristicClassify(req('a 30 second promo video for my bakery')).kind).toBe('video');
  });

  it('treats short edits of an existing project as tiny and keeps its kind', () => {
    const now = Date.now();
    const project = makeProject({ kind: 'game', files: { 'main.js': { path: 'main.js', content: 'x', updatedAt: now } } });
    const c = heuristicClassify(makeRequest(project, { prompt: 'make the player faster' }), project);
    expect(c).toMatchObject({ kind: 'game', complexity: 'tiny', agents: 1 });
  });

  it('scales with length, duration and scene counts', () => {
    expect(heuristicClassify(req('an explainer video with 5 scenes about solar power')).complexity).toBe('moderate');
    expect(heuristicClassify(req('a promo video', { durationSec: 120 })).complexity).toBe('complex');
    expect(heuristicClassify(req('a promo video', { durationSec: 240 })).complexity).toBe('epic');
  });

  it('derives needs', () => {
    expect(heuristicClassify(req('a silent logo animation')).needs).toMatchObject({ music: false, sfx: false });
    expect(heuristicClassify(req('an explainer with a narrator')).needs.voice).toBe(true);
    expect(heuristicClassify(req('a photorealistic product shot video')).needs.realisticMedia).toBe(true);
    expect(heuristicClassify(req('a beach', { style: 'photoreal' })).needs.realisticMedia).toBe(true);
  });
});

describe('sanitizeClassification', () => {
  it('validates field by field', () => {
    const fallback = heuristicClassify(makeRequest(makeProject(), { prompt: 'a video' }));
    expect(sanitizeClassification({ kind: 'nonsense', complexity: 'simple', agents: 99, needs: { voice: 'yes', music: false } }, fallback)).toMatchObject({ kind: fallback.kind, complexity: 'simple', agents: 8, needs: { music: false, voice: fallback.needs.voice } });
    expect(sanitizeClassification('text', fallback)).toBeNull();
    expect(sanitizeClassification({}, fallback)).toBeNull();
  });
});
