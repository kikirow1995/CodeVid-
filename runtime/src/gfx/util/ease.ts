/** Internal easing curves (t∈[0,1]). Kept local so per-glyph/per-particle math stays allocation-free. */

export const linear = (t: number): number => t;
export const inQuad = (t: number): number => t * t;
export const outQuad = (t: number): number => 1 - (1 - t) * (1 - t);
export const inCubic = (t: number): number => t * t * t;
export const outCubic = (t: number): number => 1 - (1 - t) ** 3;
export const inOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const outQuart = (t: number): number => 1 - (1 - t) ** 4;
export const outQuint = (t: number): number => 1 - (1 - t) ** 5;
export const outExpo = (t: number): number => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
export const inOutSine = (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2;

export function outBack(t: number, s = 1.70158): number {
  const u = t - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
}

export function outElastic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
}

export function outBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}
