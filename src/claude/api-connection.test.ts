import { APIConnectionError, APIError, APIUserAbortError, AnthropicError } from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import type { AgentEvents, AgentRunSpec, AgentTool, ToolExecContext, ToolOutput } from '../services';
import type { Settings } from '../types';
import type { AgentResultDetails } from './agent-loop';
import { ApiConnection } from './api-connection';
import { ClaudeAppConnection } from './app-connection';
import { isClaudeError } from './errors';
import { createConnection } from './index';
import type { ApiModelRecord } from './model-map';
import { FALLBACK_BETA } from './request';
import type {
  AnthropicLike,
  MessageStreamLike,
  WireRequest,
  WireRequestOptions,
  WireResponse,
  WireResponseBlock,
  WireStreamEvent,
  WireUsage,
} from './wire';

// ─────────────────────────── scripted fake SDK client ───────────────────────────

interface Script {
  events?: WireStreamEvent[];
  message?: Partial<WireResponse>;
  /** finalMessage() rejects with this after the events. */
  error?: unknown;
  /** Emit 'connect' first (default true). */
  connect?: boolean;
  /** Never finish until aborted. */
  hang?: boolean;
}

interface Recorded {
  body: WireRequest;
  beta: boolean;
  signal?: AbortSignal;
}

class FakeStream implements MessageStreamLike {
  private readonly connectListeners: (() => void)[] = [];
  private readonly eventListeners: ((e: WireStreamEvent) => void)[] = [];

  constructor(
    private readonly script: Script,
    private readonly signal: AbortSignal | undefined,
  ) {}

  on(event: string, listener: (e: WireStreamEvent) => void): this {
    if (event === 'connect') this.connectListeners.push(listener as () => void);
    else if (event === 'streamEvent') this.eventListeners.push(listener);
    return this;
  }

  async finalMessage(): Promise<WireResponse> {
    await Promise.resolve();
    if (this.signal?.aborted) throw new APIUserAbortError();
    if (this.script.connect !== false) for (const l of this.connectListeners) l();
    for (const event of this.script.events ?? []) for (const l of this.eventListeners) l(event);
    if (this.script.hang) {
      await new Promise((_, reject) => {
        if (this.signal?.aborted) reject(new APIUserAbortError());
        this.signal?.addEventListener('abort', () => reject(new APIUserAbortError()), { once: true });
      });
    }
    if (this.script.error !== undefined) throw this.script.error;
    return {
      model: 'claude-opus-5-5',
      content: [],
      stop_reason: 'end_turn',
      stop_details: null,
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      ...this.script.message,
    };
  }

  abort(): void {}
}

class FakeClient implements AnthropicLike {
  readonly requests: Recorded[] = [];
  modelRecords: ApiModelRecord[] = [];
  modelsError: unknown;

  constructor(private readonly scripts: (Script | ((body: WireRequest) => Script))[] = []) {}

  readonly messages = { stream: (body: unknown, options?: WireRequestOptions) => this.next(body as WireRequest, false, options) };
  readonly beta = { messages: { stream: (body: WireRequest, options?: WireRequestOptions) => this.next(body, true, options) } };
  readonly models = {
    list: (_params?: { limit?: number }, _options?: WireRequestOptions): AsyncIterable<ApiModelRecord> => {
      const records = this.modelRecords;
      const error = this.modelsError;
      return {
        async *[Symbol.asyncIterator]() {
          if (error) throw error;
          yield* records;
        },
      };
    },
  };

  push(...scripts: (Script | ((body: WireRequest) => Script))[]): this {
    this.scripts.push(...scripts);
    return this;
  }

  private next(body: WireRequest, beta: boolean, options?: WireRequestOptions): FakeStream {
    // Snapshot: the loop keeps appending to the same messages array.
    this.requests.push({ body: JSON.parse(JSON.stringify(body)) as WireRequest, beta, signal: options?.signal });
    const script = this.scripts.shift();
    if (!script) throw new Error('FakeClient: no scripted response left');
    return new FakeStream(typeof script === 'function' ? script(body) : script, options?.signal);
  }
}

// ─────────────────────────── response builders ───────────────────────────

const start = (index: number, block: WireStreamEvent['content_block']): WireStreamEvent => ({ type: 'content_block_start', index, content_block: block });
const delta = (index: number, d: WireStreamEvent['delta']): WireStreamEvent => ({ type: 'content_block_delta', index, delta: d });
const usage = (input = 10, output = 5, cacheRead = 0, cacheWrite = 0): WireUsage => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

interface ToolUseSpec {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

function turn(parts: { thinking?: string; text?: string; tools?: ToolUseSpec[]; stop?: string; model?: string; usage?: WireUsage; extra?: WireResponseBlock[] }): Script {
  const content: WireResponseBlock[] = [...(parts.extra ?? [])];
  const events: WireStreamEvent[] = [];
  if (parts.thinking) {
    const i = content.length;
    content.push({ type: 'thinking', thinking: parts.thinking, signature: `sig-${parts.thinking}` } as WireResponseBlock);
    events.push(start(i, { type: 'thinking' }), delta(i, { type: 'thinking_delta', thinking: parts.thinking }));
  }
  if (parts.text) {
    const i = content.length;
    content.push({ type: 'text', text: parts.text, citations: null } as WireResponseBlock);
    const mid = Math.ceil(parts.text.length / 2);
    events.push(start(i, { type: 'text' }), delta(i, { type: 'text_delta', text: parts.text.slice(0, mid) }), delta(i, { type: 'text_delta', text: parts.text.slice(mid) }));
  }
  for (const tool of parts.tools ?? []) {
    const i = content.length;
    content.push({ type: 'tool_use', id: tool.id, name: tool.name, input: tool.input } as WireResponseBlock);
    const json = JSON.stringify(tool.input);
    events.push(start(i, { type: 'tool_use', id: tool.id, name: tool.name }), delta(i, { type: 'input_json_delta', partial_json: json.slice(0, 5) }), delta(i, { type: 'input_json_delta', partial_json: json.slice(5) }));
  }
  return {
    events,
    message: {
      model: parts.model ?? 'claude-opus-5-5',
      content,
      stop_reason: parts.stop ?? (parts.tools?.length ? 'tool_use' : 'end_turn'),
      usage: parts.usage ?? usage(),
    },
  };
}

// ─────────────────────────── spec helpers ───────────────────────────

function writeTool(
  execute: AgentTool['execute'] = vi.fn(async (input: Record<string, unknown>): Promise<ToolOutput> => `Wrote ${String(input.path)}`),
  extra: Partial<AgentTool> = {},
): AgentTool {
  return {
    name: 'write_file',
    description: 'Write a project file.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    execute,
    ...extra,
  };
}

function spec(over: Partial<AgentRunSpec> = {}): AgentRunSpec {
  return {
    agentId: 'builder-1',
    role: 'builder',
    model: 'claude-opus-5-5',
    system: 'You build things.',
    messages: [{ role: 'user', content: 'Make a bouncing ball.' }],
    tools: [],
    maxTurns: 10,
    signal: new AbortController().signal,
    ...over,
  };
}

function connection(client: FakeClient, opts: { refusalFallback?: boolean; apiKey?: string } = {}): ApiConnection {
  return new ApiConnection({ apiKey: opts.apiKey ?? 'sk-ant-test-key-123456', client, refusalFallback: opts.refusalFallback, retryDelayMs: 0 });
}

function recorder() {
  const log: string[] = [];
  const events: Required<Pick<AgentEvents, 'onTurnStart' | 'onTextDelta' | 'onThinkingDelta' | 'onToolCallStart' | 'onToolInputDelta' | 'onToolCallEnd' | 'onUsage' | 'onModelFallback' | 'onNotice'>> & {
    onStreamRetry: (turn: number, attempt: number) => void;
  } = {
    onTurnStart: vi.fn((t: number) => log.push(`turn ${t}`)),
    onTextDelta: vi.fn((t: string) => log.push(`text ${t}`)),
    onThinkingDelta: vi.fn((t: string) => log.push(`thinking ${t}`)),
    onToolCallStart: vi.fn((c: { id: string; name: string }) => log.push(`start ${c.id}`)),
    onToolInputDelta: vi.fn(),
    onToolCallEnd: vi.fn((c: { id: string; isError: boolean }) => log.push(`end ${c.id}${c.isError ? ' error' : ''}`)),
    onUsage: vi.fn(),
    onModelFallback: vi.fn(),
    onNotice: vi.fn(),
    onStreamRetry: vi.fn(),
  };
  return { events, log };
}

type Content = { type: string; [k: string]: unknown }[];
const contentOf = (r: Recorded, index: number) => r.body.messages[index].content as unknown as Content;

// ─────────────────────────── tests ───────────────────────────

describe('ApiConnection.runAgent', () => {
  it('streams a text answer and sends a cache-friendly, thinking-enabled request', async () => {
    const client = new FakeClient([turn({ thinking: 'plan', text: 'Here is your ball.' })]);
    const { events, log } = recorder();
    const result = await connection(client).runAgent(spec({ effort: 'xhigh', events }));

    expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Here is your ball.', fullText: 'Here is your ball.', turns: 1, modelUsed: 'claude-opus-5-5' });
    expect(result.usage).toEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
    expect(log).toEqual(['turn 1', 'thinking plan', 'text Here is y', 'text our ball.']);
    expect(events.onUsage).toHaveBeenCalledWith({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-5-5');

    const [{ body, beta }] = client.requests;
    expect(beta).toBe(true);
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 128_000,
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'xhigh' },
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: 'You build things.', cache_control: { type: 'ephemeral' } }],
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
    expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Make a bouncing ball.' }] }]);
    for (const banned of ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools']) expect(body).not.toHaveProperty(banned);
    expect(result.transcript).toMatchObject({ adapter: 'api', model: 'claude-opus-5-5' });
    expect((result.transcript.data as unknown[]).length).toBe(2);
  });

  it('uses the GA endpoint when no beta is needed and sends the default effort explicitly', async () => {
    const client = new FakeClient([turn({ text: 'ok', model: 'claude-haiku-5-5' })]);
    await connection(client).runAgent(spec({ model: 'claude-haiku-5-5' }));
    const [{ body, beta }] = client.requests;
    expect(beta).toBe(false);
    expect(body).not.toHaveProperty('betas');
    expect(body).not.toHaveProperty('fallbacks');
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('honours refusalFallback: false', async () => {
    const client = new FakeClient([turn({ text: 'ok' })]);
    await connection(client, { refusalFallback: false }).runAgent(spec());
    expect(client.requests[0].beta).toBe(false);
    expect(client.requests[0].body).not.toHaveProperty('fallbacks');
  });

  it('runs budget-only models without thinking or effort', async () => {
    const client = new FakeClient([turn({ text: 'ok', model: 'claude-haiku-4-5' })]);
    await connection(client).runAgent(spec({ model: 'claude-haiku-4-5', effort: 'max' }));
    const { body } = client.requests[0];
    expect(body).not.toHaveProperty('thinking');
    expect(body).not.toHaveProperty('output_config');
    expect(body.max_tokens).toBe(64_000);
  });

  it('omits thinking when spec.thinking is false (never sends disabled)', async () => {
    const client = new FakeClient([turn({ text: 'ok' })]);
    await connection(client).runAgent(spec({ thinking: false, effort: 'low' }));
    expect(client.requests[0].body).not.toHaveProperty('thinking');
    expect(client.requests[0].body.output_config).toEqual({ effort: 'low' });
  });

  it('runs tools, answers with tool_results and continues', async () => {
    const execute = vi.fn(async (input: Record<string, unknown>, _ctx: ToolExecContext) => `Wrote ${String(input.path)}`);
    const client = new FakeClient([
      turn({ text: 'Writing.', tools: [{ id: 'tu_1', name: 'write_file', input: { path: 'scene.js', content: 'CV.start()' } }] }),
      turn({ text: 'Done!' }),
    ]);
    const { events, log } = recorder();
    const result = await connection(client).runAgent(spec({ tools: [writeTool(execute)], events }));

    expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Done!', fullText: 'Writing.\n\nDone!', turns: 2 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toEqual({ path: 'scene.js', content: 'CV.start()' });
    expect(execute.mock.calls[0][1]).toMatchObject({ agentId: 'builder-1', toolUseId: 'tu_1' });
    expect(log).toEqual(['turn 1', 'text Writ', 'text ing.', 'start tu_1', 'end tu_1', 'turn 2', 'text Don', 'text e!']);
    expect(events.onToolInputDelta).toHaveBeenCalledWith('tu_1', '{"pat');
    const end = (events.onToolCallEnd as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(end).toMatchObject({ id: 'tu_1', name: 'write_file', output: 'Wrote scene.js', isError: false });
    expect(end.ms).toBeGreaterThanOrEqual(0);

    const first = client.requests[0].body;
    expect(first.tools).toEqual([
      { name: 'write_file', description: 'Write a project file.', input_schema: writeTool().inputSchema, eager_input_streaming: true },
    ]);
    const second = client.requests[1];
    expect(second.body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(contentOf(second, 2)).toEqual([{ type: 'tool_result', tool_use_id: 'tu_1', content: [{ type: 'text', text: 'Wrote scene.js' }] }]);
    expect(result.usage).toEqual({ input: 20, output: 10, cacheRead: 0, cacheWrite: 0 });
  });

  it('answers invalid tool input with INVALID_JSON instead of running the tool', async () => {
    const execute = vi.fn(async () => 'never');
    const client = new FakeClient([turn({ tools: [{ id: 'tu_1', name: 'write_file', input: { path: 'a.js' } }] }), turn({ text: 'Retried.' })]);
    const { events } = recorder();
    await connection(client).runAgent(spec({ tools: [writeTool(execute)], events }));
    expect(execute).not.toHaveBeenCalled();
    const [result] = contentOf(client.requests[1], 2);
    expect(result).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1', is_error: true });
    expect((result.content as { text: string }[])[0].text).toBe(
      'INVALID_JSON: your input for write_file was incomplete or invalid (missing required "content"). Re-send it; split large files into several smaller write/edit calls.',
    );
    expect(events.onToolCallEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 'tu_1', isError: true }));
  });

  it('reports unknown tools and tool exceptions as is_error results', async () => {
    const client = new FakeClient([
      turn({
        tools: [
          { id: 'a', name: 'nope', input: {} },
          { id: 'b', name: 'write_file', input: { path: 'x', content: 'y' } },
        ],
      }),
      turn({ text: 'ok' }),
    ]);
    const failing = writeTool(vi.fn(async () => Promise.reject(new Error('disk full'))));
    await connection(client).runAgent(spec({ tools: [failing] }));
    const results = contentOf(client.requests[1], 2) as unknown as { tool_use_id: string; is_error?: boolean; content: { text: string }[] }[];
    expect(results.map((r) => r.tool_use_id)).toEqual(['a', 'b']);
    expect(results[0].content[0].text).toMatch(/^UNKNOWN_TOOL: there is no tool named "nope"/);
    expect(results[1]).toMatchObject({ is_error: true, content: [{ type: 'text', text: 'Tool error: disk full' }] });
  });

  it('returns tool images to vision models', async () => {
    const shot = vi.fn(async (): Promise<ToolOutput> => ({ text: 'Frame at 1s', images: [{ mime: 'image/jpeg', base64: 'AAAA' }] }));
    const tool: AgentTool = { name: 'capture', description: 'Capture a frame.', inputSchema: { type: 'object', properties: {} }, execute: shot };
    const client = new FakeClient([turn({ tools: [{ id: 'c1', name: 'capture', input: {} }] }), turn({ text: 'Looks good.' })]);
    await connection(client).runAgent(spec({ tools: [tool] }));
    expect(contentOf(client.requests[1], 2)[0].content).toEqual([
      { type: 'text', text: 'Frame at 1s' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
    ]);
  });

  it('runs parallelSafe calls concurrently and the rest one at a time, results in call order', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read: AgentTool = {
      name: 'read_file',
      description: 'Read.',
      parallelSafe: true,
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      execute: async (input) => {
        order.push(`read ${String(input.path)} start`);
        if (input.path === 'a') await gate;
        order.push(`read ${String(input.path)} end`);
        if (input.path === 'b') release();
        return `contents of ${String(input.path)}`;
      },
    };
    const write = writeTool(
      vi.fn(async (input: Record<string, unknown>) => {
        order.push(`write ${String(input.path)}`);
        return 'ok';
      }),
    );
    const client = new FakeClient([
      turn({
        tools: [
          { id: '1', name: 'read_file', input: { path: 'a' } },
          { id: '2', name: 'read_file', input: { path: 'b' } },
          { id: '3', name: 'write_file', input: { path: 'c', content: '.' } },
          { id: '4', name: 'write_file', input: { path: 'd', content: '.' } },
        ],
      }),
      turn({ text: 'ok' }),
    ]);
    await connection(client).runAgent(spec({ tools: [read, write] }));
    // b finished while a was still waiting: they ran concurrently; writes ran after, in order.
    expect(order).toEqual(['read a start', 'read b start', 'read b end', 'read a end', 'write c', 'write d']);
    expect(contentOf(client.requests[1], 2).map((r) => r.tool_use_id)).toEqual(['1', '2', '3', '4']);
  });

  it('never runs a tool call cut off by max_tokens, asks for smaller pieces and continues', async () => {
    const execute = vi.fn(async (input: Record<string, unknown>) => `Wrote ${String(input.path)}`);
    const client = new FakeClient([
      turn({
        tools: [
          { id: 'ok1', name: 'write_file', input: { path: 'small.js', content: 'x' } },
          { id: 'cut', name: 'write_file', input: { path: 'big.js' } },
        ],
        stop: 'max_tokens',
      }),
      turn({ text: 'Split it.' }),
    ]);
    const { events } = recorder();
    const result = await connection(client).runAgent(spec({ tools: [writeTool(execute)], events }));
    expect(result.stopReason).toBe('end_turn');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatchObject({ path: 'small.js' });
    const results = contentOf(client.requests[1], 2) as unknown as { tool_use_id: string; is_error?: boolean; content: { text: string }[] }[];
    expect(results[0]).toMatchObject({ tool_use_id: 'ok1' });
    expect(results[0].is_error).toBeUndefined();
    expect(results[1]).toMatchObject({ tool_use_id: 'cut', is_error: true });
    expect(results[1].content[0].text).toMatch(/^MAX_TOKENS: your write_file call was cut off/);
    expect(events.onToolCallEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 'cut', isError: true }));
  });

  it('stops with max_tokens when a text answer hits the limit', async () => {
    const client = new FakeClient([turn({ text: 'Long answer…', stop: 'max_tokens' })]);
    const result = await connection(client).runAgent(spec({ maxTokens: 100 }));
    expect(result).toMatchObject({ stopReason: 'max_tokens', text: 'Long answer…' });
    expect(client.requests[0].body.max_tokens).toBe(100);
  });

  it('stops at once on a refusal with its category and explanation', async () => {
    const execute = vi.fn(async () => 'never');
    const script = turn({ text: 'Partial', tools: [{ id: 't', name: 'write_file', input: { path: 'a', content: 'b' } }], stop: 'refusal' });
    script.message!.stop_details = { category: 'cyber', explanation: 'Declined for safety.' };
    const client = new FakeClient([script]);
    const { events } = recorder();
    const result = await connection(client).runAgent(spec({ tools: [writeTool(execute)], events }));
    expect(result).toMatchObject({ stopReason: 'refusal', text: '', refusal: { category: 'cyber', explanation: 'Declined for safety.' } });
    expect(execute).not.toHaveBeenCalled();
    expect(events.onToolCallEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 't', isError: true }));
    // The refused partial is not kept in the conversation.
    expect((result.transcript.data as { role: string }[]).map((m) => m.role)).toEqual(['user']);
  });

  it('re-sends a paused turn as is', async () => {
    const client = new FakeClient([turn({ text: 'Working…', stop: 'pause_turn' }), turn({ text: 'Finished.' })]);
    const result = await connection(client).runAgent(spec());
    expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Finished.', turns: 2 });
    const second = client.requests[1].body.messages;
    expect(second.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(second[1].content).toEqual([{ type: 'text', text: 'Working…', citations: null }]);
  });

  it('cancels a streaming turn', async () => {
    const controller = new AbortController();
    const client = new FakeClient([{ hang: true, events: [start(0, { type: 'text' }), delta(0, { type: 'text_delta', text: 'Hel' })] }]);
    const running = connection(client).runAgent(spec({ signal: controller.signal }));
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    const result = await running;
    expect(result.stopReason).toBe('cancelled');
    expect(client.requests).toHaveLength(1);
  });

  it('cancels during tool execution and keeps the conversation resumable', async () => {
    const controller = new AbortController();
    const slow = writeTool(
      vi.fn(
        () =>
          new Promise<ToolOutput>((resolve) => {
            // Ignores the signal on purpose: the loop must not wait for it.
            setTimeout(() => resolve('late'), 1000);
          }),
      ),
    );
    const client = new FakeClient([turn({ tools: [{ id: 'w', name: 'write_file', input: { path: 'a', content: 'b' } }] })]);
    const running = connection(client).runAgent(spec({ tools: [slow], signal: controller.signal }));
    await new Promise((r) => setTimeout(r, 10));
    controller.abort();
    const result = await running;
    expect(result.stopReason).toBe('cancelled');
    const data = result.transcript.data as { role: string; content: Content }[];
    expect(data.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(data[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'w', is_error: true });
  });

  it('returns cancelled without a request when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = new FakeClient([]);
    const result = await connection(client).runAgent(spec({ signal: controller.signal }));
    expect(result).toMatchObject({ stopReason: 'cancelled', turns: 0 });
    expect(client.requests).toHaveLength(0);
  });

  it('keeps the conversation append-only, thinking blocks unchanged', async () => {
    const tool = writeTool();
    const client = new FakeClient([
      turn({ thinking: 'first', tools: [{ id: 'a', name: 'write_file', input: { path: '1', content: '1' } }] }),
      turn({ thinking: 'second', tools: [{ id: 'b', name: 'write_file', input: { path: '2', content: '2' } }] }),
      turn({ thinking: 'third', text: 'All done.' }),
    ]);
    const result = await connection(client).runAgent(spec({ tools: [tool] }));
    const bodies = client.requests.map((r) => r.body.messages);
    for (let i = 1; i < bodies.length; i++) {
      expect(bodies[i].slice(0, bodies[i - 1].length)).toEqual(bodies[i - 1]);
    }
    expect((bodies[2][1].content as Content)[0]).toEqual({ type: 'thinking', thinking: 'first', signature: 'sig-first' });
    const data = result.transcript.data as unknown[];
    expect(data.slice(0, bodies[2].length)).toEqual(bodies[2]);
    expect(data).toHaveLength(6);
  });

  it('resumes a transcript, merging new user text into a trailing tool_result turn', async () => {
    const client = new FakeClient([turn({ tools: [{ id: 'w', name: 'write_file', input: { path: 'a', content: 'b' } }] }), turn({ text: 'Fixed.' })]);
    const conn = connection(client);
    const first = await conn.runAgent(spec({ tools: [writeTool()], maxTurns: 1 }));
    expect(first.stopReason).toBe('max_turns');
    const before = JSON.stringify(first.transcript.data);

    await conn.runAgent(spec({ tools: [writeTool()], resume: first.transcript, messages: [{ role: 'user', content: 'Also make it red.' }] }));
    const messages = client.requests[1].body.messages;
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    const merged = messages[2].content as Content;
    expect(merged.map((b) => b.type)).toEqual(['tool_result', 'text']);
    expect(merged[1]).toEqual({ type: 'text', text: 'Also make it red.' });
    // The earlier result's transcript was not mutated.
    expect(JSON.stringify(first.transcript.data)).toBe(before);
  });

  it('answers tool calls left unanswered in a resumed transcript', async () => {
    const resume = {
      adapter: 'api' as const,
      model: 'claude-opus-5-5',
      data: [
        { role: 'user', content: [{ type: 'text', text: 'Go' }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'orphan', name: 'write_file', input: {} }] },
      ],
    };
    const client = new FakeClient([turn({ text: 'ok' })]);
    await connection(client).runAgent(spec({ resume, messages: [{ role: 'user', content: 'Continue.' }] }));
    const last = contentOf(client.requests[0], 2);
    expect(last[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'orphan', is_error: true });
    expect(last[1]).toEqual({ type: 'text', text: 'Continue.' });
  });

  it('starts fresh (with a notice) from a transcript of another adapter', async () => {
    const client = new FakeClient([turn({ text: 'ok' })]);
    const { events } = recorder();
    await connection(client).runAgent(spec({ events, resume: { adapter: 'claude-app', model: 'x', data: [{ role: 'user', content: 'hi' }] } }));
    expect(events.onNotice).toHaveBeenCalledWith(expect.stringMatching(/starts fresh/), 'warn');
    expect(client.requests[0].body.messages).toHaveLength(1);
  });

  it('sums usage over turns and reports each turn', async () => {
    const client = new FakeClient([
      turn({ tools: [{ id: 'a', name: 'write_file', input: { path: '1', content: '1' } }], usage: usage(100, 50, 1000, 200) }),
      turn({ text: 'done', usage: usage(20, 10, 1200, 0) }),
    ]);
    const { events } = recorder();
    const result = await connection(client).runAgent(spec({ tools: [writeTool()], events }));
    expect(result.usage).toEqual({ input: 120, output: 60, cacheRead: 2200, cacheWrite: 200 });
    expect(events.onUsage).toHaveBeenCalledTimes(2);
    expect(events.onUsage).toHaveBeenNthCalledWith(1, { input: 100, output: 50, cacheRead: 1000, cacheWrite: 200 }, 'claude-opus-5-5');
  });

  it('stops after maxTurns, with the last tool results appended', async () => {
    const client = new FakeClient([
      turn({ tools: [{ id: 'a', name: 'write_file', input: { path: '1', content: '1' } }] }),
      turn({ tools: [{ id: 'b', name: 'write_file', input: { path: '2', content: '2' } }] }),
    ]);
    const result = await connection(client).runAgent(spec({ tools: [writeTool()], maxTurns: 2 }));
    expect(result).toMatchObject({ stopReason: 'max_turns', turns: 2 });
    expect((result.transcript.data as { role: string }[]).at(-1)?.role).toBe('user');
  });

  it('re-sends a stream that dropped mid-way, at most twice', async () => {
    const dropped = (): Script => ({ events: [start(0, { type: 'text' }), delta(0, { type: 'text_delta', text: 'Hal' })], error: new APIConnectionError({ message: 'network lost' }) });
    const client = new FakeClient([dropped(), dropped(), turn({ text: 'Hello again' })]);
    const { events } = recorder();
    const result = await connection(client).runAgent(spec({ events }));
    expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Hello again', turns: 1 });
    expect(client.requests).toHaveLength(3);
    expect(events.onStreamRetry).toHaveBeenCalledTimes(2);
    expect(events.onNotice).toHaveBeenCalledWith(expect.stringMatching(/dropped/), 'warn');
    expect(events.onTurnStart).toHaveBeenCalledTimes(3);

    const failing = new FakeClient([dropped(), dropped(), dropped()]);
    const failed = await connection(failing).runAgent(spec());
    expect(failed.stopReason).toBe('error');
    expect(failed.error).toMatch(/Couldn't reach the Claude API/);
    expect(failing.requests).toHaveLength(3);
  });

  it('re-sends garbled streams and in-stream overload errors, but not before the stream opened', async () => {
    const garbled = new AnthropicError('Unexpected token');
    (garbled as { cause?: unknown }).cause = new SyntaxError('Unexpected token');
    const overloaded = new APIError(undefined, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', undefined, 'overloaded_error');
    const client = new FakeClient([{ error: garbled }, { error: overloaded }, turn({ text: 'ok' })]);
    expect((await connection(client).runAgent(spec())).stopReason).toBe('end_turn');
    expect(client.requests).toHaveLength(3);

    // A connection error before 'connect' was already retried by the SDK itself.
    const early = new FakeClient([{ connect: false, error: new APIConnectionError({ message: 'offline' }) }]);
    const result = await connection(early).runAgent(spec());
    expect(result.stopReason).toBe('error');
    expect(early.requests).toHaveLength(1);
  });

  it('never retries HTTP errors and maps them to friendly messages without the key', async () => {
    const key = 'sk-ant-api03-VERYSECRETKEY-xyz';
    const unauthorized = APIError.generate(401, { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${key}` } }, undefined, new Headers());
    const client = new FakeClient([{ connect: false, error: unauthorized }]);
    const result = (await connection(client, { apiKey: key }).runAgent(spec())) as AgentResultDetails;
    expect(result.stopReason).toBe('error');
    expect(result.error).toBe('Your API key was rejected. Check your API key in Settings.');
    expect(result.claudeError?.code).toBe('auth');
    expect(JSON.stringify(result)).not.toContain('VERYSECRETKEY');
    expect(client.requests).toHaveLength(1);
  });

  it('drops eager tool-input streaming once when an endpoint rejects it, and remembers', async () => {
    const rejected = APIError.generate(
      400,
      { type: 'error', error: { type: 'invalid_request_error', message: 'tools.0.eager_input_streaming: Extra inputs are not permitted' } },
      undefined,
      new Headers(),
    );
    const client = new FakeClient([{ connect: false, error: rejected }, turn({ text: 'ok' }), turn({ text: 'again' })]);
    const conn = connection(client);
    const { events } = recorder();
    expect((await conn.runAgent(spec({ tools: [writeTool()], events }))).stopReason).toBe('end_turn');
    expect(client.requests[0].body.tools?.[0]).toHaveProperty('eager_input_streaming', true);
    expect(client.requests[1].body.tools?.[0]).not.toHaveProperty('eager_input_streaming');
    expect(events.onNotice).toHaveBeenCalledWith(expect.stringMatching(/streamed tool input/), 'info');
    await conn.runAgent(spec({ tools: [writeTool()] }));
    expect(client.requests[2].body.tools?.[0]).not.toHaveProperty('eager_input_streaming');
  });

  it('keeps adaptive thinking but drops summaries when a model rejects thinking.display, per model', async () => {
    const rejected = APIError.generate(
      400,
      { type: 'error', error: { type: 'invalid_request_error', message: 'thinking.adaptive.display: Extra inputs are not permitted' } },
      undefined,
      new Headers(),
    );
    const client = new FakeClient([{ connect: false, error: rejected }, turn({ text: 'ok' }), turn({ text: 'again' }), turn({ text: 'other' })]);
    const conn = connection(client);
    expect((await conn.runAgent(spec())).stopReason).toBe('end_turn');
    expect(client.requests[0].body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(client.requests[1].body.thinking).toEqual({ type: 'adaptive' });
    await conn.runAgent(spec());
    expect(client.requests[2].body.thinking).toEqual({ type: 'adaptive' });
    await conn.runAgent(spec({ model: 'claude-sonnet-5-5' }));
    expect(client.requests[3].body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
  });

  it('does not strip request options when the 400 is about the conversation history', async () => {
    const rejected = APIError.generate(
      400,
      { type: 'error', error: { type: 'invalid_request_error', message: 'messages.1.content.0: thinking block signature is invalid' } },
      undefined,
      new Headers(),
    );
    const client = new FakeClient([{ connect: false, error: rejected }]);
    const result = await connection(client).runAgent(spec());
    expect(result.stopReason).toBe('error');
    expect(client.requests).toHaveLength(1);
  });

  it('leaves out a thinking block cut off before its signature when continuing the conversation', async () => {
    const unsigned: Script = {
      message: {
        model: 'claude-opus-5-5',
        content: [
          { type: 'thinking', thinking: 'half a thought' } as WireResponseBlock,
          { type: 'text', text: 'Partial', citations: null } as WireResponseBlock,
        ],
        stop_reason: 'max_tokens',
        usage: usage(),
      },
    };
    const client = new FakeClient([unsigned, turn({ text: 'Done.' })]);
    const first = await connection(client).runAgent(spec());
    expect(first.stopReason).toBe('max_tokens');
    await connection(client).runAgent(spec({ resume: first.transcript, messages: [{ role: 'user', content: 'Continue.' }] }));
    const assistant = contentOf(client.requests[1], 1);
    expect(assistant.map((b) => b.type)).toEqual(['text']);
  });

  it('reports a server-side refusal fallback and echoes the turn without pre-boundary thinking and tool calls', async () => {
    const execute = vi.fn(async (input: Record<string, unknown>) => `Wrote ${String(input.path)}`);
    const blocks: WireResponseBlock[] = [
      { type: 'thinking', thinking: 'mine', signature: 's1' } as WireResponseBlock,
      { type: 'text', text: 'Start. ' } as WireResponseBlock,
      { type: 'tool_use', id: 'dropped', name: 'write_file', input: { path: 'x', content: 'y' } } as WireResponseBlock,
      { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' }, trigger: { type: 'refusal', category: 'cyber' } } as WireResponseBlock,
      { type: 'tool_use', id: 'kept', name: 'write_file', input: { path: 'k', content: 'v' } } as WireResponseBlock,
    ];
    const first: Script = {
      events: [start(2, { type: 'tool_use', id: 'dropped', name: 'write_file' }), start(4, { type: 'tool_use', id: 'kept', name: 'write_file' })],
      message: {
        model: 'claude-opus-4-8',
        content: blocks,
        stop_reason: 'tool_use',
        usage: {
          ...usage(30, 20),
          iterations: [
            { type: 'message', model: 'claude-opus-5-5', input_tokens: 100, output_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
            { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 30, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          ],
        },
      },
    };
    const client = new FakeClient([first, turn({ text: 'ok', model: 'claude-opus-4-8' })]);
    const { events } = recorder();
    const result = await connection(client).runAgent(spec({ tools: [writeTool(execute)], events }));

    expect(events.onModelFallback).toHaveBeenCalledTimes(1);
    expect(events.onModelFallback).toHaveBeenCalledWith({ from: 'claude-opus-5-5', to: 'claude-opus-4-8', reason: 'cyber' });
    expect(result.modelUsed).toBe('claude-opus-4-8');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatchObject({ path: 'k' });
    expect(events.onToolCallEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 'dropped', isError: true }));
    expect(events.onUsage).toHaveBeenCalledWith({ input: 100, output: 7, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-5-5');
    expect(events.onUsage).toHaveBeenCalledWith({ input: 30, output: 20, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-4-8');

    const echoed = contentOf(client.requests[1], 1).map((b) => b.type);
    expect(echoed).toEqual(['text', 'fallback', 'tool_use']);
    expect(contentOf(client.requests[1], 2).map((r) => r.tool_use_id)).toEqual(['kept']);
    expect(client.requests[1].beta).toBe(true);
  });

  it('asks for structured output without tools and parses it', async () => {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
    const client = new FakeClient([turn({ text: '{"ok":true}' })]);
    const result = await connection(client).runAgent(spec({ outputSchema: schema }));
    expect(client.requests[0].body.output_config).toEqual({ effort: 'high', format: { type: 'json_schema', schema } });
    expect(result.output).toEqual({ ok: true });
  });

  it('asks again with the schema in the prompt when the answer never fit it', async () => {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
    const client = new FakeClient([turn({ text: '{"ok":', stop: 'schema_enforcement_failed' }), turn({ text: '```json\n{"ok":true}\n```' })]);
    const result = await connection(client).runAgent(spec({ outputSchema: schema }));
    expect(result).toMatchObject({ stopReason: 'end_turn', output: { ok: true }, usage: { input: 20, output: 10 } });
    const [first, second] = client.requests;
    expect(second.body.output_config).not.toHaveProperty('format');
    expect(JSON.stringify(second.body.system)).toContain('matches this JSON schema');
    expect(second.body.messages).toEqual(first.body.messages); // the failed answer isn't kept
  });

  it('asks for a final JSON block in the system prompt when tools are present', async () => {
    const schema = { type: 'object', properties: { issues: { type: 'array' } } };
    const client = new FakeClient([turn({ text: 'Checked.\n```json\n{"issues":[]}\n```' })]);
    const result = await connection(client).runAgent(spec({ outputSchema: schema, tools: [writeTool()] }));
    const system = client.requests[0].body.system as { text: string; cache_control?: unknown }[];
    expect(system).toHaveLength(2);
    expect(system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(system[1].text).toContain(JSON.stringify(schema));
    expect(client.requests[0].body.output_config).not.toHaveProperty('format');
    expect(result.output).toEqual({ issues: [] });
  });

  it('sends user images to vision models', async () => {
    const client = new FakeClient([turn({ text: 'Nice cat.' })]);
    await connection(client).runAgent(
      spec({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Use this' }, { type: 'image', mime: 'image/png', base64: 'iVBO' }] }] }),
    );
    expect(contentOf(client.requests[0], 0)).toEqual([
      { type: 'text', text: 'Use this' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } },
    ]);
  });

  it('survives event handlers that throw', async () => {
    const client = new FakeClient([turn({ text: 'fine', tools: [{ id: 'a', name: 'write_file', input: { path: '1', content: '1' } }] }), turn({ text: 'done' })]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const boom = () => {
      throw new Error('ui bug');
    };
    const result = await connection(client).runAgent(
      spec({ tools: [writeTool()], events: { onTextDelta: boom, onToolCallStart: boom, onToolCallEnd: boom, onUsage: boom, onTurnStart: boom } }),
    );
    expect(result.stopReason).toBe('end_turn');
    warn.mockRestore();
  });

  it('reports an error when there is nothing new to send', async () => {
    const client = new FakeClient([]);
    const result = await connection(client).runAgent(spec({ messages: [] }));
    expect(result.stopReason).toBe('error');
    expect(client.requests).toHaveLength(0);
  });

  it('maps a full context window to an error', async () => {
    const client = new FakeClient([turn({ text: 'partial', stop: 'model_context_window_exceeded' })]);
    const result = await connection(client).runAgent(spec());
    expect(result).toMatchObject({ stopReason: 'error' });
    expect(result.error).toMatch(/too long/);
  });
});

describe('ApiConnection.complete', () => {
  it('streams one request without tools and parses structured output', async () => {
    const schema = { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'], additionalProperties: false };
    const client = new FakeClient([turn({ text: '{"kind":"game"}', model: 'claude-haiku-5-5' })]);
    const deltas: string[] = [];
    const result = await connection(client).complete({
      model: 'claude-haiku-5-5',
      system: 'Classify.',
      prompt: 'A platformer with a cat',
      jsonSchema: schema,
      effort: 'low',
      onTextDelta: (d) => deltas.push(d),
    });
    expect(result).toMatchObject({ text: '{"kind":"game"}', json: { kind: 'game' }, modelUsed: 'claude-haiku-5-5', stopReason: 'end_turn' });
    expect(deltas.join('')).toBe('{"kind":"game"}');
    const { body } = client.requests[0];
    expect(body).toMatchObject({ max_tokens: 16_000, system: 'Classify.', output_config: { effort: 'low', format: { type: 'json_schema', schema } } });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('cache_control');
  });

  it('asks again with the schema in the prompt when the answer never fit it', async () => {
    const schema = { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'], additionalProperties: false };
    const client = new FakeClient([turn({ text: '{"kind":"ga', stop: 'schema_enforcement_failed' }), turn({ text: '{"kind":"game"}' })]);
    const result = await connection(client).complete({ model: 'claude-opus-5-5', prompt: 'x', jsonSchema: schema });
    expect(result).toMatchObject({ json: { kind: 'game' }, stopReason: 'end_turn', usage: { input: 20, output: 10 } });
    expect(client.requests).toHaveLength(2);
    expect(client.requests[1].body.output_config).not.toHaveProperty('format');
    expect(client.requests[1].body.system).toContain(JSON.stringify(schema));

    // One more try, not a loop.
    const stuck = new FakeClient([turn({ text: '', stop: 'schema_enforcement_failed' }), turn({ text: '', stop: 'schema_enforcement_failed' })]);
    const none = await connection(stuck).complete({ model: 'claude-opus-5-5', prompt: 'x', jsonSchema: schema });
    expect(none.json).toBeUndefined();
    expect(stuck.requests).toHaveLength(2);
  });

  it('reads JSON from the last text block: an earlier one can be unfinished', async () => {
    const answer = turn({ text: '' });
    answer.message!.content = ['{"kind":"vid', '{"kind":"game"}'].map((text) => ({ type: 'text', text }) as unknown as WireResponseBlock);
    const result = await connection(new FakeClient([answer])).complete({ model: 'claude-opus-5-5', prompt: 'x', jsonSchema: { type: 'object' } });
    expect(result.json).toEqual({ kind: 'game' });
  });

  it('keeps the refusal fallback for other models when one of them rejects it', async () => {
    const no = APIError.generate(400, { type: 'error', error: { type: 'invalid_request_error', message: "'claude-opus-9' does not support the `fallbacks` parameter." } }, undefined, new Headers());
    const client = new FakeClient([{ connect: false, error: no }, turn({ text: 'a', model: 'claude-opus-9' }), turn({ text: 'b', model: 'claude-opus-9' }), turn({ text: 'c' })]);
    const conn = connection(client);
    await conn.complete({ model: 'claude-opus-9', prompt: 'x' });
    await conn.complete({ model: 'claude-opus-9', prompt: 'x' });
    await conn.complete({ model: 'claude-opus-5-5', prompt: 'x' });
    expect(client.requests.map((r) => 'fallbacks' in r.body)).toEqual([true, false, false, true]);
  });

  it('throws ClaudeError for refusals and API errors', async () => {
    const refusal = turn({ text: '', stop: 'refusal' });
    refusal.message!.stop_details = { category: 'bio', explanation: null };
    const client = new FakeClient([refusal, { connect: false, error: APIError.generate(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } }, undefined, new Headers({ 'retry-after': '7' })) }]);
    const conn = connection(client);
    await expect(conn.complete({ model: 'claude-opus-5-5', prompt: 'x' })).rejects.toMatchObject({ name: 'ClaudeError', code: 'refused' });
    const err: unknown = await conn.complete({ model: 'claude-opus-5-5', prompt: 'x' }).catch((e: unknown) => e);
    expect(isClaudeError(err) && err.code).toBe('rate_limited');
    expect(isClaudeError(err) && err.retryAfterMs).toBe(7000);
  });

  it('leaves room for thinking under a small cap (models think by default; thinking: false only omits it)', async () => {
    const client = new FakeClient([turn({ text: 'Neon Drive', model: 'claude-haiku-5-5' }), turn({ text: 'Neon Drive', model: 'claude-haiku-4-5' })]);
    const conn = connection(client);
    await conn.complete({ model: 'claude-haiku-5-5', effort: 'low', prompt: 'Title?', maxTokens: 40, thinking: false });
    expect(client.requests[0].body.max_tokens).toBe(1024);
    expect(client.requests[0].body).not.toHaveProperty('thinking');
    // A model without adaptive thinking keeps the cap it was given.
    await conn.complete({ model: 'claude-haiku-4-5', prompt: 'Title?', maxTokens: 40, thinking: false });
    expect(client.requests[1].body.max_tokens).toBe(40);
  });

  it('throws cancelled when aborted', async () => {
    const controller = new AbortController();
    const client = new FakeClient([{ hang: true }]);
    const pending = connection(client).complete({ model: 'claude-opus-5-5', prompt: 'x', signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('ApiConnection models', () => {
  const records: ApiModelRecord[] = [
    { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', line: 'haiku', created_at: '2026-09-01T00:00:00Z', lifecycle: 'active', capabilities: null },
    { id: 'claude-opus-6', display_name: 'Claude Opus 6', line: 'opus', created_at: '2027-01-01T00:00:00Z', lifecycle: 'active', capabilities: null },
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', line: 'opus', created_at: '2026-10-01T00:00:00Z', lifecycle: 'active', capabilities: null },
  ];

  it('lists live models, newest first per family', async () => {
    const client = new FakeClient();
    client.modelRecords = records;
    const models = await connection(client).listModels();
    expect(models.map((m) => m.id)).toEqual(['claude-opus-6', 'claude-opus-5-5', 'claude-haiku-5-5']);
    expect(models.every((m) => m.source === 'api')).toBe(true);
  });

  it('uses listed capabilities for later runs', async () => {
    const client = new FakeClient([turn({ text: 'ok', model: 'claude-opus-6' })]);
    client.modelRecords = [{ id: 'claude-opus-6', line: 'opus', max_tokens: 20_000, capabilities: { effort: { supported: true, low: { supported: true } } } }];
    const conn = connection(client);
    await conn.listModels();
    await conn.runAgent(spec({ model: 'claude-opus-6', effort: 'high' }));
    expect(client.requests[0].body).toMatchObject({ max_tokens: 20_000, output_config: { effort: 'low' } });
  });

  it('tests the connection without throwing', async () => {
    const ok = new FakeClient();
    ok.modelRecords = records;
    await expect(connection(ok).testConnection()).resolves.toEqual({ ok: true, message: 'Connected. 3 models available.', models: 3 });

    const key = 'sk-ant-api03-ANOTHERSECRET-1';
    const bad = new FakeClient();
    bad.modelsError = APIError.generate(401, { type: 'error', error: { type: 'authentication_error', message: `bad key ${key}` } }, undefined, new Headers());
    const result = await connection(bad, { apiKey: key }).testConnection();
    expect(result.ok).toBe(false);
    expect(result.message).toBe('Your API key was rejected. Check your API key in Settings.');
    expect(result.message).not.toContain('ANOTHERSECRET');

    const offline = new FakeClient();
    offline.modelsError = new APIConnectionError({ message: 'fetch failed' });
    await expect(connection(offline).testConnection()).resolves.toMatchObject({ ok: false, message: expect.stringMatching(/internet connection/) });
  });
});

describe('createConnection', () => {
  const settings = (connection: Settings['connection']): Settings =>
    ({
      version: 1,
      connection,
      run: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true },
    }) as Settings;

  it('builds the right connection or null', () => {
    expect(createConnection(settings({ mode: 'api' }), { inClaudeApp: false })).toBeNull();
    expect(createConnection(settings({ mode: 'api', apiKey: '   ' }), { inClaudeApp: false })).toBeNull();
    const api = createConnection(settings({ mode: 'api', apiKey: 'sk-ant-x' }), { inClaudeApp: false });
    expect(api).toBeInstanceOf(ApiConnection);
    expect(api?.capabilities).toMatchObject({ mode: 'api', fileProtocol: 'tools', listModels: true, usageReporting: true, toolRounds: Infinity });
    expect(createConnection(settings({ mode: 'claude-app' }), { inClaudeApp: false })).toBeNull();
    const app = createConnection(settings({ mode: 'claude-app' }), { inClaudeApp: true });
    expect(app).toBeInstanceOf(ClaudeAppConnection);
    expect(app?.capabilities).toMatchObject({ mode: 'claude-app', fileProtocol: 'inline', maxParallel: 2, systemPrompt: false });
  });

  it('keeps the key out of serialised connections', () => {
    const api = createConnection(settings({ mode: 'api', apiKey: 'sk-ant-SERIALSECRET' }), { inClaudeApp: false });
    expect(JSON.stringify(api)).not.toContain('SERIALSECRET');
    expect(Object.values(api ?? {}).join(' ')).not.toContain('SERIALSECRET');
  });
});
