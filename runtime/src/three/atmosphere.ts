/**
 * Atmosphere = lights + sky dome + fog + environment map, driven by one blendable state.
 *
 * base state  ← lights(preset) / sky({preset}) / world options
 * live state  ← base, or dayNight(t) when a cycle runs, then weather modifiers
 * The live state is a pure function of clock time, so every frame is deterministic; the
 * environment map is re-rendered from the state at quantised times only.
 */
import {
  BackSide,
  BoxGeometry,
  Color,
  CubeCamera,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Fog,
  HalfFloatType,
  HemisphereLight,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  Sphere,
  Texture,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSkyDome, createSkyMaterial, createSkyUniforms, type SkyUniforms } from './sky';
import { dirFrom, LOOKS, type LookDef, type LookName, type SkyPreset } from './looks';
import { clamp, smoothstep } from './util';

export class AtmoState {
  sunDir = new Vector3(0, 1, 0);
  lightDir = new Vector3(0, 1, 0);
  moonDir = new Vector3(0, 1, 0);
  sunColor = new Color();
  sunIntensity = 1;
  softness = 3;
  fillDir = new Vector3(1, 0, 0);
  fillColor = new Color();
  fillIntensity = 0;
  rimDir = new Vector3(0, 0, -1);
  rimColor = new Color();
  rimIntensity = 0;
  hemiSky = new Color();
  hemiGround = new Color();
  hemiIntensity = 1;
  envIntensity = 1;
  top = new Color();
  horizon = new Color();
  bottom = new Color();
  sunDisc = 0;
  sunGlow = 0;
  stars = 0;
  clouds = 0;
  moon = 0;
  cloudColor = new Color();
  cloudShade = new Color();
  fog = 0;
  exposure = 1;

  /** Lighting part of a look (sun, fill, rim, hemisphere, env, exposure). */
  setLighting(l: LookDef): this {
    dirFrom(l.sun.el, l.sun.az, this.sunDir);
    this.lightDir.copy(this.sunDir);
    this.moonDir.set(-this.sunDir.x, Math.abs(this.sunDir.y) + 0.35, -this.sunDir.z).normalize();
    this.sunColor.set(l.sun.color);
    this.sunIntensity = l.sun.intensity;
    this.softness = l.sun.softness;
    if (l.fill) {
      dirFrom(l.fill.el, l.fill.az, this.fillDir);
      this.fillColor.set(l.fill.color);
      this.fillIntensity = l.fill.intensity;
    } else this.fillIntensity = 0;
    if (l.rim) {
      dirFrom(l.rim.el, l.rim.az, this.rimDir);
      this.rimColor.set(l.rim.color);
      this.rimIntensity = l.rim.intensity;
    } else this.rimIntensity = 0;
    this.hemiSky.set(l.hemi.sky);
    this.hemiGround.set(l.hemi.ground);
    this.hemiIntensity = l.hemi.intensity;
    this.envIntensity = l.envIntensity;
    this.exposure = l.exposure;
    return this;
  }

  /** Sky part of a look (dome colours, disc, stars, clouds, fog density). */
  setSky(l: LookDef, showFeatures: boolean): this {
    const s = l.sky;
    this.top.set(s.top);
    this.horizon.set(s.horizon);
    this.bottom.set(s.bottom);
    this.sunDisc = showFeatures ? s.sunDisc : 0;
    this.sunGlow = showFeatures ? s.sunGlow : s.sunGlow * 0.35;
    this.stars = showFeatures ? s.stars : 0;
    this.clouds = showFeatures ? s.clouds : 0;
    this.moon = showFeatures ? s.moon : 0;
    this.cloudColor.set(s.cloudColor);
    this.cloudShade.set(s.cloudShade);
    this.fog = l.fog;
    return this;
  }

  copy(o: AtmoState): this {
    this.sunDir.copy(o.sunDir);
    this.lightDir.copy(o.lightDir);
    this.moonDir.copy(o.moonDir);
    this.sunColor.copy(o.sunColor);
    this.sunIntensity = o.sunIntensity;
    this.softness = o.softness;
    this.fillDir.copy(o.fillDir);
    this.fillColor.copy(o.fillColor);
    this.fillIntensity = o.fillIntensity;
    this.rimDir.copy(o.rimDir);
    this.rimColor.copy(o.rimColor);
    this.rimIntensity = o.rimIntensity;
    this.hemiSky.copy(o.hemiSky);
    this.hemiGround.copy(o.hemiGround);
    this.hemiIntensity = o.hemiIntensity;
    this.envIntensity = o.envIntensity;
    this.top.copy(o.top);
    this.horizon.copy(o.horizon);
    this.bottom.copy(o.bottom);
    this.sunDisc = o.sunDisc;
    this.sunGlow = o.sunGlow;
    this.stars = o.stars;
    this.clouds = o.clouds;
    this.moon = o.moon;
    this.cloudColor.copy(o.cloudColor);
    this.cloudShade.copy(o.cloudShade);
    this.fog = o.fog;
    this.exposure = o.exposure;
    return this;
  }

  /** this = mix(a, b, t) for colours/scalars (directions are set by the caller). */
  mix(a: AtmoState, b: AtmoState, t: number): this {
    const m = (x: number, y: number): number => x + (y - x) * t;
    this.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
    this.sunIntensity = m(a.sunIntensity, b.sunIntensity);
    this.softness = m(a.softness, b.softness);
    this.fillColor.copy(a.fillColor).lerp(b.fillColor, t);
    this.fillIntensity = m(a.fillIntensity, b.fillIntensity);
    this.rimColor.copy(a.rimColor).lerp(b.rimColor, t);
    this.rimIntensity = m(a.rimIntensity, b.rimIntensity);
    this.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
    this.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
    this.hemiIntensity = m(a.hemiIntensity, b.hemiIntensity);
    this.envIntensity = m(a.envIntensity, b.envIntensity);
    this.top.copy(a.top).lerp(b.top, t);
    this.horizon.copy(a.horizon).lerp(b.horizon, t);
    this.bottom.copy(a.bottom).lerp(b.bottom, t);
    this.sunDisc = m(a.sunDisc, b.sunDisc);
    this.sunGlow = m(a.sunGlow, b.sunGlow);
    this.stars = m(a.stars, b.stars);
    this.clouds = m(a.clouds, b.clouds);
    this.moon = m(a.moon, b.moon);
    this.cloudColor.copy(a.cloudColor).lerp(b.cloudColor, t);
    this.cloudShade.copy(a.cloudShade).lerp(b.cloudShade, t);
    this.fog = m(a.fog, b.fog);
    this.exposure = m(a.exposure, b.exposure);
    return this;
  }
}

/** Weather adjustments layered on top of the live state (weather.ts drives these). */
export interface WeatherMods {
  /** 0 = clear … 1 = fully overcast/dark storm sky. */
  gloom: number;
  /** Minimum cloud cover. */
  clouds: number;
  /** Extra FogExp2 density. */
  fog: number;
  /** Fog colour override blend (towards a grey-blue). */
  fogTint: Color;
  /** Lightning flash 0–1 (not baked into the environment map). */
  flash: number;
}

export interface DayNightSpec {
  cycle: number;
  start: number;
  t0: number;
}

interface Keyframe {
  el: number;
  state: AtmoState;
}

/** Environment maps of a sky that changes: how often at most (s), and how many for one day. */
const ENV_STEP = 0.5;
const ENV_PER_DAY = 40;

export class Atmosphere {
  readonly root = new Object3D();
  readonly hemi = new HemisphereLight('#ffffff', '#444444', 1);
  readonly sun = new DirectionalLight('#ffffff', 2);
  readonly fill = new DirectionalLight('#ffffff', 0);
  readonly rim = new DirectionalLight('#ffffff', 0);
  points: PointLight[] = [];
  readonly uniforms: SkyUniforms;
  readonly dome: Mesh;
  readonly base = new AtmoState();
  readonly live = new AtmoState();
  look: LookName = 'studio';
  lightsExplicit = false;
  lightsEnabled = true;
  sky: SkyPreset | null = null;
  dayNight: DayNightSpec | null = null;
  readonly weather: WeatherMods = { gloom: 0, clouds: 0, fog: 0, fogTint: new Color('#8a939e'), flash: 0 };
  /** Explicit fog from WorldOptions (null = automatic). */
  userFog: { color?: Color; near?: number; far?: number; density?: number } | null = null;
  /** Whether automatic fog is wanted (outdoor looks with a sky or terrain). */
  autoFog = false;
  /** Fog density scale (terrain size dependent). */
  fogScale = 1;

  private readonly envScene = new Scene();
  private readonly envUniforms: SkyUniforms;
  private readonly envState = new AtmoState();
  private envMode: 'room' | 'sky' | 'neon' | 'studio' | null = null;
  private envKey = '';
  /** Time slot the sky's map was made for; NaN = make it anew. */
  private envSlot = NaN;
  private envTarget: WebGLCubeRenderTarget | null = null;
  private pmrem: PMREMGenerator | null = null;
  private skyCube: { target: WebGLCubeRenderTarget; camera: CubeCamera } | null = null;
  private keyframes: Keyframe[] | null = null;
  private readonly tmpA = new AtmoState();

  constructor(
    private readonly scene: Scene,
    time: { value: number },
    shadowMapSize: number,
  ) {
    this.uniforms = createSkyUniforms();
    this.uniforms.uTime = time;
    this.dome = createSkyDome(createSkyMaterial(this.uniforms));
    this.envUniforms = createSkyUniforms();
    this.envUniforms.uTime = time;
    this.envScene.add(createSkyDome(createSkyMaterial(this.envUniforms)));

    this.root.name = 'cv:lights';
    this.root.userData.cvInternal = true;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.root.add(this.hemi, this.sun, this.sun.target, this.fill, this.fill.target, this.rim, this.rim.target);
    scene.add(this.root, this.dome);
    this.setLook('studio', false);
  }

  /** Apply a light preset (keeps the current sky if one was set). */
  setLook(name: LookName, explicit: boolean): void {
    const look = LOOKS[name];
    this.look = name;
    if (explicit) this.lightsExplicit = true;
    // A visible sky owns the sun position; the preset only changes light colours/levels.
    const skySun = this.sky ? this.base.sunDir.clone() : null;
    this.base.setLighting(look);
    if (skySun) {
      this.base.sunDir.copy(skySun);
      this.alignSunToSky();
    } else this.base.setSky(look, false);
    this.setPoints(look);
    this.autoFog = this.autoFog || look.outdoor;
    this.keyframes = null;
    this.envSlot = NaN;
  }

  setSky(preset: SkyPreset, opts: { sunElevation?: number; sunAzimuth?: number; stars?: boolean; clouds?: boolean }): void {
    const look = LOOKS[preset];
    this.sky = preset;
    this.base.setSky(look, true);
    if (!this.lightsExplicit) {
      this.base.setLighting(look);
      this.setPoints(look);
      this.look = preset;
    }
    if (opts.sunElevation !== undefined || opts.sunAzimuth !== undefined) {
      dirFrom(opts.sunElevation ?? look.sun.el, opts.sunAzimuth ?? look.sun.az, this.base.sunDir);
    } else dirFrom(look.sun.el, look.sun.az, this.base.sunDir);
    if (opts.stars !== undefined) this.base.stars = opts.stars ? Math.max(this.base.stars, 0.9) : 0;
    if (opts.clouds !== undefined) this.base.clouds = opts.clouds ? Math.max(this.base.clouds, 0.4) : 0;
    this.alignSunToSky();
    this.autoFog = true;
    this.envSlot = NaN;
  }

  /** The shadow-casting light follows the visible sun (or the moon when the sun is down). */
  private alignSunToSky(): void {
    const b = this.base;
    if (b.sunDir.y > -0.02) {
      b.lightDir.copy(b.sunDir);
      if (b.lightDir.y < 0.06) b.lightDir.setY(0.06).normalize();
    } else {
      b.moonDir.set(-b.sunDir.x, Math.max(0.35, -b.sunDir.y), -b.sunDir.z).normalize();
      b.lightDir.copy(b.moonDir);
    }
  }

  private setPoints(look: LookDef): void {
    for (const p of this.points) {
      this.root.remove(p);
      p.dispose();
    }
    this.points = (look.points ?? []).map((d) => {
      const p = new PointLight(d.color, d.intensity, d.distance, 2);
      p.position.set(d.pos[0], d.pos[1], d.pos[2]);
      p.userData.cvBaseIntensity = d.intensity;
      this.root.add(p);
      return p;
    });
  }

  startDayNight(cycle: number, start: number, t0: number): void {
    this.dayNight = { cycle, start, t0 };
    this.autoFog = true;
    this.envSlot = NaN;
    if (!this.keyframes) this.keyframes = buildKeyframes();
  }

  /** Live state at clock time t (pure). */
  evaluate(t: number, out: AtmoState, withFlash: boolean): AtmoState {
    if (this.dayNight && this.keyframes) evalDayNight(this.dayNight, this.keyframes, t, out, this.tmpA);
    else out.copy(this.base);
    const w = this.weather;
    if (w.gloom > 0 || w.clouds > 0 || w.fog > 0) {
      const g = clamp(w.gloom, 0, 1);
      out.clouds = Math.max(out.clouds, w.clouds);
      const grey = this.tmpA.top.setRGB(0.16, 0.18, 0.21);
      out.top.lerp(grey, g * 0.75);
      out.horizon.lerp(grey.setRGB(0.32, 0.35, 0.39), g * 0.7);
      // The fog colour is the horizon colour, so distant objects melt into the sky.
      out.horizon.lerp(w.fogTint, g * 0.5);
      out.cloudColor.lerp(grey.setRGB(0.42, 0.45, 0.5), g * 0.8);
      out.cloudShade.lerp(grey.setRGB(0.12, 0.13, 0.15), g * 0.8);
      // Thick fog washes the whole sky (and its clouds) towards the fog colour.
      const haze = clamp(w.fog * 28, 0, 0.88);
      out.top.lerp(out.horizon, haze);
      out.bottom.lerp(out.horizon, haze);
      out.cloudColor.lerp(out.horizon, haze);
      out.cloudShade.lerp(out.horizon, haze);
      const hide = Math.max(g, haze);
      out.sunIntensity *= 1 - g * 0.85;
      out.sunDisc *= 1 - hide;
      out.sunGlow *= 1 - g * 0.85;
      out.stars *= 1 - hide;
      out.moon *= 1 - hide;
      out.hemiIntensity *= 1 - g * 0.4;
      out.hemiSky.lerp(grey.setRGB(0.62, 0.66, 0.72), g * 0.5);
      out.envIntensity *= 1 - g * 0.3;
      out.exposure *= 1 - g * 0.1;
      out.fog += w.fog;
    }
    if (withFlash && w.flash > 0) {
      const f = w.flash;
      out.hemiIntensity += f * 4;
      out.hemiSky.lerp(this.tmpA.hemiSky.setRGB(0.85, 0.9, 1), f);
      out.top.lerp(this.tmpA.top.setRGB(0.55, 0.6, 0.72), f * 0.8);
      out.horizon.lerp(this.tmpA.horizon.setRGB(0.75, 0.8, 0.92), f * 0.8);
      out.cloudColor.lerp(this.tmpA.cloudColor.setRGB(0.9, 0.93, 1), f);
    }
    return out;
  }

  /** Write the live state into lights, dome, fog. `focus` is where the camera looks. */
  apply(t: number, focus: Vector3): void {
    const s = this.evaluate(t, this.live, true);
    const on = this.lightsEnabled;
    this.hemi.visible = on;
    this.hemi.color.copy(s.hemiSky);
    this.hemi.groundColor.copy(s.hemiGround);
    this.hemi.intensity = s.hemiIntensity;
    this.sun.visible = on;
    this.sun.color.copy(s.sunColor);
    this.sun.intensity = s.sunIntensity;
    this.sun.shadow.radius = s.softness;
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(s.lightDir, 60);
    this.fill.visible = on && s.fillIntensity > 0.001;
    this.fill.color.copy(s.fillColor);
    this.fill.intensity = s.fillIntensity;
    this.fill.target.position.copy(focus);
    this.fill.position.copy(focus).addScaledVector(s.fillDir, 50);
    this.rim.visible = on && s.rimIntensity > 0.001;
    this.rim.color.copy(s.rimColor);
    this.rim.intensity = s.rimIntensity;
    this.rim.target.position.copy(focus);
    this.rim.position.copy(focus).addScaledVector(s.rimDir, 50);
    for (const p of this.points) p.visible = on;

    const u = this.uniforms;
    writeSkyUniforms(u, s);

    this.scene.environmentIntensity = s.envIntensity;
    this.applyFog(s);
  }

  private applyFog(s: AtmoState): void {
    const uf = this.userFog;
    const scene = this.scene;
    if (uf) {
      const color = uf.color ?? s.horizon;
      if (uf.density !== undefined || uf.near === undefined) {
        if (!(scene.fog instanceof FogExp2)) scene.fog = new FogExp2(color.getHex(), 0);
        (scene.fog as FogExp2).color.copy(color);
        (scene.fog as FogExp2).density = (uf.density ?? 0.012) + this.weather.fog;
      } else {
        if (!(scene.fog instanceof Fog)) scene.fog = new Fog(color.getHex(), uf.near, uf.far ?? 200);
        const f = scene.fog as Fog;
        f.color.copy(color);
        f.near = uf.near * (1 - clamp(this.weather.fog * 40, 0, 0.8));
        f.far = (uf.far ?? 200) * (1 - clamp(this.weather.fog * 40, 0, 0.8));
      }
      return;
    }
    // Automatic fog is always an exp2 fog (density 0 = off) so shaders never recompile.
    if (!(scene.fog instanceof FogExp2)) scene.fog = new FogExp2(0x000000, 0);
    const fog = scene.fog as FogExp2;
    fog.color.copy(s.horizon);
    fog.density = this.autoFog ? s.fog * this.fogScale : this.weather.fog;
  }

  /** Re-render the environment map when its source state changed (call before rendering). */
  updateEnvironment(renderer: WebGLRenderer, t: number): void {
    const look = LOOKS[this.look];
    const mode: 'room' | 'sky' | 'neon' | 'studio' = this.sky || this.dayNight ? 'sky' : look.env;
    let key: string = mode;
    if (mode === 'sky') {
      const step = this.dayNight ? clamp(this.dayNight.cycle / ENV_PER_DAY, ENV_STEP, 4) : ENV_STEP;
      const slot = Math.floor(t / step);
      if (slot === this.envSlot && this.envMode === 'sky') return;
      this.envSlot = slot;
      const s = this.evaluate(slot * step, this.envState, false);
      key = 'sky:' + envSignature(s);
      if (key === this.envKey) return;
      writeSkyUniforms(this.envUniforms, s);
    } else if (key === this.envKey) return;
    this.envKey = key;
    this.envMode = mode;
    try {
      this.pmrem ??= new PMREMGenerator(renderer);
      if (mode === 'sky') this.envTarget = this.skyEnvironment(renderer, this.pmrem);
      else {
        const source = mode === 'room' ? new RoomEnvironment() : mode === 'neon' ? neonEnvironment() : studioEnvironment();
        const next = this.pmrem.fromScene(source, mode === 'studio' ? 0.02 : 0.04, 0.1, 200);
        disposeScene(source);
        this.envTarget?.dispose();
        this.envTarget = next;
      }
      this.scene.environment = this.envTarget.texture as Texture;
    } catch {
      this.scene.environment = null;
    }
  }

  /** The sky changes while a piece runs, so its maps are drawn over and over into the same textures. */
  private skyEnvironment(renderer: WebGLRenderer, pmrem: PMREMGenerator): WebGLCubeRenderTarget {
    if (!this.skyCube) {
      const target = new WebGLCubeRenderTarget(256, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, depthBuffer: false });
      this.skyCube = { target, camera: new CubeCamera(0.1, 200, target) };
    }
    this.skyCube.camera.update(renderer, this.envScene);
    return pmrem.fromCubemap(this.skyCube.target.texture, this.envTarget);
  }

  /** Fit the sun's orthographic shadow camera around the visible casters near `focus`. */
  fitShadows(scene: Scene, focus: Vector3, radiusHint: number): void {
    const cam = this.sun.shadow.camera;
    const r = fitCasterSphere(scene, focus, radiusHint, this.tmpSphere);
    const radius = Math.max(2, Math.ceil(r.radius / 2) * 2);
    const center = r.center;
    // Snap the centre to shadow texels (in the light's plane) to avoid shimmering.
    const texel = (2 * radius) / this.sun.shadow.mapSize.x;
    center.x = Math.round(center.x / texel) * texel;
    center.y = Math.round(center.y / texel) * texel;
    center.z = Math.round(center.z / texel) * texel;
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(this.live.lightDir, radius + 40);
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 1;
    cam.far = 2 * radius + 80;
    cam.updateProjectionMatrix();
    // Normal-offset bias in shadow texels, widened for the PCF footprint and for grazing suns:
    // low suns (sunset looks, toon terminators) otherwise stripe lit surfaces with acne.
    const grazing = 1 - Math.min(1, Math.abs(this.live.lightDir.y));
    this.sun.shadow.normalBias = clamp(texel * (1 + 0.5 * this.sun.shadow.radius) * (1.2 + 2.5 * grazing), 0.01, 0.2);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();
  }

  private readonly tmpSphere = new Sphere();

  /** After a WebGL context restore: render targets are gone, regenerate on next frame. */
  resetEnvironment(): void {
    this.envKey = '';
    this.envSlot = NaN;
    this.envTarget = null;
    this.pmrem = null;
    this.skyCube = null;
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.pmrem?.dispose();
    this.skyCube?.target.dispose();
    for (const p of this.points) p.dispose();
    this.sun.dispose();
  }

  get environmentMode(): string | null {
    return this.envMode;
  }
}

function writeSkyUniforms(u: SkyUniforms, s: AtmoState): void {
  u.uTop.value.copy(s.top);
  u.uHorizon.value.copy(s.horizon);
  u.uBottom.value.copy(s.bottom);
  u.uSunDir.value.copy(s.sunDir);
  u.uSunColor.value.copy(s.sunColor);
  u.uSunDisc.value = s.sunDisc;
  u.uSunGlow.value = s.sunGlow;
  u.uMoonDir.value.copy(s.moonDir);
  u.uMoon.value = s.moon;
  u.uStars.value = s.stars;
  u.uClouds.value = s.clouds;
  u.uCloudColor.value.copy(s.cloudColor);
  u.uCloudShade.value.copy(s.cloudShade);
}

function envSignature(s: AtmoState): string {
  const q = (v: number): number => Math.round(v * 40);
  return [
    s.top.r, s.top.g, s.top.b, s.horizon.r, s.horizon.g, s.horizon.b, s.bottom.r, s.bottom.g, s.bottom.b,
    s.sunDir.x, s.sunDir.y, s.sunDir.z, s.sunColor.r * s.sunDisc, s.sunGlow, s.clouds, s.moon,
  ].map(q).join(',');
}

const scratchSphere = new Sphere();
const scratchV = new Vector3();

/** Bounding sphere of shadow casters, limited to a sphere of `limit` around `focus`. */
function fitCasterSphere(scene: Scene, focus: Vector3, limit: number, out: Sphere): Sphere {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  scene.traverseVisible((o) => {
    const m = o as Mesh & { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; computeBoundingSphere?: () => void; boundingSphere?: Sphere | null };
    if (!(m as { isMesh?: boolean }).isMesh || !m.castShadow || m.userData.cvShadowIgnore) return;
    let s: Sphere | null | undefined;
    if (m.isInstancedMesh || m.isSkinnedMesh) {
      if (!m.boundingSphere) m.computeBoundingSphere?.();
      s = m.boundingSphere;
    } else {
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      s = m.geometry.boundingSphere;
    }
    if (!s) return;
    scratchSphere.copy(s).applyMatrix4(m.matrixWorld);
    const c = scratchSphere.center;
    const r = scratchSphere.radius;
    // Ignore casters entirely outside the focus region.
    if (c.distanceTo(focus) - r > limit) return;
    minX = Math.min(minX, c.x - r);
    minY = Math.min(minY, c.y - r);
    minZ = Math.min(minZ, c.z - r);
    maxX = Math.max(maxX, c.x + r);
    maxY = Math.max(maxY, c.y + r);
    maxZ = Math.max(maxZ, c.z + r);
  });
  if (minX === Infinity) {
    out.center.copy(focus);
    out.radius = 5;
    return out;
  }
  // Clamp the box to the focus cube.
  minX = Math.max(minX, focus.x - limit);
  minY = Math.max(minY, focus.y - limit);
  minZ = Math.max(minZ, focus.z - limit);
  maxX = Math.min(maxX, focus.x + limit);
  maxY = Math.min(maxY, focus.y + limit);
  maxZ = Math.min(maxZ, focus.z + limit);
  out.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  out.radius = scratchV.set(maxX - minX, maxY - minY, maxZ - minZ).length() / 2 + 0.5;
  return out;
}

/** Dark room with coloured light panels: neon reflections on chrome/metal/glass. */
function neonEnvironment(): Scene {
  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const room = new Mesh(box, new MeshStandardMaterial({ color: '#05030a', side: BackSide }));
  room.scale.set(30, 16, 30);
  scene.add(room);
  const panels: [string, number, [number, number, number], [number, number, number]][] = [
    ['#ff2fd0', 6, [-9, 3, -6], [0.4, 6, 8]],
    ['#21e6ff', 6, [9, 2, 4], [0.4, 5, 10]],
    ['#8b5cff', 4, [0, 7.5, -4], [10, 0.4, 3]],
    ['#ffb347', 2.5, [3, -2, -14], [8, 2, 0.4]],
  ];
  for (const [color, power, pos, size] of panels) {
    const m = new Mesh(box, new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }));
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(size[0], size[1], size[2]);
    scene.add(m);
  }
  return scene;
}

/**
 * Photo-studio environment: a dark cyclorama lit by softboxes placed where the studio look's
 * key, fill and rim lights are, plus a big overhead panel. Chrome and glossy surfaces then
 * show crisp light strips against dark surroundings (RoomEnvironment's bright walls would
 * turn chrome milky white).
 */
function studioEnvironment(): Scene {
  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const room = new Mesh(box, new MeshBasicMaterial({ color: '#0f1013', side: BackSide }));
  room.scale.set(36, 18, 36);
  room.position.y = 6;
  scene.add(room);
  const floor = new Mesh(box, new MeshBasicMaterial({ color: '#25262b' }));
  floor.scale.set(36, 0.2, 36);
  floor.position.y = -2.9;
  scene.add(floor);
  const plane = new PlaneGeometry(1, 1);
  const panels: [number, [number, number, number], [number, number]][] = [
    [7, [-6.5, 8, 7.5], [6, 4.5]], // key softbox (front left, high)
    [2.2, [11, 3.6, 5.5], [5, 6]], // fill (right)
    [9, [-7, 4.5, -10], [1.2, 9]], // rim strips (behind, both sides)
    [9, [7, 4.5, -10], [1.2, 9]],
    [2.6, [0, 12, 0], [10, 10]], // overhead
    // Broad front panel behind the camera (lights faces that face it). It reaches down to the
    // horizon so flat chrome/gold faces seen at eye level (3D titles) reflect it instead of the
    // dark wall below it.
    [1.6, [0, 3.2, 15], [14, 7]],
  ];
  for (const [power, pos, size] of panels) {
    const m = new Mesh(plane, new MeshBasicMaterial({ color: new Color(1, 0.985, 0.96).multiplyScalar(power), side: DoubleSide }));
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(size[0], size[1], 1);
    m.lookAt(0, 1, 0);
    scene.add(m);
  }
  return scene;
}

function disposeScene(scene: Scene): void {
  scene.traverse((o) => {
    const m = o as Mesh;
    m.geometry?.dispose();
    const mat = m.material as { dispose?: () => void } | undefined;
    mat?.dispose?.();
  });
}

// ───────────────────────────── day/night cycle ─────────────────────────────

function buildKeyframes(): Keyframe[] {
  const mk = (light: LookName, sky: LookName): AtmoState => new AtmoState().setLighting(LOOKS[light]).setSky(LOOKS[sky], true);
  const night = mk('night', 'night');
  const twilight = mk('twilight', 'twilight');
  const sunset = mk('sunset', 'sunset');
  const golden = mk('golden', 'golden');
  const noon = mk('noon', 'noon');
  // Elevations in degrees of the sun for each keyframe.
  return [
    { el: -14, state: night },
    { el: -5, state: twilight },
    { el: 3, state: sunset },
    { el: 14, state: golden },
    { el: 38, state: noon },
  ];
}

/**
 * phase 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. Sun rises in the east (-X),
 * sets in the west (+X); the moon is opposite.
 */
function evalDayNight(spec: DayNightSpec, keys: Keyframe[], t: number, out: AtmoState, tmp: AtmoState): void {
  const phase = (((spec.start + (t - spec.t0) / spec.cycle) % 1) + 1) % 1;
  const ang = (phase - 0.25) * Math.PI * 2;
  const maxEl = 62 * (Math.PI / 180);
  const el = Math.asin(Math.sin(ang) * Math.sin(maxEl));
  // Arc across the sky in front of the default camera (-Z): east (-X) → high → west (+X).
  const az = -Math.cos(ang) * 1.35;
  out.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  const elDeg = (el * 180) / Math.PI;

  let i = 0;
  while (i < keys.length - 2 && elDeg > keys[i + 1].el) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const f = smoothstep(a.el, b.el, elDeg);
  out.mix(a.state, b.state, f);
  out.fillDir.copy(a.state.fillDir);
  out.rimDir.copy(a.state.rimDir);
  out.moonDir.set(-out.sunDir.x, -out.sunDir.y, -out.sunDir.z);
  if (out.moonDir.y < 0.12) out.moonDir.setY(0.12);
  out.moonDir.normalize();

  // Directional light: the sun while up, the moon at night, dipping through twilight.
  if (elDeg > -3) {
    out.lightDir.copy(out.sunDir);
    if (out.lightDir.y < 0.07) out.lightDir.setY(0.07).normalize();
    out.sunIntensity *= smoothstep(-3, 2, elDeg);
  } else {
    out.lightDir.copy(out.moonDir);
    tmp.copy(keys[0].state);
    out.sunColor.copy(tmp.sunColor);
    out.sunIntensity = tmp.sunIntensity * smoothstep(-6, -12, elDeg);
  }
  out.sunDisc = smoothstep(-2, 1, elDeg);
  out.moon = smoothstep(-4, -10, elDeg);
  out.stars = smoothstep(-2, -10, elDeg);
}
