/** Blur-based passes: blur, tiltShift, bloom (multi-level down/up-sample). */
import type { FxName } from '../../../api';
import { blur } from '../blur';
import { frag } from '../glsl';
import type { Program } from '../program';
import type { GLPassImpl, PassEnv } from '../renderer';
import type { Target, Tex } from '../targets';

const BLUR_FS = frag(`
uniform sampler2D uBlur;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  gl_FragColor = outColor(c, texture2D(uBlur, vUv).rgb);
}`);

const TILT_FS = frag(`
uniform sampler2D uB1;
uniform sampler2D uB2;
uniform float uFocus;
uniform float uBand;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  float d = max(abs(vUv.y - uFocus) - uBand, 0.0);
  float t = smoothstep(0.0, 1.0, clamp(d / 0.32, 0.0, 1.0));
  vec3 b1 = texture2D(uB1, vUv).rgb;
  vec3 b2 = texture2D(uB2, vUv).rgb;
  vec3 col = t < 0.5 ? mix(c, b1, t * 2.0) : mix(b1, b2, t * 2.0 - 1.0);
  gl_FragColor = outColor(c, col);
}`);

// Prefilter: 4-tap box downsample + soft-knee threshold (no hard cutoff ring).
const BLOOM_PRE_FS = frag(`
uniform float uThreshold;
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = (texture2D(uSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, -o.y)).rgb
          + texture2D(uSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, o.y)).rgb) * 0.25;
  float br = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.5 + 1e-4;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  gl_FragColor = vec4(c * contrib, 1.0);
}`);

// Dual-filter downsample (5 taps).
const BLOOM_DOWN_FS = frag(`
void main() {
  vec2 o = uTexel;
  vec3 c = texture2D(uSrc, vUv).rgb * 4.0;
  c += texture2D(uSrc, vUv - o).rgb + texture2D(uSrc, vUv + o).rgb;
  c += texture2D(uSrc, vUv + vec2(o.x, -o.y)).rgb + texture2D(uSrc, vUv + vec2(-o.x, o.y)).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`);

// Tent upsample of the lower level blended with this level (scatter = how far light spreads).
const BLOOM_UP_FS = frag(`
uniform sampler2D uBase;
uniform float uScatter;
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = texture2D(uSrc, vUv + vec2(-2.0 * o.x, 0.0)).rgb + texture2D(uSrc, vUv + vec2(2.0 * o.x, 0.0)).rgb
         + texture2D(uSrc, vUv + vec2(0.0, -2.0 * o.y)).rgb + texture2D(uSrc, vUv + vec2(0.0, 2.0 * o.y)).rgb;
  c += (texture2D(uSrc, vUv + vec2(-o.x, -o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, -o.y)).rgb
      + texture2D(uSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(uSrc, vUv + vec2(o.x, o.y)).rgb) * 2.0;
  c /= 12.0;
  gl_FragColor = vec4(mix(texture2D(uBase, vUv).rgb, c, uScatter), 1.0);
}`);

const BLOOM_FS = frag(`
uniform sampler2D uBloom;
uniform float uStrength;
void main() {
  vec3 c = texture2D(uSrc, vUv).rgb;
  vec3 col = c + texture2D(uBloom, vUv).rgb * uStrength;
  vec3 over = max(col - 0.82, 0.0);
  col = min(col, 0.82) + 0.18 * (1.0 - exp(-over / 0.18));
  gl_FragColor = outColor(c, col);
}`);

const MAX_LEVELS = 7;
const levels: (Target | null)[] = new Array(MAX_LEVELS).fill(null);

/** Bind the final composite program (uSrc = pass input); caller sets extras, then draws. */
function beginComposite(e: PassEnv, key: string, src: string): Program | null {
  const prog = e.r.program(key, src);
  if (!prog) return null;
  e.r.begin(prog, e.output);
  e.r.bind(prog, 'uSrc', e.input, 0);
  return prog;
}

export const BLURRY_PASSES: Partial<Record<FxName, GLPassImpl>> = {
  blur: {
    noop: (pass, p) => p.num(pass, 'radius') <= 0,
    render(e) {
      const b = blur(e.r, e.input, e.p.num(e.pass, 'radius') * e.scale);
      if (!b) {
        e.r.blit(e.input, e.output);
        return true;
      }
      const prog = beginComposite(e, 'blur', BLUR_FS);
      if (prog) {
        e.r.bind(prog, 'uBlur', b, 1);
        e.r.draw();
      }
      e.r.release(b);
      return !!prog;
    },
  },
  tiltShift: {
    noop: (pass, p) => p.num(pass, 'blur') <= 0,
    render(e) {
      const radius = e.p.num(e.pass, 'blur') * e.scale;
      const b1 = blur(e.r, e.input, radius * 0.45);
      const b2 = blur(e.r, e.input, radius);
      const prog = beginComposite(e, 'tiltShift', TILT_FS);
      if (prog) {
        e.r.bind(prog, 'uB1', b1 ?? e.input, 1);
        e.r.bind(prog, 'uB2', b2 ?? b1 ?? e.input, 2);
        prog.f1('uFocus', e.p.num(e.pass, 'focus'));
        prog.f1('uBand', e.p.num(e.pass, 'band'));
        e.r.draw();
      }
      e.r.release(b1);
      e.r.release(b2);
      return !!prog;
    },
  },
  bloom: {
    noop: (pass, p) => p.num(pass, 'strength') <= 0,
    render(e) {
      const r = e.r;
      const pre = r.program('bloomPre', BLOOM_PRE_FS);
      const down = r.program('bloomDown', BLOOM_DOWN_FS);
      const up = r.program('bloomUp', BLOOM_UP_FS);
      if (!pre || !down || !up) return false;
      // level 0 = half res prefiltered, each next level halves again
      let n = 0;
      let w = Math.ceil(e.w / 2);
      let h = Math.ceil(e.h / 2);
      levels[0] = r.temp(w, h);
      if (!levels[0]) return false;
      r.begin(pre, levels[0]);
      r.bind(pre, 'uSrc', e.input, 0);
      pre.f1('uThreshold', e.p.num(e.pass, 'threshold'));
      r.draw();
      n = 1;
      while (n < MAX_LEVELS && Math.min(w, h) >= 16) {
        w = Math.ceil(w / 2);
        h = Math.ceil(h / 2);
        const t = r.temp(w, h);
        if (!t) break;
        r.simple(down, levels[n - 1]!, t);
        levels[n++] = t;
      }
      const scatter = Math.min(0.95, Math.max(0.2, 0.35 + 0.3 * e.p.num(e.pass, 'radius')));
      let acc: Tex = levels[n - 1]!;
      let accOwned: Target | null = null;
      for (let i = n - 2; i >= 0; i--) {
        const base = levels[i]!;
        const t = r.temp(base.w, base.h);
        if (!t) break;
        r.begin(up, t);
        r.bind(up, 'uSrc', acc, 0);
        r.bind(up, 'uBase', base, 1);
        up.f1('uScatter', scatter);
        r.draw();
        if (accOwned) r.release(accOwned);
        accOwned = t;
        acc = t;
      }
      const prog = beginComposite(e, 'bloom', BLOOM_FS);
      if (prog) {
        r.bind(prog, 'uBloom', acc, 1);
        prog.f1('uStrength', e.p.num(e.pass, 'strength') * 1.25);
        r.draw();
      }
      r.release(accOwned);
      for (let i = 0; i < n; i++) {
        r.release(levels[i]);
        levels[i] = null;
      }
      return !!prog;
    },
  },
};
