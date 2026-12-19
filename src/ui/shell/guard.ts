/**
 * Safe wrappers around actions: an action may throw synchronously or reject unexpectedly.
 * The UI must never leave an unhandled rejection or a dead button behind.
 */
import { actions } from '../../app/actions';
import { settings, type Toast } from '../../app/state';

export function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return 'Unknown error';
}

/**
 * Mask saved keys and key-shaped strings before anything reaches the console (toasts are already
 * redacted by the toast queue).
 */
export function scrub(text: string): string {
  let out = text;
  try {
    const s = settings.peek();
    for (const key of [s.connection.apiKey, ...Object.values(s.providers.keys ?? {})]) {
      if (typeof key === 'string' && key.length >= 8) out = out.split(key).join('••••');
    }
  } catch {
    /* settings unavailable: patterns below still apply */
  }
  return out.replace(/\b(sk-[A-Za-z0-9_-]{6,}|sk_[A-Za-z0-9]{6,}|AIza[0-9A-Za-z_-]{10,})/g, '••••');
}

/** Toast without ever throwing (falls back to the console when toasts are unavailable). */
export function notify(message: string, kind: Toast['kind'] = 'info', opts?: { action?: Toast['action']; timeoutMs?: number }): void {
  try {
    actions.toast(message, kind, opts);
  } catch {
    if (kind === 'error') console.error(scrub(message));
  }
}

/**
 * Run an action; on an unexpected throw/rejection, toast `failure` (+ the reason) and resolve undefined.
 * Pass a thunk so synchronous throws are caught too.
 */
export async function attempt<T>(fn: () => T | Promise<T>, failure: string): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    notify(`${failure}: ${errorMessage(e)}`, 'error');
    return undefined;
  }
}

/** Fire-and-forget variant for event handlers. */
export function fire(fn: () => unknown, failure: string): void {
  void attempt(fn, failure);
}

/** Haptic tick that can never break a handler. */
export function tick(kind: 'light' | 'medium' | 'success' | 'error' = 'light'): void {
  try {
    actions.haptic(kind);
  } catch {
    /* haptics are optional */
  }
}
