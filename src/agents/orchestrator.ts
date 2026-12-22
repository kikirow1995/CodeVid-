/**
 * The orchestrator: turns a prompt into a working project.
 *
 *   routing → context → build (builder, or director → workers → integrator) → wait for media
 *   → testing/fixing → learning → finish
 *
 * Every run streams fresh RunState snapshots (throttled ~10/s) and its `done` promise always
 * resolves — with status 'done', 'error' (a friendly message saying how to fix it) or
 * 'cancelled' (files written so far are kept).
 */
import type { ClaudeConnection, Orchestrator, OrchestratorDeps, RunHandle } from '../services';
import type { MediaCapability, ModelInfo, RunRequest, RunState, Settings } from '../types';
import { ZERO_USAGE } from '../types';
import { referenceBudget } from './budget';
import { buildProject } from './build';
import { MEDIA_CAPS, gatherContext } from './context';
import { costOf, finishRun, snapshotRun, versionLabel } from './finish';
import { recordShortcutUse, runLibrarian } from './librarian';
import { MediaManager, defaultMediaCap } from './media';
import { hasVision } from './models';
import { runPreviewCheck, syncDeclaredDuration } from './qa';
import { qualityLoop } from './qa-loop';
import { buildReference } from './reference';
import { decideRun, routerModelFor, wantsRouterCall } from './router';
import { ROLE_TITLES } from './prompts/roles';
import { styleGuide } from './prompts/styles';
import { systemInstructions } from './prompts/system';
import { RunStore } from './run-store';
import { checkDuration, currentProject, type RunContext } from './run-context';
import { collectSecrets, scrubSecrets } from './secrets';
import type { ToolHooks } from './tools';
import { AgentTracker } from './tracker';
import { CancelledError, RunFailure, friendlyError, isCancelled, listJoin, newId, raceAbort, truncate, utf8Bytes } from './util';

const NOT_CONNECTED = 'Connect Claude in Settings to start creating: add your Anthropic API key, or open CodeVid inside the Claude app.';

export function createOrchestrator(deps: OrchestratorDeps): Orchestrator {
  const running = new Map<string, Run>();
  const setActive = (active: boolean) => {
    try {
      deps.onRunActive?.(active);
    } catch {
      /* wake lock / haptics are optional */
    }
  };
  return {
    start(request: RunRequest, opts?: { onUpdate?(run: RunState): void }): RunHandle {
      const run = new Run(deps, request, opts?.onUpdate);
      running.set(run.id, run);
      if (running.size === 1) setActive(true);
      const done = run.execute().finally(() => {
        running.delete(run.id);
        if (running.size === 0) setActive(false);
      });
      return { id: run.id, cancel: () => run.cancel(), done };
    },
    active(): string[] {
      return [...running.keys()];
    },
  };
}

class Run {
  readonly id = newId('run');
  private readonly controller = new AbortController();
  private readonly store: RunStore;
  private rc: RunContext | undefined;
  private media: MediaManager | undefined;

  constructor(
    private readonly deps: OrchestratorDeps,
    private readonly request: RunRequest,
    onUpdate?: (run: RunState) => void,
  ) {
    this.store = new RunStore(
      {
        id: this.id,
        projectId: request.projectId,
        request,
        status: 'queued',
        agents: [],
        usage: ZERO_USAGE,
        learnedShortcuts: [],
        pendingMedia: 0,
        log: [],
        startedAt: Date.now(),
      },
      onUpdate,
    );
  }

  private get signal(): AbortSignal {
    return this.controller.signal;
  }

  cancel(): void {
    if (this.signal.aborted || isTerminal(this.store.get())) return;
    this.store.log('info', 'Stopping…');
    this.controller.abort(new CancelledError());
  }

  /** Never rejects. */
  async execute(): Promise<RunState> {
    try {
      const rc = await this.prepare();
      this.rc = rc;
      await keepUnsavedFiles(rc);
      await buildProject(rc);
      await this.waitForMedia(rc);
      await qualityLoop(rc);
      await recordShortcutUse(rc);
      await runLibrarian(rc);
      if (this.signal.aborted) throw new CancelledError();
      const summary = await finishRun(rc);
      await this.complete('done', { summary });
    } catch (e) {
      if (isCancelled(e, this.signal)) await this.complete('cancelled', {});
      else await this.complete('error', { error: this.errorMessage(e) });
    }
    return this.store.get();
  }

  private secrets = (): string[] => {
    try {
      return collectSecrets(this.deps.getSettings());
    } catch {
      return [];
    }
  };

  private log = (level: 'info' | 'warn' | 'error', message: string): void => {
    this.store.log(level, scrubSecrets(truncate(message, 600), this.secrets()));
  };

  private errorMessage(e: unknown): string {
    const text = e instanceof RunFailure ? e.message : friendlyError(e);
    return scrubSecrets(truncate(text, 600), this.secrets());
  }

  // ───────────────────────────── routing & context

  private async prepare(): Promise<RunContext> {
    const { deps, request, store, signal } = this;
    store.setStatus('routing');
    const connection: ClaudeConnection | null = deps.getConnection();
    if (!connection) throw new RunFailure(NOT_CONNECTED);
    const settings: Settings = deps.getSettings();
    let models: ModelInfo[] = [];
    try {
      models = deps.getModels() ?? [];
    } catch {
      models = [];
    }
    const project = deps.projects.get(request.projectId);
    if (!project) throw new RunFailure('This project no longer exists. Open it again from the Projects tab.');
    if (connection.capabilities.mode === 'claude-app') await this.warmUp(connection);
    const caps = connection.capabilities;

    const mediaAvailable: Partial<Record<MediaCapability, boolean>> = {};
    for (const cap of MEDIA_CAPS) {
      try {
        mediaAvailable[cap] = !!deps.providers.isAvailable(cap);
      } catch {
        mediaAvailable[cap] = false;
      }
    }

    // Router: explicit choices win; the automatic parts come from a quick call (or the heuristic).
    let router: AgentTracker | undefined;
    if (wantsRouterCall(request, models)) {
      router = new AgentTracker(store, { role: 'router', title: ROLE_TITLES.router, model: routerModelFor(models) }, { showThinking: false });
      router.start();
    }
    let routed: Awaited<ReturnType<typeof decideRun>>;
    try {
      routed = await decideRun({
        request,
        project,
        connection,
        models,
        settings,
        mediaAvailable,
        signal,
        onCall: (info) => {
          if (info.usage) store.addCallUsage(info.model, info.usage, router?.id);
        },
        log: (level, message) => this.log(level, message),
      });
    } catch (e) {
      router?.setStatus(isCancelled(e, signal) ? 'cancelled' : 'error');
      throw e;
    }
    const decision = routed.decision;
    if (router) {
      router.setText(routed.routedBy === 'model' ? decision.reasoning : `${decision.reasoning}\n(Quick routing was unavailable, so built-in rules decided.)`);
      router.setStatus('done');
    }
    store.patch({ decision });
    this.log('info', decision.reasoning);

    const gathered = await gatherContext(deps, request, {
      signal,
      wantImages: caps.inputImages && hasVision(models, decision.leadModel),
      log: (level, message) => this.log(level, message),
    });
    if (signal.aborted) throw new CancelledError();

    const protocol = caps.fileProtocol === 'inline' ? 'inline' : 'tools';
    // The reference must leave room for the largest role instructions (Claude-account mode).
    const instructionBytes = Math.max(
      ...(['builder', 'integrator', 'visual'] as const).map((role) => {
        const s = systemInstructions({ role, kind: decision.kind, protocol, readTools: caps.toolRounds > 0, learning: settings.learning.autoLearn });
        return utf8Bytes(s.head) + utf8Bytes(s.tail);
      }),
    );
    const maxBytes = referenceBudget(caps, instructionBytes + 1024);
    const reference = buildReference({ kind: decision.kind, needs: decision.needs, style: request.style }, maxBytes === undefined ? {} : { maxBytes });
    if (reference.dropped.length || reference.truncated.length) {
      this.log('info', `Runtime reference trimmed to fit (${[...reference.truncated.map((n) => `${n} shortened`), ...reference.dropped.map((n) => `${n} left out`)].join(', ')}).`);
    }

    const media = new MediaManager({
      projects: deps.projects,
      providers: deps.providers,
      projectId: request.projectId,
      signal,
      defaults: { aspect: request.aspect, style: request.style },
      onChange: (jobs) => store.patch({ pendingMedia: jobs.filter((j) => j.status === 'running').length }),
      log: (level, message) => this.log(level, message),
      secrets: this.secrets,
    });
    this.media = media;

    const changedFiles = new Set<string>();
    const usedShortcuts = new Set<string>();
    let rcRef: RunContext | undefined;
    const hooks: ToolHooks = {
      fileChanged: (path) => changedFiles.add(path),
      shortcutUsed: (name) => usedShortcuts.add(name),
      shortcutSaved: ({ id, name, action }) => {
        if (id) store.update((s) => (s.learnedShortcuts.includes(id) ? s : { ...s, learnedShortcuts: [...s.learnedShortcuts, id] }));
        this.log('info', `Shortcut “${name}” ${action === 'created' ? 'saved to' : action === 'updated' ? 'updated in' : 'merged into'} the library.`);
      },
      log: (level, message) => this.log(level, message),
      runPreview: async ({ duration, signal: s }) => {
        const check = await runPreviewCheck({ preview: deps.preview, projects: deps.projects }, request.projectId, { duration: duration ?? (rcRef ? checkDuration(rcRef) : 8), signal: s });
        await syncDeclaredDuration(deps.projects, request.projectId, check).catch(() => false);
        return check;
      },
    };

    const rc: RunContext = {
      deps,
      runId: this.id,
      request,
      store,
      connection,
      caps,
      settings,
      models,
      signal,
      media,
      protocol,
      decision,
      gathered,
      brief: {
        request,
        decision,
        project: gathered.project,
        durationSec: request.durationSec ?? gathered.project.durationSec,
        styleGuide: styleGuide(request.style, gathered.styleShortcuts.map((s) => ({ name: s.name, title: s.title, content: s.content }))),
        attachments: gathered.attachments.map((a) => a.asset),
      },
      reference: reference.text,
      changedFiles,
      usedShortcuts,
      secrets: this.secrets,
      log: this.log,
      hooks,
      session: { connection, signal, secrets: this.secrets, log: this.log },
    };
    rcRef = rc;
    return rc;
  }

  /**
   * In the Claude app the prompt-size and image limits are known once the runtime has answered;
   * ask for them before any prompt is sized. Unavailable → a clear error before any work starts.
   */
  private async warmUp(connection: ClaudeConnection): Promise<void> {
    let status: { ok: boolean; message: string };
    try {
      status = await raceAbort(connection.testConnection(), this.signal);
    } catch (e) {
      if (isCancelled(e, this.signal)) throw new CancelledError();
      return; // the first real call reports the problem
    }
    if (!status.ok) throw new RunFailure(status.message || NOT_CONNECTED);
  }

  // ───────────────────────────── media

  private async waitForMedia(rc: RunContext): Promise<void> {
    const pending = rc.media.pending();
    if (!pending) return;
    this.log('info', `Waiting for ${pending} media generation${pending === 1 ? '' : 's'} to finish before testing…`);
    const { missing } = await rc.media.waitForAll({
      signal: this.signal,
      capMs: defaultMediaCap,
      onWait: (jobs) => this.store.patch({ pendingMedia: jobs.length }),
    });
    this.store.patch({ pendingMedia: rc.media.pending() });
    if (missing.length) {
      this.log('warn', `${listJoin(missing.map((j) => j.assetName))} ${missing.length === 1 ? 'is' : 'are'} still generating; testing without ${missing.length === 1 ? 'it' : 'them'} for now.`);
    }
  }

  // ───────────────────────────── ending

  private async complete(status: 'done' | 'error' | 'cancelled', o: { summary?: string; error?: string }): Promise<void> {
    const rc = this.rc;
    if (status !== 'done' && rc) await snapshotRun(rc, status === 'cancelled' ? ' (stopped)' : ' (unfinished)');
    if (o.error) this.store.log('error', o.error);
    // Agents still marked as working end with the run.
    const agentStatus = status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'error';
    this.store.update((s) => {
      if (!s.agents.some((a) => a.status === 'running' || a.status === 'queued')) return s;
      const now = Date.now();
      return {
        ...s,
        agents: s.agents.map((a) =>
          a.status === 'running' || a.status === 'queued'
            ? {
                ...a,
                status: a.status === 'queued' && status !== 'done' ? 'cancelled' : agentStatus,
                endedAt: now,
                toolCalls: a.toolCalls.map((c) => (c.status === 'streaming' || c.status === 'running' ? { ...c, status: 'error' as const, endedAt: now, summary: c.summary ?? 'Stopped' } : c)),
              }
            : a,
        ),
      };
    });
    const costUsd = rc ? costOf(this.store, rc) : undefined;
    this.store.patch({
      status,
      endedAt: Date.now(),
      // A finished run is never updated again, so it can't count generations that are still
      // running (they finish on their own: the reply says so and the asset shows as pending).
      pendingMedia: 0,
      ...(o.summary !== undefined ? { summary: o.summary } : {}),
      ...(o.error !== undefined ? { error: o.error } : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
    });
    try {
      await this.deps.projects.saveRun(this.store.get());
    } catch {
      /* the app saves the final run state as well */
    }
    this.store.dispose();
  }
}

/**
 * Files that no version holds yet (edited by hand since the last run, or the last snapshot
 * failed) get a version before the agents change them, so the user can always go back.
 */
async function keepUnsavedFiles(rc: RunContext): Promise<void> {
  const project = currentProject(rc);
  const files = project.files ?? {};
  if (!Object.keys(files).length) return;
  const last = project.versions?.at(-1);
  if (last && sameFiles(last.files, files)) return;
  try {
    await rc.deps.projects.snapshot(rc.request.projectId, `Before: ${versionLabel(rc.request.prompt)}`);
  } catch (e) {
    rc.log('warn', `Couldn't save a version of the current files: ${truncate(friendlyError(e), 160)}`);
  }
}

function sameFiles(a: Record<string, { content: string }>, b: Record<string, { content: string }>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => b[k] !== undefined && b[k].content === a[k].content);
}

function isTerminal(s: RunState): boolean {
  return s.status === 'done' || s.status === 'error' || s.status === 'cancelled';
}
