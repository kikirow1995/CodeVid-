/** Video/HTML exports, saving files, and manual media generation. */
import { toPreviewProject } from '../preview';
import type { MediaContext, MediaOutput } from '../services';
import type { AssetKind, ID, MediaCapability, Project } from '../types';
import { formatBytes } from '../ui/kit/format';
import { mediaInFlight } from './activity';
import type { AppActions } from './actions-types';
import { getCoreServices } from './container';
import { isTouchDevice } from './environment';
import { newId } from './ids';
import { extensionForMime, sanitizeAssetName, slugify, withExtensionFor } from './paths';
import { errorText, isAbortError } from './redact';
import { abortExport, registerExport, registerMedia, unregisterExport, unregisterMedia } from './run-registry';
import { saveBlob } from './save-file';
import { exportJobs, inClaudeApp, route, toasts, type ExportJob } from './state';
import { dismiss } from './toasts';

type MediaActions = Pick<AppActions, 'exportVideo' | 'cancelExport' | 'exportHtml' | 'saveFile' | 'generateMedia'>;

const MAX_JOBS = 6;
const PROGRESS_INTERVAL_MS = 120;

/** The "Your video is ready" message of an export's file: saving the file takes it off the screen. */
const readyMessages = new WeakMap<Blob, string>();

function dismissReady(blob: Blob): void {
  const message = readyMessages.get(blob);
  for (const t of toasts.peek()) if (t.message === message) dismiss(t.id);
}

const STAGE_LABELS: Record<string, string> = {
  preparing: 'Preparing…',
  video: 'Rendering frames…',
  audio: 'Rendering audio…',
  finalizing: 'Finishing the file…',
  encoding: 'Encoding…',
};

const stageLabel = (stage: string) => STAGE_LABELS[stage] ?? (stage ? stage[0].toUpperCase() + stage.slice(1) : '');

function patchJob(id: ID, patch: Partial<ExportJob>): void {
  exportJobs.value = exportJobs.peek().map((j) => (j.id === id ? { ...j, ...patch } : j));
}

/** Keep the newest jobs; release the files of the ones dropped. */
function addJob(job: ExportJob): void {
  const list = [...exportJobs.peek(), job];
  while (list.length > MAX_JOBS) {
    const index = list.findIndex((j) => j.status !== 'running');
    if (index < 0) break;
    const [dropped] = list.splice(index, 1);
    if (dropped.result?.url) URL.revokeObjectURL(dropped.result.url);
  }
  exportJobs.value = list;
}

const CAPABILITY: Record<MediaCapability, { kind: AssetKind; mime: string; label: string; noun: string }> = {
  image: { kind: 'image', mime: 'image/png', label: 'images', noun: 'image' },
  video: { kind: 'video', mime: 'video/mp4', label: 'video', noun: 'video' },
  speech: { kind: 'audio', mime: 'audio/mpeg', label: 'voices', noun: 'voice-over' },
  sound: { kind: 'audio', mime: 'audio/mpeg', label: 'sound effects', noun: 'sound' },
  music: { kind: 'audio', mime: 'audio/mpeg', label: 'music', noun: 'music' },
};

export function mediaActions(self: AppActions): MediaActions {
  async function loadProject(projectId: ID): Promise<Project | null> {
    try {
      const project = await getCoreServices().projects.load(projectId);
      if (!project) self.toast('That project no longer exists.', 'warn');
      return project ?? null;
    } catch (e) {
      self.toast(`Couldn't open the project: ${errorText(e)}`, 'error');
      return null;
    }
  }

  const openAction = (projectId: ID) => {
    const r = route.peek();
    return r.name === 'studio' && r.projectId === projectId
      ? undefined
      : { label: 'Open', run: () => self.navigate({ name: 'studio', projectId, tab: 'assets' }) };
  };

  return {
    async exportVideo(projectId, { watching, ...opts }) {
      const project = await loadProject(projectId);
      if (!project) return;
      if (!Object.keys(project.files).length) {
        self.toast("There's nothing to export yet. Create something first.", 'warn');
        return;
      }
      const { preview, projects } = getCoreServices();
      const job: ExportJob = {
        id: newId(),
        projectId,
        kind: 'video',
        label: `${project.title}${opts.height ? ` · ${opts.height}p` : ''}`,
        status: 'running',
        progress: 0,
        stage: stageLabel('preparing'),
        startedAt: Date.now(),
      };
      addJob(job);
      const controller = new AbortController();
      registerExport(job.id, projectId, controller);
      const release = projects.retain(projectId);
      let lastPatch = 0;
      let lastStage = '';
      try {
        const result = await preview.record(toPreviewProject(project), {
          ...opts,
          signal: controller.signal,
          onProgress(p, stage) {
            const t = Date.now();
            const label = stageLabel(stage);
            // The recorder reports every frame: update the UI at most ~8×/s (and on stage changes).
            if (label === lastStage && t - lastPatch < PROGRESS_INTERVAL_MS && p < 1) return;
            lastPatch = t;
            lastStage = label;
            patchJob(job.id, { progress: Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0)), stage: label });
          },
        });
        const ext = extensionForMime(result.mime) ?? (/mp4/i.test(result.mime) ? '.mp4' : '.webm');
        const filename = `${slugify(project.title)}${ext}`;
        const url = URL.createObjectURL(result.blob);
        patchJob(job.id, { status: 'done', progress: 1, stage: 'Done', result: { ...result, url, filename } });
        self.haptic('success');
        if (watching?.()) return;
        const silent = result.audio === 'unsupported' ? ', but it has no sound' : result.speechMissing ? ', but without the narration' : '';
        const message = `Your video is ready${silent} (${formatBytes(result.blob.size)}).`;
        readyMessages.set(result.blob, message);
        self.toast(message, silent ? 'warn' : 'success', {
          action: { label: isTouchDevice() ? 'Share' : 'Save', run: () => void self.saveFile(result.blob, filename) },
          timeoutMs: 15_000,
        });
      } catch (e) {
        if (controller.signal.aborted || isAbortError(e)) {
          patchJob(job.id, { status: 'cancelled', stage: 'Cancelled' });
        } else {
          const message = errorText(e, 'The export failed.');
          patchJob(job.id, { status: 'error', error: message, stage: 'Failed' });
          self.toast(`Export failed: ${message}`, 'error');
          self.haptic('error');
        }
      } finally {
        unregisterExport(job.id);
        release();
      }
    },

    cancelExport(jobId) {
      abortExport(jobId);
      const job = exportJobs.peek().find((j) => j.id === jobId);
      if (job?.status === 'running') patchJob(jobId, { status: 'cancelled', stage: 'Cancelled' });
    },

    async exportHtml(projectId) {
      const project = await loadProject(projectId);
      if (!project) return;
      if (!Object.keys(project.files).length) {
        self.toast("There's nothing to export yet. Create something first.", 'warn');
        return;
      }
      const { preview } = getCoreServices();
      const job: ExportJob = {
        id: newId(),
        projectId,
        kind: 'html',
        label: `${project.title} · HTML`,
        status: 'running',
        progress: 0,
        stage: 'Packaging…',
        startedAt: Date.now(),
      };
      addJob(job);
      try {
        const blob = await preview.exportStandaloneHtml(toPreviewProject(project));
        const filename = `${slugify(project.title)}.html`;
        const url = URL.createObjectURL(blob);
        patchJob(job.id, {
          status: 'done',
          progress: 1,
          stage: 'Done',
          result: { blob, mime: blob.type || 'text/html', duration: project.durationSec ?? 0, width: 0, height: 0, url, filename },
        });
        await self.saveFile(blob, filename);
      } catch (e) {
        const message = errorText(e, "Couldn't build the HTML file.");
        patchJob(job.id, { status: 'error', error: message, stage: 'Failed' });
        self.toast(`Export failed: ${message}`, 'error');
      }
    },

    async saveFile(blob, filename) {
      // No awaits before saveBlob: Web Share and Claude downloads need the user's tap.
      const result = await saveBlob(blob, filename, { inClaudeApp: inClaudeApp.peek() });
      if (['saved', 'shared', 'downloaded'].includes(result.outcome)) dismissReady(blob);
      switch (result.outcome) {
        case 'needs-gesture':
          self.toast('Your file is ready.', 'success', {
            action: { label: 'Share', run: () => void self.saveFile(blob, filename) },
            timeoutMs: 20_000,
          });
          break;
        case 'saved':
          self.toast(result.message, 'success');
          break;
        case 'downloaded':
          if (isTouchDevice()) self.toast(`Downloading ${filename}…`, 'info');
          break;
        case 'unavailable':
          self.toast(result.message, 'warn');
          break;
        case 'failed':
          self.toast(result.message, 'error');
          break;
        default:
          break;
      }
    },

    async generateMedia(projectId, capability, request) {
      const { providers, projects } = getCoreServices();
      const spec = CAPABILITY[capability];
      if (!spec) return null;
      const pick = providers.isAvailable(capability) ? providers.pick(capability) : null;
      if (!pick) {
        self.toast(`Add a provider key for ${spec.label} in Settings → Providers.`, 'warn', {
          action: { label: 'Settings', run: () => self.navigate({ name: 'settings', section: 'providers' }) },
        });
        return null;
      }
      const prompt = (request.prompt ?? '').trim();
      const text = (request.text ?? '').trim();
      if (!prompt && !(capability === 'speech' && text)) {
        self.toast(`Describe the ${spec.noun} to generate.`, 'warn');
        return null;
      }
      const project = await loadProject(projectId);
      if (!project) return null;
      const name = withExtensionFor(sanitizeAssetName(request.name || `${capability}-${Date.now().toString(36)}`), spec.mime);
      let pending;
      try {
        pending = await projects.createAsset(projectId, {
          name,
          kind: spec.kind,
          mime: spec.mime,
          size: 0,
          source: 'generated',
          provider: `${pick.provider}:${pick.model}`,
          prompt: prompt || text,
          status: 'pending',
        });
      } catch (e) {
        self.toast(`Couldn't start the generation: ${errorText(e)}`, 'error');
        return null;
      }

      const controller = new AbortController();
      registerMedia(pending.id, projectId, controller);
      const release = projects.retain(projectId);
      mediaInFlight.value = mediaInFlight.peek() + 1;
      const ctx: MediaContext = {
        signal: controller.signal,
        getAsset: (assetName) => projects.getAssetBlobByName(projectId, assetName),
      };
      const base = { name: pending.name, prompt: prompt || text };
      const call = (): Promise<MediaOutput> => {
        switch (capability) {
          case 'image':
            return providers.generateImage({ ...base, aspect: project.aspect, style: project.style }, ctx);
          case 'video':
            return providers.generateVideo({ ...base, aspect: project.aspect, durationSec: request.durationSec }, ctx);
          case 'speech':
            return providers.generateSpeech({ ...base, text: text || prompt, voice: request.voice }, ctx);
          case 'sound':
            return providers.generateSound({ ...base, durationSec: request.durationSec }, ctx);
          case 'music':
            return providers.generateMusic({ ...base, durationSec: request.durationSec }, ctx);
        }
      };

      void (async () => {
        try {
          const out = await call();
          const fixedName = withExtensionFor(pending.name, out.mime || spec.mime);
          const done = await projects.finishAsset(projectId, pending.id, out.blob, {
            mime: out.mime || out.blob.type || spec.mime,
            provider: `${out.provider}:${out.model}`,
            ...(out.width ? { width: out.width } : {}),
            ...(out.height ? { height: out.height } : {}),
            ...(out.duration ? { duration: out.duration } : {}),
            ...(fixedName !== pending.name ? { name: fixedName } : {}),
          });
          self.toast(`${done.name} is ready.`, 'success', { action: openAction(projectId) });
          self.haptic('success');
        } catch (e) {
          const message = errorText(e, 'Generation failed.');
          await projects.failAsset(projectId, pending.id, controller.signal.aborted ? 'Cancelled.' : message).catch(() => undefined);
          if (!controller.signal.aborted && !isAbortError(e)) {
            self.toast(`Couldn't generate ${pending.name}: ${message}`, 'error', { action: openAction(projectId) });
            self.haptic('error');
          }
        } finally {
          unregisterMedia(pending.id);
          release();
          mediaInFlight.value = Math.max(0, mediaInFlight.peek() - 1);
        }
      })();
      return pending;
    },
  };
}
