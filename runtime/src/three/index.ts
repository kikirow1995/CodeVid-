/**
 * Entry of codevid-3d.js (three.js r187 + the CodeVid 3D kit). Loaded after codevid.js:
 * reads the kernel from window.__CV_KERNEL__, exposes the full three namespace as
 * window.THREE (plus the addons the kit bundles anyway, so raw three.js code such as
 * `new THREE.OrbitControls(...)` works) and defines CV.three = { THREE, world(opts) }.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { ThreeApi, World3D, WorldOptions } from '../api';
import type { Kernel } from '../kernel';
import { makeWarn } from './util';
import { World } from './world';

const ADDONS = { OrbitControls, GLTFLoader, EffectComposer, RenderPass, UnrealBloomPass, OutputPass, RoomEnvironment, RoundedBoxGeometry, TextGeometry, FontLoader };

function install(k: Kernel): void {
  const warn = makeWarn(k);
  const ns: Record<string, unknown> = Object.assign({}, THREE, ADDONS);

  // window.THREE marks the piece as 3D the first time it is read (raw three.js usage).
  let value: unknown = ns;
  try {
    Object.defineProperty(window, 'THREE', {
      configurable: true,
      enumerable: true,
      get() {
        k.uses.three = true;
        return value;
      },
      set(v: unknown) {
        value = v;
      },
    });
  } catch {
    (window as unknown as { THREE: unknown }).THREE = ns;
  }

  const api: ThreeApi = {
    THREE: ns,
    world(opts?: WorldOptions): World3D {
      try {
        return new World(k, ns, opts ?? {}, warn);
      } catch (err) {
        k.reportError(err, 'runtime');
        throw err;
      }
    },
  };
  Object.freeze(api);

  try {
    k.define('three', api);
  } catch {
    // The CV object may already be finalized: attach directly as a fallback.
    const cv = (window as unknown as { CV?: Record<string, unknown> }).CV ?? (k.cv as unknown as Record<string, unknown>);
    try {
      Object.defineProperty(cv, 'three', { value: api, enumerable: true, configurable: false, writable: false });
    } catch {
      warn('define', 'could not define CV.three');
    }
  }
}

const kernel = typeof window !== 'undefined' ? window.__CV_KERNEL__ : undefined;
if (kernel) install(kernel);
else if (typeof console !== 'undefined') console.warn('[CV.three] codevid-3d.js needs the CodeVid runtime (window.__CV_KERNEL__ missing) — 3D kit not installed');
