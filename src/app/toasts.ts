/**
 * Toast queue: at most 3 visible (oldest dropped), auto-dismiss per kind (longer with an
 * action), identical toasts refresh instead of stacking, and timers wait while the app is in
 * the background so a message is never missed.
 */
import type { ID } from '../types';
import { newId } from './ids';
import { redactSecrets } from './redact';
import { toasts, type Toast } from './state';

export const MAX_VISIBLE_TOASTS = 3;
const MAX_LENGTH = 280;
const DEFAULT_TIMEOUT: Record<Toast['kind'], number> = { info: 3500, success: 3000, warn: 5500, error: 7000 };
const ACTION_BONUS_MS = 2500;

const timers = new Map<ID, ReturnType<typeof setTimeout>>();

function clearTimer(id: ID): void {
  const timer = timers.get(id);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(id);
}

function schedule(toast: Toast): void {
  clearTimer(toast.id);
  if (!(toast.timeoutMs > 0)) return; // sticky
  const fire = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      // Wait until the user is back, then give them the full time again.
      const onVisible = () => {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', onVisible);
        if (toasts.peek().some((t) => t.id === toast.id)) schedule(toast);
      };
      document.addEventListener('visibilitychange', onVisible);
      return;
    }
    dismiss(toast.id);
  };
  timers.set(toast.id, setTimeout(fire, toast.timeoutMs));
}

export function dismiss(id: ID): void {
  clearTimer(id);
  const list = toasts.peek();
  if (list.some((t) => t.id === id)) toasts.value = list.filter((t) => t.id !== id);
}

export interface ToastOptions {
  action?: Toast['action'];
  timeoutMs?: number;
}

/** Show a toast; returns its id ('' when the message was empty). */
export function show(message: string, kind: Toast['kind'] = 'info', opts: ToastOptions = {}): ID {
  let text = redactSecrets(String(message ?? '').trim());
  if (!text) return '';
  if (text.length > MAX_LENGTH) text = `${text.slice(0, MAX_LENGTH - 1)}…`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT[kind] + (opts.action ? ACTION_BONUS_MS : 0);
  const list = toasts.peek();
  const existing = list.find((t) => t.message === text && t.kind === kind);
  const id = existing?.id ?? newId();
  const action = opts.action
    ? {
        label: opts.action.label,
        run: () => {
          dismiss(id);
          opts.action!.run();
        },
      }
    : existing?.action;
  const toast: Toast = { id, message: text, kind, action, timeoutMs };
  let next = existing ? list.map((t) => (t.id === id ? toast : t)) : [...list, toast];
  while (next.length > MAX_VISIBLE_TOASTS) {
    const dropped = next[0];
    clearTimer(dropped.id);
    next = next.slice(1);
  }
  toasts.value = next;
  schedule(toast);
  return id;
}

/** Remove every toast (reset). */
export function clearToasts(): void {
  for (const id of [...timers.keys()]) clearTimer(id);
  toasts.value = [];
}
