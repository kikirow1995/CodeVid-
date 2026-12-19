/**
 * FX module: CV.fx (post-processing chain, flashes/fades, live transitions) and CV.style
 * (18 art-directed looks). Provides k.services.transition (pure transition painter) and
 * k.services.styles (style registry; core tweens read current().ease).
 */
import type { FxApi, FxName, FxPassSpec, TransitionName } from '../api';
import { UPDATE_ORDER, type Kernel } from '../kernel';
import { FxChain } from './chain';
import { Overlays } from './overlays';
import { ParamReader } from './params';
import { FX_NAMES, PASSES, resolveFxName } from './passes';
import { FxPost } from './post';
import { createStyleApi } from './styles/api';
import { TRANSITION_NAMES, paintTransition, resolveTransition } from './transitions/painter';
import { TransitionPlayer } from './transitions/player';
import { createWarnOnce, didYouMean } from './warn';

/** CV.fx plus documented additive extras. */
export type FxApiExt = FxApi & {
  /** Every TransitionName (for pickers / validation). */
  readonly transitions: TransitionName[];
  /** Pass names currently in the chain, in run order. */
  readonly active: FxName[];
};

export function installFx(k: Kernel): void {
  const warn = createWarnOnce((level, ...args) => k.log(level, ...args));
  const chain = new FxChain(warn);
  const reader = new ParamReader(warn);
  const post = new FxPost(k, chain, reader, warn);
  const overlays = new Overlays();
  const player = new TransitionPlayer(k, warn);
  const styles = createStyleApi(k, chain, warn);

  k.uses.fx = [];
  k.services.transition = (ctx, name, p, from, to, width, height) =>
    paintTransition(ctx, name, p, from, to, width, height, (n) =>
      warn(`paint:${String(n)}`, `unknown transition '${String(n)}' — painting crossfade`),
    );
  k.services.styles = { get: styles.get, current: styles.current };
  k.services.resolveTransition = resolveTransition;

  // Mid-timed transitions switch scenes before anything else updates this frame.
  k.on('update', (_ctx, t) => player.update(t), UPDATE_ORDER.game - 900);
  k.on(
    'overlay',
    (ctx, t) => {
      player.overlay(ctx, t);
      overlays.draw(ctx, t);
    },
    0, // transitions first, then flashes/fades on top
  );
  const rewind = () => {
    const t = k.clock.time;
    overlays.rewind(t);
    player.rewind(t);
  };
  k.onEvent('seek', rewind);
  k.onEvent('restart', rewind);

  const pass = (name: unknown, where: string): FxName | undefined => {
    const n = resolveFxName(name);
    if (!n) warn(`${where}:${String(name)}`, `fx.${where}: unknown pass '${String(name)}'${didYouMean(name, FX_NAMES)}`);
    return n;
  };

  const fx: FxApiExt = {
    get supported() {
      return post.supported;
    },
    get available() {
      return post.available;
    },
    get transitions() {
      return TRANSITION_NAMES.slice();
    },
    get active() {
      return chain.names;
    },
    use(passes: FxPassSpec[] | null, ...rest: unknown[]) {
      chain.use(passes, ...rest);
    },
    add(spec: FxPassSpec, extra?: unknown) {
      chain.add(spec, extra);
    },
    remove(name: FxName) {
      const n = pass(name, 'remove');
      if (n) chain.remove(n);
    },
    params(name: FxName) {
      const n = pass(name, 'params');
      if (!n) return {};
      if (!chain.has(n)) warn(`params-inactive:${n}`, `fx.params('${n}'): the pass is not in the chain — add it with CV.fx.add('${n}') to see changes`);
      return chain.params(n);
    },
    chain() {
      // Documented params only (user code may have added stray keys), plus the chain position.
      return chain.list.map((p) => {
        const spec: { name: FxName } & Record<string, number | string | boolean> = { name: p.name };
        for (const key of [...Object.keys(PASSES[p.name].params), 'mix', 'enabled']) {
          const v = p.params[key];
          if (v !== undefined) spec[key] = v;
        }
        spec.order = p.order;
        return spec;
      });
    },
    flash(color?: string, duration?: number) {
      overlays.flash(k.clock.time, color, duration);
    },
    fadeTo(color?: string, duration?: number) {
      overlays.fadeTo(k.clock.time, color, duration);
    },
    fadeFrom(color?: string, duration?: number) {
      overlays.fadeFrom(k.clock.time, color, duration);
    },
    transition(name: TransitionName, duration?: number, onMidpoint?: () => void) {
      return player.play(name, duration, onMidpoint);
    },
  };

  k.define('fx', fx);
  k.define('style', styles.api);
}
