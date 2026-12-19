/** Small robustness helpers: readable error text, fire-and-forget promises, clipboard. */

/** A short human-readable message from anything thrown (never includes stacks). */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!e) return fallback;
  if (typeof e === 'string') return e;
  if (typeof e === 'object') {
    const o = e as { message?: unknown; hint?: unknown };
    const msg = typeof o.message === 'string' ? o.message.trim() : '';
    const hint = typeof o.hint === 'string' ? o.hint.trim() : '';
    if (msg && hint) return `${msg} ${hint}`;
    if (msg) return msg;
  }
  return fallback;
}

/** Run an action that may return a promise; never lets a rejection go unhandled. */
export function fireAndForget(run: () => unknown, onError?: (e: unknown) => void): void {
  const report = (e: unknown) => {
    if (onError) onError(e);
    else console.error('[studio]', e);
  };
  try {
    const result = run();
    if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).then(undefined, report);
  } catch (e) {
    report(e);
  }
}

/** Copy text; falls back to a hidden textarea for contexts without the async Clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
