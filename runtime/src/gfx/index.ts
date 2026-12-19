import type { LayerName, Node2D, ParticleOptions, ParticlePreset, ShapeKind, ShapeOptions, SpriteOptions } from '../api';
import type { Kernel } from '../kernel';
import { Camera } from './camera';
import { Captions } from './captions';
import { Gfx } from './context';
import { CustomNode } from './display/custom';
import { GroupNode } from './display/group';
import { DisplayList } from './display/list';
import { applyNodeOpts, type NodeOpts } from './display/node';
import { ShapeNodeImpl } from './display/shape';
import { SpriteNodeImpl } from './display/sprite';
import { Draw, type DrawDeps } from './draw/api';
import { Backdrops } from './draw/backdrop';
import { ImageResolver } from './draw/image';
import { TextEngine } from './draw/text-layout';
import { Fonts } from './fonts';
import { EmitterNode, type EmitterOpts } from './particles/emitter';
import { Scenes } from './scenes';
import { TextApiImpl } from './text/api';

type NodeFactoryOpts = NodeOpts & { layer?: LayerName; update?: (dt: number, t: number) => void };

/**
 * gfx module: CV.{draw, fonts, text, add, remove, group, shape, sprite, node, particles, camera,
 * scenes, captions}; provides k.services.gfx (movie composer) and k.services.captions.
 */
export function installGfx(k: Kernel): void {
  const gfx = new Gfx(k);
  const text = new TextEngine(gfx);
  const fonts = new Fonts(gfx);
  const images = new ImageResolver(gfx);
  const backdrops = new Backdrops(gfx);
  const deps: DrawDeps = { gfx, text, fonts, images, backdrops };
  const draw = new Draw(deps);
  const camera = new Camera(gfx);
  const dl = new DisplayList(gfx, camera);
  const textApi = new TextApiImpl(deps, dl);
  const scenes = new Scenes(gfx);
  const captions = new Captions(gfx, text, fonts);

  dl.install();
  camera.install();
  scenes.install();
  captions.install();

  const objOpts = <T extends object>(o: unknown, what: string): T => {
    if (o === undefined || o === null) return {} as T;
    if (typeof o === 'object') return o as T;
    gfx.warn('opts:' + what, `${what}: options must be an object — using defaults`);
    return {} as T;
  };

  const add = <T extends Node2D>(node: T, layer?: LayerName): T => dl.attach(node, dl.layerOf(layer, 'world'));

  const remove = (node: Node2D): void => {
    if (!node || typeof node !== 'object') {
      gfx.warn('remove:invalid', 'CV.remove(node) expects a node');
      return;
    }
    dl.detach(node);
  };

  const group = (opts?: NodeFactoryOpts) => {
    const o = objOpts<NodeFactoryOpts>(opts, 'CV.group');
    const g = new GroupNode(dl);
    applyNodeOpts(g, o);
    return dl.attach(g, dl.layerOf(o.layer, 'world'));
  };

  const shape = (kind: ShapeKind, opts?: ShapeOptions) => {
    const o = objOpts<ShapeOptions>(opts, 'CV.shape');
    const s = new ShapeNodeImpl(gfx, kind, o);
    return dl.attach(s, dl.layerOf(o.layer, 'world'));
  };

  const sprite = (source: string | CanvasImageSource, opts?: SpriteOptions) => {
    const o = objOpts<SpriteOptions>(opts, 'CV.sprite');
    const s = new SpriteNodeImpl(gfx, images, source, o);
    return dl.attach(s, dl.layerOf(o.layer, 'world'));
  };

  const node = (fn: (ctx: CanvasRenderingContext2D, t: number) => void, opts?: NodeFactoryOpts): Node2D => {
    const o = objOpts<NodeFactoryOpts>(opts, 'CV.node');
    const n = new CustomNode(fn, gfx);
    applyNodeOpts(n, o);
    if (typeof o.update === 'function') n.update = o.update;
    return dl.attach(n, dl.layerOf(o.layer, 'world'));
  };

  const particles = (preset: ParticlePreset | Partial<ParticleOptions>, opts?: Partial<ParticleOptions> & { x?: number; y?: number; layer?: LayerName; z?: number; autoStart?: boolean }) => {
    const o = objOpts<EmitterOpts>(opts, 'CV.particles');
    const e = new EmitterNode(gfx, { gfx, images }, preset, o);
    const layer = o.layer ?? (preset && typeof preset === 'object' ? (preset as EmitterOpts).layer : undefined);
    return dl.attach(e, dl.layerOf(layer, e.defaultLayer));
  };

  k.define('draw', draw);
  k.define('fonts', fonts);
  k.define('text', textApi);
  k.define('add', add);
  k.define('remove', remove);
  k.define('group', group);
  k.define('shape', shape);
  k.define('sprite', sprite);
  k.define('node', node);
  k.define('particles', particles);
  k.define('camera', camera);
  k.define('scenes', scenes);
  k.define('captions', captions);

  k.services.gfx = {
    renderNode: (ctx, n, t) => dl.renderNode(ctx, n, t),
    updateNode: (n, dt, t) => dl.updateNode(n, dt, t),
    detach: (n) => dl.detach(n),
  };
  k.services.captions = captions;
}
