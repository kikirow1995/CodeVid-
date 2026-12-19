/** Lens & signal passes: chromatic, rgbShift, lens. */
import type { FxName } from '../../../api';
import { frag } from '../glsl';
import type { GLPassImpl } from '../renderer';
import { DEG } from './util';

// Spectral 7-tap aberration: a smooth prism fringe instead of three hard copies.
const CHROMATIC_FS = frag(`
uniform float uAmount;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec2 dir = vUv - 0.5;
  vec2 d = dir * vec2(uRes.x / uRes.y, 1.0);
  vec2 off = dir * dot(d, d) * uAmount * 0.05;
  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    float t = float(i) / 6.0;
    vec3 w = max(vec3(0.0), 1.0 - abs(t - vec3(0.0, 0.5, 1.0)) / 0.5);
    acc += texture2D(uSrc, vUv + off * (1.0 - 2.0 * t)).rgb * w;
    wsum += w;
  }
  gl_FragColor = outColor(c, acc / wsum);
}`);

const RGBSHIFT_FS = frag(`
uniform vec2 uOffset;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec3 col = vec3(texture2D(uSrc, vUv + uOffset).r, c.g, texture2D(uSrc, vUv - uOffset).b);
  gl_FragColor = outColor(c, col);
}`);

const LENS_FS = frag(`
uniform float uK;
uniform float uDisp;
vec2 distort(vec2 uv, float k, float s, float aspect) {
  vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
  d *= (1.0 + k * dot(d, d)) * s;
  return d / vec2(aspect, 1.0) + 0.5;
}
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float aspect = uRes.x / uRes.y;
  float dk = uDisp * 0.08;
  float kMax = max(uK + dk, 0.0);
  // Scale so the corners stay filled for barrel distortion.
  float s = 1.0 / (1.0 + kMax * 0.25 * (aspect * aspect + 1.0));
  vec3 col;
  col.r = texture2D(uSrc, distort(vUv, uK + dk, s, aspect)).r;
  col.g = texture2D(uSrc, distort(vUv, uK, s, aspect)).g;
  col.b = texture2D(uSrc, distort(vUv, uK - dk, s, aspect)).b;
  gl_FragColor = outColor(c, col);
}`);

export const LENS_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  chromatic: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('chromatic', CHROMATIC_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uAmount', e.p.num(e.pass, 'amount'));
      e.r.draw();
      return true;
    },
  },
  rgbShift: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('rgbShift', RGBSHIFT_FS);
      if (!prog) return false;
      const px = e.p.num(e.pass, 'amount') * e.scale;
      const a = e.p.num(e.pass, 'angle') * DEG;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f2('uOffset', (Math.cos(a) * px) / e.w, (Math.sin(a) * px) / e.h);
      e.r.draw();
      return true;
    },
  },
  lens: {
    noop: (pass, p) => p.num(pass, 'distortion') === 0 && p.num(pass, 'dispersion') <= 0,
    render(e) {
      const prog = e.r.program('lens', LENS_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uK', e.p.num(e.pass, 'distortion'));
      prog.f1('uDisp', e.p.num(e.pass, 'dispersion'));
      e.r.draw();
      return true;
    },
  },
};
