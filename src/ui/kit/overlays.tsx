/**
 * Bottom sheets and dialogs.
 *
 *   <Sheet open={open} onClose={…} title="Export">…</Sheet>       — declarative
 *   await confirmDialog({ title, message, confirmLabel, danger })  — imperative (needs <KitHost/> mounted once)
 *   await promptDialog({ title, label, initial })                  — resolves string | null
 *   await openSheet<T>((close) => <MySheetBody onDone={close} />, { title }) — resolves whatever close() gets
 *
 * Sheets render through a portal into document.body, trap focus loosely (focus first
 * focusable on open, restore on close), close on Escape / backdrop tap / drag-down on the handle.
 */
import type { ComponentChildren, VNode } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { X } from 'lucide-preact';
import { Button, IconButton, TextInput } from './controls';

let openCount = 0;

function lockScroll(lock: boolean) {
  openCount += lock ? 1 : -1;
  if (openCount < 0) openCount = 0;
  document.documentElement.style.overflow = openCount > 0 ? 'hidden' : '';
}

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: ComponentChildren;
  children: ComponentChildren;
  /** Sticky footer (buttons). */
  footer?: ComponentChildren;
  /** Hide the close (X) button. */
  hideClose?: boolean;
  /** Disallow closing by backdrop/escape (e.g. while busy). */
  dismissible?: boolean;
  /** aria-label when title is not a string. */
  label?: string;
  /** role=alertdialog for confirmations. */
  alert?: boolean;
}

export function Sheet({ open, onClose, title, children, footer, hideClose, dismissible = true, label, alert }: SheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(0);
  const dragStart = useRef<number | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    lockScroll(true);
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button:not([data-sheet-close])');
      (el ?? ref.current)?.focus({ preventScroll: true });
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      lockScroll(false);
      prev?.focus?.({ preventScroll: true });
    };
  }, [open, dismissible]);

  if (!open) return null;

  const onPointerDown = (e: PointerEvent) => {
    if (!dismissible) return;
    dragStart.current = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (dragStart.current === null) return;
    setDrag(Math.max(0, e.clientY - dragStart.current));
  };
  const onPointerUp = () => {
    if (dragStart.current === null) return;
    dragStart.current = null;
    if (drag > 90) closeRef.current();
    setDrag(0);
  };

  return createPortal(
    <>
      <div class="k-scrim" onClick={() => dismissible && onClose()} />
      <div
        ref={ref}
        class="k-sheet"
        role={alert ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : label}
        tabIndex={-1}
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}
      >
        <div class="k-sheet__handle" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} style={{ touchAction: 'none', padding: '6px 40px', boxSizing: 'content-box', backgroundClip: 'content-box' }} />
        {(title || !hideClose) && (
          <div class="k-sheet__head">
            <div class="k-sheet__title">{title}</div>
            {!hideClose && dismissible && <IconButton icon={X} label="Close" data-sheet-close onClick={onClose} />}
          </div>
        )}
        <div class="k-sheet__body">{children}</div>
        {footer && <div class="k-sheet__foot">{footer}</div>}
      </div>
    </>,
    document.body,
  );
}

// ───────────── Imperative host ─────────────

interface HostEntry {
  id: number;
  render: (close: (value: unknown) => void) => VNode;
  title?: ComponentChildren;
  dismissValue: unknown;
  resolve: (v: unknown) => void;
  alert?: boolean;
  footer?: (close: (value: unknown) => void) => ComponentChildren;
}

const stack = signal<HostEntry[]>([]);
let seq = 0;

export interface OpenSheetOptions<T> {
  title?: ComponentChildren;
  /** Value resolved when dismissed via backdrop/escape/X. */
  dismissValue?: T;
  alert?: boolean;
  footer?: (close: (value: T) => void) => ComponentChildren;
}

/** Open a sheet imperatively; resolves with the value passed to close(). Requires <KitHost/> mounted. */
export function openSheet<T = void>(render: (close: (value: T) => void) => VNode, opts: OpenSheetOptions<T> = {}): Promise<T> {
  return new Promise<T>((resolve) => {
    const entry: HostEntry = {
      id: ++seq,
      render: render as HostEntry['render'],
      title: opts.title,
      dismissValue: opts.dismissValue,
      resolve: resolve as (v: unknown) => void,
      alert: opts.alert,
      footer: opts.footer as HostEntry['footer'],
    };
    stack.value = [...stack.value, entry];
  });
}

function closeEntry(id: number, value: unknown) {
  const entry = stack.value.find((e) => e.id === id);
  if (!entry) return;
  stack.value = stack.value.filter((e) => e.id !== id);
  entry.resolve(value);
}

/** Mount once near the app root. Renders imperative sheets/dialogs. */
export function KitHost() {
  const entries = stack.value;
  return (
    <>
      {entries.map((e) => {
        const close = (v: unknown) => closeEntry(e.id, v);
        return (
          <Sheet key={e.id} open onClose={() => close(e.dismissValue)} title={e.title} alert={e.alert} footer={e.footer?.(close)}>
            {e.render(close)}
          </Sheet>
        );
      })}
    </>
  );
}

export interface ConfirmOptions {
  title: string;
  message?: ComponentChildren;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger }: ConfirmOptions): Promise<boolean> {
  return openSheet<boolean>(() => <div class="k-dialog__message">{message}</div>, {
    title,
    dismissValue: false,
    alert: true,
    footer: (close) => (
      <>
        <Button onClick={() => close(false)}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={() => close(true)}>
          {confirmLabel}
        </Button>
      </>
    ),
  });
}

export interface PromptOptions {
  title: string;
  label?: string;
  message?: ComponentChildren;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  /** Return an error string to block submission. */
  validate?: (value: string) => string | null;
  type?: 'text' | 'password' | 'url';
  /** Style the confirm button as destructive (like confirmDialog's `danger`). */
  danger?: boolean;
}

function PromptBody({ opts, close }: { opts: PromptOptions; close: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = (e?: Event) => {
    e?.preventDefault();
    const err = opts.validate?.(value) ?? null;
    if (err) return setError(err);
    close(value);
  };
  return (
    <form onSubmit={submit} class="k-field">
      {opts.message && <div class="k-dialog__message">{opts.message}</div>}
      {opts.label && <label class="k-field__label">{opts.label}</label>}
      <TextInput value={value} onValue={(v) => (setValue(v), setError(null))} placeholder={opts.placeholder} type={opts.type ?? 'text'} autoFocus aria-label={opts.label ?? opts.title} />
      {error && <div class="k-field__error">{error}</div>}
      <div style={{ display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-3)' }}>
        <Button block onClick={() => close(null)}>
          Cancel
        </Button>
        <Button block variant={opts.danger ? 'danger' : 'primary'} type="submit">
          {opts.confirmLabel ?? 'Save'}
        </Button>
      </div>
    </form>
  );
}

export function promptDialog(opts: PromptOptions): Promise<string | null> {
  return openSheet<string | null>((close) => <PromptBody opts={opts} close={close} />, { title: opts.title, dismissValue: null, alert: opts.danger });
}

/** Close every imperative sheet (e.g. on navigation). Each resolves with its dismiss value. */
export function closeAllSheets() {
  for (const e of [...stack.value]) closeEntry(e.id, e.dismissValue);
}
