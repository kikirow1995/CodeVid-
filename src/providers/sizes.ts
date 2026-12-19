import type { AspectRatio } from '../types';

export interface Size {
  width: number;
  height: number;
}

export function ratioOf(label: string): number {
  const [w, h] = label.split(':').map(Number);
  return w && h ? w / h : Number.NaN;
}

/** Closest aspect a model supports (compared on a log scale, so 2:1 and 1:2 are equally far from 1:1). */
export function nearestAspect<T extends string>(aspect: AspectRatio, supported: readonly T[]): T {
  const target = Math.log(ratioOf(aspect));
  let best = supported[0] as T;
  let bestDistance = Infinity;
  for (const option of supported) {
    const value = ratioOf(option);
    if (!Number.isFinite(value)) continue;
    const distance = Math.abs(Math.log(value) - target);
    if (distance < bestDistance - 1e-9) {
      best = option;
      bestDistance = distance;
    }
  }
  return best;
}

/** ~2.4 MP, exact ratios, edges multiples of 32: GPT Image 2.x custom sizes and FLUX.2. */
export const HIGH_RES_SIZES: Record<AspectRatio, Size> = {
  '16:9': { width: 2048, height: 1152 },
  '9:16': { width: 1152, height: 2048 },
  '1:1': { width: 1536, height: 1536 },
  '4:5': { width: 1280, height: 1600 },
  '21:9': { width: 2240, height: 960 },
};

/** Seedream 5 works natively from 2560×1440-class pixel counts upwards. */
export const SEEDREAM_SIZES: Record<AspectRatio, Size> = {
  '16:9': { width: 2560, height: 1440 },
  '9:16': { width: 1440, height: 2560 },
  '1:1': { width: 2048, height: 2048 },
  '4:5': { width: 1792, height: 2240 },
  '21:9': { width: 3024, height: 1296 },
};

/**
 * GPT Image 2.x (Sunburst/Flare and the deprecated gpt-image-2) take custom WIDTHxHEIGHT sizes
 * (multiples of 16, ≤ 3840, 0.65–8.3 MP); older models only the three standard sizes.
 */
export function openaiImageSize(model: string, aspect: AspectRatio): string {
  if (/^gpt-image-2/.test(model)) {
    const size = HIGH_RES_SIZES[aspect];
    return `${size.width}x${size.height}`;
  }
  if (aspect === '1:1') return '1024x1024';
  return ratioOf(aspect) > 1 ? '1536x1024' : '1024x1536';
}
