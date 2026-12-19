import { BRIDGE_VERSION, type CVBoot } from '../bridge-protocol';

/**
 * Read window.__CV_BOOT__ (set by preview.html before the document is written). When the
 * runtime is opened directly (no host, e.g. an exported standalone HTML file), fall back to
 * interactive defaults.
 */
export function readBoot(): CVBoot {
  const b = window.__CV_BOOT__;
  if (b && b.v === BRIDGE_VERSION) return b;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return {
    v: BRIDGE_VERSION,
    channel: 'standalone',
    mode: 'interactive',
    aspect: '16:9',
    seed: 1,
    muted: false,
    volume: 1,
    autoplay: true,
    assets: [],
    epoch: Date.now(),
    device: {
      touch,
      reducedMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
      pixelRatio: window.devicePixelRatio || 1,
    },
  };
}
