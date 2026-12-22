/** Project, file, version and asset actions. */
import type { AssetMeta, ID, Project, RunState } from '../types';
import { formatBytes, pluralize } from '../ui/kit/format';
import { MEDIA_FILE_MAX, MEDIA_TOTAL_MAX } from './account/limits';
import type { AppActions } from './actions-types';
import { assetUrl, revokeAssetUrl, revokeProjectUrls } from './asset-urls';
import { getCoreServices } from './container';
import { newId } from './ids';
import { detectMime, readMediaInfo } from './media-info';
import { PathError, isValidProjectPath, kindFromMime, sanitizeAssetName, slugify, withExtensionFor } from './paths';
import {
  LARGE_PROJECT_BYTES,
  MAX_IMPORT_BYTES,
  PROJECT_FILE_SUFFIX,
  ProjectFileError,
  encodeProjectFile,
  readProjectFile,
} from './project-file';
import { newProject } from './project-model';
import { ProjectNotFoundError } from './projects';
import { errorText } from './redact';
import { isLiveRun, markInterrupted, cancelMediaFor, cancelProjectWork, runsLiveElsewhere } from './run-registry';
import { accountStatus, currentProject, projectList, route, runs, savesToAccount, settings, storageInfo } from './state';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const RATED_KV_KEY = 'ratedRuns';

type ProjectActions = Pick<
  AppActions,
  | 'createProject'
  | 'openProject'
  | 'closeProject'
  | 'updateProject'
  | 'duplicateProject'
  | 'deleteProject'
  | 'writeFile'
  | 'deleteFile'
  | 'restoreVersion'
  | 'addAssetFromFile'
  | 'deleteAsset'
  | 'renameAsset'
  | 'getAssetUrl'
  | 'rateResult'
  | 'exportProjectFile'
  | 'importProjectFile'
>;

const TERMINAL = new Set<RunState['status']>(['done', 'error', 'cancelled']);

/** "Space trip" → "Space trip copy", "Space trip copy 2", … */
function freeTitle(wanted: string): string {
  const taken = new Set(projectList.peek().map((p) => p.title.trim().toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${wanted} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return wanted;
}

/**
 * Runs of the opened project from storage, merged with what is live in memory. Unfinished ones
 * that no window is running were cut off by a closed app: they become 'Interrupted' (returned,
 * to be saved). Those another window is running (`elsewhere`) are left out: that window shows
 * and saves them, and this one would only show a frozen copy.
 */
function mergeStoredRuns(projectId: ID, stored: RunState[], elsewhere: ReadonlySet<ID> = new Set()): RunState[] {
  const live = runs.peek();
  const next: Record<ID, RunState> = {};
  for (const run of Object.values(live)) {
    // Keep every in-flight run and this project's runs; let other finished runs go.
    if (!TERMINAL.has(run.status) || run.projectId === projectId) next[run.id] = run;
  }
  const repaired: RunState[] = [];
  for (const run of stored) {
    if (next[run.id]) continue;
    if (!TERMINAL.has(run.status) && elsewhere.has(run.id)) continue;
    if (!TERMINAL.has(run.status) && !isLiveRun(run.id)) {
      const fixed = markInterrupted(run);
      repaired.push(fixed);
      next[run.id] = fixed;
    } else next[run.id] = run;
  }
  runs.value = next;
  return repaired;
}

export function projectActions(self: AppActions): ProjectActions {
  const opening = new Map<ID, Promise<void>>();

  const fail = (prefix: string, e: unknown) => {
    self.toast(e instanceof PathError ? e.message : `${prefix}: ${errorText(e)}`, 'error');
  };

  /** Inside Claude, files reach the user's other devices as well: say when some can't. */
  const tellIfKeptHere = (files: readonly Pick<AssetMeta, 'name' | 'size'>[]) => {
    if (!savesToAccount.peek()) return;
    const large = files.filter((f) => f.size > MEDIA_FILE_MAX);
    const room = MEDIA_TOTAL_MAX - (accountStatus.peek()?.mediaBytes ?? 0);
    if (!large.length && files.reduce((n, f) => n + f.size, 0) <= room) return;
    const which = large.length ? large : files;
    const one = which.length === 1;
    const what = one ? `“${which[0].name}”` : pluralize(which.length, 'file');
    const kept = storageInfo.peek().persistent ? `${one ? 'stays' : 'stay'} on this device only` : `${one ? 'is' : 'are'} gone when you close CodeVid`;
    const why = large.length
      ? `${what} ${one ? 'is' : 'are'} over ${formatBytes(MEDIA_FILE_MAX)}, too large for your Claude account`
      : `Your Claude account has no room left for ${one ? what : `all of the ${what}`}`;
    self.toast(`${why}, so ${one ? 'it' : large.length ? 'they' : 'some'} ${kept}.`, 'info', { timeoutMs: 8000 });
  };

  return {
    async createProject(init = {}) {
      const { projects, shortcuts } = getCoreServices();
      const project: Project = newProject(newId(), init, settings.peek().defaults, projectList.peek().map((p) => p.title), Date.now());
      if (init.templateShortcutId) {
        try {
          const template = await shortcuts.get(init.templateShortcutId);
          if (template?.kind === 'template' && template.files) {
            for (const [path, content] of Object.entries(template.files)) {
              if (typeof content === 'string' && isValidProjectPath(path)) {
                project.files[path] = { path, content, updatedAt: project.createdAt };
              }
            }
            void shortcuts.recordUse([template.name]).catch(() => undefined);
          } else {
            self.toast("That template isn't available any more, so the project starts empty.", 'warn');
          }
        } catch (e) {
          self.toast(`Couldn't load the template: ${errorText(e)}. The project starts empty.`, 'warn');
        }
      }
      await projects.add(project);
      return project;
    },

    openProject(id) {
      const inflight = opening.get(id);
      if (inflight) return inflight;
      const work = (async () => {
        let project: Project | undefined;
        let services: ReturnType<typeof getCoreServices>;
        let onItsWay = false;
        try {
          services = getCoreServices();
          project = await services.projects.load(id);
          if (!project && services.account) {
            // After a reload on a device that forgets, it may still be on its way from the account.
            onItsWay = !(await services.account.arrival(id));
            project = await services.projects.load(id);
          }
        } catch (e) {
          fail("Couldn't open the project", e);
          return;
        }
        const { projects, storage } = services;
        if (!project) {
          self.toast(onItsWay ? "That project hasn't arrived from your Claude account yet. It appears here when it does." : 'That project no longer exists.', 'warn');
          const r = route.peek();
          if (r.name === 'studio' && r.projectId === id) self.navigate({ name: 'projects' }, { replace: true });
          return;
        }
        const prev = currentProject.peek();
        if (prev && prev.id !== id) {
          void projects.flush(prev.id);
          revokeProjectUrls(prev.id);
        }
        currentProject.value = projects.get(id) ?? project;
        try {
          const [stored, elsewhere] = await Promise.all([storage.getRuns(id), runsLiveElsewhere()]);
          const repaired = mergeStoredRuns(id, stored, elsewhere);
          for (const run of repaired) void projects.saveRun(run);
        } catch {
          // Run history is optional.
        }
      })().finally(() => opening.delete(id));
      opening.set(id, work);
      return work;
    },

    closeProject() {
      const p = currentProject.peek();
      if (!p) return;
      try {
        void getCoreServices().projects.flush(p.id);
      } catch {
        // not initialised (tests)
      }
      revokeProjectUrls(p.id);
      currentProject.value = null;
    },

    async updateProject(id, patch) {
      try {
        await getCoreServices().projects.setMeta(id, patch);
      } catch (e) {
        fail("Couldn't update the project", e);
      }
    },

    async duplicateProject(id) {
      const { projects, storage } = getCoreServices();
      let copyId: ID | null = null;
      try {
        await projects.flush(id);
        const source = await projects.load(id);
        if (!source) {
          self.toast('That project no longer exists.', 'warn');
          return null;
        }
        copyId = newId();
        const now = Date.now();
        const assets = source.assets.filter((a) => a.status !== 'pending');
        for (const asset of assets) {
          if (asset.status !== 'ready') continue;
          const blob = await storage.getBlob(id, asset.id);
          if (blob) await storage.putBlob(copyId, asset.id, blob);
        }
        const copy: Project = {
          ...source,
          id: copyId,
          title: freeTitle(`${source.title} copy`),
          assets,
          createdAt: now,
          updatedAt: now,
        };
        delete copy.rating;
        await projects.add(copy);
        self.toast(`Duplicated as “${copy.title}”.`, 'success');
        return copy;
      } catch (e) {
        if (copyId) await storage.deleteProject(copyId).catch(() => undefined);
        fail("Couldn't duplicate the project", e);
        return null;
      }
    },

    async deleteProject(id) {
      const { projects } = getCoreServices();
      const title = projects.get(id)?.title ?? projectList.peek().find((p) => p.id === id)?.title;
      cancelProjectWork(id);
      const r = route.peek();
      const wasOpen = currentProject.peek()?.id === id || (r.name === 'studio' && r.projectId === id);
      revokeProjectUrls(id);
      try {
        await projects.remove(id);
      } catch (e) {
        fail("Couldn't delete the project", e);
        return;
      }
      const remaining: Record<ID, RunState> = {};
      for (const run of Object.values(runs.peek())) if (run.projectId !== id) remaining[run.id] = run;
      runs.value = remaining;
      if (wasOpen) self.navigate({ name: 'projects' }, { replace: true });
      self.toast(title ? `Deleted “${title}”.` : 'Project deleted.', 'info');
    },

    async writeFile(projectId, path, content) {
      // Rejects instead of toasting: the editor must keep the user's draft when the write failed,
      // and it shows the reason itself (see actions-types.ts).
      try {
        await getCoreServices().projects.writeFile(projectId, path, content);
      } catch (e) {
        if (e instanceof PathError || e instanceof ProjectNotFoundError) throw e;
        throw new Error(`Couldn't save the file: ${errorText(e)}`);
      }
    },

    async deleteFile(projectId, path) {
      try {
        await getCoreServices().projects.deleteFile(projectId, path);
      } catch (e) {
        fail("Couldn't delete the file", e);
      }
    },

    async restoreVersion(projectId, versionId) {
      const { projects } = getCoreServices();
      const label = projects.get(projectId)?.versions.find((v) => v.id === versionId)?.label;
      try {
        await projects.restore(projectId, versionId);
        self.toast(label ? `Restored “${label}”.` : 'Version restored.', 'success');
        self.haptic('light');
      } catch (e) {
        fail("Couldn't restore that version", e);
      }
    },

    async addAssetFromFile(projectId, file) {
      const displayName = file.name || 'That file';
      if (file.size > MAX_UPLOAD_BYTES) {
        self.toast(`“${displayName}” is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_UPLOAD_BYTES)}; trim or compress it first.`, 'error');
        return null;
      }
      if (file.size === 0) {
        self.toast(`“${displayName}” is empty.`, 'error');
        return null;
      }
      try {
        const mime = await detectMime(file, file.name);
        const kind = kindFromMime(mime);
        const name = withExtensionFor(sanitizeAssetName(file.name || `upload-${kind}`), mime);
        const info = await readMediaInfo(file, kind);
        const blob = file.type === mime ? file : new Blob([file], { type: mime });
        const asset = await getCoreServices().projects.createAsset(
          projectId,
          { name, kind, mime, size: file.size, source: 'upload', status: 'ready', ...info },
          blob,
        );
        self.haptic('light');
        tellIfKeptHere([asset]);
        return asset;
      } catch (e) {
        fail(`Couldn't add “${displayName}”`, e);
        return null;
      }
    },

    async deleteAsset(projectId, assetId) {
      cancelMediaFor(assetId);
      revokeAssetUrl(projectId, assetId);
      try {
        await getCoreServices().projects.removeAsset(projectId, assetId);
      } catch (e) {
        fail("Couldn't delete the asset", e);
      }
    },

    async renameAsset(projectId, assetId, name) {
      try {
        const wanted = sanitizeAssetName(name, '');
        const { asset, updatedFiles } = await getCoreServices().projects.renameAsset(projectId, assetId, name, { updateReferences: true });
        if (updatedFiles.length) {
          self.toast(`Renamed to ${asset.name} and updated ${updatedFiles.length === 1 ? '1 file' : `${updatedFiles.length} files`} that use it.`, 'success');
        } else if (asset.name !== wanted) {
          self.toast(`Renamed to ${asset.name}.`, 'info');
        }
      } catch (e) {
        fail("Couldn't rename the asset", e);
      }
    },

    async getAssetUrl(projectId, assetId) {
      const { projects } = getCoreServices();
      const asset = projects.get(projectId)?.assets.find((a) => a.id === assetId);
      if (asset && asset.status !== 'ready') return undefined;
      return assetUrl(projectId, assetId, () => projects.getAssetBlob(projectId, assetId));
    },

    async rateResult(projectId, rating, feedback) {
      const { projects, shortcuts, storage } = getCoreServices();
      try {
        await projects.setRating(projectId, rating);
        const note = feedback?.trim();
        if (rating !== undefined || note) {
          const verdict = rating === 1 ? 'good' : rating === -1 ? 'needs work' : 'no rating';
          await projects.addMessage(projectId, {
            role: 'system',
            text: note ? `Feedback on the latest result (${verdict}): ${note.slice(0, 2000)}` : `Rated the latest result: ${verdict}.`,
          });
        }
        if (rating === undefined) return;
        // Credit the shortcuts behind the latest finished run, once per run.
        const latest = Object.values(runs.peek())
          .filter((r) => r.projectId === projectId && r.status === 'done')
          .sort((a, b) => b.startedAt - a.startedAt)[0];
        const rated = (await storage.kvGet<Record<ID, ID>>(RATED_KV_KEY).catch(() => undefined)) ?? {};
        const key = latest?.id ?? `files:${projectId}`;
        if (rated[projectId] === key) return;
        const project = projects.get(projectId);
        const names = project ? shortcuts.referencedIn(project.files) : [];
        if (names.length) await shortcuts.recordUse(names, rating === 1 ? 'win' : 'loss');
        await storage.kvSet(RATED_KV_KEY, { ...rated, [projectId]: key });
      } catch (e) {
        fail("Couldn't save your rating", e);
      }
    },

    async exportProjectFile(id) {
      const { projects, storage } = getCoreServices();
      try {
        await projects.flush(id);
        const project = await projects.load(id);
        if (!project) {
          self.toast('That project no longer exists.', 'warn');
          return;
        }
        const { blob, skipped } = await encodeProjectFile(project, (assetId) => storage.getBlob(id, assetId), { appVersion: __APP_VERSION__ });
        if (skipped.length) self.toast(`Left out ${skipped.length === 1 ? `“${skipped[0]}”` : `${skipped.length} assets`} that ${skipped.length === 1 ? "isn't" : "aren't"} ready.`, 'warn');
        if (blob.size > MAX_IMPORT_BYTES) {
          self.toast(
            `This project file is ${formatBytes(blob.size)}, more than CodeVid can import (${formatBytes(MAX_IMPORT_BYTES)}). Remove large assets you no longer need and export again to keep a backup you can restore.`,
            'warn',
            { timeoutMs: 12_000 },
          );
        } else if (blob.size > LARGE_PROJECT_BYTES) self.toast(`This project file is ${formatBytes(blob.size)}; sharing it may take a while.`, 'warn');
        await self.saveFile(blob, `${slugify(project.title)}${PROJECT_FILE_SUFFIX}`);
      } catch (e) {
        fail("Couldn't export the project", e);
      }
    },

    async importProjectFile(file) {
      if (file.size > MAX_IMPORT_BYTES) {
        self.toast(`That project file is ${formatBytes(file.size)}, too large to import on this device.`, 'error');
        return null;
      }
      const { projects, storage } = getCoreServices();
      const id = newId();
      try {
        if (file.size > LARGE_PROJECT_BYTES) self.toast(`Importing ${formatBytes(file.size)}… this can take a moment.`, 'info');
        // Streamed: each asset is stored as it is read, so the file never has to fit in memory
        // (or in one string, which fails above ~512 MB).
        const decoded = await readProjectFile(file, { onAsset: (meta, blob) => storage.putBlob(id, meta.id, blob) });
        const now = Date.now();
        const project: Project = {
          ...decoded.project,
          id,
          title: freeTitle(decoded.project.title),
          assets: decoded.assets,
          versions: [],
          createdAt: now,
          updatedAt: now,
        };
        await projects.add(project);
        const extra = decoded.warnings.length ? ` (${decoded.warnings.length} item${decoded.warnings.length === 1 ? '' : 's'} skipped)` : '';
        self.toast(`Imported “${project.title}”${extra}.`, 'success');
        tellIfKeptHere(project.assets);
        return project;
      } catch (e) {
        await storage.deleteProject(id).catch(() => undefined);
        self.toast(e instanceof ProjectFileError ? e.message : `Couldn't import the project: ${errorText(e)}`, 'error');
        return null;
      }
    },
  };
}
