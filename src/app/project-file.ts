/**
 * `.codevid.json` project files: files + messages + assets (base64), for sharing between
 * devices. Version history and runs are not included. Assets are encoded in 3 MB slices and
 * assembled as Blob parts so a large project never becomes one giant string in memory, and
 * imports are read the same way (readProjectFile): the browser cannot hold a file above ~512 MB
 * as one string (File.text() then returns an empty string).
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
/**
 * Imports above this are refused. Reading streams (about one asset in memory at a time), but
 * storing hundreds of MB more can still exhaust a phone's storage quota.
 */
export const MAX_IMPORT_BYTES = 800 * 1024 * 1024;
/** Bytes of the file read (and decoded) per step. */
const READ_CHUNK_BYTES = 4 * 1024 * 1024;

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

const notJson = () => new ProjectFileError("That file isn't a CodeVid project (it is not valid JSON).");

/** Validate the document and decode everything but the assets. */
function decodeHead(doc: unknown, now: number): { project: DecodedProject['project']; warnings: string[] } {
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
    warnings,
  };
}

/** Names and ids of the assets decoded so far: each new one gets a unique, safe name and id. */
function assetNamer(now: number) {
  const names: string[] = [];
  const ids = new Set<string>();
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  return {
    rawName: (m: Record<string, unknown>) => (typeof m.name === 'string' ? m.name : 'asset'),
    mime(m: Record<string, unknown>): string {
      const name = sanitizeAssetName(this.rawName(m));
      return typeof m.mime === 'string' && m.mime ? m.mime : mimeFromName(name) ?? 'application/octet-stream';
    },
    meta(m: Record<string, unknown>, mime: string, size: number): AssetMeta {
      const name = uniqueName(sanitizeAssetName(this.rawName(m)), names);
      let id = typeof m.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(m.id) ? m.id : `a${ids.size}-${now.toString(36)}`;
      while (ids.has(id)) id = `${id}-x`;
      ids.add(id);
      names.push(name);
      return {
        id,
        name,
        kind: kindFromMime(mime),
        mime,
        size,
        duration: num(m.duration),
        width: num(m.width),
        height: num(m.height),
        source: SOURCES.has(m.source as AssetMeta['source']) ? (m.source as AssetMeta['source']) : 'upload',
        ...(typeof m.provider === 'string' ? { provider: m.provider } : {}),
        ...(typeof m.prompt === 'string' ? { prompt: m.prompt } : {}),
        status: 'ready',
        createdAt: typeof m.createdAt === 'number' ? m.createdAt : now,
      };
    },
  };
}

/** Parse and validate a .codevid.json document. Throws ProjectFileError with a readable message. */
export function decodeProjectFile(text: string, now = Date.now()): DecodedProject {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw notJson();
  }
  const { project, warnings } = decodeHead(doc, now);
  const assets: DecodedProject['assets'] = [];
  const namer = assetNamer(now);
  if (isObject(doc) && Array.isArray(doc.assets)) {
    for (const entry of doc.assets) {
      if (!isObject(entry) || !isObject(entry.meta) || typeof entry.data !== 'string') continue;
      const mime = namer.mime(entry.meta);
      let blob: Blob;
      try {
        blob = base64ToBlob(entry.data, mime);
      } catch {
        warnings.push(`Skipped the damaged asset "${namer.rawName(entry.meta).slice(0, 60)}".`);
        continue;
      }
      assets.push({ meta: namer.meta(entry.meta, mime, blob.size), blob });
    }
  }
  return { project, assets, warnings };
}

/** Bytes decoded into the JS heap before they are moved into a Blob (which browsers may keep on disk). */
const BLOB_STEP_BYTES = 16 * 1024 * 1024;

/** Base64 that arrives in pieces, decoded a few MB at a time into Blob parts. */
class Base64Stream {
  private pending: string[] = [];
  private pendingChars = 0;
  private carry = '';
  private parts: Uint8Array<ArrayBuffer>[] = [];
  private partBytes = 0;
  private blobs: Blob[] = [];
  damaged = false;

  push(text: string): void {
    if (this.damaged || !text) return;
    this.pending.push(text);
    this.pendingChars += text.length;
    if (this.pendingChars >= READ_CHUNK_BYTES) this.decode(false);
  }

  private decode(final: boolean): void {
    const clean = this.carry + this.pending.join('').replace(/[^A-Za-z0-9+/=]/g, '');
    this.pending = [];
    this.pendingChars = 0;
    const usable = final ? clean.length : clean.length - (clean.length % 4);
    this.carry = clean.slice(usable);
    if (!usable) return;
    try {
      const binary = atob(clean.slice(0, usable));
      const bytes = new Uint8Array(binary.length);
      for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
      this.parts.push(bytes);
      this.partBytes += bytes.length;
      if (this.partBytes >= BLOB_STEP_BYTES) {
        this.blobs.push(new Blob(this.parts));
        this.parts = [];
        this.partBytes = 0;
      }
    } catch {
      this.damaged = true;
      this.parts = [];
      this.blobs = [];
    }
  }

  blob(mime: string): Blob | null {
    if (!this.damaged) this.decode(true);
    return this.damaged ? null : new Blob([...this.blobs, ...this.parts], { type: mime });
  }
}

export interface ReadProjectOptions {
  /** Store one asset's bytes. Called in file order; the next asset is read once it resolves. */
  onAsset(meta: AssetMeta, blob: Blob): Promise<void>;
  now?: number;
  /** Bytes read per step (tests use small values). Default 4 MB. */
  chunkBytes?: number;
}

export interface ReadProject {
  project: DecodedProject['project'];
  /** Assets handed to onAsset, in order. */
  assets: AssetMeta[];
  warnings: string[];
}

const QUOTE = 34;
const BACKSLASH = 92;
const OPEN_OBJECT = 123;
const CLOSE_OBJECT = 125;
const OPEN_ARRAY = 91;
const CLOSE_ARRAY = 93;
const COLON = 58;
const COMMA = 44;

/**
 * Read a .codevid.json file in chunks, never as one string. The JSON is scanned as it streams
 * by: each asset's base64 "data" goes straight to a decoder and the asset is handed to
 * `onAsset` (to be stored) before the rest of the file is read; everything else — the project
 * and the assets' metadata, small — is kept as text with the data left out and parsed as usual.
 * Throws ProjectFileError with a readable message (assets already handed over stay stored:
 * the caller removes them).
 */
export async function readProjectFile(file: Blob, opts: ReadProjectOptions): Promise<ReadProject> {
  const now = opts.now ?? Date.now();
  const chunkBytes = Math.max(16, opts.chunkBytes ?? READ_CHUNK_BYTES);
  const namer = assetNamer(now);
  const assets: AssetMeta[] = [];
  const assetWarnings: string[] = [];

  // Structure of the document so far.
  const stack: number[] = [];
  const expectKey: boolean[] = [];
  const keyAt: (string | undefined)[] = [];
  let inString = false;
  let escape = 0; // 0: none; 1: after "\"; 2–5: reading the 4 hex digits of "\u"
  let unicode = '';
  let role: 'text' | 'key' | 'data' = 'text';
  let keyRaw = '';
  let rootClosed = false;
  let headChecked = false;

  // Output: the document without asset bytes, the current asset's text, its bytes.
  const skeleton: string[] = [];
  let element: string[] | null = null;
  let data: Base64Stream | null = null;
  const completed: { raw: string; data: Base64Stream | null }[] = [];

  const inAssets = () => stack.length >= 2 && stack[0] === OPEN_OBJECT && stack[1] === OPEN_ARRAY && keyAt[1] === 'assets';
  const emit = (piece: string) => {
    if (!piece) return;
    skeleton.push(piece);
    element?.push(piece);
  };

  /** Fail early on another kind of JSON file, before reading (and storing) its assets. */
  function checkHead(): void {
    headChecked = true;
    let head: unknown;
    try {
      head = JSON.parse(`${skeleton.join('')}[]}`);
    } catch {
      return; // unusual layout: checked once the whole file is read
    }
    if (isObject(head) && 'format' in head) decodeHead(head, now);
  }

  function scan(text: string): void {
    let copied = 0;
    let nextQuote = -2;
    let nextBackslash = -2;
    const len = text.length;
    let i = 0;
    while (i < len) {
      if (inString) {
        if (escape === 0) {
          // Fast path: jump to the next quote or backslash.
          if (nextQuote !== -1 && nextQuote < i) nextQuote = text.indexOf('"', i);
          if (nextBackslash !== -1 && nextBackslash < i) nextBackslash = text.indexOf('\\', i);
          let stop = nextQuote === -1 ? len : nextQuote;
          if (nextBackslash !== -1 && nextBackslash < stop) stop = nextBackslash;
          if (role === 'data') {
            data!.push(text.slice(i, stop));
            copied = stop; // asset bytes are left out of the text ("data":"")
          } else if (role === 'key') keyRaw += text.slice(i, stop);
          if (stop === len) {
            i = len;
            break;
          }
          i = stop;
          if (text.charCodeAt(i) === BACKSLASH) {
            escape = 1;
            if (role === 'key') keyRaw += '\\';
            i++;
            if (role === 'data') copied = i;
            continue;
          }
          // Closing quote.
          inString = false;
          if (role === 'key') {
            const depth = stack.length;
            try {
              keyAt[depth] = JSON.parse(`"${keyRaw}"`) as string;
            } catch {
              keyAt[depth] = undefined;
            }
          }
          role = 'text';
          i++;
          continue;
        }
        const c = text[i];
        if (escape === 1) {
          if (c === 'u') {
            escape = 2;
            unicode = '';
          } else {
            escape = 0;
            if (role === 'data' && c === '/') data!.push('/');
          }
        } else {
          unicode += c;
          escape++;
          if (escape === 6) {
            escape = 0;
            if (role === 'data') data!.push(String.fromCharCode(parseInt(unicode, 16) || 0));
          }
        }
        if (role === 'key') keyRaw += c;
        i++;
        if (role === 'data') copied = i;
        continue;
      }

      const code = text.charCodeAt(i);
      const depth = stack.length;
      if (code === QUOTE) {
        inString = true;
        escape = 0;
        const inObject = depth > 0 && stack[depth - 1] === OPEN_OBJECT;
        if (inObject && expectKey[depth]) {
          role = depth === 1 || depth === 3 ? 'key' : 'text';
          keyRaw = '';
        } else if (depth === 3 && inObject && inAssets() && keyAt[3] === 'data') {
          role = 'data';
          data = new Base64Stream();
          emit(text.slice(copied, i + 1));
          copied = i + 1;
        } else {
          role = 'text';
        }
      } else if (code === OPEN_OBJECT || code === OPEN_ARRAY) {
        if (rootClosed) throw notJson();
        if (depth === 1 && code === OPEN_ARRAY && keyAt[1] === 'assets' && !headChecked) {
          emit(text.slice(copied, i));
          copied = i;
          checkHead();
        }
        if (depth === 2 && code === OPEN_OBJECT && inAssets()) {
          emit(text.slice(copied, i));
          copied = i;
          element = [];
          data = null;
        }
        stack.push(code);
        expectKey[depth + 1] = code === OPEN_OBJECT;
        keyAt[depth + 1] = undefined;
      } else if (code === CLOSE_OBJECT || code === CLOSE_ARRAY) {
        if (!depth || stack[depth - 1] !== (code === CLOSE_OBJECT ? OPEN_OBJECT : OPEN_ARRAY)) throw notJson();
        if (depth === 3 && element && inAssets()) {
          emit(text.slice(copied, i + 1));
          copied = i + 1;
          completed.push({ raw: element.join(''), data });
          element = null;
          data = null;
        }
        stack.pop();
        if (stack.length === 0) rootClosed = true;
      } else if (code === COLON) {
        if (depth) expectKey[depth] = false;
      } else if (code === COMMA) {
        if (depth && stack[depth - 1] === OPEN_OBJECT) expectKey[depth] = true;
      } else if (depth === 0 && code > 32 && !rootClosed) {
        throw new ProjectFileError("That file isn't a CodeVid project (.codevid.json).");
      }
      i++;
    }
    emit(text.slice(copied));
  }

  async function storeCompleted(): Promise<void> {
    while (completed.length) {
      const { raw, data: bytes } = completed.shift()!;
      let entry: unknown;
      try {
        entry = JSON.parse(raw);
      } catch {
        throw notJson();
      }
      if (!isObject(entry) || !isObject(entry.meta) || !bytes) continue;
      const mime = namer.mime(entry.meta);
      const blob = bytes.blob(mime);
      if (!blob) {
        assetWarnings.push(`Skipped the damaged asset "${namer.rawName(entry.meta).slice(0, 60)}".`);
        continue;
      }
      const meta = namer.meta(entry.meta, mime, blob.size);
      await opts.onAsset(meta, blob);
      assets.push(meta);
    }
  }

  const decoder = new TextDecoder('utf-8');
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    const bytes = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
    scan(decoder.decode(bytes, { stream: offset + chunkBytes < file.size }));
    await storeCompleted();
  }
  scan(decoder.decode());
  await storeCompleted();
  if (!rootClosed || inString) throw notJson();

  let doc: unknown;
  try {
    doc = JSON.parse(skeleton.join(''));
  } catch {
    throw notJson();
  }
  const { project, warnings } = decodeHead(doc, now);
  return { project, assets, warnings: [...warnings, ...assetWarnings] };
}
