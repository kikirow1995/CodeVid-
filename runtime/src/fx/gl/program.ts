/** Compiled shader program with cached uniform locations. */
export type GL = WebGLRenderingContext | WebGL2RenderingContext;

export class Program {
  private readonly locs = new Map<string, WebGLUniformLocation | null>();

  constructor(
    readonly gl: GL,
    readonly handle: WebGLProgram,
  ) {}

  loc(name: string): WebGLUniformLocation | null {
    let l = this.locs.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.handle, name);
      this.locs.set(name, l);
    }
    return l;
  }

  f1(name: string, v: number): void {
    const l = this.loc(name);
    if (l) this.gl.uniform1f(l, v);
  }

  f2(name: string, x: number, y: number): void {
    const l = this.loc(name);
    if (l) this.gl.uniform2f(l, x, y);
  }

  f3(name: string, v: ArrayLike<number>): void {
    const l = this.loc(name);
    if (l) this.gl.uniform3f(l, v[0], v[1], v[2]);
  }

  i1(name: string, v: number): void {
    const l = this.loc(name);
    if (l) this.gl.uniform1i(l, v);
  }

  f1v(name: string, v: Float32Array): void {
    const l = this.loc(name);
    if (l) this.gl.uniform1fv(l, v);
  }

  mat3(name: string, v: Float32Array): void {
    const l = this.loc(name);
    if (l) this.gl.uniformMatrix3fv(l, false, v);
  }
}

function compile(gl: GL, type: number, src: string): { shader: WebGLShader | null; log: string } {
  const sh = gl.createShader(type);
  if (!sh) return { shader: null, log: 'createShader failed' };
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh) || 'unknown compile error';
    gl.deleteShader(sh);
    return { shader: null, log };
  }
  return { shader: sh, log: '' };
}

export function compileVertex(gl: GL, src: string): { shader: WebGLShader | null; log: string } {
  return compile(gl, gl.VERTEX_SHADER, src);
}

/** Link a program; aPos is bound to attribute 0 so one vertex setup serves every program. */
export function linkProgram(gl: GL, vs: WebGLShader, fragSrc: string): { program: Program | null; log: string } {
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!fs.shader) return { program: null, log: fs.log };
  const p = gl.createProgram();
  if (!p) return { program: null, log: 'createProgram failed' };
  gl.attachShader(p, vs);
  gl.attachShader(p, fs.shader);
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  gl.deleteShader(fs.shader);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getProgramInfoLog(p) || 'unknown link error';
    gl.deleteProgram(p);
    return { program: null, log };
  }
  return { program: new Program(gl, p), log: '' };
}
