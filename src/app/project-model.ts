/** Pure project helpers: new/blank projects, repair of stored data, metadata validation. */
import {
  ASPECT_RATIOS,
  PROJECT_KINDS,
  type AspectRatio,
  type AssetMeta,
  type ID,
  type Project,
  type ProjectFile,
  type ProjectKind,
  type Settings,
  type StyleId,
} from '../types';
import { isValidProjectPath, splitExt } from './paths';

const STYLE_SET: Record<StyleId, true> = {
  auto: true,
  photoreal: true,
  cinematic: true,
  cartoon: true,
  anime: true,
  '3d-animated': true,
  claymation: true,
  'pixel-art': true,
  'low-poly': true,
  watercolor: true,
  comic: true,
  noir: true,
  cyberpunk: true,
  'retro-vhs': true,
  minimal: true,
  vaporwave: true,
  storybook: true,
  sketch: true,
};
export const STYLE_IDS = Object.keys(STYLE_SET) as StyleId[];

export const isStyleId = (v: unknown): v is StyleId => typeof v === 'string' && Object.hasOwn(STYLE_SET, v);
export const isProjectKind = (v: unknown): v is ProjectKind => typeof v === 'string' && (PROJECT_KINDS as readonly string[]).includes(v);
export const isAspect = (v: unknown): v is AspectRatio => typeof v === 'string' && (ASPECT_RATIOS as readonly string[]).includes(v);

const KIND_NOUN: Record<ProjectKind, string> = {
  auto: 'project',
  video: 'video',
  graphic: 'graphic',
  scene: 'scene',
  movie: 'movie',
  game: 'game',
  environment: '3D world',
};

export const kindNoun = (kind: ProjectKind): string => KIND_NOUN[kind] ?? 'project';

/** "Untitled video", then "Untitled video 2", … among existing titles. */
export function untitledTitle(kind: ProjectKind, existing: Iterable<string>): string {
  const base = `Untitled ${kindNoun(kind)}`;
  const taken = new Set([...existing].map((t) => t.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
  return base;
}

export interface NewProjectInit {
  title?: string;
  kind?: ProjectKind;
  style?: StyleId;
  aspect?: AspectRatio;
  durationSec?: number;
}

export function newProject(id: ID, init: NewProjectInit, defaults: Settings['defaults'], existingTitles: Iterable<string>, now: number): Project {
  const kind = isProjectKind(init.kind) ? init.kind : defaults.kind;
  const title = cleanTitle(init.title) ?? untitledTitle(kind, existingTitles);
  return {
    id,
    title,
    kind,
    style: isStyleId(init.style) ? init.style : defaults.style,
    aspect: isAspect(init.aspect) ? init.aspect : defaults.aspect,
    durationSec: cleanDuration(init.durationSec) ?? cleanDuration(defaults.durationSec),
    files: {},
    assets: [],
    messages: [],
    versions: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function cleanTitle(title: unknown): string | undefined {
  if (typeof title !== 'string') return undefined;
  const t = title.replace(/\s+/g, ' ').trim().slice(0, 120);
  return t || undefined;
}

export function cleanDuration(sec: unknown): number | undefined {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return undefined;
  return Math.round(Math.min(3600, Math.max(1, sec)) * 10) / 10;
}

type MetaPatch = Partial<Pick<Project, 'title' | 'description' | 'durationSec' | 'aspect' | 'style' | 'kind'>>;

/** Keep only valid metadata fields (invalid ones are dropped, not coerced to defaults). */
export function sanitizeMetaPatch(patch: MetaPatch): MetaPatch {
  const out: MetaPatch = {};
  if ('title' in patch) {
    const t = cleanTitle(patch.title);
    if (t) out.title = t;
  }
  if ('description' in patch && typeof patch.description === 'string') out.description = patch.description.trim().slice(0, 4000);
  if ('durationSec' in patch) {
    const d = cleanDuration(patch.durationSec);
    if (d !== undefined) out.durationSec = d;
  }
  if (isAspect(patch.aspect)) out.aspect = patch.aspect;
  if (isStyleId(patch.style)) out.style = patch.style;
  if (isProjectKind(patch.kind)) out.kind = patch.kind;
  return out;
}

export function sameFiles(a: Record<string, ProjectFile>, b: Record<string, ProjectFile>): boolean {
  if (a === b) return true;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => b[k] !== undefined && b[k].content === a[k].content);
}

export const INTERRUPTED_ASSET_ERROR = 'Generation was interrupted (the app was closed). Generate it again.';

/**
 * Make data read from storage (possibly written by an older build or another device) safe to
 * use: required collections exist, file records are consistent, and generations that were in
 * flight when the app closed are marked failed. Returns the same object when nothing changed.
 */
export function repairProject(stored: Project): { project: Project; changed: boolean } {
  let changed = false;
  const p: Project = { ...stored };
  if (!p.files || typeof p.files !== 'object') {
    p.files = {};
    changed = true;
  } else {
    const files: Record<string, ProjectFile> = {};
    for (const [path, file] of Object.entries(p.files)) {
      if (!file || typeof file.content !== 'string' || !isValidProjectPath(path)) {
        changed = true;
        continue;
      }
      files[path] = file.path === path ? file : { ...file, path };
      if (file.path !== path) changed = true;
    }
    if (changed) p.files = files;
  }
  for (const key of ['assets', 'messages', 'versions'] as const) {
    if (!Array.isArray(p[key])) {
      (p as unknown as Record<string, unknown[]>)[key] = [];
      changed = true;
    }
  }
  if (p.assets.some((a) => a.status === 'pending')) {
    p.assets = p.assets.map((a): AssetMeta => (a.status === 'pending' ? { ...a, status: 'failed', error: INTERRUPTED_ASSET_ERROR } : a));
    changed = true;
  }
  if (!isProjectKind(p.kind)) (p.kind = 'auto'), (changed = true);
  if (!isAspect(p.aspect)) (p.aspect = '16:9'), (changed = true);
  if (!isStyleId(p.style)) (p.style = 'auto'), (changed = true);
  if (typeof p.title !== 'string' || !p.title.trim()) (p.title = `Untitled ${kindNoun(p.kind)}`), (changed = true);
  return changed ? { project: p, changed } : { project: stored, changed };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TEXT_CODE_EXT = new Set(['.js', '.mjs', '.html', '.htm', '.css', '.json', '.md', '.txt']);

/**
 * Update quoted references to a renamed asset ('old.png', "old.png", `old.png`) in code files.
 * Returns only the files that changed.
 */
export function replaceAssetReferences(files: Record<string, ProjectFile>, oldName: string, newName: string, now: number): Record<string, ProjectFile> {
  if (!oldName || oldName === newName) return {};
  const pattern = new RegExp(`(['"\`])${escapeRegExp(oldName)}\\1`, 'g');
  const changed: Record<string, ProjectFile> = {};
  for (const [path, file] of Object.entries(files)) {
    if (!TEXT_CODE_EXT.has(splitExt(path)[1].toLowerCase())) continue;
    if (!file.content.includes(oldName)) continue;
    const content = file.content.replace(pattern, (_m, q: string) => `${q}${newName}${q}`);
    if (content !== file.content) changed[path] = { path, content, updatedAt: now };
  }
  return changed;
}
