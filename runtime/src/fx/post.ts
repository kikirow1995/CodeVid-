/**
 * Glue between the FX chain and the kernel's post-processor slot: installs the
 * post-processor while the chain has passes and removes it when empty (plain pieces pay
 * nothing). WebGL is probed lazily — on first use or when CV.fx.supported is read.
 */
import type { FxName } from '../api';
import type { Kernel } from '../kernel';
import type { FxChain } from './chain';
import { Fallback2D } from './fallback2d';
import { GL_PASSES } from './gl/passes';
import { GLRenderer } from './gl/renderer';
import { FX_NAMES, PASSES } from './passes';
import type { ParamReader } from './params';
import type { WarnFn } from './warn';

export class FxPost {
  private gl: GLRenderer | null | undefined;
  private fb: Fallback2D | null | undefined;
  private installed = false;

  constructor(
    private readonly k: Kernel,
    private readonly chain: FxChain,
    private readonly reader: ParamReader,
    private readonly warn: WarnFn,
  ) {
    chain.onChange(() => this.sync());
  }

  private probe(): GLRenderer | null {
    if (this.gl === undefined) {
      this.gl = GLRenderer.create(this.warn);
      if (!this.gl) this.warn('nogl', 'WebGL is unavailable; FX falls back to Canvas2D (grain, vignette, letterbox, mono, sepia, noir, invert, flash)');
    }
    return this.gl;
  }

  get supported(): boolean {
    return !!this.probe();
  }

  get available(): FxName[] {
    return this.supported ? FX_NAMES.slice() : FX_NAMES.filter((n) => PASSES[n].fallback2d);
  }

  get renderer(): GLRenderer | null {
    return this.gl ?? null;
  }

  private readonly pp = (src: HTMLCanvasElement, t: number): HTMLCanvasElement | null => {
    try {
      const list = this.chain.list;
      if (!list.length) return null;
      const gl = this.probe();
      if (gl) return gl.isLost ? null : gl.run(src, list, this.reader, GL_PASSES, t);
      if (this.fb === undefined) this.fb = Fallback2D.create(this.warn);
      return this.fb ? this.fb.run(src, list, this.reader, t) : null;
    } catch (err) {
      this.warn('pp', `post-processing failed: ${String((err as Error)?.message ?? err)}`);
      return null;
    }
  };

  private sync(): void {
    this.k.uses.fx = this.chain.names;
    const want = this.chain.list.length > 0;
    if (want === this.installed) return;
    this.installed = want;
    try {
      this.k.setPostProcessor(want ? this.pp : null);
    } catch (err) {
      this.warn('setpp', `could not ${want ? 'install' : 'remove'} the post-processor: ${String(err)}`);
    }
    if (!want) this.gl?.releaseAll();
  }
}
