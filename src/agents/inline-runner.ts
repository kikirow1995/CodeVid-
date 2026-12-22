/**
 * An agent session in Claude-account mode: the agent writes files with the inline protocol in its
 * answer. Operations are applied while the answer streams (shown in the feed as tool calls), a
 * re-sent stream doesn't apply anything twice, and when an answer is cut off, says it continues,
 * or had failed operations, a follow-up call continues from the project's current state.
 * A refused answer is withdrawn by the runtime: its file changes are undone and its text dropped.
 */
import type { AgentContentBlock, AgentImage, AgentMessage, AgentResult } from '../services';
import { applyInlineOp, opAsToolCall, opSignature } from './inline-ops';
import { type InlineOp, InlineParser, type InlineTruncation } from './inline-protocol';
import { checkFile } from './lint';
import { extensionOf, normalizePath } from './paths';
import { scrubSecrets } from './secrets';
import { type SessionDeps, type SessionResult, type SessionSpec, settleSession } from './session';
import { instrumentTools, type ToolEnv } from './tools';
import { previewInput, type AgentTracker, type TrackerEvents } from './tracker';
import { CancelledError, friendlyError, isCancelled, raceAbort, truncate } from './util';

const PREVIEW_CHARS = 300;

export interface ContinueInfo {
  /** Files written so far in this session. */
  written: string[];
  cutOff?: { kind: string; path?: string };
  errors: string[];
}

export interface InlineSessionSpec extends SessionSpec {
  env: ToolEnv;
  /** The next user turn when the answer must go on (rendered from the project's current state). */
  continuation(info: ContinueInfo): string;
  /** The first answer is expected to change files (nudge once if it doesn't). */
  expectWork?: boolean;
  /** Model calls at most (the first answer plus continuations). Default 4. */
  maxCalls?: number;
}

export interface InlineSessionResult extends SessionResult {
  written: string[];
  /** Operations that still failed at the end. */
  errors: string[];
  /** Notes about applied operations (renamed assets, lint errors). */
  notes: string[];
}

/**
 * Feeds parsed operations into the project in order and mirrors them as tool calls. One per
 * answer: it remembers what the answer changed so a withdrawn (refused) answer can be undone, and
 * reports file changes to the run only once the answer stands (`commit`).
 */
class OpApplier {
  private chain: Promise<void> = Promise.resolve();
  private open: { id: string; saturated: boolean } | null = null;
  readonly errors: string[] = [];
  readonly notes: string[] = [];
  /** File operations applied by this answer. */
  changedFiles = 0;
  /** Content of each file before this answer first changed it (null: the file didn't exist). */
  private readonly before = new Map<string, string | null>();
  /** File changes held back until the answer stands. */
  private readonly changes: { path: string; change: 'write' | 'edit' | 'delete' }[] = [];
  /** Paths this answer added to `written`. */
  private readonly added: string[] = [];
  private readonly opEnv: ToolEnv;

  constructor(
    private readonly env: ToolEnv,
    private readonly tracker: AgentTracker,
    private readonly applied: Set<string>,
    private readonly written: string[],
    private readonly signal: AbortSignal,
  ) {
    const hooks = env.hooks;
    this.opEnv = {
      ...env,
      hooks: {
        fileChanged: (path, change) => this.changes.push({ path, change }),
        shortcutUsed: (name) => hooks.shortcutUsed(name),
        shortcutSaved: (info) => hooks.shortcutSaved(info),
        log: (level, message) => hooks.log(level, message),
        runPreview: (opts) => hooks.runPreview(opts),
      },
    };
  }

  /** Call after every parser push with the operations it returned. */
  sync(parser: InlineParser, ops: InlineOp[]): void {
    this.take(ops);
    if (!parser.isOpen) return;
    if (this.open && this.open.saturated) return;
    const b = parser.openBlock(PREVIEW_CHARS);
    if (!b) return;
    const name = b.kind === 'file' ? 'write_file' : b.kind === 'edit' ? 'edit_file' : b.kind === 'media' ? `generate_${b.capability ?? 'image'}` : 'save_shortcut';
    const preview = b.path ? `${b.path}\n${b.preview}`.trimEnd() : b.preview;
    if (!this.open) this.open = { id: this.tracker.syntheticStart(name, preview), saturated: false };
    else this.tracker.syntheticUpdate(this.open.id, preview);
    if (b.preview.length >= PREVIEW_CHARS) this.open.saturated = true;
  }

  /** Operations completed by the end of the answer (no open block follows). */
  take(ops: InlineOp[]): void {
    for (const op of ops) {
      const call = opAsToolCall(op);
      const id = this.open ? this.open.id : this.tracker.syntheticStart(call.name, previewInput(call.name, call.input));
      this.open = null;
      this.chain = this.chain.then(() => this.apply(op, id));
    }
  }

  /** The open block will never complete (answer cut off or stream restarted). */
  abandonOpen(summary: string): void {
    if (!this.open) return;
    this.tracker.syntheticEnd(this.open.id, summary, true);
    this.open = null;
  }

  idle(): Promise<void> {
    return this.chain;
  }

  /** The answer stands: report its file changes to the run. */
  commit(): void {
    for (const { path, change } of this.changes.splice(0)) this.env.hooks.fileChanged(path, change);
  }

  /** The answer was withdrawn: put back the files it changed. Returns the paths restored. */
  async revert(): Promise<string[]> {
    const { projects, projectId } = this.env;
    const restored: string[] = [];
    for (const [path, content] of this.before) {
      const now = projects.get(projectId)?.files[path]?.content;
      if (now === (content ?? undefined)) continue;
      try {
        if (content === null) await projects.deleteFile(projectId, path);
        else await projects.writeFile(projectId, path, content);
        restored.push(path);
      } catch {
        // Couldn't put it back: the change stays, so the run must know about it.
        this.env.hooks.fileChanged(path, content === null ? 'write' : 'edit');
      }
    }
    this.changes.length = 0;
    for (const path of this.added) {
      const i = this.written.indexOf(path);
      if (i >= 0) this.written.splice(i, 1);
    }
    return restored;
  }

  private async apply(op: InlineOp, callId: string): Promise<void> {
    // A stream that keeps going after the run was stopped must not change the project.
    if (this.signal.aborted) {
      this.tracker.syntheticEnd(callId, 'Stopped', true);
      return;
    }
    const sig = opSignature(op);
    if (this.applied.has(sig)) {
      this.tracker.syntheticEnd(callId, 'Already applied', false);
      return;
    }
    if (op.type === 'file' || op.type === 'edit' || op.type === 'delete') this.remember(op.path);
    const r = await applyInlineOp(op, this.opEnv);
    if (r.ok) {
      this.applied.add(sig);
      if (op.type === 'file' || op.type === 'edit' || op.type === 'delete') this.changedFiles++;
      if (r.path && !this.written.includes(r.path)) {
        this.written.push(r.path);
        this.added.push(r.path);
      }
      if (r.note) this.notes.push(r.note);
      this.tracker.syntheticEnd(callId, r.summary, false, r.preview);
    } else {
      this.errors.push(r.error);
      this.tracker.syntheticEnd(callId, truncate(r.error, 200), true);
    }
  }

  private remember(rawPath: string): void {
    const p = normalizePath(rawPath);
    if (!p.ok || this.before.has(p.path)) return;
    this.before.set(p.path, this.env.projects.get(this.env.projectId)?.files[p.path]?.content ?? null);
  }
}

/** Does a file whose END marker never came look complete anyway? */
export function looksComplete(path: string, content: string): boolean {
  if (!content.trim()) return false;
  switch (extensionOf(path)) {
    case '.js':
      return !checkFile(path, content).some((i) => i.severity === 'error');
    case '.html': {
      if (/<html[\s>]/i.test(content)) return /<\/html>\s*$/i.test(content.trim());
      return (content.match(/<script\b/gi)?.length ?? 0) === (content.match(/<\/script>/gi)?.length ?? 0);
    }
    case '.json':
      try {
        JSON.parse(content);
        return true;
      } catch {
        return false;
      }
    case '.css':
      return (content.match(/{/g)?.length ?? 0) === (content.match(/}/g)?.length ?? 0);
    default:
      return true;
  }
}

export async function runInlineSession(deps: SessionDeps, spec: InlineSessionSpec): Promise<InlineSessionResult> {
  const { tracker, env } = spec;
  const maxCalls = Math.max(1, spec.maxCalls ?? 4);
  const tools = instrumentTools(spec.tools, tracker, deps.secrets);
  const applied = new Set<string>();
  const written: string[] = [];
  const notes: string[] = [];
  let errors: string[] = [];
  let messages = spec.messages;
  // Every call is a fresh conversation: continuations need the first turn's images again.
  const images = imagesOf(spec.messages);
  let shownBefore = '';
  let lastText = '';
  let nudged = false;
  let last: SessionResult | undefined;

  for (let call = 1; call <= maxCalls; call++) {
    if (deps.signal.aborted) throw new CancelledError();
    tracker.start(spec.model, spec.effort);
    const applier = new OpApplier(env, tracker, applied, written, deps.signal);
    let parser = new InlineParser();
    let streamed = '';
    let lastTurn = 0;
    const base = tracker.events(tools);
    const showProse = () => tracker.setText(`${shownBefore}${parser.prose}`.trim());
    const push = (text: string) => {
      applier.sync(parser, parser.pushDelta(text));
      showProse();
    };
    const restart = () => {
      // A re-sent stream starts the answer over; operations it repeats are skipped as applied.
      applier.abandonOpen('Restarted');
      parser = new InlineParser();
      streamed = '';
      showProse();
    };
    const events: TrackerEvents = {
      ...base,
      onTurnStart: (turn) => {
        base.onTurnStart?.(turn);
        const n = typeof turn === 'number' && Number.isFinite(turn) ? turn : lastTurn + 1;
        if (n > lastTurn) {
          if (lastTurn > 0) push('\n');
          lastTurn = n;
        } else restart();
      },
      onStreamRetry: (turn, attempt) => {
        base.onStreamRetry?.(turn, attempt);
        restart();
      },
      onTextDelta: (delta) => {
        if (!delta) return;
        streamed += delta;
        push(delta);
      },
    };

    let result: AgentResult;
    try {
      result = await raceAbort(deps.connection.runAgent({
        agentId: tracker.id,
        role: spec.role,
        model: spec.model,
        effort: spec.effort,
        system: spec.system,
        messages,
        tools,
        maxTurns: spec.maxTurns,
        thinking: spec.thinking ?? true,
        signal: deps.signal,
        events,
      }), deps.signal);
    } catch (e) {
      await applier.idle();
      applier.commit();
      tracker.settleOpenCalls('error');
      if (isCancelled(e, deps.signal)) {
        tracker.setStatus('cancelled');
        throw new CancelledError();
      }
      const error = scrubSecrets(friendlyError(e), deps.secrets());
      tracker.setStatus('error', error);
      return { ok: false, text: lastText, stopReason: 'error', error, modelUsed: spec.model, written, errors: [...errors], notes };
    }

    if (result.stopReason === 'refusal') {
      // The runtime withdraws a refused answer: nothing it wrote or said stands.
      applier.abandonOpen('Withdrawn');
      await applier.idle();
      const undone = await applier.revert();
      if (undone.length) deps.log('warn', `${tracker.title}: Claude withdrew its answer, so its changes to ${undone.join(', ')} were undone.`);
      tracker.setText(shownBefore.trim());
      last = settleSession(deps, spec, { ...result, text: '', fullText: '' });
      return { ...last, text: lastText, written, errors: [...errors], notes };
    }

    // The adapter may not have streamed everything (or anything): catch up from the final text.
    const full = result.text || result.fullText || '';
    if (!streamed && full) push(full);
    else if (full.length > streamed.length && full.startsWith(streamed)) push(full.slice(streamed.length));

    const end = parser.end();
    applier.take(end.ops);
    let cutOff: InlineTruncation | null = end.truncated;
    if (cutOff?.kind === 'file' && cutOff.path && cutOff.content !== undefined && result.stopReason === 'end_turn' && looksComplete(cutOff.path, cutOff.content)) {
      // Only the END marker is missing at the very end of a finished answer.
      applier.take([{ type: 'file', path: cutOff.path, content: cutOff.content, implicitClose: true }]);
      cutOff = null;
    }
    if (cutOff) applier.abandonOpen(`Cut off — ${cutOff.path ?? cutOff.kind} continues in the next part`);
    await applier.idle();
    applier.commit();
    notes.push(...applier.notes);
    errors = applier.errors.slice();

    const prose = parser.prose.trim();
    // The note for the user is the closing words, not the "I'll build…" before the files. A
    // continuation that changed nothing doesn't replace an earlier one.
    if (prose && (applier.changedFiles > 0 || !lastText)) lastText = parser.closing.trim() || prose;
    shownBefore = `${shownBefore}${prose ? `${prose}\n\n` : ''}`;

    // Settle usage/turns/status for this call (throws CancelledError when cancelled).
    last = settleSession(deps, spec, { ...result, text: prose, fullText: prose });
    if (!last.ok) return { ...last, text: lastText, written, errors, notes };

    const nothingDone = spec.expectWork && !nudged && parser.opsEmitted === 0 && !cutOff && written.length === 0;
    if (nothingDone) {
      nudged = true;
      errors.push('Your answer contained no FILE or EDIT blocks, so nothing in the project changed. Write the files now, each in a FILE block.');
    }
    const renamed = applier.notes.filter((n) => n.includes('was created as'));
    const needMore = !!cutOff || end.wantsContinue || result.stopReason === 'max_tokens' || errors.length > 0 || renamed.length > 0;
    if (!needMore) break;
    if (call === maxCalls) {
      if (cutOff) errors.push(`The answer was cut off while writing ${cutOff.path ?? `a ${cutOff.kind} block`}, and the continuation limit was reached.`);
      break;
    }
    deps.log('info', `${tracker.title}: continuing (part ${call + 1})…`);
    const next = spec.continuation({ written: [...written], cutOff: cutOff ? { kind: cutOff.kind, path: cutOff.path } : undefined, errors: [...errors, ...renamed] });
    messages = [userTurn(next, images)];
  }

  tracker.setText(shownBefore.trim());
  return { ...(last as SessionResult), text: lastText, written, errors, notes };
}

/** Images in the user turns (attachments, review frames). */
function imagesOf(messages: readonly AgentMessage[]): AgentImage[] {
  const out: AgentImage[] = [];
  for (const m of messages) {
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    for (const b of m.content) if (b.type === 'image') out.push({ mime: b.mime, base64: b.base64 });
  }
  return out;
}

function userTurn(text: string, images: readonly AgentImage[]): AgentMessage {
  if (!images.length) return { role: 'user', content: text };
  const content: AgentContentBlock[] = [{ type: 'text', text }, ...images.map((i) => ({ type: 'image' as const, ...i }))];
  return { role: 'user', content };
}
