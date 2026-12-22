/**
 * Object URL of a project asset for display (actions.getAssetUrl caches and revokes them):
 * undefined while it loads, null when its bytes aren't on this device.
 */
import { useEffect, useState } from 'preact/hooks';
import type { AssetMeta, ID } from '../../../types';
import { actions } from '../../../app/actions';

export function useAssetUrl(projectId: ID, asset: Pick<AssetMeta, 'id' | 'status' | 'size'> | undefined): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const id = asset?.id;
  const ready = asset?.status === 'ready';
  useEffect(() => {
    setUrl(undefined);
    if (!id || !ready) return;
    let alive = true;
    (async () => {
      try {
        const u = await actions.getAssetUrl(projectId, id);
        if (alive) setUrl(u ?? null);
      } catch {
        if (alive) setUrl(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, id, ready, asset?.size]);
  return url;
}
