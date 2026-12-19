/** Film & frame passes: grain, vignette, letterbox, flash. */
import type { FxName } from '../../../api';
import { frag } from '../glsl';
import type { GLPassImpl } from '../renderer';
import { seedOffset, slot } from './util';

const GRAIN_FS = frag(`
uniform float uAmount;
uniform float uSize;
uniform vec2 uSeed;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec2 p = vUv * uRes / max(uSize * uScale, 0.75) + uSeed;
  float n = vnoise(p) * 0.62 + vnoise(p * 2.37 + 13.7) * 0.38 - 0.5;
  float l = luma(c);
  // Film grain lives in the midtones; deep blacks and clipped whites stay clean.
  float w = 0.3 + 0.7 * (1.0 - pow(abs(l * 2.0 - 1.0), 2.0));
  gl_FragColor = outColor(c, c + n * uAmount * 2.4 * w);
}`);

const VIGNETTE_FS = frag(`
uniform float uAmount;
uniform float uSoftness;
uniform vec3 uColor;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float stretch = mix(1.0, uRes.x / uRes.y, 0.35);
  vec2 d = (vUv - 0.5) * 2.0;
  d.x *= stretch;
  float dist = length(d) / length(vec2(stretch, 1.0));
  float v = smoothstep(mix(0.85, 0.12, uSoftness), 1.18, dist);
  gl_FragColor = outColor(c, mix(c, uColor, v * uAmount));
}`);

const LETTERBOX_FS = frag(`
uniform float uRatio;
uniform float uAmount;
uniform vec3 uColor;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float aspect = uRes.x / uRes.y;
  float m;
  if (uRatio >= aspect) {
    float bar = 0.5 * (1.0 - aspect / uRatio) * uAmount;
    float y = min(vUv.y, 1.0 - vUv.y) * uRes.y;
    m = 1.0 - smoothstep(bar * uRes.y - 0.5, bar * uRes.y + 0.5, y);
  } else {
    float bar = 0.5 * (1.0 - uRatio / aspect) * uAmount;
    float x = min(vUv.x, 1.0 - vUv.x) * uRes.x;
    m = 1.0 - smoothstep(bar * uRes.x - 0.5, bar * uRes.x + 0.5, x);
  }
  gl_FragColor = outColor(c, mix(c, uColor, m));
}`);

const FLASH_FS = frag(`
uniform float uI;
uniform vec3 uColor;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  gl_FragColor = outColor(c, 1.0 - (1.0 - c) * (1.0 - uColor * uI));
}`);

const seed = new Float32Array(2);

function flashIntensity(amount: number, rate: number, decay: number, t: number): number {
  if (rate <= 0) return amount;
  const phase = t * rate - Math.floor(t * rate + 1e-6);
  return amount * Math.exp(-decay * Math.max(0, phase));
}

export const FILM_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  grain: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('grain', GRAIN_FS);
      if (!prog) return false;
      const fps = e.p.num(e.pass, 'fps');
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uAmount', e.p.num(e.pass, 'amount'));
      prog.f1('uSize', e.p.num(e.pass, 'size'));
      seedOffset(fps > 0 ? slot(e.time, fps) : 0, seed);
      prog.f2('uSeed', seed[0], seed[1]);
      e.r.draw();
      return true;
    },
  },
  vignette: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('vignette', VIGNETTE_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uAmount', e.p.num(e.pass, 'amount'));
      prog.f1('uSoftness', e.p.num(e.pass, 'softness'));
      prog.f3('uColor', e.p.color(e.pass, 'color'));
      e.r.draw();
      return true;
    },
  },
  letterbox: {
    noop: (pass, p) => p.num(pass, 'amount') <= 0,
    render(e) {
      const prog = e.r.program('letterbox', LETTERBOX_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uRatio', e.p.num(e.pass, 'ratio'));
      prog.f1('uAmount', e.p.num(e.pass, 'amount'));
      prog.f3('uColor', e.p.color(e.pass, 'color'));
      e.r.draw();
      return true;
    },
  },
  flash: {
    noop: (pass, p, t) => flashIntensity(p.num(pass, 'amount'), p.num(pass, 'rate'), p.num(pass, 'decay'), t) < 0.002,
    render(e) {
      const prog = e.r.program('flash', FLASH_FS);
      if (!prog) return false;
      e.r.begin(prog, e.output);
      e.r.bind(prog, 'uSrc', e.input, 0);
      prog.f1('uI', flashIntensity(e.p.num(e.pass, 'amount'), e.p.num(e.pass, 'rate'), e.p.num(e.pass, 'decay'), e.time));
      prog.f3('uColor', e.p.color(e.pass, 'color'));
      e.r.draw();
      return true;
    },
  },
};

export { flashIntensity };
