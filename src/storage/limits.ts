/**
 * Size limits applied before data is written, shared by the IndexedDB and memory backends,
 * so a long session cannot grow storage without bound.
 */
import type { AgentState, Project, ProjectSummary, RunState } from '../types';

export const LIMITS = {
  /** Project versions kept (newest). */
  versions: 30,
  /** Stored runs per project (newest). */
  runsPerProject: 20,
  /** Bytes of streamed agent text kept per agent (the end matters most: it holds the summary). */
  agentText: 8 * 1024,
  /** Bytes of summarized thinking kept per agent. */
  thinking: 4 * 1024,
  /** Bytes of a tool call's live input preview. */
  toolInputPreview: 1024,
  /** Run log entries kept (newest). */
  logEntries: 200,
  /** QA screenshots kept per run. */
  qaScreenshots: 6,
} as const;

const encoder = new TextEncoder();

/** UTF-8 byte length without allocating for short strings. */
export function utf8Length(text: string): number {
  if (text.length < 256) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }
  return encoder.encode(text).length;
}

const ELLIPSIS = '…';

/**
 * Clip text to at most `maxBytes` UTF-8 bytes, keeping the head or the tail and marking the cut
 * with an ellipsis. Never splits a surrogate pair.
 */
export function clipUtf8(text: string, maxBytes: number, keep: 'head' | 'tail'): string {
  if (!text) return text ?? '';
  // Every UTF-16 code unit is at most 3 UTF-8 bytes (pairs: 4 bytes for 2 units).
  if (text.length * 3 <= maxBytes || utf8Length(text) <= maxBytes) return text;
  const budget = Math.max(0, maxBytes - utf8Length(ELLIPSIS));
  // Binary search the longest slice that fits the budget.
  let lo = 0;
  let hi = Math.min(text.length, budget);
  const slice = (n: number) => (keep === 'head' ? text.slice(0, n) : text.slice(text.length - n));
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (utf8Length(slice(mid)) <= budget) lo = mid;
    else hi = mid - 1;
  }
  let part = slice(lo);
  // Drop a lone surrogate at the cut.
  if (keep === 'head' && /[\ud800-\udbff]$/.test(part)) part = part.slice(0, -1);
  if (keep === 'tail' && /^[\udc00-\udfff]/.test(part)) part = part.slice(1);
  return keep === 'head' ? part + ELLIPSIS : ELLIPSIS + part;
}

function trimAgent(agent: AgentState): AgentState {
  return {
    ...agent,
    text: clipUtf8(agent.text ?? '', LIMITS.agentText, 'tail'),
    thinking: clipUtf8(agent.thinking ?? '', LIMITS.thinking, 'tail'),
    toolCalls: (agent.toolCalls ?? []).map((call) => ({
      ...call,
      inputPreview: clipUtf8(call.inputPreview ?? '', LIMITS.toolInputPreview, 'head'),
    })),
  };
}

/** The RunState as stored: streamed text clipped, logs and screenshots bounded. */
export function trimRunForStorage(run: RunState): RunState {
  return {
    ...run,
    agents: (run.agents ?? []).map(trimAgent),
    log: (run.log ?? []).slice(-LIMITS.logEntries),
    qa: run.qa ? { ...run.qa, screenshots: (run.qa.screenshots ?? []).slice(0, LIMITS.qaScreenshots) } : run.qa,
  };
}

/** The Project as stored: only the newest versions are kept. */
export function capProjectVersions(project: Project): Project {
  const versions = project.versions ?? [];
  return versions.length > LIMITS.versions ? { ...project, versions: versions.slice(-LIMITS.versions) } : project;
}

export function toSummary(project: Project): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    kind: project.kind,
    style: project.style,
    aspect: project.aspect,
    thumbnail: project.thumbnail,
    fileCount: Object.keys(project.files ?? {}).length,
    assetCount: (project.assets ?? []).length,
    updatedAt: project.updatedAt,
  };
}

export const byUpdatedDesc = (a: ProjectSummary, b: ProjectSummary): number => b.updatedAt - a.updatedAt;
