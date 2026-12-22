/**
 * Bottom sheets and dialogs.
 *
 *   <Sheet open={open} onClose={…} title="Export">…</Sheet>       — declarative
 *   await confirmDialog({ title, message, confirmLabel, danger })  — imperative (needs <KitHost/> mounted once)
 *   await promptDialog({ title, label, initial })                  — resolves string | null
 *   await openSheet<T>((close) => <MySheetBody onDone={close} />, { title }) — resolves whatever close() gets
 *   useDiscardGuard(dirty)  — in an openSheet body: ask before a dismissal throws typed input away
 *
 * Sheets render through a portal into document.body, trap focus loosely (focus first
 * focusable on open, restore on close), close on Escape / backdrop tap / drag-down on the handle.
 * Imperative sheets also close on the system back (Android back button, browser back, swipe-back):
 * each owns a history entry, see "Back button" below.
 */
import type { ComponentChildren, VNode } from 'preact';
import { createContext } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { X } from 'lucide-preact';
import { Button, IconButton, TextInput } from './controls';

let openCount = 0;
/** Open sheets, bottom to top: only the top one answers Escape. */
const escapeOrder: object[] = [];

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
    const token = {};
    escapeOrder.push(token);
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button:not([data-sheet-close])');
      (el ?? ref.current)?.focus({ preventScroll: true });
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      // Every open sheet listens on window; a stacked one (a confirm over an editor) must not close both.
      if (e.key === 'Escape' && dismissible && escapeOrder[escapeOrder.length - 1] === token) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      escapeOrder.splice(escapeOrder.indexOf(token), 1);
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
  /** Set by useDiscardGuard while the body holds unsaved input: what a dismissal would lose. */
  guard?: string;
  /** The discard question for this sheet is showing. */
  asking?: boolean;
}

const stack = signal<HostEntry[]>([]);
let seq = 0;
const EntryContext = createContext<HostEntry | null>(null);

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
    stack.value = [...stack.peek(), entry];
    syncHistory();
  });
}

/** Close a sheet with a value. Its promise settles once its history entry is gone (see syncHistory). */
function closeEntry(id: number, value: unknown) {
  const entry = stack.peek().find((e) => e.id === id);
  if (!entry) return;
  stack.value = stack.peek().filter((e) => e.id !== id);
  settled.push(() => entry.resolve(value));
  queueSync();
}

/** The user dismissed a sheet (back, Escape, backdrop, drag, X): ask first if it holds unsaved input. */
async function dismiss(entry: HostEntry) {
  if (entry.guard !== undefined) {
    if (entry.asking) return;
    entry.asking = true;
    try {
      const discard = await confirmDialog({ title: 'Discard changes?', message: entry.guard, confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
      if (!discard) return;
    } finally {
      entry.asking = false;
    }
  }
  closeEntry(entry.id, entry.dismissValue);
}

/**
 * Inside an openSheet body: while `dirty`, dismissing the sheet (back button, Escape, backdrop, drag,
 * the X) asks before throwing the input away. Buttons that call close() themselves are not affected.
 */
export function useDiscardGuard(dirty: boolean, message = 'What you entered here will be lost.'): void {
  const entry = useContext(EntryContext);
  useLayoutEffect(() => {
    if (!entry || !dirty) return;
    entry.guard = message;
    return () => {
      entry.guard = undefined;
    };
  }, [entry, dirty, message]);
}

// ───────────── Back button ─────────────
//
// Each open imperative sheet owns a same-URL history entry, { ...state, cvSheet: level }, stacked on
// the screen's entry (the router's { cv } stamp is kept, so the router still sees the same screen).
// Going back lands on a lower level and closes the sheets above it, so the Android back button closes
// the sheet instead of leaving the screen or the app. Closing a sheet any other way consumes its entry
// with history.go(-n).
//
// A traversal is asynchronous, and a pushState/replaceState issued before its popstate is lost
// (Chromium lands back on the old entry). So: entries are pushed only while no traversal of ours is in
// flight; a closed sheet's promise settles only once its entry is gone, so code that navigates or
// opens the next sheet after `await openSheet(…)` runs after the traversal; and a close looks at
// history only after the current task, so a screen change made right after close() is seen and its
// entry left alone. Entries a screen change leaves behind are skipped when back reaches them.

const LEVEL = 'cvSheet';
/** A traversal that never lands (no popstate) stops being waited for after this long. */
const TRAVERSAL_TIMEOUT_MS = 1000;

let hosts = 0;
let traversing = false;
let traversalTimer: ReturnType<typeof setTimeout> | undefined;
/** Level a timed-out traversal was heading for: its popstate, if it still comes, is ours. */
let lateLevel: number | null = null;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let settled: (() => void)[] = [];

const levelOf = (state: unknown): number => {
  const v = state !== null && typeof state === 'object' ? (state as Record<string, unknown>)[LEVEL] : undefined;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
};

function flushSettled() {
  const run = settled;
  settled = [];
  for (const fn of run) fn();
}

function queueSync() {
  if (syncTimer !== undefined) return;
  syncTimer = setTimeout(() => {
    syncTimer = undefined;
    syncHistory();
  }, 0);
}

/** Make the history entries match the open sheets, then settle closed sheets. */
function syncHistory() {
  if (traversing) return; // resumes when it lands
  if (hosts === 0) return flushSettled();
  const want = stack.peek().length;
  const have = levelOf(history.state);
  if (have > want) return traverse(want - have);
  for (let level = have + 1; level <= want; level++) {
    history.pushState({ ...(history.state as object | null), [LEVEL]: level }, '', location.href);
  }
  flushSettled();
}

function traverse(delta: number) {
  const target = levelOf(history.state) + delta;
  traversing = true;
  lateLevel = null;
  clearTimeout(traversalTimer);
  traversalTimer = setTimeout(() => {
    // No popstate (history.go ignored, or queued behind a long task): stop holding the promises.
    traversing = false;
    lateLevel = target;
    flushSettled();
  }, TRAVERSAL_TIMEOUT_MS);
  history.go(delta);
}

function onPopState(e: PopStateEvent) {
  const level = levelOf(e.state);
  if (traversing) {
    traversing = false;
    clearTimeout(traversalTimer);
    return syncHistory();
  }
  if (lateLevel !== null) {
    const late = lateLevel;
    lateLevel = null;
    if (level === late) return syncHistory();
  }
  // The user went back: close the sheets above the entry they landed on, top first. One holding
  // unsaved input asks instead, and stays open (with the ones below it) unless they discard.
  const open = stack.peek();
  for (let i = open.length - 1; i >= level; i--) {
    if (open[i].guard !== undefined) {
      void dismiss(open[i]);
      break;
    }
    closeEntry(open[i].id, open[i].dismissValue);
  }
  // Re-pushes the entries of sheets that stayed open; skips entries a screen change left behind.
  syncHistory();
}

/** Mount once near the app root. Renders imperative sheets/dialogs and closes them on back. */
export function KitHost() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof history === 'undefined') return;
    if (hosts++ === 0) window.addEventListener('popstate', onPopState);
    return () => {
      if (--hosts === 0) window.removeEventListener('popstate', onPopState);
    };
  }, []);
  const entries = stack.value;
  return (
    <>
      {entries.map((e) => {
        const close = (v: unknown) => closeEntry(e.id, v);
        return (
          <EntryContext.Provider key={e.id} value={e}>
            <Sheet open onClose={() => void dismiss(e)} title={e.title} alert={e.alert} footer={e.footer?.(close)}>
              {e.render(close)}
            </Sheet>
          </EntryContext.Provider>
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

/**
 * Close every imperative sheet (e.g. on navigation). Each resolves with its dismiss value. The returned
 * promise settles once their history entries are gone: navigate after it, not before.
 */
export function closeAllSheets(): Promise<void> {
  for (const e of [...stack.peek()]) closeEntry(e.id, e.dismissValue);
  return new Promise<void>((resolve) => {
    settled.push(resolve);
    queueSync();
  });
}
