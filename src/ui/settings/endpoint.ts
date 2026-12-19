/** User-entered endpoint URLs (API base URL, CORS relay): validation and normalisation (pure; tested). */

/** http(s) URL check for user-entered endpoints ('' = use the default). */
export function validateEndpoint(value: string, opts: { allowHttpLocal?: boolean } = {}): string | null {
  const v = value.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return 'Enter a full URL, starting with https://';
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if (url.search || url.hash || v.includes('?') || v.includes('#')) return 'Remove the ? or # part: paths are added after this address';
  if (url.protocol === 'https:') return url.username || url.password ? "Don't put credentials in the URL" : null;
  if (url.protocol === 'http:' && local && opts.allowHttpLocal !== false) return null;
  return 'Use an https:// address';
}

/** Trailing slashes off, so `${url}/<host>/<path>` style joins stay clean. */
export function normalizeEndpoint(value: string): string {
  return value.trim().replace(/\/+$/, '');
}
