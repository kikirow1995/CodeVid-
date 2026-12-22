/**
 * buildDocument: fetch (cached) runtime bundles, resolve CV.lib shortcut code, assemble the
 * preview document and syntax-check every inlined script. The document always builds; syntax
 * errors are reported next to it. Rejects only when the runtime itself cannot be fetched.
 */
import type { BuiltDocument, PreviewProject, ShortcutService } from '../services';
import { assembleDocument, detects3d } from './assemble';
import type { BundleLoader } from './bundles';
import { errorMessage } from './errors';
import { checkScripts } from './syntax';

export type DocumentMode = 'interactive' | 'headless' | 'record';

export type ShortcutCode = Pick<ShortcutService, 'referencedIn' | 'codeFor'>;

export interface DocumentDeps {
  bundles: BundleLoader;
  shortcuts: () => ShortcutCode | undefined;
}

export interface DocumentExtras {
  /** Raw HTML placed before the runtime script (standalone export bootstrap); may depend on the inlined CV.lib names. */
  headPrelude?: string | ((info: { libs: string[] }) => string);
  bodyEpilogue?: string;
  signal?: AbortSignal;
  /** Guard the piece's loops (default true); see AssembleInput.loopGuard. */
  loopGuard?: boolean;
}

/** The project kind when known: environments always get the 3D kit. */
export function projectKind(project: PreviewProject): string | undefined {
  const kind: unknown = project.kind;
  return typeof kind === 'string' ? kind : undefined;
}

/** Shortcut libraries referenced by the files, plus libraries those reference (a few levels deep). Never throws. */
export async function resolveLibs(
  getShortcuts: () => ShortcutCode | undefined,
  files: PreviewProject['files'],
): Promise<{ libs: { name: string; code: string }[]; notices: string[] }> {
  let svc: ShortcutCode | undefined;
  try {
    svc = getShortcuts();
  } catch {
    svc = undefined;
  }
  if (!svc) return { libs: [], notices: [] };
  try {
    const levels: { name: string; code: string }[][] = [];
    const asked = new Set<string>();
    let wanted = [...new Set(svc.referencedIn(files))];
    for (let depth = 0; depth < 4 && wanted.length; depth++) {
      for (const n of wanted) asked.add(n);
      const found = (await svc.codeFor(wanted)).filter((l) => l && typeof l.name === 'string' && typeof l.code === 'string');
      if (!found.length) break;
      levels.push(found);
      const libFiles: Record<string, { content: string }> = {};
      for (const l of found) libFiles[`lib/${l.name}.js`] = { content: l.code };
      wanted = [...new Set(svc.referencedIn(libFiles))].filter((n) => !asked.has(n));
    }
    // Dependencies (found later) are defined first.
    const seen = new Set<string>();
    const libs: { name: string; code: string }[] = [];
    for (const level of levels.reverse()) {
      for (const l of level) {
        if (seen.has(l.name)) continue;
        seen.add(l.name);
        libs.push({ name: l.name, code: l.code });
      }
    }
    return { libs, notices: [] };
  } catch (err) {
    return {
      libs: [],
      notices: [`Shortcut code could not be loaded (${errorMessage(err)}), so CV.lib functions are missing in this preview.`],
    };
  }
}

export async function buildDocument(deps: DocumentDeps, project: PreviewProject, mode: DocumentMode, extras: DocumentExtras = {}): Promise<BuiltDocument> {
  const { libs, notices } = await resolveLibs(deps.shortcuts, project.files);
  const uses3d = detects3d(project.files, projectKind(project), libs.map((l) => l.code));
  const [core, three, exporter] = await Promise.all([
    deps.bundles.get('codevid.js', extras.signal),
    uses3d ? deps.bundles.get('codevid-3d.js', extras.signal) : undefined,
    mode === 'record' ? deps.bundles.get('codevid-export.js', extras.signal) : undefined,
  ]);
  const prelude = extras.headPrelude;
  const out = assembleDocument({
    title: project.title,
    files: project.files,
    bundles: { core, three, exporter },
    libs,
    notices,
    headPrelude: typeof prelude === 'function' ? prelude({ libs: libs.map((l) => l.name) }) : prelude,
    bodyEpilogue: extras.bodyEpilogue,
    loopGuard: extras.loopGuard,
  });
  return { html: out.html, libs: libs.map((l) => l.name), uses3d, syntaxErrors: checkScripts(out.scripts) };
}
