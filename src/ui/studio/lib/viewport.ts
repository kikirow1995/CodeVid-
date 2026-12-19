/**
 * Keyboard-aware sizing. iOS Safari doesn't shrink the layout viewport when the keyboard opens; it
 * shrinks (and pans) the *visual* viewport. We mirror the visual viewport onto the full-screen
 * studio root through CSS variables so the composer sits right above the keyboard.
 * (Android Chrome already resizes the layout viewport thanks to interactive-widget=resizes-content.)
 */
import { useEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

/** Minimum visual-viewport shrink that counts as "keyboard open" (ignores URL-bar wobble). */
const KEYBOARD_MIN_PX = 120;

export function useVisualViewport(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const el = ref.current;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!el || !vv) return;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const zoomed = Math.abs(vv.scale - 1) > 0.01;
      const shrink = window.innerHeight - vv.height;
      if (!zoomed && shrink > KEYBOARD_MIN_PX) {
        el.style.setProperty('--sd-vvh', `${Math.round(vv.height)}px`);
        el.style.setProperty('--sd-vvt', `${Math.round(vv.offsetTop)}px`);
        el.dataset.keyboard = 'open';
      } else {
        el.style.removeProperty('--sd-vvh');
        el.style.removeProperty('--sd-vvt');
        delete el.dataset.keyboard;
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    apply();
    return () => {
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty('--sd-vvh');
      el.style.removeProperty('--sd-vvt');
      delete el.dataset.keyboard;
    };
  }, []);
}

/** True on touch-first devices (where the on-screen keyboard takes half the screen). */
export function isCoarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}
