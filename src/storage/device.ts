/** navigator.storage helpers (quota, persistence). Every call degrades to a neutral answer. */

export interface UsageInfo {
  used: number;
  quota: number;
  persisted: boolean;
}

export async function estimateUsage(): Promise<UsageInfo> {
  const manager = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  let used = 0;
  let quota = 0;
  let persisted = false;
  try {
    const estimate = await manager?.estimate?.();
    used = estimate?.usage ?? 0;
    quota = estimate?.quota ?? 0;
  } catch {
    // Some embedded browsers throw instead of resolving.
  }
  try {
    persisted = (await manager?.persisted?.()) ?? false;
  } catch {
    persisted = false;
  }
  return { used, quota, persisted };
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersist(): Promise<boolean> {
  try {
    const manager = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!manager?.persist) return false;
    if (await manager.persisted?.()) return true;
    return await manager.persist();
  } catch {
    return false;
  }
}
