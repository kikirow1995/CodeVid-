/**
 * WebGL post renderer: one GL canvas at the stage buffer size. Each frame the finished 2D
 * stage canvas is uploaded as a texture, the active passes run ping-pong between two
 * full-size targets, and the last pass draws straight into the GL canvas (flipped), which
 * the kernel then copies onto the display canvas.
 *
 * Robustness: context loss → pass-through until restored (resources rebuilt); a pass whose
 * shader fails to compile or throws is disabled with one warning; a failing last pass falls
 * back to a plain copy so the frame is never blank.
 */
import type { FxName } from '../../api';
import type { ActivePass } from '../chain';
import type { ParamReader } from '../params';
import type { WarnFn } from '../warn';
import { COPY_FS, VERTEX } from './glsl';
import { compileVertex, linkProgram, type GL, type Program } from './program';
import { TargetPool, createTexture, type Target, type Tex } from './targets';

export interface PassEnv {
  r: GLRenderer;
  gl: GL;
  pass: ActivePass;
  p: ParamReader;
  /** Input image (full frame size). */
  input: Tex;
  /** Where the pass must write its final result (null = the GL canvas). */
  output: Target | null;
  /** Full frame size in px. */
  w: number;
  h: number;
  /** px scale: min(w, h) / 1080. */
  scale: number;
  /** Clock seconds. */
  time: number;
  mix: number;
}

export interface GLPassImpl {
  /** True when the current params make the pass invisible (it is skipped). */
  noop?(pass: ActivePass, p: ParamReader, time: number): boolean;
  /** Render input → output; return false if it could not (the frame then falls back). */
  render(e: PassEnv): boolean;
}

const CONTEXT_ATTRS: WebGLContextAttributes = {
  alpha: false,
  depth: false,
  stencil: false,
  antialias: false,
  premultipliedAlpha: false,
  preserveDrawingBuffer: false,
  powerPreference: 'default',
};

export class GLRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: GL;
  readonly webgl2: boolean;
  private readonly warn: WarnFn;
  private vs: WebGLShader | null = null;
  private quad: WebGLBuffer | null = null;
  private programs = new Map<string, Program | null>();
  private pool: TargetPool;
  private srcTex: { tex: WebGLTexture; w: number; h: number } | null = null;
  private pingA: Target | null = null;
  private pingB: Target | null = null;
  private size = { w: 0, h: 0 };
  private lost = false;
  private readonly broken = new Set<FxName>();
  private readonly maxSize: number;
  // per-frame state read by begin()
  private frameScale = 1;
  private frameTime = 0;
  private curMix = 1;
  private readonly active: ActivePass[] = [];
  private readonly mixes: number[] = [];
  private readonly env: PassEnv;

  static create(warn: WarnFn): GLRenderer | null {
    if (typeof document === 'undefined') return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      let gl: GL | null = canvas.getContext('webgl2', CONTEXT_ATTRS) as WebGL2RenderingContext | null;
      let webgl2 = !!gl;
      if (!gl) {
        gl = (canvas.getContext('webgl', CONTEXT_ATTRS) || canvas.getContext('experimental-webgl', CONTEXT_ATTRS)) as WebGLRenderingContext | null;
        webgl2 = false;
      }
      if (!gl) return null;
      const r = new GLRenderer(canvas, gl, webgl2, warn);
      return r.init() ? r : null;
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: GL, webgl2: boolean, warn: WarnFn) {
    this.canvas = canvas;
    this.gl = gl;
    this.webgl2 = webgl2;
    this.warn = warn;
    this.pool = new TargetPool(gl);
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096);
    this.env = { r: this, gl, pass: null as unknown as ActivePass, p: null as unknown as ParamReader, input: null as unknown as Tex, output: null, w: 0, h: 0, scale: 1, time: 0, mix: 1 };
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.lost = true;
      },
      false,
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.lost = !this.init();
      },
      false,
    );
  }

  /** (Re)create every GL resource. */
  private init(): boolean {
    const gl = this.gl;
    this.programs = new Map();
    this.pool = new TargetPool(gl);
    this.srcTex = null;
    this.pingA = this.pingB = null;
    this.size = { w: 0, h: 0 };
    const vs = compileVertex(gl, VERTEX);
    if (!vs.shader) return false;
    this.vs = vs.shader;
    this.quad = gl.createBuffer();
    if (!this.quad) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    // One oversized triangle covers the viewport (no diagonal seam, fewer vertices).
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    // What is see-through on a transparent stage lies on black, as it does without effects.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return !!this.program('copy', COPY_FS);
  }

  get isLost(): boolean {
    return this.lost || this.gl.isContextLost();
  }

  /** Compile (once) and return a program; null if it failed (warned once). */
  program(key: string, fragSrc: string): Program | null {
    const hit = this.programs.get(key);
    if (hit !== undefined) return hit;
    if (!this.vs) return null;
    const { program, log } = linkProgram(this.gl, this.vs, fragSrc);
    if (!program && !this.gl.isContextLost()) this.warn(`shader:${key}`, `shader '${key}' failed to compile on this device: ${log.slice(0, 300)}`);
    this.programs.set(key, program);
    return program;
  }

  /** Bind output + program and set the common uniforms. */
  begin(prog: Program, out: Target | null): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    const w = out ? out.w : gl.drawingBufferWidth;
    const h = out ? out.h : gl.drawingBufferHeight;
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.handle);
    prog.f1('uFlipY', out ? 0 : 1);
    prog.f2('uRes', w, h);
    prog.f1('uScale', this.frameScale);
    prog.f1('uTime', this.frameTime);
    prog.f1('uMix', this.curMix);
  }

  /** Bind a texture to a sampler (uSrc also sets uTexel). */
  bind(prog: Program, name: string, tex: Tex, unit: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex.tex);
    prog.i1(name, unit);
    if (name === 'uSrc') prog.f2('uTexel', 1 / tex.w, 1 / tex.h);
  }

  draw(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  /** Simple full-screen draw: prog reads uSrc = input, writes out. */
  simple(prog: Program, input: Tex, out: Target | null): void {
    this.begin(prog, out);
    this.bind(prog, 'uSrc', input, 0);
    this.draw();
  }

  /** Pooled scratch target; release it when the pass is done. */
  temp(w: number, h: number): Target | null {
    return this.pool.acquire(w, h);
  }

  release(t: Target | null | undefined): void {
    this.pool.release(t);
  }

  blit(input: Tex, out: Target | null): void {
    const prog = this.program('copy', COPY_FS);
    if (prog) this.simple(prog, input, out);
  }

  private ensureSize(w: number, h: number): boolean {
    if (this.size.w === w && this.size.h === h && this.pingA && this.pingB && this.srcTex) return true;
    this.pool.dispose();
    const gl = this.gl;
    if (this.srcTex) gl.deleteTexture(this.srcTex.tex);
    this.srcTex = null;
    const tex = createTexture(gl, 0, 0);
    if (!tex) return false;
    this.srcTex = { tex, w: 0, h: 0 };
    this.pingA = this.pool.acquire(w, h);
    this.pingB = this.pool.acquire(w, h);
    this.canvas.width = w;
    this.canvas.height = h;
    this.size = { w, h };
    return !!(this.pingA && this.pingB);
  }

  private upload(src: HTMLCanvasElement): void {
    const gl = this.gl;
    const s = this.srcTex!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    if (s.w === src.width && s.h === src.height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      s.w = src.width;
      s.h = src.height;
    }
  }

  /** Free GPU memory (chain emptied). The context itself is kept for reuse. */
  releaseAll(): void {
    if (this.gl.isContextLost()) return;
    this.pool.dispose();
    if (this.srcTex) this.gl.deleteTexture(this.srcTex.tex);
    this.srcTex = null;
    this.pingA = this.pingB = null;
    this.size = { w: 0, h: 0 };
    this.canvas.width = 2;
    this.canvas.height = 2;
  }

  /**
   * Run the chain over `src`. Returns the GL canvas, or null to pass the frame through
   * (nothing visible to do, context lost, or the frame is too large for this GPU).
   */
  run(src: HTMLCanvasElement, list: readonly ActivePass[], p: ParamReader, impls: Partial<Record<FxName, GLPassImpl>>, time: number): HTMLCanvasElement | null {
    if (this.isLost) return null;
    const W = src.width | 0;
    const H = src.height | 0;
    if (W < 2 || H < 2) return null;
    if (W > this.maxSize || H > this.maxSize) {
      this.warn('toolarge', `frame ${W}×${H} exceeds this GPU's texture limit (${this.maxSize}); FX skipped`);
      return null;
    }
    const active = this.active;
    const mixes = this.mixes;
    active.length = 0;
    mixes.length = 0;
    for (const pass of list) {
      if (this.broken.has(pass.name)) continue;
      const impl = impls[pass.name];
      if (!impl) continue;
      const mix = p.mix(pass);
      if (mix <= 0.001) continue;
      try {
        if (impl.noop?.(pass, p, time)) continue;
      } catch {
        continue;
      }
      active.push(pass);
      mixes.push(mix);
    }
    if (!active.length) return null;
    if (!this.ensureSize(W, H)) return null;
    this.upload(src);
    this.frameScale = Math.min(W, H) / 1080;
    this.frameTime = time;
    const env = this.env;
    env.p = p;
    env.w = W;
    env.h = H;
    env.scale = this.frameScale;
    env.time = time;
    let input: Tex = this.srcTex!;
    for (let i = 0; i < active.length; i++) {
      const pass = active[i];
      const last = i === active.length - 1;
      const out = last ? null : input === this.pingA ? this.pingB : this.pingA;
      this.curMix = mixes[i];
      env.pass = pass;
      env.input = input;
      env.output = out;
      env.mix = mixes[i];
      let ok = false;
      try {
        ok = impls[pass.name]!.render(env);
      } catch (err) {
        this.broken.add(pass.name);
        this.warn(`throw:${pass.name}`, `pass '${pass.name}' failed and was disabled: ${String((err as Error)?.message ?? err)}`);
      }
      if (ok) {
        if (out) input = out;
      } else if (last) {
        this.curMix = 1;
        this.blit(input, null);
      }
    }
    return this.canvas;
  }
}
