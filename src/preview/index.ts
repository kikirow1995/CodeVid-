/**
 * OWNER: preview agent (A3). Public surface of the preview host: generated projects run in a
 * sandboxed iframe (public/preview.html + the CV runtime) for the interactive player, headless
 * QA checks, video export and standalone HTML export. See runtime/src/bridge-protocol.ts.
 */
import type { AssetStore, PreviewProject, PreviewService, ShortcutService } from '../services';
import type { Project, ProjectKind } from '../types';
import { AssetBlobCache, dataFileBlobs, toBootAssets } from './boot';
import { createBundleLoader, type FetchLike } from './bundles';
import type { PreviewContext } from './context';
import { buildDocument } from './document';
import { exportStandaloneHtml } from './export-html';
import { DEFAULT_TIMINGS, browserFrameEnv, type FrameEnv, type PreviewTimings } from './frame';
import { createHeadlessRunner } from './headless';
import { PreviewHost } from './host';
import { parseIndexHtml } from './index-html';
import { isExternalRef, resolveProjectRef } from './paths';
import { recordVideo } from './record';
import { createRunningNote } from './running-note';
import { seedFromId } from './seed';

export { seedFromId };
export type { PreviewTimings, FrameEnv, FetchLike };

export interface PreviewServiceDeps {
  assets: AssetStore;
  /** CV.lib shortcut code to inline (lazy: the shortcut service is created after preview). */
  shortcuts: () => Pick<ShortcutService, 'referencedIn' | 'codeFor'> | undefined;
  /** Base URL of the runtime bundles and preview.html. Default: resolved against document.baseURI. */
  baseUrl?: string;
  /** Test seams: fetch for the runtime bundles, timers/message window, timeouts, host document. */
  fetch?: FetchLike;
  frameEnv?: FrameEnv;
  timings?: Partial<PreviewTimings>;
  document?: Document;
}

/** @deprecated PreviewProject has `kind` now; kept for existing imports. */
export type PreviewProjectWithKind = PreviewProject & { kind?: ProjectKind };

export function createPreviewService(deps: PreviewServiceDeps): PreviewService {
  // Created right away: it has to read what the last session left before this one plays anything.
  const note = createRunningNote();
  let ctx: PreviewContext | null = null;
  // Built on first use, so creating the service never touches the DOM (tests, early init).
  const context = (): PreviewContext => {
    if (ctx) return ctx;
    const doc = deps.document ?? document;
    const base = () => deps.baseUrl ?? doc.baseURI;
    const bundles = createBundleLoader(base, deps.fetch);
    const cache = new AssetBlobCache(deps.assets);
    const readAssets: PreviewContext['readAssets'] = async (project, signal) => {
      const read = await cache.read(project, signal);
      return { ...read, blobs: [...read.blobs, ...dataFileBlobs(project.files)] };
    };
    ctx = {
      doc,
      env: deps.frameEnv ?? browserFrameEnv(),
      timings: { ...DEFAULT_TIMINGS, ...deps.timings },
      previewUrl: () => new URL('preview.html', base()).href,
      running: (projectId) => note.running(projectId),
      build: (project, mode, extras) => buildDocument({ bundles, shortcuts: deps.shortcuts }, project, mode, extras),
      readAssets,
      bootAssets: async (project, signal) => {
        const read = await readAssets(project, signal);
        const out = await toBootAssets(read.blobs);
        return { assets: out.assets, failed: [...read.failed, ...out.failed] };
      },
    };
    return ctx;
  };

  let headless: ReturnType<typeof createHeadlessRunner> | null = null;
  const record: PreviewService['record'] = (project, opts) => recordVideo(context(), project, opts);

  return {
    buildDocument: (project, opts) => context().build(project, opts.mode),
    runHeadless: (project, opts) => {
      headless ??= createHeadlessRunner(context());
      return headless(project, opts);
    },
    mount: (container, project, opts) => new PreviewHost(context(), container, project, opts ?? {}, record),
    record,
    exportStandaloneHtml: (project) => exportStandaloneHtml(context(), project),
    crashedLastTime: (projectId) => note.diedRunning(projectId),
    clearCrash: (projectId) => note.forget(projectId),
  };
}

/** Project → the subset the preview needs (with its kind, so environments load the 3D kit). */
export function toPreviewProject(p: Project): PreviewProject {
  const out: PreviewProject = {
    id: p.id,
    title: p.title,
    aspect: p.aspect,
    style: p.style,
    durationSec: p.durationSec,
    files: p.files,
    assets: p.assets,
    seed: seedFromId(p.id),
    kind: p.kind,
  };
  return out;
}

/**
 * Local scripts and stylesheets index.html loads that the project doesn't have (yet), as written.
 * While a run is still writing files the studio waits for these before (re)loading the player, so
 * a half-written project never flashes a "no such file" error.
 */
export function missingIndexRefs(files: Readonly<Record<string, { content: string }>>): string[] {
  const index = files['index.html'];
  if (!index) return [];
  const { head, body } = parseIndexHtml(index.content);
  const missing: string[] = [];
  for (const seg of [...head, ...body]) {
    const ref = seg.kind === 'script' ? seg.src : seg.kind === 'link' ? seg.href : null;
    if (ref === null || !ref.trim() || isExternalRef(ref)) continue;
    if (!resolveProjectRef(ref, files)) missing.push(ref.trim());
  }
  return missing;
}
