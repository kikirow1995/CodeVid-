/** Chat feed: interleaves chat messages with run cards in a stable, readable order. */
import type { ChatMessage, ID, RunState } from '../../../types';

export type FeedItem =
  | { type: 'message'; key: string; message: ChatMessage }
  | { type: 'run'; key: string; runId: ID };

type RunLike = Pick<RunState, 'id' | 'startedAt'>;

/**
 * Messages in time order, with each run card placed right after the user message that started it
 * (message.runId), or by start time when no message anchors it. An assistant message that belongs to
 * a run always follows that run's card.
 */
export function buildFeed(messages: readonly ChatMessage[], runs: readonly RunLike[]): FeedItem[] {
  const sortedMsgs = [...messages].sort((a, b) => a.createdAt - b.createdAt);
  const runById = new Map(runs.map((r) => [r.id, r]));
  const anchored = new Set<ID>();
  for (const m of sortedMsgs) if (m.runId && m.role === 'user' && runById.has(m.runId)) anchored.add(m.runId);

  // Unanchored runs are merged by start time.
  const loose = runs.filter((r) => !anchored.has(r.id)).sort((a, b) => a.startedAt - b.startedAt);
  const out: FeedItem[] = [];
  const placed = new Set<ID>();
  const placeRun = (id: ID) => {
    if (placed.has(id) || !runById.has(id)) return;
    placed.add(id);
    out.push({ type: 'run', key: `run:${id}`, runId: id });
  };

  let li = 0;
  for (const m of sortedMsgs) {
    while (li < loose.length && loose[li].startedAt < m.createdAt) placeRun(loose[li++].id);
    if (m.role !== 'user' && m.runId) placeRun(m.runId);
    out.push({ type: 'message', key: `msg:${m.id}`, message: m });
    if (m.role === 'user' && m.runId) placeRun(m.runId);
  }
  while (li < loose.length) placeRun(loose[li++].id);
  return out;
}

/** Cheap identity of a feed's structure: re-render the list only when this changes. */
export function feedSignature(items: readonly FeedItem[]): string {
  return items.map((i) => i.key).join('|');
}

/** Run ids whose summary already appears as an assistant message (the card then omits it). */
export function runsWithSummaryMessage(messages: readonly ChatMessage[]): Set<ID> {
  const out = new Set<ID>();
  for (const m of messages) if (m.role === 'assistant' && m.runId && m.text.trim()) out.add(m.runId);
  return out;
}
