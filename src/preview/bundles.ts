/**
 * Fetches the runtime bundles once and caches their text (they are inlined into every preview
 * document). A failed fetch is not cached, so the next build retries.
 */
import { MESSAGES, raceAbort } from './errors';

export type BundleName = 'codevid.js' | 'codevid-3d.js' | 'codevid-export.js';

export interface BundleLoader {
  get(name: BundleName, signal?: AbortSignal): Promise<string>;
}

export type FetchLike = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;

export function createBundleLoader(baseUrl: () => string, fetchImpl?: FetchLike): BundleLoader {
  const cache = new Map<BundleName, Promise<string>>();
  const doFetch: FetchLike = fetchImpl ?? ((url) => fetch(url));

  const load = async (name: BundleName): Promise<string> => {
    const url = new URL(`runtime/${name}`, baseUrl()).href;
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await doFetch(url);
    } catch {
      throw new Error(MESSAGES.runtimeOffline);
    }
    if (!res.ok) throw new Error(MESSAGES.runtimeMissing(`runtime/${name}`, `HTTP ${res.status}`));
    const text = await res.text();
    // A dev server or host with an SPA fallback answers missing files with the app's index.html.
    if (/^\s*</.test(text)) throw new Error(MESSAGES.runtimeMissing(`runtime/${name}`, 'got a web page instead'));
    return text;
  };

  return {
    get(name, signal) {
      let p = cache.get(name);
      if (!p) {
        p = load(name);
        cache.set(name, p);
        p.catch(() => {
          if (cache.get(name) === p) cache.delete(name);
        });
      }
      // The shared fetch is never aborted; only this caller stops waiting.
      return raceAbort(p, signal);
    },
  };
}
