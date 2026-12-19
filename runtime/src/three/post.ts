/**
 * 3D post-processing chain (EffectComposer). Order:
 *   render (or pixelated render) → ink outline → GTAO → bloom → depth of field → output
 *   (tone mapping + sRGB) → FXAA
 * The composer renders into half-float targets with MSAA when antialiasing is on, so the
 * chain keeps smooth edges. Every pass reads only scene state and the clock, so frames are
 * deterministic (GTAO is used instead of SSAO, whose kernel uses Math.random).
 */
import {
  Color,
  DepthTexture,
  HalfFloatType,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Scene,
  type Vector3,
  type WebGLRenderer,
} from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { RenderPixelatedPass } from 'three/addons/postprocessing/RenderPixelatedPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { StyleDef } from '../api';
import { num } from './util';

export type PostPass = 'bloom' | 'outline' | 'pixelate' | 'dof' | 'fxaa' | 'ssao';

export interface PostChain {
  readonly passes: readonly PostPass[];
  /** `autoThreshold`: bloom threshold for the current lighting (ignored when set explicitly). */
  render(dt: number, autoThreshold: number): void;
  setSize(width: number, height: number): void;
  dispose(): void;
}

export interface PostHost {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly mobile: boolean;
  readonly cameraMove: { readonly target: Vector3 };
}

export interface BloomOptions {
  strength?: number;
  radius?: number;
  threshold?: number;
}

/**
 * Soft-knee bloom pre-filter (replaces UnrealBloomPass's hard luminosity cut, which lets a
 * pixel bloom with its full brightness once it passes the threshold — a lit white floor then
 * hazes the whole frame). Here only the part of a pixel's brightness above the threshold
 * blooms, with a smooth knee of `smoothWidth` around it, capped at 3 (linear HDR) per pixel.
 */
const SOFT_KNEE_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float luminosityThreshold;
uniform float smoothWidth;
varying vec2 vUv;
void main() {
  vec4 texel = texture2D( tDiffuse, vUv );
  float b = max( texel.r, max( texel.g, texel.b ) );
  float knee = max( smoothWidth, 1e-4 );
  float soft = clamp( b - luminosityThreshold + knee, 0.0, 2.0 * knee );
  soft = soft * soft / ( 4.0 * knee );
  float w = max( soft, b - luminosityThreshold ) / max( b, 1e-4 );
  // Cap what a single pixel feeds into the blur: tiny extreme highlights (chrome catching a
  // softbox, sun glints) otherwise explode into a glare over the whole subject.
  vec3 c = texel.rgb * w;
  c *= min( 1.0, 3.0 / max( max( c.r, max( c.g, c.b ) ), 1e-4 ) );
  gl_FragColor = vec4( c, 1.0 );
}`;

/** Depth-discontinuity ink lines (Laplacian of linear depth, relative to distance). */
class InkOutlinePass extends Pass {
  private readonly quad: FullScreenQuad;
  private readonly material: ShaderMaterial;

  /** `ink`: line colour (sRGB, converted to the linear working space by Color). */
  constructor(
    private readonly camera: PerspectiveCamera,
    ink: string,
  ) {
    super();
    this.material = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uTexel: { value: new Vector2(1 / 1024, 1 / 1024) },
        uNear: { value: 0.1 },
        uFar: { value: 1000 },
        uInk: { value: new Color(ink) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform float uNear;
        uniform float uFar;
        uniform vec3 uInk;
        varying vec2 vUv;
        float lin(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
        void main() {
          vec4 c = texture2D(tDiffuse, vUv);
          float d0 = lin(vUv);
          float l = lin(vUv + vec2(uTexel.x, 0.0)) + lin(vUv - vec2(uTexel.x, 0.0))
                  + lin(vUv + vec2(0.0, uTexel.y)) + lin(vUv - vec2(0.0, uTexel.y)) - 4.0 * d0;
          float edge = smoothstep(0.025, 0.07, abs(l) / max(d0, 1e-3)) * 0.92;
          // Ink is at most 30% of the pixel's own brightness, so lines read on dark ground too.
          vec3 ink = min(uInk, c.rgb * 0.3);
          gl_FragColor = vec4(mix(c.rgb, ink, edge), max(c.a, edge));
        }`,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  setSize(width: number, height: number): void {
    // ~1.3 px lines at 1080p, scaling with resolution.
    const k = Math.max(1, height / 830);
    this.material.uniforms.uTexel.value.set(k / width, k / height);
  }

  dispose(): void {
    this.material.dispose();
    this.quad.dispose();
  }
}

export function createPostChain(
  host: PostHost,
  renderer: WebGLRenderer,
  passes: readonly PostPass[],
  bloomOpts: BloomOptions,
  style: StyleDef['render3d'] | null,
  antialias: boolean,
): PostChain {
  const size = renderer.getDrawingBufferSize(new Vector2());
  const w = Math.max(1, size.x);
  const h = Math.max(1, size.y);
  const pixelate = passes.includes('pixelate');
  const outline = passes.includes('outline') && !pixelate;
  // (three merges these options with Object.assign, so an explicit `depthTexture: undefined`
  // would replace its null default and break the render target: only set it when needed.)
  const rt = new WebGLRenderTarget(w, h, {
    type: HalfFloatType,
    samples: antialias && !pixelate ? (host.mobile ? 2 : 4) : 0,
    ...(outline ? { depthTexture: new DepthTexture(w, h) } : {}),
  });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(1);
  const { scene, camera } = host;

  if (pixelate) {
    const px = Math.max(2, Math.round(style?.pixelate && style.pixelate > 1 ? style.pixelate : 4));
    composer.addPass(new RenderPixelatedPass(px, scene, camera, { normalEdgeStrength: passes.includes('outline') ? 0.6 : 0.3, depthEdgeStrength: passes.includes('outline') ? 0.8 : 0.4 }));
  } else composer.addPass(new RenderPass(scene, camera));

  if (outline) composer.addPass(new InkOutlinePass(camera, style?.toon ? '#1d1424' : '#141419'));

  if (passes.includes('ssao')) {
    const ao = new GTAOPass(scene, camera, w, h);
    ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1, samples: host.mobile ? 8 : 16 });
    ao.blendIntensity = 1;
    composer.addPass(ao);
  }

  let bloom: UnrealBloomPass | null = null;
  const fixedThreshold = bloomOpts.threshold !== undefined ? num(bloomOpts.threshold, 1, 0, 100) : null;
  if (passes.includes('bloom')) {
    const styleStrength = style && style.bloom > 0 ? 0.35 + style.bloom : 0.7;
    bloom = new UnrealBloomPass(new Vector2(w, h), num(bloomOpts.strength, styleStrength, 0, 10), num(bloomOpts.radius, 0.45, 0, 1), fixedThreshold ?? 1);
    bloom.materialHighPassFilter.fragmentShader = SOFT_KNEE_FRAGMENT;
    bloom.materialHighPassFilter.needsUpdate = true;
    composer.addPass(bloom);
  }

  let bokeh: BokehPass | null = null;
  if (passes.includes('dof')) {
    bokeh = new BokehPass(scene, camera, { focus: 10, aperture: 0.00025, maxblur: 0.008 });
    composer.addPass(bokeh);
  }

  composer.addPass(new OutputPass());
  if (passes.includes('fxaa')) composer.addPass(new FXAAPass());
  composer.setSize(w, h);

  return {
    passes,
    render(dt: number, autoThreshold: number): void {
      if (bloom) {
        bloom.threshold = fixedThreshold ?? autoThreshold;
        (bloom.highPassUniforms as { smoothWidth: { value: number } }).smoothWidth.value = bloom.threshold * 0.5;
      }
      if (bokeh) {
        const u = bokeh.uniforms as Record<string, { value: number }>;
        u.focus.value = Math.max(0.1, camera.position.distanceTo(host.cameraMove.target));
      }
      composer.render(Math.max(0, dt));
    },
    setSize(width: number, height: number): void {
      composer.setSize(Math.max(1, width), Math.max(1, height));
    },
    dispose(): void {
      for (const p of composer.passes) (p as Pass & { dispose?: () => void }).dispose?.();
      composer.dispose();
    },
  };
}
