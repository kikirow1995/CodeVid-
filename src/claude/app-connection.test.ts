import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunSpec, AgentTool } from '../services';
import type { AgentResultDetails } from './agent-loop';
import { ClaudeAppConnection, appEffort, textDeltas, tierFor } from './app-connection';
import type { ClaudeRuntime, SampleLimits, SampleOptions, SampleResult, SampleTool, SampleTurn } from './app-runtime';
import { clipBytes, utf8Bytes } from './app-runtime';
import { fitSchema, foldSystem } from './app-turns';
import { KNOWN_MODELS } from './catalogue';
import { isClaudeError } from './errors';
import { detectClaudeApp } from './index';
import { effortChoices, pickModelForTier } from './model-select';

type SampleImpl = (input: SampleTurn[], options: SampleOptions) => Promise<SampleResult>;

function fakeRuntime(impl: SampleImpl, limits: SampleLimits = { maxPromptBytes: 262_144 }) {
  const calls: { input: SampleTurn[]; options: SampleOptions }[] = [];
  const sample = Object.assign(
    vi.fn((input: SampleTurn[], options: SampleOptions) => {
      calls.push({ input: JSON.parse(JSON.stringify(input)) as SampleTurn[], options });
      return impl(input, options);
    }),
    { limits: vi.fn(async () => limits) },
  );
  const runtime: ClaudeRuntime = { use: vi.fn(async (name: string) => (name === 'sample' ? sample : null)) };
  return { runtime, sample, calls };
}

function spec(over: Partial<AgentRunSpec> = {}): AgentRunSpec {
  return {
    agentId: 'builder-1',
    role: 'builder',
    model: 'claude-opus-5-5',
    system: 'You build things.',
    messages: [{ role: 'user', content: 'Make a ball.' }],
    tools: [],
    maxTurns: 4,
    signal: new AbortController().signal,
    ...over,
  };
}

const answer = (text: string, extra: Partial<SampleResult> = {}): SampleImpl => async (_input, options) => {
  options.onText?.({ text: text.slice(0, 3) });
  options.onText?.({ text });
  return { text, truncated: false, modelTierApplied: 'complex', modelApplied: true, ...extra };
};

afterEach(() => {
  delete (globalThis as { claude?: unknown }).claude;
});

describe('ClaudeAppConnection.runAgent', () => {
  it('folds the system prompt into the first user turn and streams deltas', async () => {
    const { runtime, calls } = fakeRuntime(answer('Hello world'));
    const deltas: string[] = [];
    const result = await new ClaudeAppConnection({ runtime }).runAgent(
      spec({
        effort: 'max',
        messages: [
          { role: 'user', content: 'Part one.' },
          { role: 'user', content: [{ type: 'text', text: 'Part two.' }] },
        ],
        events: { onTextDelta: (d) => deltas.push(d) },
      }),
    );
    expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Hello world', fullText: 'Hello world', turns: 1, modelUsed: 'claude-opus-5-5' });
    expect(result.usage).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(deltas).toEqual(['Hel', 'lo world']);
    const [{ input, options }] = calls;
    expect(input).toEqual([{ role: 'user', content: '<instructions>\nYou build things.\n</instructions>\n\nPart one.\n\nPart two.' }]);
    expect(options).toMatchObject({ model: 'claude-opus-5-5', modelTier: 'complex', effort: 'high', cache: false });
    expect(options.signal).toBeDefined();
    expect(options).not.toHaveProperty('tools');
    expect(result.transcript).toEqual({
      adapter: 'claude-app',
      model: 'claude-opus-5-5',
      data: [...input, { role: 'assistant', content: 'Hello world' }],
    });
  });

  it('continues a transcript without folding the system prompt again', async () => {
    const { runtime, calls } = fakeRuntime(answer('Second'));
    const conn = new ClaudeAppConnection({ runtime });
    const resume = { adapter: 'claude-app' as const, model: 'claude-sonnet-5-5', data: [{ role: 'user', content: 'First' }, { role: 'assistant', content: 'Reply' }] };
    await conn.runAgent(spec({ model: 'claude-sonnet-5-5', resume, messages: [{ role: 'user', content: 'Again' }] }));
    expect(calls[0].input).toEqual([
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Reply' },
      { role: 'user', content: 'Again' },
    ]);
    expect(calls[0].options.modelTier).toBe('default');
  });

  it('refuses to send a conversation that ends with Claude', async () => {
    const { runtime, sample } = fakeRuntime(answer('x'));
    const resume = { adapter: 'claude-app' as const, model: 'm', data: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] };
    const result = await new ClaudeAppConnection({ runtime }).runAgent(spec({ resume, messages: [] }));
    expect(result.stopReason).toBe('error');
    expect(sample).not.toHaveBeenCalled();
  });

  it('passes tools through with validation, size limits and events', async () => {
    let tools: SampleTool[] = [];
    const { runtime } = fakeRuntime(async (_input, options) => {
      tools = options.tools ?? [];
      const ok = await tools[0].execute({ path: 'a.js', content: 'x' }, {});
      const invalid = await Promise.resolve(tools[0].execute({ path: 'a.js' }, {})).catch((e: Error) => e.message);
      const big = await tools[1].execute({}, {});
      return { text: `${String(ok)} | ${String(invalid)} | ${String(big).length}` };
    });
    const write: AgentTool = {
      name: 'write_file',
      description: 'd'.repeat(3000),
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      execute: vi.fn(async (input) => `Wrote ${String(input.path)}`),
    };
    const dump: AgentTool = { name: 'dump', description: 'Dump.', inputSchema: { type: 'object', properties: {} }, execute: async () => 'x'.repeat(100_000) };
    const starts: string[] = [];
    const ends: boolean[] = [];
    const result = await new ClaudeAppConnection({ runtime }).runAgent(
      spec({ tools: [write, dump], events: { onToolCallStart: (c) => starts.push(c.name), onToolCallEnd: (c) => ends.push(c.isError) } }),
    );
    expect(utf8Bytes(tools[0].description)).toBeLessThanOrEqual(1024);
    expect(tools[0].inputSchema).toEqual(write.inputSchema);
    const [ok, invalid, bigLength] = result.text.split(' | ');
    expect(ok).toBe('Wrote a.js');
    expect(invalid).toMatch(/^INVALID_JSON: your input for write_file was incomplete or invalid \(missing required "content"\)/);
    expect(Number(bigLength)).toBeLessThanOrEqual(32 * 1024);
    expect(write.execute).toHaveBeenCalledTimes(1);
    expect(starts).toEqual(['write_file', 'write_file', 'dump']);
    expect(ends).toEqual([false, true, false]);
  });

  it('reports tool failures to Claude by throwing', async () => {
    const { runtime } = fakeRuntime(async (_input, options) => {
      const message = await Promise.resolve(options.tools?.[0].execute({}, {})).catch((e: Error) => e.message);
      return { text: String(message) };
    });
    const broken: AgentTool = { name: 'broken', description: 'x', inputSchema: { type: 'object', properties: {} }, execute: async () => ({ text: 'it broke', isError: true }) };
    const result = await new ClaudeAppConnection({ runtime }).runAgent(spec({ tools: [broken] }));
    expect(result.text).toBe('it broke');
  });

  it('serialises tools that are not parallelSafe', async () => {
    let active = 0;
    let maxActive = 0;
    const slow: AgentTool = {
      name: 'slow',
      description: 'x',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return 'done';
      },
    };
    const { runtime } = fakeRuntime(async (_input, options) => {
      const tool = options.tools![0];
      await Promise.all([tool.execute({}, {}), tool.execute({}, {}), tool.execute({}, {})]);
      return { text: 'ok' };
    });
    await new ClaudeAppConnection({ runtime }).runAgent(spec({ tools: [slow] }));
    expect(maxActive).toBe(1);
  });

  it.each([
    [{ code: 'not_granted', message: 'no' }, 'not_granted'],
    [{ code: 'sampling_disabled', message: 'off' }, 'unavailable'],
    [{ code: 'capability_removed', message: 'gone' }, 'unavailable'],
    [{ code: 'rate_limited', reason: 'usage_limit', message: 'limit' }, 'rate_limited'],
    [{ code: 'prompt_too_large', message: 'big' }, 'too_large'],
    [{ code: 'upstream_error', message: 'oops' }, 'unknown'],
    [{ code: 'something_new', message: '?' }, 'unknown'],
  ])('maps %o to an error result (%s)', async (rejection, code) => {
    const { runtime } = fakeRuntime(async () => Promise.reject(rejection));
    const result = (await new ClaudeAppConnection({ runtime }).runAgent(spec())) as AgentResultDetails;
    expect(result.stopReason).toBe('error');
    expect(result.claudeError?.code).toBe(code);
    expect(result.error).toBeTruthy();
  });

  it('keeps partial text from a failed call', async () => {
    const { runtime } = fakeRuntime(async () => Promise.reject({ code: 'upstream_error', message: 'x', text: 'Half an ans' }));
    const result = await new ClaudeAppConnection({ runtime }).runAgent(spec());
    expect(result).toMatchObject({ stopReason: 'error', text: 'Half an ans' });
  });

  it('maps refusals and cancellations to stop reasons', async () => {
    const refused = fakeRuntime(async (_i, options) => {
      options.onText?.({ text: 'Partial' });
      return Promise.reject({ code: 'refused', message: 'declined', text: 'Partial' });
    });
    const r1 = await new ClaudeAppConnection({ runtime: refused.runtime }).runAgent(spec());
    expect(r1).toMatchObject({ stopReason: 'refusal', text: '' });
    expect((r1.transcript.data as SampleTurn[]).at(-1)?.role).toBe('user');

    const controller = new AbortController();
    const cancelled = fakeRuntime(async () => {
      controller.abort();
      return Promise.reject({ code: 'cancelled', message: 'cancelled' });
    });
    const r2 = await new ClaudeAppConnection({ runtime: cancelled.runtime }).runAgent(spec({ signal: controller.signal }));
    expect(r2.stopReason).toBe('cancelled');
  });

  it('enforces the prompt byte limit before calling', async () => {
    const { runtime, sample } = fakeRuntime(answer('x'), { maxPromptBytes: 64 });
    const conn = new ClaudeAppConnection({ runtime });
    const result = (await conn.runAgent(spec({ messages: [{ role: 'user', content: 'é'.repeat(40) }] }))) as AgentResultDetails;
    expect(result.stopReason).toBe('error');
    expect(result.claudeError?.code).toBe('too_large');
    expect(sample).not.toHaveBeenCalled();
    expect(conn.capabilities.maxInputBytes).toBe(64);
    await expect(conn.complete({ model: 'claude-opus-5-5', prompt: 'é'.repeat(40) })).rejects.toMatchObject({ code: 'too_large' });
  });

  it('sends images as Blobs when the runtime accepts them', async () => {
    const withImages = fakeRuntime(answer('ok'), { maxPromptBytes: 262_144, images: { maxCount: 1, maxInputBytes: 1000, mediaTypes: ['image/png'] } });
    const conn = new ClaudeAppConnection({ runtime: withImages.runtime });
    const notices: string[] = [];
    await conn.runAgent(
      spec({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Use these' },
              { type: 'image', mime: 'image/png', base64: btoa('png-bytes') },
              { type: 'image', mime: 'image/gif', base64: btoa('gif-bytes') },
            ],
          },
        ],
        events: { onNotice: (m) => notices.push(m) },
      }),
    );
    const images = withImages.calls[0].options.images ?? [];
    expect(images).toHaveLength(1);
    expect(images[0].type).toBe('image/png');
    expect(images[0].size).toBe(9);
    expect(notices[0]).toMatch(/1 image\(s\) couldn't be sent/);
    expect(conn.capabilities.inputImages).toBe(true);

    const noImages = fakeRuntime(answer('ok'));
    const conn2 = new ClaudeAppConnection({ runtime: noImages.runtime });
    await conn2.runAgent(spec({ messages: [{ role: 'user', content: [{ type: 'image', mime: 'image/png', base64: btoa('x') }, { type: 'text', text: 'hi' }] }] }));
    expect(noImages.calls[0].options).not.toHaveProperty('images');
    expect(conn2.capabilities.inputImages).toBe(false);
  });

  it('leaves `cache` out of calls with tools (they are never cached)', async () => {
    const { runtime, calls } = fakeRuntime(answer('ok'));
    const read: AgentTool = { name: 'read_file', description: 'Read.', inputSchema: { type: 'object', properties: {} }, execute: async () => 'x' };
    await new ClaudeAppConnection({ runtime }).runAgent(spec({ tools: [read] }));
    expect(calls[0].options.tools).toHaveLength(1);
    expect(calls[0].options).not.toHaveProperty('cache');
  });

  it('asks again without tools when this viewer cannot use them, and never sends tools again', async () => {
    const { runtime, calls } = fakeRuntime(async (input, options) => {
      if (options.tools?.length) return Promise.reject({ code: 'tools_unavailable', message: 'no tools here' });
      return answer('Built it.')(input, options);
    });
    const conn = new ClaudeAppConnection({ runtime });
    const read: AgentTool = { name: 'read_file', description: 'Read.', inputSchema: { type: 'object', properties: {} }, execute: async () => 'x' };
    const notices: string[] = [];
    const first = await conn.runAgent(spec({ tools: [read], events: { onNotice: (m) => notices.push(m) } }));
    expect(first).toMatchObject({ stopReason: 'end_turn', text: 'Built it.' });
    expect(calls).toHaveLength(2);
    expect(calls[1].options).not.toHaveProperty('tools');
    expect(calls[1].options.cache).toBe(false);
    expect(notices.some((n) => /can't use tools/.test(n))).toBe(true);
    expect(conn.capabilities.toolRounds).toBe(0);

    // Later calls (even ones that still pass tools) go out without them, in one call.
    await conn.runAgent(spec({ tools: [read] }));
    expect(calls).toHaveLength(3);
    expect(calls[2].options).not.toHaveProperty('tools');
    expect(conn.capabilities.toolRounds).toBe(0);
  });

  it('asks again without images when this viewer cannot send them; capabilities drop images', async () => {
    const limits = { maxPromptBytes: 262_144, images: { maxCount: 2, maxInputBytes: 1000, mediaTypes: ['image/png'] } };
    const { runtime, calls } = fakeRuntime(async (input, options) => {
      if (options.images?.length) return Promise.reject({ code: 'images_unavailable', message: 'no images' });
      return answer('ok')(input, options);
    }, limits);
    const conn = new ClaudeAppConnection({ runtime });
    const withImage = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Use this' }, { type: 'image' as const, mime: 'image/png' as const, base64: btoa('png') }] }];
    const result = await conn.runAgent(spec({ messages: withImage }));
    expect(result.stopReason).toBe('end_turn');
    expect(calls).toHaveLength(2);
    expect(calls[1].options).not.toHaveProperty('images');
    expect(conn.capabilities.inputImages).toBe(false);
    // The limits still list images, but this viewer can't send them: stays off.
    await conn.testConnection();
    expect(conn.capabilities.inputImages).toBe(false);

    // Later one-shot calls leave images out from the start.
    const res = await conn.complete({ model: 'claude-opus-5-5', prompt: withImage });
    expect(res.text).toBe('ok');
    expect(calls).toHaveLength(3);
    expect(calls[2].options).not.toHaveProperty('images');
  });

  it('a one-shot call with images that the runtime refuses turns images off without asking again', async () => {
    const limits = { maxPromptBytes: 262_144, images: { maxCount: 2, maxInputBytes: 1000, mediaTypes: ['image/png'] } };
    const { runtime, calls } = fakeRuntime(async () => Promise.reject({ code: 'images_unavailable', message: 'no images' }), limits);
    const conn = new ClaudeAppConnection({ runtime });
    const prompt = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Review' }, { type: 'image' as const, mime: 'image/png' as const, base64: btoa('png') }] }];
    const err: unknown = await conn.complete({ model: 'claude-opus-5-5', prompt }).catch((e: unknown) => e);
    expect(calls).toHaveLength(1);
    expect(isClaudeError(err) && err.code).toBe('unavailable');
    expect(isClaudeError(err) && err.hint).not.toMatch(/Open CodeVid inside the Claude app/);
    expect(conn.capabilities.inputImages).toBe(false);
  });

  it('does not ask again for other errors, or when the call carried no tools', async () => {
    const { runtime, calls } = fakeRuntime(async () => Promise.reject({ code: 'tools_unavailable', message: 'no tools' }));
    const conn = new ClaudeAppConnection({ runtime });
    const result = (await conn.runAgent(spec())) as AgentResultDetails;
    expect(calls).toHaveLength(1);
    expect(result.stopReason).toBe('error');
    expect(result.claudeError?.hint).not.toMatch(/Open CodeVid inside the Claude app/);
  });

  it('reports when the runtime answered with a tier instead of the model', async () => {
    const { runtime } = fakeRuntime(answer('ok', { modelApplied: false, modelTierApplied: 'default' }));
    const onModelFallback = vi.fn();
    const result = await new ClaudeAppConnection({ runtime }).runAgent(spec({ events: { onModelFallback } }));
    expect(result.modelUsed).toBe('claude-app:default');
    expect(onModelFallback).toHaveBeenCalledWith(expect.objectContaining({ from: 'claude-opus-5-5', to: 'claude-app:default' }));
  });

  it('asks for a tier only when the app chose the model, so Claude uses its newest one', async () => {
    const { runtime, calls } = fakeRuntime(answer('ok', { modelApplied: undefined }));
    const onModelFallback = vi.fn();
    const auto = spec({ model: 'claude-app:complex', events: { onModelFallback } });
    expect((await new ClaudeAppConnection({ runtime }).runAgent(auto)).modelUsed).toBe('claude-app:complex');
    expect(calls[0].options.modelTier).toBe('complex');
    expect(calls[0].options).not.toHaveProperty('model');
    await new ClaudeAppConnection({ runtime }).complete({ model: 'claude-app:quick', prompt: 'x' });
    expect(calls[1].options.modelTier).toBe('quick');
    expect(calls[1].options).not.toHaveProperty('model');
    expect(onModelFallback).not.toHaveBeenCalled();

    const named = fakeRuntime(answer('ok', { modelApplied: 'claude-opus-7' }));
    expect((await new ClaudeAppConnection({ runtime: named.runtime }).runAgent(auto)).modelUsed).toBe('claude-opus-7');
    const lower = fakeRuntime(answer('ok', { modelApplied: undefined, modelTierApplied: 'default' }));
    expect((await new ClaudeAppConnection({ runtime: lower.runtime }).runAgent(auto)).modelUsed).toBe('claude-app:default');
    expect(onModelFallback).toHaveBeenCalledTimes(1);
  });

  it('parses a final JSON answer when an output schema is given', async () => {
    const { runtime, calls } = fakeRuntime(answer('Done.\n```json\n{"ok":true}\n```'));
    const result = await new ClaudeAppConnection({ runtime }).runAgent(spec({ outputSchema: { type: 'object' } }));
    expect(result.output).toEqual({ ok: true });
    expect(calls[0].input.at(-1)?.content).toContain('JSON schema');
  });

  it('runs at most two calls at once', async () => {
    let active = 0;
    let maxActive = 0;
    const { runtime } = fakeRuntime(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return { text: 'ok' };
    });
    const conn = new ClaudeAppConnection({ runtime });
    await Promise.all([conn.runAgent(spec()), conn.runAgent(spec()), conn.runAgent(spec()), conn.complete({ model: 'claude-haiku-5-5', prompt: 'x' })]);
    expect(maxActive).toBe(2);
  });
});

describe('ClaudeAppConnection.complete', () => {
  it('asks for JSON in the prompt and parses it', async () => {
    const { runtime, calls } = fakeRuntime(answer('{"title":"Bouncy"}'));
    const deltas: string[] = [];
    const result = await new ClaudeAppConnection({ runtime }).complete({
      model: 'claude-haiku-5-5',
      system: 'Name it.',
      prompt: 'a bouncing ball video',
      jsonSchema: { type: 'object', properties: { title: { type: 'string' } } },
      onTextDelta: (d) => deltas.push(d),
    });
    expect(result).toMatchObject({ text: '{"title":"Bouncy"}', json: { title: 'Bouncy' }, stopReason: 'end_turn', modelUsed: 'claude-haiku-5-5' });
    expect(deltas.join('')).toBe('{"title":"Bouncy"}');
    expect(calls[0].options.modelTier).toBe('quick');
    expect(calls[0].input).toHaveLength(1);
    expect(calls[0].input[0].content).toMatch(/^<instructions>\nName it\.\n<\/instructions>\n\na bouncing ball video\n\n/);
  });

  it('throws ClaudeErrors', async () => {
    const { runtime } = fakeRuntime(async () => Promise.reject({ code: 'refused', message: 'no' }));
    const err: unknown = await new ClaudeAppConnection({ runtime }).complete({ model: 'claude-opus-5-5', prompt: 'x' }).catch((e: unknown) => e);
    expect(isClaudeError(err) && err.code).toBe('refused');
  });
});

describe('ClaudeAppConnection.testConnection', () => {
  it('uses the account only when asked to, with one tiny request', async () => {
    const { runtime, sample } = fakeRuntime(answer('OK'));
    const conn = new ClaudeAppConnection({ runtime });
    await expect(conn.testConnection()).resolves.toMatchObject({ ok: true });
    expect(sample).not.toHaveBeenCalled();
    await expect(conn.testConnection({ ask: true })).resolves.toMatchObject({ ok: true, message: 'Claude is ready.' });
    expect(sample).toHaveBeenCalledOnce();
    expect(sample.mock.calls[0][1]).toMatchObject({ modelTier: 'quick', effort: 'low', cache: false });
  });

  it('says how to be asked again when the viewer declines or closes the question', async () => {
    const refusals = [
      { code: 'not_granted', message: 'the viewer has not allowed Claude access for this artifact' },
      { code: 'upstream_error', message: "Claude access isn't confirmed for this artifact right now" }, // closed, on a phone
    ];
    for (const refusal of refusals) {
      const { runtime } = fakeRuntime(async () => Promise.reject(refusal));
      const r = await new ClaudeAppConnection({ runtime }).testConnection({ ask: true });
      expect(r).toMatchObject({ ok: false, message: "CodeVid isn't allowed to use Claude. Close it, open it again, and choose Allow when Claude asks." });
    }
    const { runtime } = fakeRuntime(async () => Promise.reject({ code: 'upstream_error', message: 'overloaded' }));
    await expect(new ClaudeAppConnection({ runtime }).testConnection({ ask: true })).resolves.toMatchObject({ message: expect.stringMatching(/temporary problem/) });
  });
});

describe('ClaudeAppConnection runtime loading', () => {
  it('reports unavailable when the runtime declines', async () => {
    const runtime: ClaudeRuntime = { use: vi.fn(async () => null) };
    const conn = new ClaudeAppConnection({ runtime });
    const test = await conn.testConnection();
    expect(test.ok).toBe(false);
    expect(test.message).toMatch(/Open CodeVid inside the Claude app/);
    const result = (await conn.runAgent(spec())) as AgentResultDetails;
    expect(result.claudeError?.code).toBe('unavailable');
    // A null answer is not cached: the next call asks again.
    expect(runtime.use).toHaveBeenCalledTimes(2);
  });

  it('times out a runtime that never answers, then uses a late answer', async () => {
    let resolveUse!: (v: unknown) => void;
    const runtime: ClaudeRuntime = { use: vi.fn(() => new Promise((r) => (resolveUse = r))) };
    const conn = new ClaudeAppConnection({ runtime, useTimeoutMs: 10 });
    await expect(conn.testConnection()).resolves.toMatchObject({ ok: false, message: expect.stringMatching(/taking too long/) });
    const { sample } = fakeRuntime(answer('late but fine'));
    resolveUse(sample);
    await expect(conn.testConnection()).resolves.toMatchObject({ ok: true });
    expect(runtime.use).toHaveBeenCalledTimes(1);
  });

  it('uses the global window.claude by default and detects it', async () => {
    expect(await detectClaudeApp()).toBe(false);
    const { runtime } = fakeRuntime(answer('hi'));
    (globalThis as { claude?: unknown }).claude = runtime;
    expect(await detectClaudeApp()).toBe(true);
    const result = await new ClaudeAppConnection().runAgent(spec());
    expect(result.text).toBe('hi');
  });

  it('lists the built-in catalogue', async () => {
    const { runtime } = fakeRuntime(answer('x'));
    const models = await new ClaudeAppConnection({ runtime }).listModels();
    // First what Auto uses ("the newest of a tier"), then the models a user can pick.
    expect(models.filter((m) => m.newestOfTier).map((m) => m.id)).toEqual(['claude-app:complex', 'claude-app:default', 'claude-app:quick']);
    expect(models.filter((m) => !m.newestOfTier).map((m) => m.id)).toEqual(KNOWN_MODELS.map((m) => m.id));
    expect((['max', 'balanced', 'fast'] as const).map((tier) => pickModelForTier(models, tier)?.id)).toEqual(['claude-app:complex', 'claude-app:default', 'claude-app:quick']);
    expect(models.every((m) => m.source === 'known')).toBe(true);
    // The runtime takes no effort above high.
    expect(effortChoices(models, 'auto')).toEqual(['low', 'medium', 'high']);
    expect(effortChoices(models, 'claude-opus-5-6')).toEqual(['low', 'medium', 'high']);
  });
});

describe('Claude-app helpers', () => {
  it('turns whole-text updates into deltas', () => {
    const deltas: string[] = [];
    const reset = vi.fn();
    const onText = textDeltas((d) => deltas.push(d), reset);
    onText({ text: 'He' });
    onText({ text: 'Hello' });
    onText({ text: 'Hello' });
    onText({ text: 'Bye' });
    expect(deltas).toEqual(['He', 'llo', 'Bye']);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('maps tiers and efforts', () => {
    expect(tierFor('claude-opus-5-5', 'agent')).toBe('complex');
    expect(tierFor('claude-fable-5-2', 'agent')).toBe('complex');
    expect(tierFor('claude-sonnet-5-5', 'agent')).toBe('default');
    expect(tierFor('claude-haiku-5-5', 'agent')).toBe('default');
    expect(tierFor('claude-haiku-5-5', 'complete')).toBe('quick');
    expect(appEffort('xhigh')).toBe('high');
    expect(appEffort('max')).toBe('high');
    expect(appEffort('low')).toBe('low');
    expect(appEffort(undefined)).toBeUndefined();
  });

  it('folds the system prompt and fits schemas', () => {
    expect(foldSystem([{ role: 'assistant', content: 'x' }], 'Rules')).toEqual([
      { role: 'user', content: '<instructions>\nRules\n</instructions>' },
      { role: 'assistant', content: 'x' },
    ]);
    const huge = {
      type: 'object' as const,
      properties: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { type: 'string', description: 'long '.repeat(40) }])),
      required: ['p0'],
    };
    const fitted = fitSchema(huge);
    expect(fitted).toBeDefined();
    expect(utf8Bytes(JSON.stringify(fitted))).toBeLessThanOrEqual(4096);
    expect((fitted as { properties: Record<string, unknown> }).properties.p0).toEqual({ type: 'string' });
  });

  it('clips by UTF-8 bytes', () => {
    const clipped = clipBytes('ééééé', 6, '…');
    expect(utf8Bytes(clipped)).toBeLessThanOrEqual(6);
    expect(clipped.endsWith('…')).toBe(true);
    expect(clipBytes('short', 100)).toBe('short');
  });
});
