/** Stylize passes: pixelate, cel, outline, halftone, dither, sharpen. */
import type { FxName } from '../../../api';
import { frag } from '../glsl';
import type { GLPassImpl } from '../renderer';
import { DEG } from './util';

// Blocks are averaged from 4 taps (stable under motion) on a grid centered on the frame.
const PIXELATE_FS = frag(`
uniform float uSize;
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 cell = vec2(uSize) / uRes;
  vec2 base = floor(vUv / cell) * cell;
  vec3 c = texture2D(uSrc, base + cell * vec2(0.25, 0.25)).rgb + texture2D(uSrc, base + cell * vec2(0.75, 0.25)).rgb
         + texture2D(uSrc, base + cell * vec2(0.25, 0.75)).rgb + texture2D(uSrc, base + cell * vec2(0.75, 0.75)).rgb;
  gl_FragColor = outColor(src, c * 0.25);
}`);

const SOBEL = `
float sobelLuma(vec2 uv, vec2 o) {
  float tl = luma(texture2D(uSrc, uv + vec2(-o.x, -o.y)).rgb);
  float tm = luma(texture2D(uSrc, uv + vec2(0.0, -o.y)).rgb);
  float tr = luma(texture2D(uSrc, uv + vec2(o.x, -o.y)).rgb);
  float ml = luma(texture2D(uSrc, uv + vec2(-o.x, 0.0)).rgb);
  float mr = luma(texture2D(uSrc, uv + vec2(o.x, 0.0)).rgb);
  float bl = luma(texture2D(uSrc, uv + vec2(-o.x, o.y)).rgb);
  float bm = luma(texture2D(uSrc, uv + vec2(0.0, o.y)).rgb);
  float br = luma(texture2D(uSrc, uv + vec2(o.x, o.y)).rgb);
  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tm - tr + bl + 2.0 * bm + br;
  return sqrt(gx * gx + gy * gy);
}
float sobelColor(vec2 uv, vec2 o) {
  vec3 tl = texture2D(uSrc, uv + vec2(-o.x, -o.y)).rgb;
  vec3 tm = texture2D(uSrc, uv + vec2(0.0, -o.y)).rgb;
  vec3 tr = texture2D(uSrc, uv + vec2(o.x, -o.y)).rgb;
  vec3 ml = texture2D(uSrc, uv + vec2(-o.x, 0.0)).rgb;
  vec3 mr = texture2D(uSrc, uv + vec2(o.x, 0.0)).rgb;
  vec3 bl = texture2D(uSrc, uv + vec2(-o.x, o.y)).rgb;
  vec3 bm = texture2D(uSrc, uv + vec2(0.0, o.y)).rgb;
  vec3 br = texture2D(uSrc, uv + vec2(o.x, o.y)).rgb;
  vec3 gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  vec3 gy = -tl - 2.0 * tm - tr + bl + 2.0 * bm + br;
  return sqrt(dot(gx, gx) + dot(gy, gy)) * 0.577;
}`;

const CEL_FS = frag(`
uniform float uLevels;
uniform float uEdge;
${SOBEL}
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float l = luma(c);
  float x = l * uLevels;
  float q = (floor(x) + smoothstep(0.4, 0.6, fract(x))) / uLevels;
  q = mix(0.14, 1.0, q);
  vec3 col = c * (q + 0.04) / (l + 0.04);
  // keep hue but avoid neon blowouts when shading lifts dark colors
  col = mix(vec3(luma(col)), col, 0.92);
  float g = sobelLuma(vUv, uTexel * max(1.0, 1.25 * uScale));
  float e = smoothstep(0.22, 0.55, g) * uEdge;
  col = mix(col, vec3(0.055, 0.045, 0.07), e);
  gl_FragColor = outColor(c, col);
}`);

const OUTLINE_FS = frag(`
uniform float uThickness;
uniform float uThreshold;
uniform vec3 uColor;
${SOBEL}
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float g = sobelColor(vUv, uTexel * max(uThickness * uScale * 0.6, 0.75));
  float e = smoothstep(uThreshold, uThreshold * 1.6 + 0.06, g);
  gl_FragColor = outColor(c, mix(c, uColor, e));
}`);

const HALFTONE_FS = frag(`
uniform float uSize;
uniform float uAngle;
uniform float uCmyk;
vec2 rot(vec2 p, float a) {
  float cs = cos(a);
  float sn = sin(a);
  return vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
}
vec4 cmykOf(vec3 c) {
  float k = 1.0 - max(c.r, max(c.g, c.b));
  vec3 cmy = (1.0 - c - k) / max(1.0 - k, 1e-3);
  return vec4(cmy, k);
}
// Coverage of the dot screen rotated by a, for the CMYK channel picked by sel (or darkness when mono).
float screen(vec2 px, float a, vec4 sel, float mono) {
  vec2 rp = rot(px, a);
  vec2 center = (floor(rp / uSize) + 0.5) * uSize;
  vec2 cpx = rot(center, -a) + uRes * 0.5;
  vec3 rgb = texture2D(uSrc, clamp(cpx / uRes, 0.0, 1.0)).rgb;
  float v = mono > 0.5 ? 1.0 - luma(rgb) : dot(cmykOf(rgb), sel);
  // Area-true dots (pi r^2 = v * cell^2) that close up to a solid cell as v reaches 1.
  v = clamp(v, 0.0, 1.0);
  float r = uSize * mix(sqrt(v / PI), 0.7071, smoothstep(0.72, 1.0, v));
  float d = length(rp - center);
  return 1.0 - smoothstep(r - 0.65, r + 0.65, d);
}
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 px = vUv * uRes - uRes * 0.5;
  vec3 paper = vec3(0.975, 0.962, 0.93);
  vec3 col = paper;
  if (uCmyk > 0.5) {
    float C = screen(px, uAngle - 0.5236, vec4(1.0, 0.0, 0.0, 0.0), 0.0);
    float M = screen(px, uAngle + 0.5236, vec4(0.0, 1.0, 0.0, 0.0), 0.0);
    float Y = screen(px, uAngle - 0.7854, vec4(0.0, 0.0, 1.0, 0.0), 0.0);
    float K = screen(px, uAngle, vec4(0.0, 0.0, 0.0, 1.0), 0.0);
    col *= mix(vec3(1.0), vec3(0.0, 0.64, 0.92), C);
    col *= mix(vec3(1.0), vec3(0.92, 0.08, 0.52), M);
    col *= mix(vec3(1.0), vec3(1.0, 0.92, 0.05), Y);
    col *= mix(vec3(1.0), vec3(0.11, 0.1, 0.12), K);
  } else {
    float K = screen(px, uAngle, vec4(0.0), 1.0);
    col *= mix(vec3(1.0), vec3(0.09, 0.085, 0.1), K);
  }
  gl_FragColor = outColor(src, col);
}`);

const DITHER_FS = frag(`
uniform float uLevels;
uniform float uCell;
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 cell = floor(vUv * uRes / uCell);
  vec3 c = uCell > 1.5 ? texture2D(uSrc, (cell + 0.5) * uCell / uRes).rgb : src;
  float n = uLevels - 1.0;
  vec3 q = floor(c * n + bayer8(cell) + 0.5 / 64.0) / n;
  gl_FragColor = outColor(src, q);
}`);

const SHARPEN_FS = frag(`
uniform float uAmount;
uniform float uR;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec2 o = uTexel * max(uR, 0.75);
  vec3 b = (texture2D(uSrc, vUv + vec2(o.x, 0.0)).rgb + texture2D(uSrc, vUv - vec2(o.x, 0.0)).rgb
          + texture2D(uSrc, vUv + vec2(0.0, o.y)).rgb + texture2D(uSrc, vUv - vec2(0.0, o.y)).rgb) * 0.25;
  vec3 d = clamp((c - b) * uAmount * 1.6, -0.22, 0.22);
  gl_FragColor = outColor(c, c + d);
}`);

export const STYLIZE_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  pixelate: {
    render(e) {
      // Whole-pixel cells on a top-left grid: crisp blocks that line up with dither cells.
      const size = Math.round(e.p.num(e.pass, 'size') * e.scale);
      if (size < 2) {
        e.r.blit(e.input, e.output);
        return true;
      }
      const prog = e.r.program('pixelate', PIXELATE_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uSize', size);
      e.r.draw();
      return true;
    },
  },
  cel: {
    render(e) {
      const prog = e.r.program('cel', CEL_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uLevels', Math.round(e.p.num(e.pass, 'levels')));
      prog.f1('uEdge', e.p.num(e.pass, 'edge'));
      e.r.draw();
      return true;
    },
  },
  outline: {
    render(e) {
      const prog = e.r.program('outline', OUTLINE_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uThickness', e.p.num(e.pass, 'thickness'));
      prog.f1('uThreshold', e.p.num(e.pass, 'threshold'));
      prog.f3('uColor', e.p.color(e.pass, 'color'));
      e.r.draw();
      return true;
    },
  },
  halftone: {
    render(e) {
      const prog = e.r.program('halftone', HALFTONE_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uSize', Math.max(3.5, e.p.num(e.pass, 'size') * e.scale));
      prog.f1('uAngle', e.p.num(e.pass, 'angle') * DEG);
      prog.f1('uCmyk', e.p.num(e.pass, 'cmyk'));
      e.r.draw();
      return true;
    },
  },
  dither: {
    render(e) {
      const prog = e.r.program('dither', DITHER_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uLevels', Math.round(e.p.num(e.pass, 'levels')));
      prog.f1('uCell', Math.max(1, Math.round(e.p.num(e.pass, 'scale') * e.scale)));
      e.r.draw();
      return true;
    },
  },
  sharpen: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('sharpen', SHARPEN_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uAmount', e.p.num(e.pass, 'amount'));
      prog.f1('uR', e.p.num(e.pass, 'radius') * e.scale);
      e.r.draw();
      return true;
    },
  },
};
