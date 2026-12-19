/**
 * Shaping requests for the Claude-app `sample` call: text-only turns that start and end with a
 * user turn (system prompt folded into the first one), images as Blobs, and tools adapted to the
 * runtime's size limits.
 */
import type { AgentEvents, AgentImage, AgentMessage, AgentTool, ToolOutput } from '../services';
import { clipBytes, Gate, utf8Bytes, type SampleLimits, type SampleTool, type SampleTurn } from './app-runtime';
import { validateToolInput } from './schema-validate';
import { invalidInputMessage, raceAbort, safeEmit } from './tool-runner';

export const TOOL_DESCRIPTION_MAX_BYTES = 1024;
export const TOOL_SCHEMA_MAX_BYTES = 4096;
export const TOOL_RESULT_MAX_BYTES = 32 * 1024;

export function messageText(content: AgentMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('\n\n');
}

export function messageImages(content: AgentMessage['content']): AgentImage[] {
  if (typeof content === 'string') return [];
  return content.filter((b) => b.type === 'image').map((b) => ({ mime: b.mime, base64: b.base64 }) as AgentImage);
}

/** Appends a turn, merging consecutive same-role turns (the runtime would merge them anyway). */
export function pushTurn(turns: SampleTurn[], role: SampleTurn['role'], text: string): void {
  if (!text.trim()) return;
  const last = turns.at(-1);
  if (last && last.role === role) turns[turns.length - 1] = { role, content: `${last.content}\n\n${text}` };
  else turns.push({ role, content: text });
}

/** Standing instructions go in front of the first user turn (the runtime has no system role). */
export function foldSystem(turns: SampleTurn[], system: string): SampleTurn[] {
  if (!system.trim()) return turns;
  const instructions = `<instructions>\n${system.trim()}\n</instructions>`;
  const first = turns[0];
  if (first && first.role === 'user') return [{ role: 'user', content: `${instructions}\n\n${first.content}` }, ...turns.slice(1)];
  return [{ role: 'user', content: instructions }, ...turns];
}

export function totalBytes(turns: readonly SampleTurn[]): number {
  return turns.reduce((sum, t) => sum + utf8Bytes(t.content), 0);
}

export function isSampleTurns(data: unknown): data is SampleTurn[] {
  return (
    Array.isArray(data) &&
    data.every((t) => !!t && typeof t === 'object' && ((t as SampleTurn).role === 'user' || (t as SampleTurn).role === 'assistant') && typeof (t as SampleTurn).content === 'string')
  );
}

/** Images the runtime accepts (count, size, type); the rest are reported as skipped. */
export function selectImages(images: AgentImage[], limits: SampleLimits): { blobs: Blob[]; skipped: number } {
  const rules = limits.images;
  if (!rules || images.length === 0) return { blobs: [], skipped: images.length };
  const accepted = images
    .filter((img) => !rules.mediaTypes || rules.mediaTypes.includes(img.mime))
    .map((img) => toBlob(img))
    .filter((blob) => rules.maxInputBytes === undefined || blob.size <= rules.maxInputBytes);
  const kept = rules.maxCount !== undefined ? accepted.slice(-rules.maxCount) : accepted;
  return { blobs: kept, skipped: images.length - kept.length };
}

function toBlob(image: AgentImage): Blob {
  const binary = atob(image.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: image.mime });
}

/** A schema within the runtime's 4 KB limit: as is, without descriptions, or just names and types. */
export function fitSchema(schema: AgentTool['inputSchema']): Record<string, unknown> | undefined {
  const fits = (s: unknown) => utf8Bytes(JSON.stringify(s)) <= TOOL_SCHEMA_MAX_BYTES;
  if (fits(schema)) return { ...schema };
  const bare = stripDescriptions(schema) as Record<string, unknown>;
  if (fits(bare)) return bare;
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([key, value]) => {
      const type = value && typeof value === 'object' ? (value as { type?: unknown }).type : undefined;
      return [key, type === undefined ? {} : { type }];
    }),
  );
  const minimal = { type: 'object', properties, ...(schema.required ? { required: schema.required } : {}) };
  return fits(minimal) ? minimal : undefined;
}

function stripDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDescriptions);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, v]) => !(key === 'description' && typeof v === 'string'))
      .map(([key, v]) => [key, stripDescriptions(v)]),
  );
}

export interface AppToolContext {
  agentId: string;
  signal: AbortSignal;
  events?: AgentEvents;
}

/**
 * AgentTools as runtime tools: inputs validated, non-parallelSafe tools serialised (the runtime
 * runs a round's calls concurrently), results cut to 32 KB, errors thrown back to Claude.
 */
export function toSampleTools(tools: readonly AgentTool[], ctx: AppToolContext): SampleTool[] {
  const serial = new Gate(1);
  let counter = 0;
  return tools.map((tool) => {
    const inputSchema = fitSchema(tool.inputSchema);
    return {
      name: tool.name,
      description: clipBytes(tool.description, TOOL_DESCRIPTION_MAX_BYTES, '…'),
      ...(inputSchema ? { inputSchema } : {}),
      execute: async (input: unknown, runtimeCtx?: { signal?: AbortSignal }) => {
        const id = `${ctx.agentId}-call-${++counter}`;
        const signal = anySignal([ctx.signal, runtimeCtx?.signal]);
        const started = Date.now();
        safeEmit(() => ctx.events?.onToolCallStart?.({ id, name: tool.name }));
        const output = await runTool(tool, input, id, signal, ctx, serial);
        const isError = typeof output !== 'string' && output.isError === true;
        safeEmit(() => ctx.events?.onToolCallEnd?.({ id, name: tool.name, input, output, isError, ms: Date.now() - started }));
        const text = clipBytes(resultText(output), TOOL_RESULT_MAX_BYTES);
        if (isError) throw new Error(text);
        return text;
      },
    };
  });
}

async function runTool(tool: AgentTool, input: unknown, id: string, signal: AbortSignal, ctx: AppToolContext, serial: Gate): Promise<ToolOutput> {
  const problem = validateToolInput(input, tool.inputSchema);
  if (problem) return { text: invalidInputMessage(tool.name, problem), isError: true };
  const call = () =>
    raceAbort(
      Promise.resolve().then(() =>
        tool.execute(input as Record<string, unknown>, {
          agentId: ctx.agentId,
          toolUseId: id,
          signal,
          progress: (message) => safeEmit(() => ctx.events?.onNotice?.(message, 'info')),
        }),
      ),
      signal,
    );
  try {
    const out = tool.parallelSafe ? await call() : await serial.run(call, signal);
    return typeof out === 'string' || (out && typeof out === 'object' && typeof out.text === 'string') ? out : String(out ?? '(no output)');
  } catch (err) {
    if (signal.aborted) return { text: 'CANCELLED: the run was stopped before this tool finished.', isError: true };
    return { text: `Tool error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
}

function resultText(output: ToolOutput): string {
  if (typeof output === 'string') return output || '(no output)';
  const note = output.images?.length ? `\n[${output.images.length} image(s) omitted: tool results can't carry images here.]` : '';
  return (output.text || '(no output)') + note;
}

/** An AbortSignal that fires when any of the given signals fires. */
export function anySignal(signals: (AbortSignal | undefined)[]): AbortSignal {
  const present = signals.filter((s): s is AbortSignal => !!s);
  if (present.length === 1) return present[0];
  const controller = new AbortController();
  for (const s of present) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}
