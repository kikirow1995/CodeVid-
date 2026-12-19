/**
 * glTF / GLB loading from project assets (no network: the asset's bytes are parsed
 * directly; external .bin / texture files resolve to other project assets). Animations run
 * on an AnimationMixer driven by the CV clock. Failures warn once and resolve to an empty
 * placeholder group so the rest of the scene keeps working.
 */
import { AnimationMixer, Box3, Group, LoadingManager, LoopOnce, LoopRepeat, Vector3, type AnimationAction, type AnimationClip, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { WorldCtx } from './context';
import { num } from './util';

/** Helpers attached to every loaded model (and to placeholders, as no-ops). */
export interface ModelExtras {
  /** Animation clips in the file. */
  clips: AnimationClip[];
  /** Play a clip by name (default: the first), cross-fading from the current one. */
  play(name?: string, opts?: { loop?: boolean; fade?: number; speed?: number }): void;
  /** Scale uniformly so the largest side equals `size`, centred on x/z, resting on y = 0. */
  fit(size?: number): Object3D;
}

export type LoadedModel = Object3D & ModelExtras;

export function loadModel(ctx: WorldCtx, asset: string): Promise<LoadedModel> {
  const k = ctx.k;
  const name = typeof asset === 'string' ? asset : '';
  const placeholder = (why: string): LoadedModel => {
    ctx.warn(`model:${name}`, `loadModel("${name}"): ${why} — using an empty placeholder`);
    const g = decorate(ctx, new Group(), []);
    g.name = `model:missing:${name}`;
    ctx.addObject(g);
    return g;
  };
  const rec = name ? k.assets.get(name) : undefined;
  if (!rec) return Promise.resolve(placeholder(name ? 'asset not found in the project' : 'expects an asset file name'));

  const manager = new LoadingManager();
  // Relative references inside a .gltf (buffers, textures) map to other project assets.
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/.test(url)) return url;
    const file = decodeURIComponent(url.split(/[?#]/)[0]);
    const hit = k.assets.get(file) ?? k.assets.get(file.split('/').pop() ?? file);
    return hit ? hit.url : url;
  });
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);

  const p = new Promise<LoadedModel>((resolve) => {
    try {
      const data: ArrayBuffer | string = /\.gltf$/i.test(rec.name) ? new TextDecoder().decode(rec.buffer) : rec.buffer;
      loader.parse(
        data,
        '',
        (gltf) => {
          const root = gltf.scene ?? new Group();
          root.name = root.name || `model:${name}`;
          const model = decorate(ctx, root, gltf.animations ?? []);
          if (model.clips.length) model.play();
          ctx.addObject(model);
          resolve(model);
        },
        (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          resolve(placeholder(/draco/i.test(msg) ? 'Draco-compressed models are not supported (re-export without Draco, or with meshopt)' : /ktx2/i.test(msg) ? 'KTX2 textures are not supported (use PNG/JPEG/WebP)' : msg));
        },
      );
    } catch (err) {
      resolve(placeholder(err instanceof Error ? err.message : String(err)));
    }
  });
  k.hold(p, `three: model ${name}`);
  return p;
}

function decorate(ctx: WorldCtx, root: Object3D, clips: AnimationClip[]): LoadedModel {
  const model = root as LoadedModel;
  let mixer: AnimationMixer | null = null;
  let current: AnimationAction | null = null;
  let t0 = ctx.now();
  let last = t0;
  let off: (() => void) | null = null;

  model.clips = clips;
  model.play = (clipName?: string, opts: { loop?: boolean; fade?: number; speed?: number } = {}) => {
    if (!clips.length) return;
    const clip = clipName === undefined ? clips[0] : clips.find((c) => c.name === clipName) ?? clips.find((c) => c.name.toLowerCase().includes(String(clipName).toLowerCase()));
    if (!clip) {
      ctx.warn(`clip:${clipName}`, `model has no animation "${String(clipName)}" (has: ${clips.map((c) => c.name).join(', ')})`);
      return;
    }
    if (!mixer) {
      mixer = new AnimationMixer(root);
      t0 = ctx.now();
      last = t0;
      off = ctx.addTicker((_dt, t) => {
        if (!mixer) return;
        // Clock-driven: step forward normally, re-seek when the clock jumps back (loop/seek).
        if (t < last) mixer.setTime(t - t0);
        else mixer.update(t - last);
        last = t;
      });
      root.userData.cvOnRemove = () => {
        off?.();
        mixer?.stopAllAction();
        mixer = null;
      };
    }
    const next = mixer.clipAction(clip);
    next.setLoop(opts.loop === false ? LoopOnce : LoopRepeat, Infinity);
    next.clampWhenFinished = opts.loop === false;
    next.timeScale = num(opts.speed, 1, -10, 10);
    next.reset().play();
    const fade = num(opts.fade, 0.3, 0, 10);
    if (current && current !== next && fade > 0) next.crossFadeFrom(current, fade, true);
    else if (current && current !== next) current.stop();
    current = next;
  };
  model.fit = (size?: number) => {
    const target = num(size, 1, 1e-6);
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root);
    if (box.isEmpty()) return root;
    const dim = box.getSize(new Vector3());
    const s = target / Math.max(dim.x, dim.y, dim.z, 1e-6);
    root.scale.multiplyScalar(s);
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    const c = box.getCenter(new Vector3());
    root.position.x -= c.x;
    root.position.z -= c.z;
    root.position.y -= box.min.y;
    return root;
  };
  return model;
}
