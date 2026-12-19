/**
 * Executes one turn's tool calls: inputs validated first, runs of consecutive parallelSafe
 * calls concurrently, everything else one at a time in order. Every call gets exactly one
 * tool_result (also when cancelled) so the conversation stays valid for resuming.
 */
import type { AgentEvents, AgentImage, AgentTool, ToolOutput } from '../services';
import { validateToolInput } from './schema-validate';
import type { WireToolResult } from './wire';

type ResultContent = Exclude<WireToolResult['content'], string | undefined>[number];

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolRunOptions {
  tools: ReadonlyMap<string, AgentTool>;
  agentId: string;
  signal: AbortSignal;
  /** Tool-result images can be sent to the model. */
  vision: boolean;
  events?: AgentEvents;
}

/** Results beyond this are cut (the model rarely needs more; context is precious). */
export const MAX_TOOL_RESULT_CHARS = 100_000;

export function invalidInputMessage(tool: string, detail: string): string {
  return `INVALID_JSON: your input for ${tool} was incomplete or invalid (${detail}). Re-send it; split large files into several smaller write/edit calls.`;
}

export function truncatedCallMessage(tool: string): string {
  return `MAX_TOKENS: your ${tool} call was cut off by the response length limit, so it was not run. Re-send it in smaller pieces: split large files into several smaller write/edit calls.`;
}

const CANCELLED_TEXT = 'CANCELLED: the run was stopped before this tool finished.';

export async function runToolCalls(calls: readonly ToolCall[], opts: ToolRunOptions): Promise<WireToolResult[]> {
  const results = new Map<string, WireToolResult>();
  let i = 0;
  while (i < calls.length && !opts.signal.aborted) {
    const batch = [calls[i]];
    if (isParallelSafe(calls[i], opts.tools)) {
      while (i + batch.length < calls.length && isParallelSafe(calls[i + batch.length], opts.tools)) batch.push(calls[i + batch.length]);
    }
    i += batch.length;
    const done = await Promise.all(batch.map((call) => runOne(call, opts)));
    for (const result of done) results.set(result.tool_use_id, result);
  }
  return calls.map((call) => results.get(call.id) ?? resultBlock(call.id, { text: CANCELLED_TEXT, isError: true }, false));
}

function isParallelSafe(call: ToolCall, tools: ReadonlyMap<string, AgentTool>): boolean {
  const tool = tools.get(call.name);
  // Calls that won't execute (unknown tool) cost nothing and can share a batch.
  return !tool || tool.parallelSafe === true;
}

async function runOne(call: ToolCall, opts: ToolRunOptions): Promise<WireToolResult> {
  const started = Date.now();
  const tool = opts.tools.get(call.name);
  let output: ToolOutput;
  if (!tool) {
    output = { text: `UNKNOWN_TOOL: there is no tool named "${call.name}". Available tools: ${[...opts.tools.keys()].join(', ')}.`, isError: true };
  } else {
    const problem = validateToolInput(call.input, tool.inputSchema);
    output = problem ? { text: invalidInputMessage(call.name, problem), isError: true } : await execute(tool, call, opts);
  }
  const isError = typeof output !== 'string' && output.isError === true;
  safeEmit(() => opts.events?.onToolCallEnd?.({ id: call.id, name: call.name, input: call.input, output, isError, ms: Date.now() - started }));
  return resultBlock(call.id, output, opts.vision);
}

async function execute(tool: AgentTool, call: ToolCall, opts: ToolRunOptions): Promise<ToolOutput> {
  const ctx = {
    agentId: opts.agentId,
    toolUseId: call.id,
    signal: opts.signal,
    progress: (message: string) => safeEmit(() => opts.events?.onNotice?.(message, 'info')),
  };
  try {
    const run = Promise.resolve().then(() => tool.execute(call.input as Record<string, unknown>, ctx));
    return normaliseOutput(await raceAbort(run, opts.signal));
  } catch (err) {
    if (opts.signal.aborted) return { text: CANCELLED_TEXT, isError: true };
    const message = err instanceof Error ? err.message : String(err);
    return { text: `Tool error: ${message || 'the tool failed without a message'}`, isError: true };
  }
}

/** Resolves with the tool's result, or rejects as soon as the run is cancelled. */
export function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  // A tool that rejects after we stopped waiting must not become an unhandled rejection.
  promise.catch(() => undefined);
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function normaliseOutput(out: unknown): ToolOutput {
  if (typeof out === 'string') return out;
  if (out && typeof out === 'object' && typeof (out as { text?: unknown }).text === 'string') return out as ToolOutput;
  if (out === undefined || out === null) return '(no output)';
  try {
    return JSON.stringify(out);
  } catch {
    return String(out);
  }
}

export function resultBlock(toolUseId: string, output: ToolOutput, vision: boolean): WireToolResult {
  const text = typeof output === 'string' ? output : output.text;
  const isError = typeof output !== 'string' && output.isError === true;
  const images: AgentImage[] = typeof output === 'string' || isError ? [] : (output.images ?? []);
  let body = clipText(text);
  if (images.length > 0 && !vision) body += `\n[${images.length} image(s) omitted: this model can't view images.]`;
  const content: ResultContent[] = [];
  if (body.trim()) content.push({ type: 'text', text: body });
  if (vision) {
    for (const image of images) content.push({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } });
  }
  if (content.length === 0) content.push({ type: 'text', text: '(no output)' });
  const result: WireToolResult = { type: 'tool_result', tool_use_id: toolUseId, content };
  if (isError) result.is_error = true;
  return result;
}

function clipText(text: string): string {
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n[…${text.length - MAX_TOOL_RESULT_CHARS} more characters cut]`;
}

/** Event handlers are UI code: a throwing handler must not break the agent loop. */
export function safeEmit(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.warn('CodeVid: an agent event handler threw', err);
  }
}
