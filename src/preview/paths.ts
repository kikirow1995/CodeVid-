/** Project-path helpers shared by document assembly. Pure. */

/** Hosts the preview frame's CSP allows scripts from (see public/preview.html). */
export const ALLOWED_SCRIPT_HOSTS: readonly string[] = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com'];

/** "https://…", "data:…", "blob:…", "//host/…": anything that is not a project path. */
export function isExternalRef(ref: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref.trim());
}

/** True when the frame's CSP would let this external script load. */
export function isAllowedScriptUrl(ref: string): boolean {
  const r = ref.trim();
  if (/^(?:blob|data):/i.test(r)) return true;
  try {
    const u = new URL(r.startsWith('//') ? `https:${r}` : r);
    return u.protocol === 'https:' && ALLOWED_SCRIPT_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolve a reference from index.html (src/href) to a project file path, or null.
 * Tolerant of "./", a leading "/", "..", query strings, URL escapes and letter case.
 */
export function resolveProjectRef(ref: string, files: Readonly<Record<string, unknown>>): string | null {
  let r = ref.trim();
  if (!r || isExternalRef(r)) return null;
  r = r.replace(/[?#][\s\S]*$/, '');
  try {
    r = decodeURIComponent(r);
  } catch {
    // keep the reference as written
  }
  const parts: string[] = [];
  for (const seg of r.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const path = parts.join('/');
  if (!path) return null;
  if (Object.prototype.hasOwnProperty.call(files, path)) return path;
  const lower = path.toLowerCase();
  for (const key of Object.keys(files)) if (key.toLowerCase() === lower) return key;
  return null;
}

export const isJsPath = (p: string) => /\.js$/i.test(p);
export const isCssPath = (p: string) => /\.css$/i.test(p);

export function basename(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? p : p.slice(i + 1);
}

export const compareCodePoints = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 2 = the root main.js (always last), 1 = another main.js, 0 = any other script. */
function mainRank(p: string): number {
  const l = p.toLowerCase();
  return l === 'main.js' ? 2 : l.endsWith('/main.js') ? 1 : 0;
}

export const isMainScript = (p: string): boolean => mainRank(p) > 0;

/** Order of unreferenced scripts: alphabetical, main.js files last, the root main.js very last. */
export function compareScriptOrder(a: string, b: string): number {
  return mainRank(a) - mainRank(b) || compareCodePoints(a, b);
}

/** A file name that is safe inside a sourceURL comment. */
export function sourceUrlOf(path: string): string {
  return path.replace(/\s/g, '%20').replace(/\*\//g, '*%2F');
}
