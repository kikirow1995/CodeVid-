/**
 * Element factory: builds the scene's elements, gives content without an explicit `in` a
 * staggered entrance (title first, then the rest), and sorts them for drawing
 * (layer, then z, then written order).
 */
import { toNum } from '../../util/validate';
import type { NElement } from '../spec';
import { BarsElement } from './bars';
import type { ElEnv, MovieElement } from './base';
import { CharacterElement } from './character';
import { CustomElement } from './custom';
import { LowerThirdElement } from './lowerthird';
import { ImageElement, VideoElement } from './media';
import { ParticlesElement } from './particles';
import { ShapeElement } from './shape';
import { CounterElement, TextElement, TitleElement } from './text';

/** First automatic entrance and the gap between staggered entrances (seconds). */
export const AUTO_IN = 0.2;
export const AUTO_STAGGER = 0.15;

function make(n: NElement, env: ElEnv, autoIn: number): MovieElement {
  switch (n.type) {
    case 'text':
      return new TextElement(n, env, autoIn);
    case 'title':
      return new TitleElement(n, env, autoIn);
    case 'counter':
      return new CounterElement(n, env, autoIn);
    case 'lowerThird':
      return new LowerThirdElement(n, env, autoIn);
    case 'image':
      return new ImageElement(n, env, autoIn);
    case 'video':
      return new VideoElement(n, env, autoIn);
    case 'shape':
      return new ShapeElement(n, env, autoIn);
    case 'character':
      return new CharacterElement(n, env, autoIn);
    case 'particles':
      return new ParticlesElement(n, env, autoIn);
    case 'bars':
      return new BarsElement(n, env, autoIn);
    case 'custom':
      return new CustomElement(n, env, autoIn);
  }
}

/** Scenery that should simply be there when the scene opens (no staggered entrance). */
function isScenery(n: NElement, W: number): boolean {
  if (n.type === 'character' || n.type === 'particles' || n.type === 'custom') return true;
  if (n.type === 'image' || n.type === 'video' || n.type === 'shape') {
    const raw = n.raw;
    const opts = raw.options && typeof raw.options === 'object' ? (raw.options as Record<string, unknown>) : {};
    const w = toNum(raw.w ?? raw.width ?? opts.w) ?? 0;
    return w >= W * 0.8 || n.layer === 'background';
  }
  return false;
}

export function createElements(list: readonly NElement[], env: ElEnv): MovieElement[] {
  const out: MovieElement[] = [];
  let staggered = 0;
  for (const n of list) {
    let autoIn = 0;
    if (!Number.isFinite(n.in) && !isScenery(n, env.th.W)) {
      autoIn = AUTO_IN + AUTO_STAGGER * staggered;
      staggered++;
    }
    try {
      out.push(make(n, env, autoIn));
    } catch (err) {
      env.warn(`el-fail-${env.sceneId}-${n.id}`, `CV.movie: element "${n.id}" (${n.type}) in scene "${env.sceneId}" could not be created — skipped.`);
      env.report(err);
    }
  }
  out.sort((a, b) => a.rank - b.rank || a.z - b.z || a.index - b.index);
  return out;
}
