/**
 * `.codevid.json` project files: files + messages + assets (base64), for sharing between
 * devices. Version history and runs are not included. Assets are encoded in 3 MB slices and
 * assembled as Blob parts so a large project never becomes one giant string in memory.
 *
 * {
 *   "format": "codevid-project", "version": 1, "exportedAt": 1734567890000, "app": "1.0.0",
 *   "project": { title, kind, style, aspect, durationSec, description, files, messages, thumbnail, createdAt },
 *   "assets": [ { "meta": AssetMeta, "data": "<base64>" }, … ]
 * }
 */
import type { AssetMeta, ChatMessage, Project, ProjectFile } from '../types';
import { isValidProjectPath, kindFromMime, mimeFromName, sanitizeAssetName, uniqueName } from './paths';
import { cleanDuration, cleanTitle, isAspect, isProjectKind, isStyleId } from './project-model';

export const PROJECT_FILE_FORMAT = 'codevid-project';
export const PROJECT_FILE_VERSION = 1;
export const PROJECT_FILE_SUFFIX = '.codevid.json';
/** Above this, exports/imports warn that sharing may be slow. */
export const LARGE_PROJECT_BYTES = 100 * 1024 * 1024;
/** Imports above this are refused (they would not fit in a phone's memory). */
export const MAX_IMPORT_BYTES = 800 * 1024 * 1024;

const SLICE_BYTES = 3 * 1024 * 1024; // multiple of 3: slice encodings concatenate cleanly
const CHUNK = 0x8000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

async function blobToBase64Parts(blob: Blob): Promise<string[]> {
  const parts: string[] = [];
  for (let offset = 0; offset < blob.size; offset += SLICE_BYTES) {
    const slice = blob.slice(offset, offset + SLICE_BYTES);
    parts.push(bytesToBase64(new Uint8Array(await slice.arrayBuffer())));
  }
  return parts;
}

function base64ToBlob(data: string, mime: string): Blob {
  const clean = data.replace(/[^A-Za-z0-9+/=]/g, '');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const step = 4 * 1024 * 1024; // multiple of 4
  for (let i = 0; i < clean.length; i += step) {
    const binary = atob(clean.slice(i, i + step));
    const bytes = new Uint8Array(binary.length);
    for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
    chunks.push(bytes);
  }
  return new Blob(chunks, { type: mime });
}

export interface EncodedProject {
  blob: Blob;
  /** Raw bytes of the included assets. */
  assetBytes: number;
  /** Asset names left out (not ready, or bytes missing). */
  skipped: string[];
}

/** Build the .codevid.json Blob. `getBlob` reads an asset's bytes. */
export async function encodeProjectFile(
  project: Project,
  getBlob: (assetId: string) => Promise<Blob | undefined>,
  meta: { appVersion: string; now?: number },
): Promise<EncodedProject> {
  const head = {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    exportedAt: meta.now ?? Date.now(),
    app: meta.appVersion,
    project: {
      title: project.title,
      kind: project.kind,
      style: project.style,
      aspect: project.aspect,
      durationSec: project.durationSec,
      description: project.description,
      files: project.files,
      messages: project.messages,
      thumbnail: project.thumbnail,
      createdAt: project.createdAt,
    },
  };
  const parts: BlobPart[] = [JSON.stringify(head).slice(0, -1), ',"assets":['];
  const skipped: string[] = [];
  let assetBytes = 0;
  let first = true;
  for (const asset of project.assets) {
    const blob = asset.status === 'ready' ? await getBlob(asset.id) : undefined;
    if (!blob) {
      skipped.push(asset.name);
      continue;
    }
    const { error: _error, ...cleanMeta } = asset;
    const encoded = await blobToBase64Parts(blob);
    // Each asset becomes its own Blob so its base64 strings can be released early.
    parts.push(new Blob([first ? '' : ',', '{"meta":', JSON.stringify(cleanMeta), ',"data":"', ...encoded, '"}']));
    assetBytes += blob.size;
    first = false;
  }
  parts.push(']}');
  return { blob: new Blob(parts, { type: 'application/json' }), assetBytes, skipped };
}

export interface DecodedProject {
  project: Pick<Project, 'title' | 'kind' | 'style' | 'aspect' | 'durationSec' | 'description' | 'files' | 'messages' | 'thumbnail'>;
  assets: { meta: AssetMeta; blob: Blob }[];
  /** Things that were dropped or repaired (shown to the user). */
  warnings: string[];
}

export class ProjectFileError extends Error {
  override readonly name = 'ProjectFileError';
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ROLES = new Set<ChatMessage['role']>(['user', 'assistant', 'system']);
const SOURCES = new Set<AssetMeta['source']>(['generated', 'upload', 'recording', 'export']);

/** Parse and validate a .codevid.json document. Throws ProjectFileError with a readable message. */
export function decodeProjectFile(text: string, now = Date.now()): DecodedProject {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ProjectFileError("That file isn't a CodeVid project (it is not valid JSON).");
  }
  if (!isObject(doc) || doc.format !== PROJECT_FILE_FORMAT) throw new ProjectFileError("That file isn't a CodeVid project (.codevid.json).");
  if (typeof doc.version !== 'number' || doc.version > PROJECT_FILE_VERSION) {
    throw new ProjectFileError('This project was exported by a newer version of CodeVid Studio. Update the app and try again.');
  }
  const p = isObject(doc.project) ? doc.project : {};
  const warnings: string[] = [];

  const files: Record<string, ProjectFile> = {};
  if (isObject(p.files)) {
    for (const [path, value] of Object.entries(p.files)) {
      const content = isObject(value) ? value.content : value;
      if (typeof content !== 'string' || !isValidProjectPath(path)) {
        warnings.push(`Skipped the file "${path.slice(0, 60)}".`);
        continue;
      }
      const updatedAt = isObject(value) && typeof value.updatedAt === 'number' ? value.updatedAt : now;
      files[path] = { path, content, updatedAt };
    }
  }

  const messages: ChatMessage[] = [];
  if (Array.isArray(p.messages)) {
    for (const m of p.messages) {
      if (!isObject(m) || typeof m.text !== 'string' || !ROLES.has(m.role as ChatMessage['role'])) continue;
      messages.push({
        id: typeof m.id === 'string' && m.id ? m.id : `m-${messages.length}-${now}`,
        role: m.role as ChatMessage['role'],
        text: m.text,
        createdAt: typeof m.createdAt === 'number' ? m.createdAt : now,
        ...(typeof m.runId === 'string' ? { runId: m.runId } : {}),
        ...(Array.isArray(m.attachments) ? { attachments: m.attachments.filter((a): a is string => typeof a === 'string') } : {}),
      });
    }
  }

  const assets: DecodedProject['assets'] = [];
  const names: string[] = [];
  const ids = new Set<string>();
  if (Array.isArray(doc.assets)) {
    for (const entry of doc.assets) {
      if (!isObject(entry) || !isObject(entry.meta) || typeof entry.data !== 'string') continue;
      const m = entry.meta;
      const rawName = typeof m.name === 'string' ? m.name : 'asset';
      const name = uniqueName(sanitizeAssetName(rawName), names);
      const mime = typeof m.mime === 'string' && m.mime ? m.mime : mimeFromName(name) ?? 'application/octet-stream';
      let blob: Blob;
      try {
        blob = base64ToBlob(entry.data, mime);
      } catch {
        warnings.push(`Skipped the damaged asset "${rawName.slice(0, 60)}".`);
        continue;
      }
      let id = typeof m.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(m.id) ? m.id : `a${assets.length}-${now.toString(36)}`;
      while (ids.has(id)) id = `${id}-x`;
      ids.add(id);
      names.push(name);
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
      assets.push({
        meta: {
          id,
          name,
          kind: kindFromMime(mime),
          mime,
          size: blob.size,
          duration: num(m.duration),
          width: num(m.width),
          height: num(m.height),
          source: SOURCES.has(m.source as AssetMeta['source']) ? (m.source as AssetMeta['source']) : 'upload',
          ...(typeof m.provider === 'string' ? { provider: m.provider } : {}),
          ...(typeof m.prompt === 'string' ? { prompt: m.prompt } : {}),
          status: 'ready',
          createdAt: typeof m.createdAt === 'number' ? m.createdAt : now,
        },
        blob,
      });
    }
  }

  const thumbnail = typeof p.thumbnail === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(p.thumbnail) && p.thumbnail.length < 400_000 ? p.thumbnail : undefined;
  return {
    project: {
      title: cleanTitle(p.title) ?? 'Imported project',
      kind: isProjectKind(p.kind) ? p.kind : 'auto',
      style: isStyleId(p.style) ? p.style : 'auto',
      aspect: isAspect(p.aspect) ? p.aspect : '16:9',
      durationSec: cleanDuration(p.durationSec),
      description: typeof p.description === 'string' ? p.description.slice(0, 4000) : undefined,
      files,
      messages,
      thumbnail,
    },
    assets,
    warnings,
  };
}
