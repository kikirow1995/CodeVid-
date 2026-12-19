/** Painterly passes: kuwahara, watercolor. */
import type { FxName } from '../../../api';
import { blur } from '../blur';
import { frag } from '../glsl';
import type { GLPassImpl } from '../renderer';

// 4-quadrant Kuwahara on a 7×7 grid (49 fetches) with smooth inverse-variance weighting
// instead of a hard minimum, which removes the blocky artifacts of the classic filter.
const KUWAHARA_FS = frag(`
uniform float uR;
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  vec2 st = uTexel * max(uR, 1.0) / 3.0;
  vec3 m0 = vec3(0.0); vec3 m1 = vec3(0.0); vec3 m2 = vec3(0.0); vec3 m3 = vec3(0.0);
  vec3 s0 = vec3(0.0); vec3 s1 = vec3(0.0); vec3 s2 = vec3(0.0); vec3 s3 = vec3(0.0);
  for (int j = -3; j <= 3; j++) {
    for (int i = -3; i <= 3; i++) {
      vec3 c = texture2D(uSrc, vUv + vec2(float(i), float(j)) * st).rgb;
      vec3 c2 = c * c;
      if (j <= 0) {
        if (i <= 0) { m0 += c; s0 += c2; }
        if (i >= 0) { m1 += c; s1 += c2; }
      }
      if (j >= 0) {
        if (i <= 0) { m2 += c; s2 += c2; }
        if (i >= 0) { m3 += c; s3 += c2; }
      }
    }
  }
  m0 /= 16.0; m1 /= 16.0; m2 /= 16.0; m3 /= 16.0;
  vec3 v0 = abs(s0 / 16.0 - m0 * m0);
  vec3 v1 = abs(s1 / 16.0 - m1 * m1);
  vec3 v2 = abs(s2 / 16.0 - m2 * m2);
  vec3 v3 = abs(s3 / 16.0 - m3 * m3);
  float w0 = 1.0 / (1e-4 + pow(v0.r + v0.g + v0.b, 2.0) * 1e4);
  float w1 = 1.0 / (1e-4 + pow(v1.r + v1.g + v1.b, 2.0) * 1e4);
  float w2 = 1.0 / (1e-4 + pow(v2.r + v2.g + v2.b, 2.0) * 1e4);
  float w3 = 1.0 / (1e-4 + pow(v3.r + v3.g + v3.b, 2.0) * 1e4);
  vec3 col = (m0 * w0 + m1 * w1 + m2 * w2 + m3 * w3) / (w0 + w1 + w2 + w3);
  gl_FragColor = outColor(src, col);
}`);

const WATERCOLOR_FS = frag(`
uniform sampler2D uWash;
uniform float uBleed;
uniform float uPaper;
uniform float uEdges;
void main() {
  vec3 src = texture2D(uSrc, vUv).rgb;
  // paper-space coordinates: texture is fixed to the page and resolution independent
  vec2 dp = vUv * uRes / max(uScale, 0.1);
  vec2 n = vec2(fbm(dp * 0.011), fbm(dp * 0.011 + vec2(31.7, 11.3))) - 0.5;
  vec2 disp = n * (5.0 + 16.0 * uBleed) * uScale / uRes;
  vec3 sharp = texture2D(uSrc, vUv + disp * 0.6).rgb;
  vec3 wash = texture2D(uWash, vUv + disp).rgb;
  vec3 col = mix(sharp, wash, 0.3 + 0.45 * uBleed);
  // pigment pools where the wash meets a shape boundary
  float edge = clamp(length(sharp - wash) * 2.2, 0.0, 1.0);
  col = mix(col, col * col * 0.92, edge * uEdges * 0.9);
  // granulation settles in the paper tooth, strongest in dense pigment
  float density = 1.0 - luma(col);
  col *= 1.0 - (fbm(dp * 0.21) - 0.5) * 0.45 * density * uPaper;
  // uneven wash: large soft blooms
  col *= 1.0 - (fbm(dp * 0.0035 + 3.1) - 0.5) * 0.16 * (0.3 + uBleed);
  // transparent pigment over warm paper
  vec3 paper = vec3(0.985, 0.968, 0.935);
  col = mix(col, vec3(1.0), 0.06 + 0.05 * uPaper) * paper;
  float tooth = vnoise(dp * 0.85) * 0.55 + vnoise(dp * 2.3 + 7.0) * 0.45 - 0.5;
  float fiber = vnoise(vec2(dp.x * 0.06, dp.y * 0.8)) - 0.5;
  col *= 1.0 + (tooth * 0.09 + fiber * 0.035) * uPaper;
  gl_FragColor = outColor(src, col);
}`);

export const PAINT_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  kuwahara: {
    render(e) {
      const prog = e.r.program('kuwahara', KUWAHARA_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uR', e.p.num(e.pass, 'radius') * e.scale);
      e.r.draw();
      return true;
    },
  },
  watercolor: {
    render(e) {
      const prog = e.r.program('watercolor', WATERCOLOR_FS);
      if (!prog) return false;
      const bleed = e.p.num(e.pass, 'bleed');
      const wash = blur(e.r, e.input, (3 + 7 * bleed) * e.scale + 0.5);
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      e.r.bind(prog, 'uWash', wash ?? e.input, 1);
      prog.f1('uBleed', bleed);
      prog.f1('uPaper', e.p.num(e.pass, 'paper'));
      prog.f1('uEdges', e.p.num(e.pass, 'edges'));
      e.r.draw();
      e.r.release(wash);
      return true;
    },
  },
};
