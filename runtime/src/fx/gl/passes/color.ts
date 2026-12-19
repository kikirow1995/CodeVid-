/** Color passes: grade, hue, mono, sepia, noir, duotone, invert, posterize. */
import type { FxName } from '../../../api';
import type { RGB } from '../../color';
import { frag } from '../glsl';
import type { GLPassImpl, PassEnv } from '../renderer';
import { DEG, seedOffset, slot } from './util';

const GRADE_FS = frag(`
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uLift;
uniform float uGamma;
uniform float uGain;
uniform float uToning;
uniform vec3 uWB;
uniform vec3 uShadows;
uniform vec3 uHighlights;
uniform float uWhite;
// Identity up to 0.8, then rolls [0.8, uWhite] smoothly into [0.8, 1] (slope 1 at the knee),
// so exposure / white-balance pushes compress highlights instead of clipping. uWhite = 1 → no-op.
vec3 shoulder(vec3 x) {
  float p = (uWhite - 0.8) / 0.2;
  vec3 t = clamp((x - 0.8) / (uWhite - 0.8), 0.0, 1.0);
  vec3 y = 0.8 + 0.2 * (1.0 - pow(1.0 - t, vec3(p)));
  return mix(x, y, step(0.8, x));
}
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec3 lin = pow(c, vec3(2.2)) * exp2(uExposure) * uWB;
  vec3 g = shoulder(pow(max(lin, 0.0), vec3(1.0 / 2.2)));
  g = uGain * (g + uLift * (1.0 - g));
  g = pow(max(g, 0.0), vec3(1.0 / uGamma));
  g = scurve(g, uContrast);
  float l = luma(g);
  g = mix(vec3(l), g, uSaturation);
  g += uToning * (uShadows * pow(1.0 - l, 2.0) + uHighlights * l * l);
  gl_FragColor = outColor(c, g);
}`);

const MATRIX_FS = frag(`
uniform mat3 uM;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  gl_FragColor = outColor(c, uM * c);
}`);

const MONO_FS = frag(`
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  gl_FragColor = outColor(c, vec3(luma(c)));
}`);

const SEPIA_FS = frag(`
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float l = luma(c);
  vec3 s = mix(vec3(0.11, 0.065, 0.03), vec3(0.66, 0.48, 0.30), smoothstep(0.0, 0.55, l));
  s = mix(s, vec3(1.0, 0.95, 0.84), smoothstep(0.45, 1.0, l));
  gl_FragColor = outColor(c, s);
}`);

const NOIR_FS = frag(`
uniform float uContrast;
uniform float uGrain;
uniform vec2 uSeed;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  // Red-leaning panchromatic response: skin glows, skies and shadows go deep.
  float l = dot(c, vec3(0.42, 0.46, 0.12));
  l = scurve(vec3(l), uContrast).x;
  l = clamp((l - 0.035) / 0.95, 0.0, 1.0);
  vec2 p = vUv * uRes / max(1.5 * uScale, 0.75) + uSeed;
  float n = vnoise(p) * 0.62 + vnoise(p * 2.37 + 13.7) * 0.38 - 0.5;
  l += n * uGrain * 0.5 * (0.35 + 0.65 * (1.0 - abs(l * 2.0 - 1.0)));
  gl_FragColor = outColor(c, vec3(l));
}`);

const DUOTONE_FS = frag(`
uniform vec3 uDark;
uniform vec3 uLight;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float t = scurve(vec3(luma(c)), 1.12).x;
  gl_FragColor = outColor(c, mix(uDark, uLight, t));
}`);

const INVERT_FS = frag(`
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  gl_FragColor = outColor(c, 1.0 - c);
}`);

// Quantizes OKLCh (lightness, chroma, hue sectors): even perceptual bands that keep each
// color's hue family, where per-channel RGB steps drift gradients through off hues.
const POSTERIZE_FS = frag(`
uniform float uLevels;
vec3 toLab(vec3 c) {
  vec3 l = pow(max(c, 0.0), vec3(2.2));
  vec3 m = vec3(
    dot(l, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
    dot(l, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
    dot(l, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
  m = pow(max(m, 0.0), vec3(1.0 / 3.0));
  return vec3(
    dot(m, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
    dot(m, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
    dot(m, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 fromLab(vec3 c) {
  vec3 m = vec3(
    c.x + 0.3963377774 * c.y + 0.2158037573 * c.z,
    c.x - 0.1055613458 * c.y - 0.0638541728 * c.z,
    c.x - 0.0894841775 * c.y - 1.2914855480 * c.z);
  m = m * m * m;
  vec3 l = vec3(
    dot(m, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(m, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(m, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
  return pow(clamp(l, 0.0, 1.0), vec3(1.0 / 2.2));
}
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec3 lab = toLab(c);
  float n = uLevels - 1.0;
  float cs = 0.3 / n;
  float hs = 6.2831853 / (uLevels * 3.0);
  float ch = length(lab.yz);
  float h = ch > 1e-4 ? atan(lab.z, lab.y) : 0.0;
  h = floor(h / hs + 0.5) * hs;
  ch = floor(ch / cs + 0.5) * cs;
  lab.x = floor(lab.x * n + 0.5) / n;
  lab.yz = ch * vec2(cos(h), sin(h));
  gl_FragColor = outColor(c, fromLab(lab));
}`);

const wb = new Float32Array(3);
const sh = new Float32Array(3);
const hi = new Float32Array(3);
const hueM = new Float32Array(9);
const seed = new Float32Array(2);

function chroma(c: RGB, out: Float32Array): Float32Array {
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  out[0] = c[0] - l;
  out[1] = c[1] - l;
  out[2] = c[2] - l;
  return out;
}

const YIQ = [0.299, 0.587, 0.114, 0.596, -0.274, -0.322, 0.211, -0.523, 0.312];
const YIQ_INV = [1, 0.956, 0.621, 1, -0.272, -0.647, 1, -1.106, 1.703];
const ROT = new Float64Array(9);
const ROT_YIQ = new Float64Array(9);

/** Luma-preserving hue rotation (YIQ) as a column-major mat3: M = YIQ⁻¹ · R(a) · YIQ. */
export function hueMatrix(deg: number, out: Float32Array): Float32Array {
  const a = deg * DEG;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  ROT[0] = 1;
  ROT[4] = cs;
  ROT[5] = -sn;
  ROT[7] = sn;
  ROT[8] = cs;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) ROT_YIQ[i * 3 + j] = ROT[i * 3] * YIQ[j] + ROT[i * 3 + 1] * YIQ[3 + j] + ROT[i * 3 + 2] * YIQ[6 + j];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      out[j * 3 + i] = YIQ_INV[i * 3] * ROT_YIQ[j] + YIQ_INV[i * 3 + 1] * ROT_YIQ[3 + j] + YIQ_INV[i * 3 + 2] * ROT_YIQ[6 + j];
  return out;
}

function simple(key: string, src: string, setup?: (e: PassEnv, prog: NonNullable<ReturnType<PassEnv['r']['program']>>) => void, amountScalesMix = false): GLPassImpl {
  return {
    render(e) {
      const prog = e.r.program(key, src);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      if (amountScalesMix) prog.f1('uMix', e.mix * e.p.num(e.pass, 'amount'));
      setup?.(e, prog);
      e.r.draw();
      return true;
    },
  };
}

export const COLOR_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  grade: simple('grade', GRADE_FS, (e, prog) => {
    const p = e.p;
    const t = p.num(e.pass, 'temperature');
    const tint = p.num(e.pass, 'tint');
    wb[0] = 1 + 0.16 * t;
    wb[1] = 1 - 0.12 * tint;
    wb[2] = 1 - 0.16 * t;
    const norm = 0.2126 * wb[0] + 0.7152 * wb[1] + 0.0722 * wb[2];
    wb[0] /= norm;
    wb[1] /= norm;
    wb[2] /= norm;
    const exposure = p.num(e.pass, 'exposure');
    // Brightest value the input white can reach after exposure + white balance (gamma space).
    const white = Math.max(1, (2 ** exposure * Math.max(wb[0], wb[1], wb[2])) ** (1 / 2.2));
    prog.f1('uWhite', white);
    prog.f1('uExposure', exposure);
    prog.f1('uContrast', p.num(e.pass, 'contrast'));
    prog.f1('uSaturation', p.num(e.pass, 'saturation'));
    prog.f1('uLift', p.num(e.pass, 'lift'));
    prog.f1('uGamma', p.num(e.pass, 'gamma'));
    prog.f1('uGain', p.num(e.pass, 'gain'));
    prog.f1('uToning', p.num(e.pass, 'toning'));
    prog.f3('uWB', wb);
    prog.f3('uShadows', chroma(p.color(e.pass, 'shadows'), sh));
    prog.f3('uHighlights', chroma(p.color(e.pass, 'highlights'), hi));
  }),
  hue: {
    noop: (pass, p, t) => {
      const deg = p.num(pass, 'shift') + p.num(pass, 'speed') * t;
      return Math.abs(((deg % 360) + 360) % 360) < 0.01;
    },
    render: simple('hue', MATRIX_FS, (e, prog) => {
      prog.mat3('uM', hueMatrix(e.p.num(e.pass, 'shift') + e.p.num(e.pass, 'speed') * e.time, hueM));
    }).render,
  },
  mono: simple('mono', MONO_FS, undefined, true),
  sepia: simple('sepia', SEPIA_FS, undefined, true),
  invert: simple('invert', INVERT_FS, undefined, true),
  noir: simple('noir', NOIR_FS, (e, prog) => {
    prog.f1('uContrast', e.p.num(e.pass, 'contrast'));
    prog.f1('uGrain', e.p.num(e.pass, 'grain'));
    seedOffset(slot(e.time, 24), seed);
    prog.f2('uSeed', seed[0], seed[1]);
  }),
  duotone: simple('duotone', DUOTONE_FS, (e, prog) => {
    prog.f3('uDark', e.p.color(e.pass, 'dark'));
    prog.f3('uLight', e.p.color(e.pass, 'light'));
  }),
  posterize: simple('posterize', POSTERIZE_FS, (e, prog) => {
    prog.f1('uLevels', Math.round(e.p.num(e.pass, 'levels')));
  }),
};
