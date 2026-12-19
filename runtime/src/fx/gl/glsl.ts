/**
 * Shared GLSL (ES 1.00 — runs unchanged on WebGL1 and WebGL2).
 *
 * Orientation: every texture holds the image with v = 0 at the TOP, so in all fragment
 * shaders `vUv` is image space ((0,0) top-left, y down) and `vUv * uRes` is the pixel
 * position. Only the final draw to the canvas flips (uFlipY). Never use gl_FragCoord.
 *
 * Common uniforms (set by the renderer when present):
 *   uSrc / uTexel   input texture and 1 / its size
 *   uRes            output size in px
 *   uScale          px scale of the FULL frame: min(width, height) / 1080
 *   uTime           clock seconds (deterministic)
 *   uMix            pass blend over its input
 */

export const VERTEX = `
attribute vec2 aPos;
uniform float uFlipY;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  if (uFlipY > 0.5) vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const HEADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform vec2 uRes;
uniform float uScale;
uniform float uTime;
uniform float uMix;
const float PI = 3.14159265;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.7);
    a *= 0.5;
  }
  return v / 0.9375;
}
// Smooth S-curve around 0.5 with slope k at the pivot; never clips, k < 1 flattens.
vec3 scurve(vec3 x, float k) {
  x = clamp(x, 0.0, 1.0);
  vec3 lo = 0.5 * pow(2.0 * x, vec3(k));
  vec3 hi = 1.0 - 0.5 * pow(2.0 * (1.0 - x), vec3(k));
  return mix(lo, hi, step(0.5, x));
}
vec3 rgb2yiq(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312)));
}
vec3 yiq2rgb(vec3 c) {
  return vec3(dot(c, vec3(1.0, 0.956, 0.621)), dot(c, vec3(1.0, -0.272, -0.647)), dot(c, vec3(1.0, -1.106, 1.703)));
}
vec4 outColor(vec3 src, vec3 col) {
  return vec4(clamp(mix(src, col, uMix), 0.0, 1.0), 1.0);
}
`;

/** Prefix a fragment body with the shared header. */
export function frag(body: string): string {
  return HEADER + body;
}

/** Plain copy (used when a pass fails and as the blit). */
export const COPY_FS = frag(`
void main() { gl_FragColor = vec4(texture2D(uSrc, vUv).rgb, 1.0); }`);

/** 4-tap box downsample (sampling texel corners gives a 4×4 footprint — alias-free halving). */
export const DOWN_FS = frag(`
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = texture2D(uSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, -o.y)).rgb
         + texture2D(uSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, o.y)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.0);
}`);

/** Separable gaussian with linear-sampled taps (5 fetches ≙ 17 discrete taps). */
export const GAUSS_FS = frag(`
uniform vec2 uDir;
uniform float uW[5];
uniform float uO[5];
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb * uW[0];
  for (int i = 1; i < 5; i++) {
    vec2 o = uDir * uO[i];
    c += (texture2D(uSrc, vUv + o).rgb + texture2D(uSrc, vUv - o).rgb) * uW[i];
  }
  gl_FragColor = vec4(c, 1.0);
}`);
