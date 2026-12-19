/**
 * Autoplay unlock: browsers keep an AudioContext suspended until a user gesture. The first
 * pointer/touch/key gesture anywhere in the frame resumes it. When the piece uses audio while
 * still locked (interactive mode only), a small "Tap for sound" pill appears bottom-centre —
 * non-blocking: only the pill itself takes pointer events, and any tap anywhere unlocks.
 */
import type { Kernel } from '../kernel';

const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'keydown', 'click'] as const;

const SPEAKER_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="flex:none">' +
  '<path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/>' +
  '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';

export class Unlocker {
  private pill: HTMLDivElement | null = null;
  private posted: boolean | null = null;
  private listening = false;
  private readonly onGesture = (): void => {
    void this.attempt();
  };

  constructor(
    private readonly k: Kernel,
    private readonly ctx: () => AudioContext | null,
  ) {}

  /** Start listening for the first gesture (idempotent). */
  listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    for (const g of GESTURES) window.addEventListener(g, this.onGesture, { capture: true, passive: true });
  }

  private stopListening(): void {
    if (!this.listening) return;
    this.listening = false;
    for (const g of GESTURES) window.removeEventListener(g, this.onGesture, { capture: true });
  }

  /** Resume inside a gesture (also plays one silent sample: older iOS needs a sound to unlock). */
  attempt(): Promise<void> {
    const ctx = this.ctx();
    if (!ctx) return Promise.resolve();
    if (ctx.state === 'running') {
      this.stopListening();
      return Promise.resolve();
    }
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    } catch {
      /* best effort */
    }
    let p: Promise<void>;
    try {
      p = ctx.resume();
    } catch (err) {
      p = Promise.reject(err);
    }
    return p.then(
      () => {
        if (ctx.state === 'running') this.stopListening();
      },
      () => undefined,
    );
  }

  /** Per frame: show/hide the pill and tell the host (interactive mode only). */
  update(audioUsed: boolean): void {
    const ctx = this.ctx();
    const locked = !!ctx && ctx.state !== 'running' && ctx.state !== 'closed';
    const want = locked && audioUsed && this.k.mode === 'interactive';
    if (want) {
      this.listen();
      this.show();
    } else this.hide();
    if (this.k.mode !== 'interactive') return;
    const report = want ? true : this.posted === true ? false : null;
    if (report !== null && report !== this.posted) {
      this.posted = report;
      try {
        this.k.post({ type: 'cv:audio-locked', channel: this.k.boot.channel, locked: report });
      } catch {
        /* host messaging is best effort */
      }
    }
  }

  private show(): void {
    if (this.pill || typeof document === 'undefined' || !document.body) return;
    const el = document.createElement('div');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', 'Tap for sound');
    el.innerHTML = `${SPEAKER_SVG}<span>Tap for sound</span>`;
    el.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:max(18px, env(safe-area-inset-bottom))', 'transform:translate(-50%, 8px)',
      'display:flex', 'align-items:center', 'gap:8px', 'padding:9px 16px 9px 13px', 'border-radius:999px',
      'background:rgba(18,18,22,0.72)', 'color:#fff', 'font:500 14px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'letter-spacing:0.01em', 'box-shadow:0 6px 24px rgba(0,0,0,0.28)', 'border:1px solid rgba(255,255,255,0.14)',
      '-webkit-backdrop-filter:blur(10px)', 'backdrop-filter:blur(10px)', 'z-index:2147483000', 'cursor:pointer',
      'user-select:none', '-webkit-user-select:none', 'opacity:0', 'transition:opacity .3s ease, transform .3s ease',
      'pointer-events:auto', 'touch-action:manipulation',
    ].join(';');
    el.addEventListener('click', () => void this.attempt());
    document.body.appendChild(el);
    this.pill = el;
    this.k.real.setTimeout(() => {
      if (this.pill === el) {
        el.style.opacity = '1';
        el.style.transform = 'translate(-50%, 0)';
      }
    }, 250);
  }

  private hide(): void {
    const el = this.pill;
    if (!el) return;
    this.pill = null;
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    this.k.real.setTimeout(() => el.remove(), 320);
  }
}
