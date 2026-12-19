/** RGBA8 render targets (texture + framebuffer), pooled by size. */
import type { GL } from './program';

export interface Tex {
  readonly tex: WebGLTexture;
  readonly w: number;
  readonly h: number;
}

export interface Target extends Tex {
  readonly fbo: WebGLFramebuffer;
}

export function createTexture(gl: GL, w: number, h: number, filter: number = gl.LINEAR): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (w > 0 && h > 0) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return tex;
}

export class TargetPool {
  private readonly free = new Map<string, Target[]>();
  private readonly all: Target[] = [];

  constructor(private readonly gl: GL) {}

  acquire(w: number, h: number): Target | null {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const key = `${w}x${h}`;
    const list = this.free.get(key);
    const reused = list?.pop();
    if (reused) return reused;
    const gl = this.gl;
    const tex = createTexture(gl, w, h);
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    const t: Target = { tex, fbo, w, h };
    this.all.push(t);
    return t;
  }

  release(t: Target | null | undefined): void {
    if (!t) return;
    const key = `${t.w}x${t.h}`;
    let list = this.free.get(key);
    if (!list) this.free.set(key, (list = []));
    if (!list.includes(t)) list.push(t);
  }

  /** Delete everything (resize / context restore). */
  dispose(): void {
    const gl = this.gl;
    if (!gl.isContextLost()) {
      for (const t of this.all) {
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
      }
    }
    this.all.length = 0;
    this.free.clear();
  }
}
