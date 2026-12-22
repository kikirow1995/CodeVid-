/**
 * World3D: one WebGL renderer on an offscreen canvas, composited into the 2D stage so
 * captions, 2D overlays, FX and recording include it.
 *
 * Per engine frame:
 *   update phase (UPDATE_ORDER.camera + 10): clock uniform → internal tickers (characters,
 *     mixers, weather…) → camera moves → user onFrame callbacks → controls → atmosphere
 *   draw phase (order − 1): environment map, shadow fit, shake, render (or post chain)
 *   stage composite (order): the stage draws this canvas into the 2D frame
 * Everything animates from the CV clock (t, dt), never THREE.Clock, so frames are
 * deterministic in headless checks and frame-exact exports.
 */
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  Color,
  Material,
  Mesh,
  NeutralToneMapping,
  NormalBlending,
  NoToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type ToneMapping,
} from 'three';
import type {
  Character3D,
  LightPreset,
  MaterialPreset,
  Off,
  StyleDef,
  Terrain,
  World3D,
  WorldOptions,
} from '../api';
import { ORDER, UPDATE_ORDER, type Kernel, type StageInternal } from '../kernel';
import { Atmosphere } from './atmosphere';
import { CameraRig, resolveObject } from './camera-moves';
import { createCharacter } from './character';
import { createCity } from './city';
import { createClouds, createStars } from './clouds';
import type { GroundInfo, MaterialOptions, Ticker, WorldCtx } from './context';
import { createControls, type Controls } from './controls';
import { createGrass } from './grass';
import { dealias, LIGHT_ALIASES, LIGHT_PRESETS, SKY_ALIASES, SKY_PRESETS, type LookName, type SkyPreset } from './looks';
import { createMaterial } from './materials';
import { loadModel } from './models';
import { createRocks, createTrees } from './nature';
import { createParticles, PARTICLE_PRESETS } from './particles';
import { createPostChain, type BloomOptions, type PostChain, type PostPass } from './post';
import { box, cylinder, ground, plane, sphere, text3d } from './primitives';
import { makeRandom, type Random } from './random';
import { createTerrain } from './terrain';
import { disposeObject, isObject3D, num, oneOf, toColor, toV3, type WarnFn } from './util';
import { createWater } from './water';
import { WeatherController, WEATHER_KINDS } from './weather';

const TONE: Record<string, ToneMapping> = {
  aces: ACESFilmicToneMapping,
  agx: AgXToneMapping,
  neutral: NeutralToneMapping,
  none: NoToneMapping,
};
const POST_NAMES: readonly PostPass[] = ['bloom', 'outline', 'pixelate', 'dof', 'fxaa', 'ssao'];

let worldCount = 0;

export class World implements World3D, WorldCtx {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer | null = null;
  readonly canvas: HTMLCanvasElement;
  readonly order: number;
  readonly cameraMove: CameraRig;
  readonly time = { value: 0 };
  readonly wind = { value: 1 };
  readonly windDrift = { value: 0 };
  readonly lightLevel = { value: new Color(1, 1, 1) };
  readonly mobile: boolean;
  readonly interactive: boolean;
  readonly style: StyleDef['render3d'] | null = null;
  terrainInfo: GroundInfo | null = null;

  private readonly atmo: Atmosphere;
  private readonly weatherCtl: WeatherController;
  private readonly tickers = new Set<Ticker>();
  private readonly frameFns: { fn: (dt: number, t: number) => void; failed: boolean }[] = [];
  private readonly offs: Off[] = [];
  private post: PostChain | null = null;
  private postList: PostPass[] = [];
  private readonly postExplicit: boolean;
  private readonly bloomOpts: BloomOptions;
  private readonly antialias: boolean;
  private controls: Controls | null = null;
  private contextLost = false;
  private width = 0;
  private height = 0;
  private renderScale = 1;
  /** Portrait framing: camera.zoom factor currently applied (see applyAspect). */
  private zoomFit = 1;
  private portraitFit = true;
  private readonly seeds = new Map<string, number>();
  private readonly bootSeed: number;
  private disposed = false;
  private renderFailed = false;
  private readonly baseExposure: number;
  private backgroundMode: 'dome' | 'color' | 'transparent' = 'dome';
  private readonly raycaster = new Raycaster();
  /** `cost`: real time one frame of 3D takes (ms), measured once a second while it matters. */
  private perf = { checkAt: 0, low: 0, high: 0, measure: false, cost: 0 };

  constructor(
    readonly k: Kernel,
    readonly THREE: unknown,
    opts: WorldOptions,
    readonly warn: WarnFn,
  ) {
    worldCount++;
    if (worldCount > 2) warn('worlds', `${worldCount} 3D worlds created — each one is a WebGL renderer; reuse one world when possible`);
    const o = (opts && typeof opts === 'object' ? opts : {}) as WorldOptions & { order?: number; resolution?: number };
    this.mobile = !!k.boot.device?.touch;
    this.interactive = k.mode === 'interactive';
    this.bootSeed = Number.isFinite(k.boot.seed) ? k.boot.seed : 1;
    this.order = num(o.order, ORDER.composite);
    this.renderScale = num(o.resolution, 1, 0.25, 1);

    const stage = k.stage();
    this.width = Math.max(1, stage.bufferWidth);
    this.height = Math.max(1, stage.bufferHeight);
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(this.width * this.renderScale);
    this.canvas.height = Math.round(this.height * this.renderScale);

    // Style hints (toon / outline / pixelate / bloom / flat) from the fx module's registry.
    if (o.style) {
      const styles = k.services.styles;
      if (!styles) warn('style:missing', 'world({style}) ignored: style registry unavailable');
      else {
        try {
          const def = o.style === 'auto' ? styles.current() : styles.get(o.style);
          this.style = def?.render3d ?? null;
        } catch {
          warn(`style:${o.style}`, `unknown style "${String(o.style)}"`);
        }
      }
    }

    const postList = this.resolvePost(o);
    this.postList = postList;
    this.postExplicit = o.post !== undefined;
    this.bloomOpts = o.bloom && typeof o.bloom === 'object' ? o.bloom : {};
    const antialias = o.antialias !== false;
    this.antialias = antialias;
    try {
      const r = new WebGLRenderer({
        canvas: this.canvas,
        antialias: antialias && postList.length === 0,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
        stencil: false,
      });
      r.setPixelRatio(1);
      r.setSize(this.canvas.width, this.canvas.height, false);
      r.outputColorSpace = SRGBColorSpace;
      r.toneMapping = TONE[oneOf(o.toneMapping, ['aces', 'agx', 'neutral', 'none'] as const, 'aces', warn, 'toneMapping')];
      r.shadowMap.enabled = o.shadows !== false;
      r.shadowMap.type = PCFShadowMap;
      r.setClearColor(0x000000, 1);
      (this as { renderer: WebGLRenderer | null }).renderer = r;
      this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
      this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    } catch (err) {
      warn('webgl', `WebGL is not available on this device — 3D scenes cannot be drawn (${err instanceof Error ? err.message : String(err)})`);
    }
    this.baseExposure = num(o.exposure, 1, 0, 10);

    const c = (o.camera ?? {}) as NonNullable<WorldOptions['camera']> & { fit?: unknown };
    this.camera = new PerspectiveCamera(num(c.fov, 50, 5, 170), this.width / this.height, num(c.near, 0.1, 1e-4), num(c.far, 2000, 1));
    this.portraitFit = oneOf(c.fit, ['auto', 'vertical'] as const, 'auto', warn, 'camera fit') === 'auto';
    this.applyAspect(this.width, this.height);
    const cp = toV3(c.position, [0, 2.2, 8], warn, 'camera position');
    this.camera.position.set(cp[0], cp[1], cp[2]);
    const cl = toV3(c.lookAt, [0, 1, 0], warn, 'camera lookAt');
    this.camera.lookAt(cl[0], cl[1], cl[2]);
    this.cameraMove = new CameraRig(this.camera, k, warn, () => this.terrainInfo);
    this.cameraMove.target.set(cl[0], cl[1], cl[2]);
    this.scene.add(this.camera);

    this.atmo = new Atmosphere(this.scene, this.time, this.mobile ? 1024 : 2048);
    if (o.lights === false) this.atmo.lightsEnabled = false;
    else this.atmo.setLook(oneOf(dealias(o.lights, LIGHT_ALIASES), LIGHT_PRESETS, 'studio', warn, 'light preset'), o.lights !== undefined);
    this.setBackground(o.background);
    if (o.fog && typeof o.fog === 'object') {
      const f = o.fog;
      this.atmo.userFog = {
        color: f.color !== undefined ? toColor(f.color, '#888888', warn) : undefined,
        near: f.near !== undefined ? num(f.near, 10, 0) : undefined,
        far: f.far !== undefined ? num(f.far, 200, 0.1) : undefined,
        density: f.density !== undefined ? num(f.density, 0.01, 0, 1) : undefined,
      };
    }
    this.weatherCtl = new WeatherController(this, this.atmo);

    this.buildPost();
    if (o.controls && o.controls !== 'none') {
      const mode = oneOf(o.controls, ['orbit', 'fly', 'firstPerson'] as const, 'orbit', warn, 'controls');
      if (this.interactive) this.controls = createControls(this, stage, mode);
    }

    this.scene.addEventListener('childadded', (e: { child: Object3D }) => this.applyShadowDefaults(e.child));

    this.offs.push(k.on('update', (_ctx, t, dt) => this.update(t, dt), UPDATE_ORDER.camera + 10));
    this.offs.push(k.on('draw', (_ctx, t, dt) => this.draw(t, dt), this.order - 1));
    this.offs.push(stage.composite(this.renderer ? this.canvas : this.fallbackCanvas(), { order: this.order }));
    this.offs.push(k.onEvent('stage', () => this.resize()));
    k.uses.three = true;
    this.update(k.clock?.time ?? 0, 0);

    // Compile shaders before the first frame (after the user script has populated the scene)
    // so playback starts without a hitch. Without KHR_parallel_shader_compile, compileAsync
    // only polls (and three warns), so a plain synchronous compile is used instead.
    const r = this.renderer;
    if (r) {
      k.hold(
        new Promise<void>((resolve) => {
          k.real.setTimeout(() => {
            try {
              if (r.extensions.has('KHR_parallel_shader_compile')) {
                r.compileAsync(this.scene, this.camera).then(() => resolve(), () => resolve());
                return;
              }
              r.compile(this.scene, this.camera);
            } catch {
              /* a shader that fails here reports itself again on first render */
            }
            resolve();
          }, 0);
        }),
        'three: compile shaders',
      );
    }
  }

  // ───────────────────────────── WorldCtx ─────────────────────────────

  now(): number {
    return this.k.clock ? this.k.clock.time : this.time.value;
  }

  suggestLook(name: LookName): void {
    if (this.atmo.lightsExplicit || this.atmo.sky || this.atmo.dayNight || !this.atmo.lightsEnabled) return;
    this.atmo.setLook(name, false);
  }

  suggestBloom(): void {
    if (this.postExplicit || this.postList.includes('bloom') || !this.renderer) return;
    this.postList = [...this.postList, 'bloom'];
    this.buildPost();
  }

  private buildPost(): void {
    this.post?.dispose();
    this.post = null;
    if (!this.renderer || !this.postList.length) return;
    try {
      this.post = createPostChain(this, this.renderer, this.postList, this.bloomOpts, this.style, this.antialias);
    } catch (err) {
      this.warn('post', `post-processing disabled: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  get sunDirection(): Vector3 {
    return this.atmo.live.sunDir;
  }

  random(feature: string, seed?: unknown): Random {
    if (typeof seed === 'number' && Number.isFinite(seed)) return makeRandom(this.k, seed);
    if (typeof seed === 'string' && seed) return makeRandom(this.k, seed);
    const n = this.seeds.get(feature) ?? 0;
    this.seeds.set(feature, n + 1);
    return makeRandom(this.k, `${this.bootSeed}:${feature}:${n}`);
  }

  addTicker(fn: Ticker): () => void {
    this.tickers.add(fn);
    return () => this.tickers.delete(fn);
  }

  addObject<T extends Object3D>(obj: T): T {
    this.scene.add(obj);
    return obj;
  }

  /**
   * Meshes cast and receive shadows by default (unless transparent/additive/opted out with
   * userData.cvNoShadow). Applied when an object is added to the scene, and lazily before
   * each render for meshes added inside groups later (only while both flags are still off,
   * so explicit settings win).
   */
  private applyShadowDefaults(root: Object3D): void {
    root.traverse(this.shadowVisit);
  }

  private readonly shadowVisit = (o: Object3D): void => {
    const m = o as Mesh;
    if (!(m as { isMesh?: boolean }).isMesh || o.userData.cvNoShadow || o.userData.cvShadowSet) return;
    o.userData.cvShadowSet = true;
    if (m.castShadow || m.receiveShadow) return;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as Material | undefined;
    const see = mat && (mat.transparent || mat.blending !== NormalBlending);
    m.castShadow = !see;
    m.receiveShadow = true;
  };

  // ───────────────────────────── frame loop ─────────────────────────────

  private update(t: number, dt: number): void {
    if (this.disposed) return;
    this.time.value = t;
    for (const fn of this.tickers) {
      try {
        fn(dt, t);
      } catch (err) {
        this.reportOnce(err, 'internal');
      }
    }
    this.cameraMove.update(t, dt);
    for (const f of this.frameFns) {
      try {
        f.fn(dt, t);
      } catch (err) {
        if (!f.failed) {
          f.failed = true;
          this.k.reportError(err, 'runtime');
        }
      }
    }
    this.controls?.update(dt);
    this.atmo.apply(t, this.cameraMove.target);
    this.updateLightLevel();
  }

  /**
   * Bloom threshold that follows the lighting (linear HDR units): dark looks let emissives,
   * windows and lamps glow from ~0.8; bright daylight and studio light only bloom what
   * clearly exceeds a lit white surface (sun disc, speculars, HDR emissives).
   */
  private bloomThreshold(): number {
    const s = this.atmo.live;
    const on = this.atmo.lightsEnabled ? 1 : 0;
    const b = (s.hemiIntensity + s.sunIntensity * Math.max(0, s.lightDir.y)) * on;
    return Math.min(2.6, Math.max(0.8, 0.55 + 0.55 * b));
  }

  /** Approximate illumination for unlit sprites: hemisphere + sun, softly compressed. */
  private updateLightLevel(): void {
    const s = this.atmo.live;
    const L = this.lightLevel.value;
    const on = this.atmo.lightsEnabled ? 1 : 0;
    const sun = s.sunIntensity * Math.max(0, s.lightDir.y) * 0.22 * on;
    const hemi = s.hemiIntensity * 0.55 * on;
    const soft = (x: number): number => 1 - Math.exp(-x * 1.4);
    L.setRGB(
      soft(s.hemiSky.r * hemi + s.sunColor.r * sun + 0.02),
      soft(s.hemiSky.g * hemi + s.sunColor.g * sun + 0.02),
      soft(s.hemiSky.b * hemi + s.sunColor.b * sun + 0.025),
    );
  }

  private reported = new Set<string>();
  private reportOnce(err: unknown, key: string): void {
    const msg = `${key}:${err instanceof Error ? err.message : String(err)}`;
    if (this.reported.has(msg)) return;
    this.reported.add(msg);
    this.k.reportError(err, 'runtime');
  }

  private draw(t: number, dt: number): void {
    const r = this.renderer;
    if (this.disposed || !r || this.contextLost || this.renderFailed) return;
    this.ensureSize();
    this.adaptResolution();
    try {
      this.atmo.dome.position.copy(this.camera.position);
      this.atmo.updateEnvironment(r, t);
      if (r.shadowMap.enabled) {
        // World matrices must be current before fitting the shadow camera to the casters
        // (objects added this frame would otherwise all sit at the origin for one frame).
        this.scene.updateMatrixWorld();
        this.scene.traverse(this.shadowVisit);
        const d = this.camera.position.distanceTo(this.cameraMove.target);
        this.atmo.fitShadows(this.scene, this.cameraMove.target, Math.min(110, Math.max(14, d * 1.6 + 8)));
      }
      r.toneMappingExposure = this.baseExposure * this.atmo.live.exposure;
      this.cameraMove.applyShake(t);
      const began = this.k.real.now();
      if (this.post) this.post.render(dt, this.bloomThreshold());
      else r.render(this.scene, this.camera);
      if (this.perf.measure) {
        this.perf.measure = false;
        // Reading a pixel waits until the GPU is done.
        const gl = r.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        this.perf.cost = this.k.real.now() - began;
      }
    } catch (err) {
      this.renderFailed = true;
      this.warn('render', `3D rendering stopped: ${err instanceof Error ? err.message : String(err)}`);
      this.k.reportError(err, 'runtime');
    } finally {
      this.cameraMove.restoreShake();
    }
  }

  private ensureSize(): void {
    const st = this.k.currentStage;
    if (!st) return;
    const w = Math.max(1, st.bufferWidth);
    const h = Math.max(1, st.bufferHeight);
    const cw = Math.max(1, Math.round(w * this.renderScale));
    const ch = Math.max(1, Math.round(h * this.renderScale));
    if (w === this.width && h === this.height && this.canvas.width === cw && this.canvas.height === ch) return;
    this.width = w;
    this.height = h;
    this.renderer?.setSize(cw, ch, false);
    this.applyAspect(w, h);
    this.post?.setSize(cw, ch);
  }

  /**
   * Aspect + portrait framing. On portrait stages the view widens (via camera.zoom) until the
   * horizontal field equals the vertical `fov`, so a scene framed for 16:9 stays framed in 9:16.
   * The zoom is rescaled relative to the previously applied factor, so user zoom is preserved.
   */
  private applyAspect(w: number, h: number): void {
    const cam = this.camera;
    cam.aspect = w / h;
    const fit = this.portraitFit ? Math.min(1, w / h) : 1;
    if (fit !== this.zoomFit) {
      const userZoom = cam.zoom > 0 && Number.isFinite(cam.zoom) ? cam.zoom / this.zoomFit : 1;
      cam.zoom = userZoom * fit;
      this.zoomFit = fit;
    }
    cam.updateProjectionMatrix();
  }

  private resize(): void {
    this.ensureSize();
  }

  /**
   * Interactive only: trade resolution for frame rate where drawing the 3D is what makes a device
   * slow. A low frame rate alone says little: phones cap it at 30 to save power.
   */
  private adaptResolution(): void {
    if (!this.interactive) return;
    const p = this.perf;
    const now = this.k.real.now();
    if (now < p.checkAt) return;
    p.checkAt = now + 1000;
    const fps = this.k.driver?.fps ?? 60;
    if (!(fps > 0)) return;
    const slow = fps < 42;
    // Share of the time between two frames, from the frame measured a second ago.
    const busy = (p.cost * fps) / 1000;
    p.measure = slow || this.renderScale < 1;
    p.low = slow && busy > 0.5 ? p.low + 1 : 0;
    p.high = p.measure && busy > 0 && busy < 0.35 ? p.high + 1 : 0;
    if (p.low >= 2 && this.renderScale > 0.55) {
      this.renderScale = Math.max(0.55, this.renderScale - 0.15);
      p.low = 0;
    } else if (p.high >= 5 && this.renderScale < 1) {
      this.renderScale = Math.min(1, this.renderScale + 0.1);
      p.high = 0;
    }
    if (!p.measure) p.cost = 0;
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.warn('context-lost', 'WebGL context lost — 3D paused until the browser restores it');
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    this.renderFailed = false;
    this.atmo.resetEnvironment();
  };

  private fallback: HTMLCanvasElement | null = null;
  /** 2D stand-in when WebGL is missing: the look's sky gradient, so the frame is not black. */
  private fallbackCanvas(): HTMLCanvasElement {
    if (this.fallback) return this.fallback;
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d');
    if (g) {
      const s = this.atmo.base;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#' + s.top.getHexString());
      grad.addColorStop(0.55, '#' + s.horizon.getHexString());
      grad.addColorStop(1, '#' + s.bottom.getHexString());
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 256);
    }
    this.fallback = c;
    return c;
  }

  private resolvePost(o: WorldOptions): PostPass[] {
    const list: PostPass[] = [];
    const push = (p: PostPass): void => {
      if (!list.includes(p)) list.push(p);
    };
    if (Array.isArray(o.post)) for (const p of o.post) push(oneOf(p, POST_NAMES, 'fxaa', this.warn, 'post pass'));
    else if (o.post !== undefined) this.warn('post:type', 'world({post}) expects an array, e.g. post: ["bloom"]');
    const s = this.style;
    if (s) {
      if (s.outline) push('outline');
      if (s.pixelate > 1) push('pixelate');
      if (s.bloom > 0) push('bloom');
    }
    if (o.bloom && !list.includes('bloom')) push('bloom');
    if (list.includes('ssao') && this.mobile) this.warn('ssao:mobile', 'ssao is heavy on phones — consider removing it');
    return list;
  }

  private setBackground(bg: unknown): void {
    if (bg === undefined || bg === null || bg === '') return;
    if (bg === 'transparent' || bg === 'none') {
      this.backgroundMode = 'transparent';
      this.atmo.dome.visible = false;
      this.scene.background = null;
      this.renderer?.setClearColor(0x000000, 0);
      return;
    }
    this.backgroundMode = 'color';
    this.atmo.dome.visible = false;
    this.scene.background = toColor(bg, '#000000', this.warn);
  }

  // ───────────────────────────── World3D API ─────────────────────────────

  /** Object3D, a character ({ object }) or a terrain ({ mesh }). */
  private resolveAny(obj: unknown): Object3D | null {
    const r = resolveObject(obj);
    if (r) return r;
    const mesh = obj && typeof obj === 'object' ? (obj as { mesh?: unknown }).mesh : undefined;
    return isObject3D(mesh) ? mesh : null;
  }

  add<T>(obj: T): T {
    const o = this.resolveAny(obj);
    if (!o) {
      this.warn('add:invalid', 'world.add() expects a THREE.Object3D (mesh, group, light…) or a character');
      return obj;
    }
    this.scene.add(o);
    return obj;
  }

  remove(obj: unknown): void {
    const o = this.resolveAny(obj);
    if (!o) return;
    o.removeFromParent();
    o.traverse((n) => {
      const cb = n.userData.cvOnRemove;
      if (typeof cb === 'function') {
        try {
          cb();
        } catch {
          /* ignore */
        }
      }
    });
    disposeObject(o);
  }

  onFrame(fn: (dt: number, t: number) => void): Off {
    if (typeof fn !== 'function') {
      this.warn('onFrame', 'world.onFrame(fn) expects a function');
      return () => undefined;
    }
    const entry = { fn, failed: false };
    this.frameFns.push(entry);
    return () => {
      const i = this.frameFns.indexOf(entry);
      if (i >= 0) this.frameFns.splice(i, 1);
    };
  }

  lights(preset: LightPreset): void {
    this.atmo.lightsEnabled = true;
    this.atmo.setLook(oneOf(dealias(preset, LIGHT_ALIASES), LIGHT_PRESETS, 'studio', this.warn, 'light preset'), true);
  }

  sky(opts: { preset?: SkyPreset; sunElevation?: number; sunAzimuth?: number; stars?: boolean; clouds?: boolean } = {}): void {
    const o = opts && typeof opts === 'object' ? opts : {};
    const preset = oneOf(dealias(o.preset, SKY_ALIASES), SKY_PRESETS, 'day', this.warn, 'sky preset');
    this.atmo.setSky(preset, {
      sunElevation: o.sunElevation !== undefined ? num(o.sunElevation, 30, -90, 90) : undefined,
      sunAzimuth: o.sunAzimuth !== undefined ? num(o.sunAzimuth, 0) : undefined,
      stars: o.stars,
      clouds: o.clouds,
    });
    if (this.backgroundMode !== 'transparent') {
      this.backgroundMode = 'dome';
      this.scene.background = null;
      this.atmo.dome.visible = true;
    }
  }

  ground(opts?: { size?: number; color?: string; material?: MaterialPreset; grid?: boolean }): unknown {
    return ground(this, this.atmo.look, opts ?? {});
  }

  terrain(opts?: Parameters<World3D['terrain']>[0]): Terrain {
    const t = createTerrain(this, opts ?? {});
    this.cameraMove.standOnGround();
    this.atmo.autoFog = true;
    this.atmo.fogScale = Math.min(1.6, Math.max(0.5, 200 / t.size));
    return t;
  }

  water(opts?: Parameters<World3D['water']>[0]): unknown {
    return createWater(this, opts ?? {});
  }

  trees(opts?: Parameters<World3D['trees']>[0]): unknown {
    return createTrees(this, opts ?? {});
  }

  rocks(opts?: Parameters<World3D['rocks']>[0]): unknown {
    return createRocks(this, opts ?? {});
  }

  grass(opts?: Parameters<World3D['grass']>[0]): unknown {
    return createGrass(this, opts ?? {});
  }

  clouds(opts?: Parameters<World3D['clouds']>[0]): unknown {
    return createClouds(this, opts ?? {});
  }

  stars(opts?: Parameters<World3D['stars']>[0]): unknown {
    return createStars(this, opts ?? {});
  }

  city(opts?: Parameters<World3D['city']>[0]): unknown {
    return createCity(this, opts ?? {});
  }

  material(preset: MaterialPreset | undefined, opts?: MaterialOptions): Material {
    return createMaterial(this, preset, opts ?? {});
  }

  box(opts?: Parameters<World3D['box']>[0]): Mesh {
    return box(this, opts ?? {});
  }

  sphere(opts?: Parameters<World3D['sphere']>[0]): Mesh {
    return sphere(this, opts ?? {});
  }

  cylinder(opts?: Parameters<World3D['cylinder']>[0]): Mesh {
    return cylinder(this, opts ?? {});
  }

  plane(opts?: Parameters<World3D['plane']>[0]): Mesh {
    return plane(this, opts ?? {});
  }

  text3d(text: string, opts?: Parameters<World3D['text3d']>[1]): Mesh {
    return text3d(this, text, opts ?? {});
  }

  character(spec?: Parameters<World3D['character']>[0]): Character3D {
    return createCharacter(this, spec ?? {});
  }

  particles(preset: Parameters<World3D['particles']>[0], opts?: Parameters<World3D['particles']>[1]): unknown {
    return createParticles(this, oneOf(preset, PARTICLE_PRESETS, 'dust', this.warn, 'particles preset'), opts ?? {});
  }

  weather(kind: Parameters<World3D['weather']>[0]): void {
    this.weatherCtl.set(oneOf(kind, WEATHER_KINDS, 'clear', this.warn, 'weather'));
  }

  dayNight(opts?: { cycle?: number; start?: number }): void {
    const o = opts ?? {};
    const cycle = num(o.cycle, 24, 0.5);
    const start = num(o.start, 0.3);
    this.atmo.startDayNight(cycle, start, this.k.clock?.time ?? 0);
    if (this.backgroundMode !== 'transparent' && this.backgroundMode !== 'color') this.atmo.dome.visible = true;
  }

  loadModel(asset: string): Promise<Object3D> {
    return loadModel(this, asset);
  }

  pick(clientX: number, clientY: number): unknown[] {
    const st = this.k.currentStage;
    if (!st || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return [];
    const p = st.toStage(clientX, clientY);
    const ndc = new Vector2((p.x / st.width) * 2 - 1, -((p.y / st.height) * 2 - 1));
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    return hits.filter((h) => !h.object.userData.cvInternal && h.object.visible && !(h.object as { isPoints?: boolean }).isPoints);
  }

  /** Extra: free the renderer and stop drawing (the world cannot be used afterwards). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offs) off();
    this.controls?.dispose();
    this.post?.dispose();
    this.atmo.dispose();
    disposeObject(this.scene);
    this.renderer?.dispose();
    worldCount = Math.max(0, worldCount - 1);
  }

  /** Extra: the stage this world draws into. */
  get stage(): StageInternal | null {
    return this.k.currentStage;
  }

  /** Extra: current background colour helper for features (fog/horizon colour). */
  get horizonColor(): Color {
    return this.atmo.live.horizon;
  }
}
