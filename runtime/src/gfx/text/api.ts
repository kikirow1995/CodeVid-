import type { KineticText, KineticTextOptions, TextApi, TextEffect, TextStyle } from '../../api';
import type { DisplayList } from '../display/list';
import { bodyFamily, layoutText, type DrawDeps } from '../draw/api';
import { num } from '../util/num';
import { TEXT_EFFECTS } from './effects';
import { KineticTextNode, type KineticExtras } from './kinetic';

/** CV.text: kinetic text nodes plus measuring/wrapping with the same engine CV.draw.text uses. */
export class TextApiImpl implements TextApi {
  readonly effects: TextEffect[] = TEXT_EFFECTS.slice();

  constructor(
    private readonly d: DrawDeps,
    private readonly dl: DisplayList,
  ) {}

  create(str: string, opts?: KineticTextOptions): KineticText {
    const o = (opts && typeof opts === 'object' ? opts : {}) as KineticTextOptions & KineticExtras;
    if (opts !== undefined && (opts === null || typeof opts !== 'object')) {
      this.d.gfx.warn('text:opts', 'CV.text.create(str, opts) expects an options object — using defaults');
    }
    const node = new KineticTextNode({ gfx: this.d.gfx, text: this.d.text, fonts: this.d.fonts }, str, o);
    this.dl.attach(node, this.dl.layerOf(o.layer, 'ui'));
    return node;
  }

  measure(str: string, style?: TextStyle): { width: number; height: number; lines: string[] } {
    try {
      const l = layoutText(this.d, str, style, 64, '400', bodyFamily(this.d.gfx));
      return { width: l.width, height: l.height, lines: l.lines.slice() };
    } catch (e) {
      this.d.gfx.report('text:measure', e);
      return { width: 0, height: 0, lines: [] };
    }
  }

  wrap(str: string, maxWidth: number, style?: TextStyle): string[] {
    const w = num(maxWidth, 0);
    if (!(w > 0)) this.d.gfx.warn('text:wrap', 'CV.text.wrap(str, maxWidth, style) needs a positive maxWidth — returning unwrapped lines');
    return this.measure(str, { ...(style || {}), maxWidth: w > 0 ? w : 0 }).lines;
  }
}
