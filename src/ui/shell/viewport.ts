/**
 * On-screen keyboard tracking (visualViewport).
 *
 * iOS Safari overlays the keyboard on the layout viewport: fixed/sticky bottom UI ends up hidden
 * behind it, so we publish the covered height as `--kb-inset` and lift footers by it.
 * Android Chrome (viewport `interactive-widget=resizes-content`) shrinks the layout viewport
 * instead: no inset is needed, but we still want to know the keyboard is open (to hide the tab bar).
 */
import { signal } from '@preact/signals';
import { isCoarsePointer } from './platform';

/** Pixels of the layout viewport covered by the keyboard (iOS); 0 otherwise. */
export const keyboardInset = signal(0);
/** Keyboard (probably) visible. */
export const keyboardOpen = signal(false);

export interface KeyboardInput {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
  /** Largest innerHeight seen in the current orientation (Android resize detection). */
  baselineHeight: number;
  editableFocused: boolean;
  coarse: boolean;
}

/** Below this the difference is browser chrome (URL bar) rather than a keyboard. */
const KEYBOARD_MIN = 120;

export function computeKeyboard(i: KeyboardInput): { inset: number; open: boolean } {
  const covered = Math.max(0, Math.round(i.innerHeight - i.vvHeight - i.vvOffsetTop));
  const inset = covered >= KEYBOARD_MIN ? covered : 0;
  const resized = i.baselineHeight - i.innerHeight >= KEYBOARD_MIN;
  // Touch devices show a keyboard for any focused text field; elsewhere only a shrunken viewport tells us.
  const open = inset > 0 || (i.editableFocused && (i.coarse || resized));
  return { inset, open };
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);

export function isEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type) && !el.readOnly && !el.disabled;
  return (el as HTMLElement).isContentEditable === true;
}

/** Install the listeners once (the shell calls this); returns a cleanup function. */
export function installViewportTracking(win: Window = window): () => void {
  const doc = win.document;
  const vv = win.visualViewport;
  const orientationKey = () => (win.innerWidth > win.innerHeight ? 'l' : 'p');
  let orientation = orientationKey();
  let baseline = win.innerHeight;
  let raf = 0;

  const update = () => {
    raf = 0;
    const o = orientationKey();
    if (o !== orientation) {
      orientation = o;
      baseline = win.innerHeight;
    }
    const focused = isEditable(doc.activeElement);
    // Only grow the baseline while no keyboard can be up (focus elsewhere).
    if (!focused) baseline = Math.max(baseline, win.innerHeight);
    const { inset, open } = computeKeyboard({
      innerHeight: win.innerHeight,
      vvHeight: vv ? vv.height : win.innerHeight,
      vvOffsetTop: vv ? vv.offsetTop : 0,
      baselineHeight: baseline,
      editableFocused: focused,
      coarse: isCoarsePointer(),
    });
    if (keyboardInset.value !== inset) {
      keyboardInset.value = inset;
      doc.documentElement.style.setProperty('--kb-inset', `${inset}px`);
    }
    if (keyboardOpen.value !== open) {
      keyboardOpen.value = open;
      doc.documentElement.classList.toggle('sh-kb-open', open);
    }
  };
  const schedule = () => {
    if (!raf) raf = win.requestAnimationFrame(update);
  };
  // Focus changes settle a moment before the keyboard animates.
  const onFocusOut = () => win.setTimeout(schedule, 60);

  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  win.addEventListener('resize', schedule);
  doc.addEventListener('focusin', schedule);
  doc.addEventListener('focusout', onFocusOut);
  update();
  return () => {
    if (raf) win.cancelAnimationFrame(raf);
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    win.removeEventListener('resize', schedule);
    doc.removeEventListener('focusin', schedule);
    doc.removeEventListener('focusout', onFocusOut);
  };
}
