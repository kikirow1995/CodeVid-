/** Retro / signal passes: scanlines, crt, vhs, glitch. All time-dependent noise is keyed on clock time. */
import type { FxName } from '../../../api';
import { blur } from '../blur';
import { frag } from '../glsl';
import type { GLPassImpl } from '../renderer';
import { hash1, shaderTime, slot } from './util';

// Scanline modulation is box-filtered over the pixel footprint (sinc attenuation), so a line
// count the buffer cannot resolve fades to an even dim instead of moiré.
const SCANLINES_FS = frag(`
uniform float uIntensity;
uniform float uCount;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float x = PI * uCount / uRes.y;
  float a = clamp(sin(x) / max(x, 1e-4), 0.0, 1.0);
  float ph = cos(2.0 * PI * vUv.y * uCount);
  float inten = uIntensity * (1.0 - 0.45 * luma(c));
  float m = 1.0 - inten * 0.5 * (1.0 - a * ph);
  gl_FragColor = outColor(c, c * m / (1.0 - uIntensity * 0.22));
}`);

const CRT_FS = frag(`
uniform sampler2D uGlow;
uniform float uCurv;
uniform float uScan;
uniform float uMask;
uniform float uGlowAmt;
vec2 curve(vec2 uv) {
  uv = uv * 2.0 - 1.0;
  uv += uv * (uv.yx * uv.yx) * (uCurv * 0.32);
  return uv * 0.5 + 0.5;
}
void main() {
  vec2 cuv = curve(vUv);
  vec2 q = abs(cuv - 0.5) * 2.0;
  float rr = 0.04 + uCurv * 0.1;
  vec2 e = max(q - (1.0 - rr), 0.0);
  float dist = length(e) - rr;
  float aa = 2.5 / uRes.y;
  float inside = 1.0 - smoothstep(-aa, aa, dist);
  vec3 c = texture2D(uSrc, clamp(cuv, 0.0, 1.0)).rgb;
  vec3 g = texture2D(uGlow, clamp(cuv, 0.0, 1.0)).rgb;
  // scanlines along the curved tube (filtered like the scanlines pass)
  float count = 240.0;
  float x = PI * count / uRes.y;
  float a = clamp(sin(x) / max(x, 1e-4), 0.0, 1.0);
  float ph = cos(2.0 * PI * cuv.y * count);
  float sc = uScan * (1.0 - 0.5 * luma(c));
  vec3 col = c * (1.0 - sc * 0.5 * (1.0 - a * ph));
  // aperture-grille phosphor stripes in screen pixels
  float stripe = max(1.0, floor(uScale * 2.0 + 0.5));
  float k = mod(floor(vUv.x * uRes.x / stripe), 3.0);
  float m = uMask * (stripe < 1.5 ? 0.55 : 0.8);
  vec3 mask = vec3(1.0 - m);
  if (k < 0.5) mask.r = 1.0; else if (k < 1.5) mask.g = 1.0; else mask.b = 1.0;
  col *= mask * (1.0 + m * 0.6);
  col *= 1.0 + uScan * 0.25;
  col += g * uGlowAmt * 0.6;
  // tube vignette
  vec2 vv = cuv * (1.0 - cuv);
  col *= pow(clamp(vv.x * vv.y * 16.0, 0.0, 1.0), 0.16);
  col *= inside;
  gl_FragColor = outColor(texture2D(uSrc, vUv).rgb, col);
}`);

const VHS_FS = frag(`
uniform float uWobble;
uniform float uNoise;
uniform float uBleed;
uniform float uTracking;
uniform float uT;
uniform float uFrame;
uniform float uBandY;
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 uv = vUv;
  float line = floor(uv.y * 480.0);
  // gentle sway + per-line jitter
  float dx = (sin(uv.y * 6.0 + uT * 1.3) * 0.0012 + sin(uv.y * 31.0 - uT * 4.1) * 0.0006) * uWobble;
  dx += (hash12(vec2(line, uFrame)) - 0.5) * 0.0018 * uWobble;
  // rolling tracking band
  float bd = (uv.y - uBandY) / 0.045;
  float band = exp(-bd * bd) * uTracking;
  dx += band * ((hash12(vec2(line * 0.37, uFrame + 7.0)) - 0.5) * 0.05 + 0.012);
  // head-switching noise along the bottom edge
  float head = smoothstep(0.952, 0.985, uv.y) * (0.35 + 0.65 * uTracking);
  dx += head * (0.03 + (hash12(vec2(line, uFrame + 3.0)) - 0.5) * 0.025);
  uv.x += dx;
  // soft luma (VHS resolves ~250 TV lines)
  vec2 hpx = vec2(uTexel.x * max(1.0, 1.4 * uScale), 0.0);
  vec3 c0 = texture2D(uSrc, uv).rgb;
  vec3 soft = c0 * 0.5 + (texture2D(uSrc, uv - hpx).rgb + texture2D(uSrc, uv + hpx).rgb) * 0.25;
  float Y = rgb2yiq(soft).x;
  // chroma smears to the right (sampled from the left) and lags slightly
  float cstep = (1.5 + 5.0 * uBleed) * max(uScale, 0.5) * uTexel.x;
  vec2 iq = vec2(0.0);
  float ws = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float w = exp(-fi * 0.45);
    iq += rgb2yiq(texture2D(uSrc, uv - vec2((fi + 0.5) * cstep, 0.0)).rgb).yz * w;
    ws += w;
  }
  iq = mix(rgb2yiq(c0).yz, iq / ws, 0.35 + 0.65 * uBleed);
  // tape noise: fine luma hiss, chroma blotches, rare dropout streaks
  Y += (hash12(vec2(floor(uv.x * uRes.x * 0.5), line) + uFrame * 1.7) - 0.5) * 0.07 * uNoise;
  iq += (hash22(vec2(line * 0.5, floor(uv.x * 40.0)) + uFrame) - 0.5) * 0.035 * uNoise;
  float dropOn = step(1.0 - 0.003 * uNoise, hash12(vec2(line, uFrame + 11.0)));
  float dx0 = hash12(vec2(line, uFrame + 13.0));
  float len = 0.04 + 0.12 * hash12(vec2(line, uFrame + 17.0));
  float streak = dropOn * smoothstep(dx0 - 0.01, dx0, uv.x) * (1.0 - smoothstep(dx0 + len * 0.5, dx0 + len, uv.x));
  Y = mix(Y, 0.92, streak * 0.85);
  Y += band * (hash12(vec2(floor(uv.x * 300.0), line + uFrame)) - 0.5) * 0.3;
  Y = mix(Y, Y * 0.8 + 0.08 * hash12(vec2(floor(uv.x * 200.0), line + uFrame)), head);
  // tape tone: lifted blacks, softened highlights, faint magenta cast
  vec3 col = yiq2rgb(vec3(Y, iq * 0.95));
  col = col * 0.9 + vec3(0.04, 0.03, 0.045);
  gl_FragColor = outColor(src, col);
}`);

const GLITCH_FS = frag(`
uniform float uAmount;
uniform float uBlocks;
uniform float uSlot;
uniform float uBurst;
uniform float uRoll;
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 uv = vUv;
  float s = uSlot;
  vec2 grid = vec2(floor(mix(3.0, 12.0, hash12(vec2(s, 1.0)))), floor(mix(6.0, 32.0, hash12(vec2(s, 2.0)))));
  vec2 cell = floor(uv * grid);
  float on = step(1.0 - uBlocks * uBurst * 0.35, hash12(cell + s * 1.37));
  float shift = (hash12(cell + s * 2.11 + 5.0) - 0.5) * 0.22 * on * uBurst;
  float rows = mix(40.0, 160.0, hash12(vec2(s, 3.0)));
  float row = floor(uv.y * rows);
  float tear = step(1.0 - 0.12 * uBurst * uAmount, hash12(vec2(row, s + 4.0)));
  shift += tear * (hash12(vec2(row, s + 5.0)) - 0.5) * 0.12;
  uv.x = fract(uv.x + shift + uRoll);
  float split = (0.002 + 0.018 * uBurst) * uAmount + on * 0.01;
  vec3 col = vec3(texture2D(uSrc, vec2(uv.x + split, uv.y)).r, texture2D(uSrc, uv).g, texture2D(uSrc, vec2(uv.x - split, uv.y)).b);
  float k = hash12(cell + s * 3.3 + 9.0);
  if (on > 0.5) {
    if (k < 0.3) col = col.brg;
    else if (k < 0.45) col = 1.0 - col;
    else if (k < 0.65) col = floor(col * 3.0 + 0.5) / 3.0;
  }
  float nl = step(0.996 - 0.02 * uBurst * uAmount, hash12(vec2(floor(uv.y * uRes.y * 0.5), s + 8.0)));
  col = mix(col, vec3(hash12(floor(vUv * uRes * 0.5) + s)), nl * 0.7);
  gl_FragColor = outColor(src, col);
}`);

export const RETRO_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  scanlines: {
    noop: (pass, p) => p.num(pass, 'intensity') <= 0,
    render(e) {
      const prog = e.r.program('scanlines', SCANLINES_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uIntensity', e.p.num(e.pass, 'intensity'));
      prog.f1('uCount', e.p.num(e.pass, 'count'));
      e.r.draw();
      return true;
    },
  },
  crt: {
    render(e) {
      const prog = e.r.program('crt', CRT_FS);
      if (!prog) return false;
      const glow = blur(e.r, e.input, 7 * e.scale + 1, 4);
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      e.r.bind(prog, 'uGlow', glow ?? e.input, 1);
      prog.f1('uCurv', e.p.num(e.pass, 'curvature'));
      prog.f1('uScan', e.p.num(e.pass, 'scanlines'));
      prog.f1('uMask', e.p.num(e.pass, 'mask'));
      prog.f1('uGlowAmt', e.p.num(e.pass, 'glow'));
      e.r.draw();
      e.r.release(glow);
      return true;
    },
  },
  vhs: {
    render(e) {
      const prog = e.r.program('vhs', VHS_FS);
      if (!prog) return false;
      const t = e.time;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uWobble', e.p.num(e.pass, 'wobble'));
      prog.f1('uNoise', e.p.num(e.pass, 'noise'));
      prog.f1('uBleed', e.p.num(e.pass, 'bleed'));
      prog.f1('uTracking', e.p.num(e.pass, 'tracking'));
      prog.f1('uT', shaderTime(t));
      prog.f1('uFrame', slot(t, 30) % 4096);
      // The tracking band drifts down the frame, pausing off-screen between passes.
      const cycle = 9;
      const ph = (t % cycle) / cycle;
      prog.f1('uBandY', -0.15 + ph * 1.6);
      e.r.draw();
      return true;
    },
  },
  glitch: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('glitch', GLITCH_FS);
      if (!prog) return false;
      const amount = e.p.num(e.pass, 'amount');
      const s = slot(e.time, 12);
      // Episodes (decided 3x a second) erupt in 12 Hz bursts with an occasional roll jolt;
      // between episodes the frame only shimmers. amount 0.5 → ~1 s in 4 glitching, 1 → constant.
      const episode = hash1(slot(e.time, 3) * 13 + 5) < 0.04 + 0.96 * Math.pow(amount, 2.3);
      const strong = episode && hash1(s * 7 + 1) < 0.6 + 0.4 * amount;
      const burst = strong ? 0.45 + 0.55 * hash1(s * 7 + 2) : 0.05;
      const roll = strong && hash1(s * 7 + 3) < 0.12 * amount ? (hash1(s * 7 + 4) - 0.5) * 0.15 : 0;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uAmount', amount);
      prog.f1('uBlocks', e.p.num(e.pass, 'blocks'));
      prog.f1('uSlot', s % 997);
      prog.f1('uBurst', burst * Math.min(1, amount * 1.6));
      prog.f1('uRoll', roll);
      e.r.draw();
      return true;
    },
  },
};
