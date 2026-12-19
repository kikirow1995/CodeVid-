/**
 * Project file paths, asset names and file-name helpers.
 * Paths follow the generated-project format: relative POSIX, no "..", no leading "/".
 */
import type { AssetKind } from '../types';

export const MAX_PATH_LENGTH = 200;
const MAX_SEGMENT_LENGTH = 100;
const MAX_DEPTH = 8;

/** Expected, user-facing validation failure (shown verbatim; also returned to agents as tool errors). */
export class PathError extends Error {
  override readonly name = 'PathError';
}

const CONTROL = /[\u0000-\u001f\u007f]/;
const RESERVED = /[:*?"<>|]/;

/** Normalise and validate a project file path ("./a//b.js" → "a/b.js"). Throws PathError. */
export function normalizeProjectPath(input: string): string {
  if (typeof input !== 'string') throw new PathError('A file path is required.');
  let path = input.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (path.startsWith('./')) path = path.slice(2);
  if (!path) throw new PathError('A file path is required.');
  if (path.startsWith('/')) throw new PathError(`"${input}" is absolute. Use a relative path like "scenes/intro.js".`);
  if (path.endsWith('/')) throw new PathError(`"${input}" is a folder. Add a file name, e.g. "${path}main.js".`);
  if (path.length > MAX_PATH_LENGTH) throw new PathError(`"${path.slice(0, 40)}…" is too long (max ${MAX_PATH_LENGTH} characters).`);
  const segments = path.split('/');
  if (segments.length > MAX_DEPTH) throw new PathError(`"${path}" is nested too deeply (max ${MAX_DEPTH} folders).`);
  for (const segment of segments) {
    if (segment === '..' || segment === '.') throw new PathError(`"${input}" may not contain "." or ".." folders.`);
    if (CONTROL.test(segment)) throw new PathError(`"${input}" contains control characters.`);
    if (RESERVED.test(segment)) throw new PathError(`"${input}" contains characters that are not allowed in file names (: * ? " < > |).`);
    if (segment.length > MAX_SEGMENT_LENGTH) throw new PathError(`"${segment.slice(0, 30)}…" is too long for a file name.`);
    if (segment.trim() !== segment) throw new PathError(`"${input}" has a file or folder name that starts or ends with a space.`);
  }
  return path;
}

export function isValidProjectPath(path: string): boolean {
  try {
    return normalizeProjectPath(path) === path;
  } catch {
    return false;
  }
}

/** "hero.final.png" → ["hero.final", ".png"]; "README" → ["README", ""]; ".env" → [".env", ""]. */
export function splitExt(name: string): [stem: string, ext: string] {
  const slash = name.lastIndexOf('/');
  const dot = name.lastIndexOf('.');
  if (dot <= slash + 1 || dot === name.length - 1) return [name, ''];
  const ext = name.slice(dot);
  if (!/^\.[A-Za-z0-9]{1,8}$/.test(ext)) return [name, ''];
  return [name.slice(0, dot), ext];
}

/**
 * First free variant of `name` among `taken` (case-insensitive): "hero.png" → "hero-2.png" → "hero-3.png".
 */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set<string>();
  for (const t of taken) used.add(t.toLowerCase());
  if (!used.has(name.toLowerCase())) return name;
  const [stem, ext] = splitExt(name);
  const base = stem.replace(/-\d+$/, '') || stem;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${base}-${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${base}-${Date.now()}${ext}`;
}

/**
 * Turn a user-supplied file name into a tidy asset name: folders kept (e.g. "voice/line-1.mp3"),
 * spaces → "-", unsafe characters dropped. Never empty.
 */
export function sanitizeAssetName(input: string, fallback = 'asset'): string {
  const cleaned = String(input ?? '')
    .normalize('NFC')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) =>
      segment
        .trim()
        .replace(/\s+/g, '-')
        .replace(/[\u0000-\u001f\u007f:*?"<>|#%&{}$!'`=@+^~;,[\]()]/g, '')
        .replace(/-{2,}/g, '-')
        .replace(/^[-.]+/, '')
        .slice(0, 80),
    )
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .slice(-MAX_DEPTH)
    .join('/');
  return cleaned || fallback;
}

/** File-name-safe slug of a title ("My Cool Video!" → "my-cool-video"). */
export function slugify(title: string, fallback = 'codevid'): string {
  const slug = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || fallback;
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/webm': '.weba',
  'application/json': '.json',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'model/gltf-binary': '.glb',
  'model/gltf+json': '.gltf',
  'font/woff2': '.woff2',
  'font/woff': '.woff',
  'font/ttf': '.ttf',
  'font/otf': '.otf',
};

export function mimeFromName(name: string): string | undefined {
  return MIME_BY_EXT[splitExt(name)[1].toLowerCase()];
}

export function extensionForMime(mime: string): string | undefined {
  return EXT_BY_MIME[(mime || '').split(';')[0].trim().toLowerCase()];
}

export function kindFromMime(mime: string): AssetKind {
  const type = (mime || '').split('/')[0].toLowerCase();
  return type === 'image' || type === 'video' || type === 'audio' ? type : 'other';
}

/** Make `name` end with the extension that matches `mime` (keeps a compatible one: .jpeg for image/jpeg). */
export function withExtensionFor(name: string, mime: string): string {
  const wanted = extensionForMime(mime);
  if (!wanted) return name;
  const [stem, ext] = splitExt(name);
  if (ext && mimeFromName(name) === MIME_BY_EXT[wanted]) return name;
  return `${ext ? stem : name}${wanted}`;
}
