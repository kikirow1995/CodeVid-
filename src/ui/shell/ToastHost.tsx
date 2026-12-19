/**
 * Toasts: the newest three, tap or swipe away, optional action button.
 * Timeouts belong to the toast queue (actions); the host only animates toasts in and out —
 * including ones the queue removes — and keeps a late fallback timer in case nothing removes them.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-preact';
import { actions } from '../../app/actions';
import { toasts, type Toast } from '../../app/state';
import { cx } from '../kit';
import { errorMessage, scrub } from './guard';
import { prefersReducedMotion } from './platform';
import { swipeOutcome, type ToastPlacement } from './toast-gesture';

const ICONS: Record<Toast['kind'], LucideIcon> = { info: Info, success: CircleCheck, warn: TriangleAlert, error: CircleAlert };
const VISIBLE = 3;
const LEAVE_MS = 200;
/** Extra time before the host removes a toast the queue forgot about. */
const FALLBACK_GRACE_MS = 1500;
export type { ToastPlacement } from './toast-gesture';
type Leave = 'left' | 'right' | 'edge' | 'fade';

/** Toasts that already animated out by gesture: no second exit animation. */
const selfDismissed = new Set<string>();

function dismiss(id: string) {
  try {
    actions.dismissToast(id);
  } catch (e) {
    console.error('dismissToast failed:', scrub(errorMessage(e)));
  }
}

interface ListedToast {
  toast: Toast;
  ghost: boolean;
}

/** Live toasts plus recently removed ones (rendered leaving), in stable order. */
function useToastList(live: Toast[]): ListedToast[] {
  const [ghosts, setGhosts] = useState<Toast[]>([]);
  const prev = useRef<Toast[]>([]);
  const order = useRef<string[]>([]);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const liveIds = new Set(live.map((t) => t.id));
  // Removed since the last render: shown leaving right away, then handed to `ghosts` by the effect.
  const fresh = prefersReducedMotion()
    ? []
    : prev.current.filter((t) => !liveIds.has(t.id) && !selfDismissed.has(t.id) && !ghosts.some((g) => g.id === t.id));

  useEffect(() => {
    for (const t of prev.current) if (!liveIds.has(t.id)) selfDismissed.delete(t.id);
    prev.current = live;
    if (fresh.length === 0) return;
    const ids = new Set(fresh.map((t) => t.id));
    setGhosts((g) => [...g, ...fresh]);
    setTimeout(() => {
      if (mounted.current) setGhosts((g) => g.filter((x) => !ids.has(x.id)));
    }, LEAVE_MS);
  });

  const byId = new Map<string, ListedToast>();
  for (const t of [...ghosts, ...fresh]) if (!liveIds.has(t.id)) byId.set(t.id, { toast: t, ghost: true });
  for (const t of live) byId.set(t.id, { toast: t, ghost: false });
  for (const t of live) if (!order.current.includes(t.id)) order.current.push(t.id);
  order.current = order.current.filter((id) => byId.has(id));
  return order.current.map((id) => byId.get(id)!);
}

export function ToastHost({ placement }: { placement: ToastPlacement }) {
  const list = useToastList(toasts.value.slice(-VISIBLE));
  // Bottom: newest nearest the thumb (last). Top: newest first.
  const ordered = placement === 'top' ? [...list].reverse() : list;
  return (
    <div class={cx('sh-toasts', `sh-toasts--${placement}`)} aria-live="polite" aria-relevant="additions text">
      {ordered.map(({ toast, ghost }) => (
        <ToastItem key={toast.id} toast={toast} ghost={ghost} placement={placement} />
      ))}
    </div>
  );
}

function ToastItem({ toast, ghost, placement }: { toast: Toast; ghost: boolean; placement: ToastPlacement }) {
  const [leaving, setLeaving] = useState<Leave | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);

  const leave = (how: Leave) => {
    if (prefersReducedMotion()) return dismiss(toast.id);
    setLeaving(how);
    setTimeout(() => {
      selfDismissed.add(toast.id);
      dismiss(toast.id);
    }, LEAVE_MS);
  };

  useEffect(() => {
    if (ghost || !(toast.timeoutMs > 0) || !Number.isFinite(toast.timeoutMs)) return;
    const t = setTimeout(() => leave('fade'), toast.timeoutMs + FALLBACK_GRACE_MS);
    return () => clearTimeout(t);
  }, [toast.id, toast.timeoutMs, ghost]);

  const onPointerDown = (e: PointerEvent) => {
    if (ghost || (e.target as HTMLElement).closest('button')) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDrag({ dx: e.clientX - start.current.x, dy: e.clientY - start.current.y });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    const dx = e.clientX - start.current.x;
    const dy = e.clientY - start.current.y;
    start.current = null;
    setDrag(null);
    const outcome = swipeOutcome(dx, dy, placement);
    if (outcome) leave(outcome);
    else if (Math.hypot(dx, dy) < 8) leave('fade'); // a tap
  };
  const onPointerCancel = () => {
    start.current = null;
    setDrag(null);
  };

  const runAction = () => {
    try {
      toast.action?.run();
    } catch (e) {
      console.error('toast action failed:', scrub(errorMessage(e)));
    }
    dismiss(toast.id);
  };

  const Icon = ICONS[toast.kind] ?? Info;
  const style = drag
    ? {
        transform: `translate(${drag.dx}px, ${placement === 'bottom' ? Math.max(0, drag.dy) : Math.min(0, drag.dy)}px)`,
        opacity: String(Math.max(0.35, 1 - Math.abs(drag.dx) / 260)),
        transition: 'none',
      }
    : undefined;
  const exit = leaving ?? (ghost ? 'fade' : null);

  return (
    <div
      class={cx('sh-toast', `sh-toast--${toast.kind}`, `sh-toast--from-${placement}`, exit && `sh-toast--leave-${exit}`)}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      style={style}
      aria-hidden={ghost || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <Icon class="sh-toast__icon" size={20} aria-hidden="true" />
      <p class="sh-toast__message">{toast.message}</p>
      {toast.action && (
        <button type="button" class="sh-toast__action" onClick={runAction} tabIndex={ghost ? -1 : undefined}>
          {toast.action.label}
        </button>
      )}
      <button type="button" class="sh-toast__close" aria-label="Dismiss notification" onClick={() => leave('fade')} tabIndex={ghost ? -1 : undefined}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
