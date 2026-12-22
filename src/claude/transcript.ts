/**
 * The API adapter's conversation: an append-only array of Messages API message params.
 * Earlier entries are never edited (thinking blocks and cache prefixes depend on that); the only
 * merge is new user content into a trailing user turn, done on a copy.
 */
import type { AgentMessage, AgentTranscript } from '../services';
import type { WireBlock, WireMessage, WireResponseBlock } from './wire';

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
}

export function isToolUse(block: { type: string }): block is ToolUseBlock {
  return block.type === 'tool_use' && typeof (block as Partial<ToolUseBlock>).id === 'string';
}

export function isTextBlock(block: { type: string }): block is { type: 'text'; text: string } {
  return block.type === 'text' && typeof (block as { text?: unknown }).text === 'string';
}

/** Visible text of a response. */
export function textOf(content: readonly WireResponseBlock[]): string {
  return content.filter(isTextBlock).map((b) => b.text).join('');
}

/** The last text block: where a structured answer is (an earlier block can hold unfinished JSON). */
export function lastTextOf(content: readonly WireResponseBlock[]): string {
  return content.filter(isTextBlock).at(-1)?.text ?? '';
}

/** AgentMessage content → wire blocks. Empty text is dropped (the API rejects it); images need vision. */
export function toWireContent(content: AgentMessage['content'], vision: boolean): WireBlock[] {
  const blocks = typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content;
  const out: WireBlock[] = [];
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text.trim()) out.push({ type: 'text', text: block.text });
    } else if (vision) {
      out.push({ type: 'image', source: { type: 'base64', media_type: block.mime, data: block.base64 } });
    } else {
      out.push({ type: 'text', text: '[An image was attached, but this model cannot view images.]' });
    }
  }
  return out;
}

/** Appends user content, merging into a trailing user turn (as a new object). */
export function appendUser(messages: WireMessage[], content: WireBlock[]): void {
  if (content.length === 0) return;
  const last = messages.at(-1);
  if (last && last.role === 'user') {
    const previous: WireBlock[] = typeof last.content === 'string' ? (last.content.trim() ? [{ type: 'text', text: last.content }] : []) : [...last.content];
    messages[messages.length - 1] = { role: 'user', content: [...previous, ...content] };
  } else {
    messages.push({ role: 'user', content });
  }
}

/** Appends agent messages (user turns merge; assistant turns are appended as given). */
export function appendAgentMessages(messages: WireMessage[], incoming: readonly AgentMessage[], vision: boolean): void {
  for (const message of incoming) {
    const content = toWireContent(message.content, vision);
    if (content.length === 0) continue;
    if (message.role === 'user') appendUser(messages, content);
    else messages.push({ role: 'assistant', content });
  }
}

/** Reads a transcript this adapter produced; anything else is reported and ignored. */
export function readTranscript(resume: AgentTranscript | undefined): { messages: WireMessage[]; problem?: string } {
  if (!resume) return { messages: [] };
  const data = resume.data;
  const valid =
    resume.adapter === 'api' &&
    Array.isArray(data) &&
    data.every((m) => !!m && typeof m === 'object' && ((m as WireMessage).role === 'user' || (m as WireMessage).role === 'assistant'));
  if (!valid) return { messages: [], problem: "The earlier conversation couldn't be continued, so this step starts fresh." };
  return { messages: [...(data as WireMessage[])] };
}

/** tool_use blocks of a trailing assistant turn that still need tool_result answers. */
export function pendingToolUses(messages: readonly WireMessage[]): ToolUseBlock[] {
  const last = messages.at(-1);
  if (!last || last.role !== 'assistant' || typeof last.content === 'string') return [];
  return last.content.filter(isToolUse);
}

/**
 * Response content as an assistant message param, unchanged except that tool inputs are
 * materialised (the SDK parses them lazily and a truncated input could throw on serialisation)
 * and a thinking block cut off before its signature arrived is left out (the API rejects it).
 */
export function toAssistantMessage(content: readonly WireResponseBlock[]): WireMessage {
  const blocks = content
    .filter((block) => block.type !== 'thinking' || typeof (block as { signature?: unknown }).signature === 'string')
    .map((block) => (isToolUse(block) ? materialiseToolUse(block) : block));
  // Response blocks are valid request params for the same API (that is how conversations continue).
  return { role: 'assistant', content: blocks as unknown as WireBlock[] };
}

function materialiseToolUse(block: ToolUseBlock): ToolUseBlock {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(block)) if (key !== 'input') copy[key] = (block as unknown as Record<string, unknown>)[key];
  copy.input = safeInput(block);
  return copy as unknown as ToolUseBlock;
}

export function safeInput(block: ToolUseBlock): unknown {
  try {
    const input = block.input;
    return input && typeof input === 'object' ? input : {};
  } catch {
    return {};
  }
}

/**
 * After a server-side refusal fallback, the turn is echoed back without the thinking,
 * redacted_thinking, tool_use and unpaired server-tool blocks that precede the last `fallback`
 * block (the fallback block itself stays where it was). Those tool calls are never run.
 */
export function echoableContent(content: readonly WireResponseBlock[]): WireResponseBlock[] {
  const boundary = content.map((b) => b.type).lastIndexOf('fallback');
  if (boundary < 0) return [...content];
  const resultIds = new Set(
    content
      .filter((b) => b.type.endsWith('_tool_result'))
      .map((b) => (b as { tool_use_id?: unknown }).tool_use_id)
      .filter((id): id is string => typeof id === 'string'),
  );
  const serverIds = new Set(
    content
      .slice(0, boundary)
      .filter((b) => b.type === 'server_tool_use')
      .map((b) => (b as { id?: unknown }).id)
      .filter((id): id is string => typeof id === 'string' && resultIds.has(id)),
  );
  return content.filter((block, index) => {
    if (index >= boundary) return true;
    if (block.type === 'text' || block.type === 'fallback') return true;
    if (block.type === 'server_tool_use') return serverIds.has((block as { id?: string }).id ?? '');
    if (block.type.endsWith('_tool_result')) return serverIds.has((block as { tool_use_id?: string }).tool_use_id ?? '');
    return false;
  });
}

/** Whether any message carries a block only the beta endpoint accepts. */
export function hasFallbackBlocks(messages: readonly WireMessage[]): boolean {
  return messages.some((m) => typeof m.content !== 'string' && m.content.some((b) => b.type === 'fallback'));
}
