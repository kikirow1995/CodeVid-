/**
 * CV.character — procedural vector cartoon characters.
 *
 * The node lives on a display-list layer ('world' by default) when the gfx module is present;
 * without gfx it draws itself from its own phase handlers so characters still work.
 */
import type { CharacterSpec, LayerName, VoiceApi } from '../../api';
import { ORDER, UPDATE_ORDER, type Kernel } from '../../kernel';
import { isObj, pick, toNum, type Warn } from '../util/validate';
import { resolveLook } from './look';
import { CharacterNode, type CharacterHost } from './node';

const LAYERS: readonly LayerName[] = ['background', 'world', 'fx', 'ui'];
const LAYER_ORDER: Record<LayerName, number> = { background: ORDER.background, world: ORDER.world, fx: ORDER.fx, ui: ORDER.ui };

/** Kernel-backed services a character uses (voice, lip-sync levels, captions, errors). */
export function characterHost(k: Kernel, warn: Warn): CharacterHost {
  return {
    now: () => k.clock.time,
    warn,
    say(text, opts) {
      const voice = (k.cv as { voice?: VoiceApi }).voice;
      if (!voice || typeof voice.say !== 'function') return undefined;
      return voice.say(text, opts);
    },
    voiceLevel(speaker) {
      const fn = k.services.voiceLevel;
      if (!fn) return 0;
      const v = fn(speaker);
      return Number.isFinite(v) ? v : 0;
    },
    caption(text, start, end) {
      const captions = k.services.captions || (k.cv as { captions?: { add(t: string, s: number, e: number): void } }).captions;
      try {
        captions?.add(text, start, end);
      } catch (err) {
        k.reportError(err, 'runtime');
      }
    },
    detach(node) {
      // Leave the display list when destroyed (gfx also skips destroyed nodes; this frees them early).
      try {
        k.services.gfx?.detach(node);
      } catch {
        /* not attached */
      }
    },
    reportError: (err) => k.reportError(err, 'runtime'),
  };
}

/** Build a character node without attaching it anywhere (the movie composer renders it itself). */
export function makeCharacterNode(k: Kernel, spec: unknown, warn: Warn): CharacterNode {
  const raw = isObj(spec) ? spec : {};
  if (spec !== undefined && !isObj(spec)) warn('char-spec', 'CV.character(spec): spec should be an object like {species:"cat", style:"cartoon"} — using defaults.');
  const style = k.services.styles?.current?.();
  const look = resolveLook(raw, warn, { baseSeed: k.boot?.seed ?? 1, styleDefault: style?.id });
  return new CharacterNode(look, raw as CharacterSpec, characterHost(k, warn));
}

type CharOpts = { x?: number; y?: number; scale?: number; z?: number; layer?: LayerName };

/** CV.character(spec, opts): create a character and put it on a layer. */
export function createCharacter(k: Kernel, spec: unknown, opts: unknown, warn: Warn): CharacterNode {
  const node = makeCharacterNode(k, spec, warn);
  const o = (isObj(opts) ? opts : {}) as CharOpts;
  if (opts !== undefined && !isObj(opts)) warn('char-opts', 'CV.character(spec, opts): opts should be an object like {x, y, scale, layer}.');
  const stage = k.stage();
  node.x = toNum(o.x) ?? stage.width / 2;
  node.y = toNum(o.y) ?? stage.height * 0.88;
  const sc = toNum(o.scale);
  if (sc !== undefined && sc > 0) node.scale = sc;
  node.z = toNum(o.z) ?? 0;
  let layer = pick(o.layer, LAYERS);
  if (o.layer !== undefined && !layer) warn(`char-layer-${String(o.layer)}`, `CV.character: unknown layer "${String(o.layer)}" — using "world".`);
  layer = layer || 'world';

  const add = (k.cv as { add?: (n: CharacterNode, l?: LayerName) => CharacterNode }).add;
  if (typeof add === 'function') {
    add(node, layer);
    return node;
  }
  // No display list (gfx missing): draw and update from our own phase handlers.
  const offDraw = k.on(
    'draw',
    (ctx, t) => {
      if (node.destroyed || !node.visible || node.alpha <= 0) return;
      ctx.save();
      ctx.translate(node.x, node.y);
      if (node.rotation) ctx.rotate(node.rotation);
      ctx.scale(node.scaleX, node.scaleY);
      ctx.globalAlpha *= node.alpha;
      node.draw(ctx, t);
      ctx.restore();
    },
    LAYER_ORDER[layer] + node.z * 1e-3,
  );
  const offUpdate = k.on('update', (_ctx, t, dt) => node.update(dt, t), UPDATE_ORDER.nodes);
  node.onDestroy(() => {
    offDraw();
    offUpdate();
  });
  return node;
}
