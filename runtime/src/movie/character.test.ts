// Character logic without rendering: tolerant look resolution, deterministic seeded variety,
// finite poses for every action/species/style, blink schedule, speech timing and colour helpers.
import { describe, expect, it } from 'vitest';
import type { CharacterAction } from '../api';
import { writeActionPose, blendTime } from './character/actions';
import { Blinker } from './character/blink';
import { resolveLook } from './character/look';
import { solveRig } from './character/rig';
import { estimateSpeech, talkMouth } from './character/speech';
import { ACTIONS, EXPRESSIONS, SPECIES, STYLES, newPose, newRig } from './character/types';
import { mix } from './util/color';
import { createWarn } from './util/validate';

function collect() {
  const messages: string[] = [];
  const warn = createWarn((m) => messages.push(m), '[CV]');
  return { messages, warn };
}

describe('resolveLook', () => {
  it('accepts the documented spec shape', () => {
    const { messages, warn } = collect();
    const L = resolveLook({ species: 'fox', style: 'chibi', hair: { style: 'bun', color: '#ff0000' }, outfit: { top: '#00ff00', accessory: 'crown' }, height: 300 }, warn);
    expect(L.species).toBe('fox');
    expect(L.style).toBe('chibi');
    expect(L.accessory).toBe('crown');
    expect(L.c.top.toLowerCase()).toBe('#00ff00');
    expect(L.height).toBe(300);
    expect(messages).toEqual([]);
  });

  it('accepts flat fields AI-written specs often use', () => {
    const { warn } = collect();
    const L = resolveLook({ species: 'person', hair: 'long', hairColor: '#112233', shirt: '#445566', pants: '#778899', accessory: 'sunglasses' }, warn);
    expect(L.species).toBe('human');
    expect(L.hairStyle).toBe('long');
    expect(L.c.hair.toLowerCase()).toBe('#112233');
    expect(L.c.top.toLowerCase()).toBe('#445566');
    expect(L.c.bottom.toLowerCase()).toBe('#778899');
    expect(L.accessory).toBe('glasses');
    const cat = resolveLook({ species: 'kitten', color: '#abcdef' }, warn);
    expect(cat.species).toBe('cat');
    expect(cat.c.skin.toLowerCase()).toBe('#abcdef');
  });

  it('falls back with one warning per unknown value and never throws', () => {
    const { messages, warn } = collect();
    expect(() => resolveLook('nonsense', warn)).not.toThrow();
    const L = resolveLook({ species: 'dragon', style: 'oil-painting', height: -5, skin: 'blurple' }, warn);
    expect(L.species).toBe('human');
    expect(L.style).toBe('cartoon');
    expect(L.height).toBe(360);
    expect(messages.length).toBeGreaterThanOrEqual(4);
  });

  it('is deterministic for a name or seed', () => {
    const { warn } = collect();
    const a = resolveLook({ name: 'Zed' }, warn);
    const b = resolveLook({ name: 'Zed' }, warn);
    expect(a.c).toEqual(b.c);
    expect(a.hairStyle).toBe(b.hairStyle);
    const c = resolveLook({ seed: 7 }, warn);
    const d = resolveLook({ seed: 7 }, warn);
    expect(c.c).toEqual(d.c);
  });
});

describe('poses', () => {
  it('every action gives a finite pose and rig for every style × species', () => {
    const { warn } = collect();
    const pose = newPose();
    const rig = newRig();
    for (const style of STYLES) {
      for (const species of SPECIES) {
        const L = resolveLook({ style, species, seed: 3 }, warn);
        for (const action of ACTIONS) {
          for (const t of [0, 0.13, 0.5, 1.7, 4.2]) {
            writeActionPose(action as CharacterAction, { t, T: t + 10, cycle: t * 1.1, seed: 5 }, pose);
            for (const [k, v] of Object.entries(pose)) {
              if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${style}/${species}/${action} t=${t}: ${k}=${v}`);
            }
            solveRig(L, pose, rig);
            for (const [k, v] of Object.entries(rig)) {
              const ok = typeof v === 'number' ? Number.isFinite(v) : Number.isFinite(v.x) && Number.isFinite(v.y);
              if (!ok) throw new Error(`${style}/${species}/${action} t=${t}: rig.${k} not finite`);
            }
          }
        }
      }
    }
  });

  it('blend times are short and positive', () => {
    for (const a of ACTIONS) for (const b of ACTIONS) {
      const d = blendTime(a as CharacterAction, b as CharacterAction);
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThanOrEqual(0.6);
    }
  });

  it('knows all nine expressions', () => {
    expect(EXPRESSIONS.length).toBe(9);
  });
});

describe('blinks and speech', () => {
  it('blink schedule is a pure function of time and seed', () => {
    const a = new Blinker(42);
    const b = new Blinker(42);
    const ts = [0.5, 3, 10, 2, 50, 7.5];
    const va = ts.map((t) => a.amount(t));
    // b evaluated in a different order (seek back and forth) must agree
    const vb = [...ts].reverse().map((t) => b.amount(t)).reverse();
    expect(va).toEqual(vb);
    let closed = 0;
    for (let t = 0; t < 30; t += 1 / 60) if (a.amount(t) > 0.9) closed++;
    expect(closed).toBeGreaterThan(5);
  });

  it('speech estimates match the voice module formula', () => {
    expect(estimateSpeech('Hello there, friend.')).toBeCloseTo(3 / 2.6 + 2 * 0.18, 5);
    expect(estimateSpeech('')).toBe(0.6);
    const m = talkMouth(0.5, 2, 'some words');
    expect(m).toBeGreaterThanOrEqual(0);
    expect(m).toBeLessThanOrEqual(1);
    expect(talkMouth(3, 2, 'x')).toBe(0);
  });
});

describe('colour helpers', () => {
  it('mix is memoised but exact at the ends', () => {
    expect(mix('#000000', '#ffffff', 0).toLowerCase()).toBe('#000000');
    expect(mix('#000000', '#ffffff', 1).toLowerCase()).toBe('#ffffff');
    const a = mix('#102030', '#405060', 0.5);
    expect(mix('#102030', '#405060', 0.5)).toBe(a);
  });
});
