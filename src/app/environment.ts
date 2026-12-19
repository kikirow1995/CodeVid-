/**
 * Environment detection and listeners: installed (standalone) mode, online state, the
 * install prompt, platform hints, and the Claude artifact host.
 */
import { detectClaudeApp } from '../claude';
import { installPrompt, isStandalone, online } from './state';

/** Chrome's install prompt event (not in lib.dom). */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

const DISPLAY_MODES = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'];

export function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  return DISPLAY_MODES.some((mode) => {
    try {
      return window.matchMedia?.(`(display-mode: ${mode})`).matches ?? false;
    } catch {
      return false;
    }
  });
}

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // iPadOS reports itself as a Mac with touch.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
}

export function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
}

/** Phones and tablets (coarse pointer or a mobile platform). */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (isIos() || isAndroid()) return true;
  try {
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    return false;
  }
}

/** `window.claude` exists before page scripts run inside a Claude artifact viewer. */
export function hasClaudeHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window as Window & { claude?: { use?: unknown } }).claude;
  return !!host && typeof host.use === 'function';
}

/**
 * Ask src/claude whether the artifact runtime is present, without letting a slow host block
 * startup: after `timeoutMs` the quick synchronous check answers, and a late, different answer
 * is reported through `onLateAnswer`.
 */
export async function detectClaudeAppWithin(timeoutMs: number, onLateAnswer?: (inClaude: boolean) => void): Promise<boolean> {
  const quick = hasClaudeHost();
  let settled = false;
  // Promise.resolve().then: a synchronous throw from the detector must not fail start-up.
  const detection = Promise.resolve()
    .then(() => detectClaudeApp())
    .then(
      (v) => !!v,
      () => quick,
    );
  const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(quick), timeoutMs));
  const answer = await Promise.race([detection.then((v) => ((settled = true), v)), timeout]);
  if (!settled) {
    void detection.then((late) => {
      try {
        if (late !== answer) onLateAnswer?.(late);
      } catch (e) {
        console.warn('[app] Claude app detection handler failed:', e instanceof Error ? e.message : e);
      }
    });
  }
  return answer;
}

let watching = false;

/** Keep `online`, `isStandalone` and `installPrompt` current. Idempotent. */
export function watchEnvironment(hooks: { onOnline?(): void; onInstalled?(): void } = {}): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  online.value = navigator.onLine !== false;
  isStandalone.value = detectStandalone();
  window.addEventListener('online', () => {
    online.value = true;
    hooks.onOnline?.();
  });
  window.addEventListener('offline', () => {
    online.value = false;
  });
  for (const mode of DISPLAY_MODES) {
    try {
      window.matchMedia?.(`(display-mode: ${mode})`).addEventListener?.('change', () => {
        isStandalone.value = detectStandalone();
      });
    } catch {
      // Old engines without MediaQueryList events.
    }
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep the event so the app can offer "Install" at a good moment instead of the mini-infobar.
    e.preventDefault();
    installPrompt.value = e;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt.value = null;
    isStandalone.value = detectStandalone();
    hooks.onInstalled?.();
  });
}
