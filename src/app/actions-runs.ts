/** Starting, following and cancelling runs. */
import type { ID, RunRequest, RunState } from '../types';
import type { AppActions } from './actions-types';
import { getCoreServices } from './container';
import { kindNoun } from './project-model';
import { errorText } from './redact';
import { getRunHandle, liveRunOn, registerRun, unregisterRun } from './run-registry';
import { currentProject, online, route, runs, settings, storageInfo } from './state';

type RunActions = Pick<AppActions, 'startRun' | 'cancelRun' | 'runsFor'>;

const TERMINAL = new Set<RunState['status']>(['done', 'error', 'cancelled']);

function putRun(run: RunState): void {
  runs.value = { ...runs.peek(), [run.id]: run };
}

/**
 * A toast-sized headline from the run summary (the full text is in the chat): the first clause of
 * its first line, without markdown. "**Neon Pulse** is ready: an 8-second…" → "Neon Pulse is ready."
 */
export function summaryHeadline(text: string | undefined, max = 90): string {
  const line = (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*•]\s+)/, '').replace(/\*\*|__|`/g, '').trim())
    .find(Boolean) ?? '';
  const clause = /^(.{12,}?)(?:[.!?](?:\s|$)|:\s|\s[—–]\s)/.exec(line)?.[1] ?? line;
  const head = clause.length > max ? `${clause.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : clause;
  return head && !/[.!?…]$/.test(head) ? `${head}.` : head;
}

let persistenceAsked = false;

export function runActions(self: AppActions): RunActions {
  /** After the first successful run there is something worth keeping: ask not to be evicted. */
  async function askForPersistence(): Promise<void> {
    if (persistenceAsked) return;
    persistenceAsked = true;
    try {
      const { storage } = getCoreServices();
      if (!storage.persistent) return;
      const persisted = await storage.requestPersistence();
      storageInfo.value = { ...storageInfo.peek(), persisted };
    } catch {
      // Best effort.
    }
  }

  function announce(final: RunState, title: string): void {
    const r = route.peek();
    const here = r.name === 'studio' && r.projectId === final.projectId && document.visibilityState !== 'hidden';
    const open = here ? undefined : { label: 'Open', run: () => self.navigate({ name: 'studio', projectId: final.projectId }) };
    if (final.status === 'done') {
      const what = final.decision ? kindNoun(final.decision.kind) : 'project';
      self.toast(here ? summaryHeadline(final.summary) || `Your ${what} is ready.` : `“${title}” is ready.`, 'success', { action: open });
      self.haptic('success');
      void askForPersistence();
    } else if (final.status === 'error') {
      self.toast(`The build of “${title}” failed: ${errorText(final.error, 'unknown error')}`, 'error', { action: open });
      self.haptic('error');
    } else if (final.status === 'cancelled') {
      self.toast('Build stopped.', 'info');
    }
  }

  return {
    async startRun(input) {
      const project = currentProject.peek();
      if (!project) {
        self.toast('Open a project first.', 'warn');
        return null;
      }
      const prompt = (input.prompt ?? '').trim();
      if (!prompt) {
        self.toast('Describe what you want to make.', 'warn');
        return null;
      }
      const services = getCoreServices();
      if (!services.connection()) {
        self.toast('Connect Claude to start creating: add your API key in Settings.', 'warn', {
          action: { label: 'Settings', run: () => self.navigate({ name: 'settings', section: 'connection' }) },
        });
        return null;
      }
      if (!online.peek()) {
        self.toast("You're offline. Connect to the internet to start a build.", 'warn');
        return null;
      }
      if (liveRunOn(project.id)) {
        self.toast('A build is already running on this project. Wait for it or stop it first.', 'warn');
        return null;
      }

      const { projects, orchestrator } = services;
      const attachments = (input.attachments ?? []).filter((id) => project.assets.some((a) => a.id === id && a.status === 'ready'));
      const explicit = {
        ...(input.kind && input.kind !== 'auto' && input.kind !== project.kind ? { kind: input.kind } : {}),
        ...(input.style && input.style !== project.style ? { style: input.style } : {}),
        ...(input.aspect && input.aspect !== project.aspect ? { aspect: input.aspect } : {}),
        ...(input.durationSec && input.durationSec !== project.durationSec ? { durationSec: input.durationSec } : {}),
      };
      if (Object.keys(explicit).length) await projects.setMeta(project.id, explicit).catch(() => undefined);

      const request: RunRequest = {
        projectId: project.id,
        prompt,
        kind: input.kind ?? project.kind,
        style: input.style ?? project.style,
        aspect: input.aspect ?? project.aspect,
        durationSec: input.durationSec ?? project.durationSec,
        ...(attachments.length ? { attachments } : {}),
        prefs: { ...settings.peek().run, ...input.prefs },
      };

      // The user's message is in place before the orchestrator reads the project.
      const message = await projects.addMessage(project.id, { role: 'user', text: prompt, ...(attachments.length ? { attachments } : {}) });
      const release = projects.retain(project.id);
      let handle;
      try {
        handle = orchestrator.start(request, { onUpdate: (run) => putRun(run) });
      } catch (e) {
        release();
        await projects.removeMessage(project.id, message.id).catch(() => undefined);
        self.toast(`Couldn't start the build: ${errorText(e)}`, 'error');
        return null;
      }
      registerRun(handle, project.id);
      void projects.updateMessage(project.id, message.id, { runId: handle.id }).catch(() => undefined);
      self.haptic('medium');

      const title = project.title;
      handle.done
        .then(
          (final) => final,
          (e: unknown): RunState | undefined => {
            const last = runs.peek()[handle.id];
            return last ? { ...last, status: 'error', error: errorText(e), endedAt: Date.now() } : undefined;
          },
        )
        .then(async (final) => {
          unregisterRun(handle.id);
          release();
          if (!final) {
            self.toast(`The build of “${title}” stopped unexpectedly.`, 'error');
            return;
          }
          putRun(final);
          await projects.saveRun(final).catch(() => undefined);
          await projects.flush(final.projectId).catch(() => undefined);
          announce(final, projects.get(final.projectId)?.title ?? title);
        })
        .catch((e: unknown) => console.warn('[runs] completion handling failed', e));
      return handle.id;
    },

    cancelRun(runId) {
      const handle = getRunHandle(runId);
      if (handle) {
        try {
          handle.cancel();
        } catch {
          // Already finished.
        }
        return;
      }
      // A stale run from storage that is not live in this session.
      const run = runs.peek()[runId];
      if (run && !TERMINAL.has(run.status)) {
        const stopped: RunState = { ...run, status: 'cancelled', pendingMedia: 0, endedAt: Date.now() };
        putRun(stopped);
        try {
          void getCoreServices().projects.saveRun(stopped);
        } catch {
          // not initialised
        }
      }
    },

    runsFor(projectId: ID) {
      // `.value` so a component calling this during render re-renders with new runs.
      return Object.values(runs.value)
        .filter((r) => r.projectId === projectId)
        .sort((a, b) => a.startedAt - b.startedAt);
    },
  };
}
