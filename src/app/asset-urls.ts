/**
 * Object URLs for displaying assets. One URL per asset is cached while its project is open;
 * URLs are revoked when the asset changes or is deleted and when the project closes.
 */
import type { ID } from '../types';

const urls = new Map<string, { projectId: ID; url: string }>();
const inflight = new Map<string, Promise<string | undefined>>();
const generation = new Map<string, number>();

const keyOf = (projectId: ID, assetId: ID) => `${projectId}/${assetId}`;
const genOf = (key: string) => generation.get(key) ?? 0;
const bump = (key: string) => generation.set(key, genOf(key) + 1);
/** Changes whenever the project closes or the asset changes: late results are not cached. */
const stamp = (projectId: ID, assetId: ID) => `${genOf(projectId)}:${genOf(keyOf(projectId, assetId))}`;

export function assetUrl(projectId: ID, assetId: ID, getBlob: () => Promise<Blob | undefined>): Promise<string | undefined> {
  const key = keyOf(projectId, assetId);
  const cached = urls.get(key);
  if (cached) return Promise.resolve(cached.url);
  const pending = inflight.get(key);
  if (pending) return pending;
  const started = stamp(projectId, assetId);
  const work = getBlob()
    .then((blob) => {
      if (!blob) return undefined;
      const url = URL.createObjectURL(blob);
      if (stamp(projectId, assetId) !== started) {
        // The project closed (or the asset changed) meanwhile: don't cache, release soon.
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        return url;
      }
      urls.set(key, { projectId, url });
      return url;
    })
    .catch(() => undefined)
    .finally(() => {
      if (inflight.get(key) === work) inflight.delete(key);
    });
  inflight.set(key, work);
  return work;
}

export function revokeAssetUrl(projectId: ID, assetId: ID): void {
  const key = keyOf(projectId, assetId);
  bump(key);
  const entry = urls.get(key);
  if (entry) URL.revokeObjectURL(entry.url);
  urls.delete(key);
  inflight.delete(key);
}

export function revokeProjectUrls(projectId: ID): void {
  bump(projectId);
  for (const [key, entry] of [...urls]) {
    if (entry.projectId !== projectId) continue;
    URL.revokeObjectURL(entry.url);
    urls.delete(key);
  }
  for (const key of [...inflight.keys()]) if (key.startsWith(`${projectId}/`)) inflight.delete(key);
}

export function revokeAllUrls(): void {
  for (const projectId of new Set([...urls.values()].map((e) => e.projectId))) revokeProjectUrls(projectId);
}

export function cachedUrlCount(): number {
  return urls.size;
}
