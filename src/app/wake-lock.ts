/**
 * Screen Wake Lock while long work runs (builds, exports). The browser releases the lock when
 * the page is hidden, so it is re-acquired when the page becomes visible again.
 */

let wanted = false;
let sentinel: WakeLockSentinel | null = null;
let pending: Promise<void> | null = null;
let listening = false;

const supported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator && !!navigator.wakeLock;
/** False where the page around the app forbids it (a Claude artifact): asking anyway only logs an error. */
const permitted = () => {
  const policy = (globalThis.document as { featurePolicy?: { allowsFeature?(name: string): boolean } } | undefined)?.featurePolicy;
  return policy?.allowsFeature?.('screen-wake-lock') !== false;
};
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

async function sync(): Promise<void> {
  if (wanted && visible() && !sentinel && supported() && permitted()) {
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!wanted) {
        await lock.release().catch(() => undefined);
        return;
      }
      sentinel = lock;
      lock.addEventListener('release', () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch {
      // Denied (battery saver, no gesture yet, unsupported): keep-awake is best effort.
    }
  } else if (!wanted && sentinel) {
    const lock = sentinel;
    sentinel = null;
    await lock.release().catch(() => undefined);
  }
}

function resync(): void {
  // Serialise acquire/release so rapid toggles never leak a lock.
  pending = (pending ?? Promise.resolve()).then(sync, sync).finally(() => {
    pending = null;
  });
}

function onVisibility(): void {
  if (visible()) resync();
}

/** Declare whether the screen should stay awake right now. */
export function setKeepAwake(next: boolean): void {
  if (!listening && typeof document !== 'undefined') {
    listening = true;
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (next === wanted) return;
  wanted = next;
  resync();
}

export function isHoldingWakeLock(): boolean {
  return sentinel !== null;
}
