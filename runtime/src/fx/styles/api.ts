/**
 * CV.style: apply a complete look (stage background, fonts, FX chain, default ease).
 * Getters return deep copies so project code can tweak a palette without corrupting the registry.
 */
import type { StyleApi, StyleDef, StyleId } from '../../api';
import type { Kernel } from '../../kernel';
import type { FxChain } from '../chain';
import { parseColor } from '../color';
import { didYouMean, type WarnFn } from '../warn';
import { STYLE_DEFS, STYLE_IDS, resolveStyleId } from './defs';

function copy(def: StyleDef): StyleDef {
  return {
    ...def,
    palette: def.palette.slice(),
    fonts: { ...def.fonts },
    fontFamilies: def.fontFamilies.slice(),
    fx: def.fx.map((s) => (typeof s === 'string' ? s : { ...s })),
    music: { ...def.music },
    render3d: { ...def.render3d },
  };
}

function isDefaultBackground(bg: unknown): boolean {
  const c = parseColor(bg);
  return !c || (c[0] === 0 && c[1] === 0 && c[2] === 0);
}

export function createStyleApi(k: Kernel, chain: FxChain, warn: WarnFn): { api: StyleApi; get(id: StyleId): StyleDef; current(): StyleDef | undefined } {
  let current: StyleDef | undefined;
  let pendingBackground: string | null = null;

  const resolve = (id: unknown): StyleId => {
    const r = resolveStyleId(id);
    if (!r) warn(`style:${String(id)}`, `unknown style '${String(id)}'${didYouMean(id, STYLE_IDS)} — using 'auto'. Styles: ${STYLE_IDS.join(', ')}`);
    return r ?? 'auto';
  };

  // The stage may be created after apply(): give it the style background then, unless the
  // project already chose a non-default background explicitly.
  k.onEvent('stage', () => {
    if (!pendingBackground) return;
    const st = k.currentStage;
    if (!st) return;
    if (isDefaultBackground(st.background)) st.background = pendingBackground;
    pendingBackground = null;
  });

  const get = (id: StyleId): StyleDef => copy(STYLE_DEFS[resolve(id)]);

  const api: StyleApi = {
    apply(id: StyleId, opts?: { fx?: boolean; fonts?: boolean }): StyleDef {
      const def = STYLE_DEFS[resolve(id)];
      const o = opts && typeof opts === 'object' ? opts : {};
      try {
        const st = k.currentStage;
        if (st) st.background = def.background;
        else pendingBackground = def.background;
      } catch (err) {
        warn('style:bg', `style: could not set the stage background (${String(err)})`);
      }
      if (o.fonts !== false) {
        try {
          const fonts = (k.cv as Partial<typeof k.cv>).fonts;
          if (fonts && typeof fonts.load === 'function') {
            const p = fonts.load(def.fontFamilies.slice());
            if (p && typeof p.then === 'function') k.hold(p.catch(() => undefined), `style fonts (${def.id})`);
          }
        } catch (err) {
          warn('style:fonts', `style: font loading failed (${String(err)}) — fallback fonts are used`);
        }
      }
      if (o.fx !== false) chain.use(def.fx);
      current = copy(def);
      k.uses.style = def.id;
      return copy(def);
    },
    get,
    list: () => STYLE_IDS.slice(),
    get current() {
      return current;
    },
  };

  return { api, get, current: () => current };
}
