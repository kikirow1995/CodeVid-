/**
 * Project file path rules shared by the write tools and the inline protocol:
 * relative POSIX paths, no "..", a small set of text extensions, at most 400 KB per file.
 */
import { utf8Bytes } from './util';

export const ALLOWED_EXTENSIONS = ['.html', '.js', '.css', '.json', '.md', '.txt', '.glsl', '.svg'] as const;
export const MAX_FILE_BYTES = 400 * 1024;
const MAX_PATH_LENGTH = 120;
const MAX_DEPTH = 5;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

export type PathResult = { ok: true; path: string } | { ok: false; error: string };

/** Normalize and validate a project file path ("./src\\a.js" → "src/a.js"). */
export function normalizePath(input: unknown): PathResult {
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: 'Path is empty. Use a relative path such as "main.js" or "scenes/intro.js".' };
  let p = input.trim().replace(/\\/g, '/');
  // Agents sometimes write "/main.js" or "./main.js" for a project-relative path.
  p = p.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  p = p.replace(/\/{2,}/g, '/').replace(/(^|\/)\.(?=\/|$)/g, '').replace(/^\/+|\/+$/g, '');
  if (!p) return { ok: false, error: `"${input}" is not a file path.` };
  const segments = p.split('/');
  if (segments.some((s) => s === '..')) return { ok: false, error: `"${input}" goes outside the project. Paths must stay inside it (no "..").` };
  if (p.length > MAX_PATH_LENGTH) return { ok: false, error: `Path is too long (max ${MAX_PATH_LENGTH} characters).` };
  if (segments.length > MAX_DEPTH) return { ok: false, error: `Path is nested too deeply (max ${MAX_DEPTH} levels).` };
  const bad = segments.find((s) => !SEGMENT.test(s));
  if (bad !== undefined) {
    return { ok: false, error: `"${bad}" is not allowed in a path. Use letters, digits, "-", "_" and "." only (no spaces), e.g. "scenes/intro-title.js".` };
  }
  const ext = extensionOf(p);
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return { ok: false, error: `"${p}" has an unsupported extension. Project files can be ${ALLOWED_EXTENSIONS.join(' ')}. Binary media (images, audio, video) are assets: generate them or reference uploaded ones by name.` };
  }
  return { ok: true, path: p };
}

export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function checkContentSize(path: string, content: string): string | null {
  const bytes = utf8Bytes(content);
  if (bytes > MAX_FILE_BYTES) {
    return `${path} is ${Math.round(bytes / 1024)} KB; the limit is ${MAX_FILE_BYTES / 1024} KB per file. Split it into several files (each a classic script) or generate data procedurally.`;
  }
  return null;
}

/** Ownership check for multi-agent workers (null = may write anything). */
export function ownershipError(path: string, owned: ReadonlySet<string> | null): string | null {
  if (!owned || owned.has(path)) return null;
  const list = [...owned].sort();
  return `You don't own ${path}. In this team you may only create or change: ${list.join(', ') || '(no files)'}. You can read any file. Describe changes other files need in your final report so the integrator applies them.`;
}
