import { describe, expect, it } from 'vitest';
import type { FxName } from '../api';
import { FxChain } from './chain';
import { colorOr, parseColor, rgbToCss } from './color';
import { ParamReader } from './params';
import { FX_NAMES, PASSES, resolveFxName } from './passes';
import { normalizeSpec } from './spec';
import { createWarnOnce, didYouMean } from './warn';

const collect = () => {
  const messages: string[] = [];
  const warn = createWarnOnce((_level, ...args) => messages.push(args.join(' ')));
  return { messages, warn };
};

const ALL: FxName[] = [
  'bloom', 'grain', 'vignette', 'chromatic', 'scanlines', 'crt', 'vhs', 'pixelate', 'posterize', 'cel',
  'outline', 'grade', 'blur', 'glitch', 'sepia', 'mono', 'noir', 'duotone', 'halftone', 'watercolor',
  'sharpen', 'letterbox', 'lens', 'dither', 'kuwahara', 'rgbShift', 'tiltShift', 'invert', 'hue', 'flash',
];

describe('pass registry', () => {
  it('covers every FxName exactly once', () => {
    expect([...FX_NAMES].sort()).toEqual([...ALL].sort());
  });

  it('has defaults inside their documented ranges and docs everywhere', () => {
    for (const name of FX_NAMES) {
      const meta = PASSES[name];
      expect(meta.name).toBe(name);
      expect(meta.doc.length).toBeGreaterThan(10);
      expect(meta.amountParam === 'mix' || meta.amountParam in meta.params).toBe(true);
      for (const [key, p] of Object.entries(meta.params)) {
        expect(p.doc.length, `${name}.${key}`).toBeGreaterThan(3);
        if (p.kind === 'number') {
          expect(typeof p.def).toBe('number');
          expect(p.def as number).toBeGreaterThanOrEqual(p.min ?? -Infinity);
          expect(p.def as number).toBeLessThanOrEqual(p.max ?? Infinity);
        } else {
          expect(parseColor(p.def), `${name}.${key}`).not.toBeNull();
        }
      }
    }
  });

  it('resolves case, separators and common synonyms', () => {
    expect(resolveFxName('Bloom')).toBe('bloom');
    expect(resolveFxName('RGB_Shift')).toBe('rgbShift');
    expect(resolveFxName('tilt-shift')).toBe('tiltShift');
    expect(resolveFxName('glow')).toBe('bloom');
    expect(resolveFxName('grayscale')).toBe('mono');
    expect(resolveFxName('film grain')).toBe('grain');
    expect(resolveFxName('nope')).toBeUndefined();
    expect(resolveFxName(42)).toBeUndefined();
  });
});

describe('normalizeSpec', () => {
  it('accepts names and objects with name/type keys', () => {
    const { warn, messages } = collect();
    expect(normalizeSpec('vignette', warn)).toEqual({ name: 'vignette', overrides: {}, order: undefined });
    expect(normalizeSpec({ type: 'glow', strength: 1.2 }, warn)?.overrides).toEqual({ strength: 1.2 });
    expect(messages).toEqual([]);
  });

  it('maps generic amount/size/opacity keys onto the documented params', () => {
    const { warn } = collect();
    expect(normalizeSpec({ name: 'bloom', intensity: 2 }, warn)?.overrides).toEqual({ strength: 2 });
    expect(normalizeSpec({ name: 'scanlines', amount: 0.5 }, warn)?.overrides).toEqual({ intensity: 0.5 });
    expect(normalizeSpec({ name: 'pixelate', pixelSize: 12 }, warn)?.overrides).toEqual({ size: 12 });
    expect(normalizeSpec({ name: 'grain', opacity: 0.4 }, warn)?.overrides).toEqual({ mix: 0.4 });
    expect(normalizeSpec({ name: 'vignette', Colour: '#102030' }, warn)?.overrides).toEqual({ color: '#102030' });
  });

  it('coerces numeric strings and booleans, keeps order', () => {
    const { warn } = collect();
    const n = normalizeSpec({ name: 'grain', amount: '0.2', enabled: false, order: 5 }, warn);
    expect(n).toEqual({ name: 'grain', overrides: { amount: 0.2, enabled: false }, order: 5 });
  });

  it('warns once with a suggestion for unknown passes and params', () => {
    const { warn, messages } = collect();
    expect(normalizeSpec('blom', warn)).toBeNull();
    expect(normalizeSpec('blom', warn)).toBeNull();
    expect(normalizeSpec({ name: 'grain', amout: 1 }, warn)?.overrides).toEqual({});
    expect(normalizeSpec({ name: 'grain', amount: 'lots' }, warn)?.overrides).toEqual({});
    expect(normalizeSpec(17, warn)).toBeNull();
    expect(messages).toHaveLength(4);
    expect(messages[0]).toContain("did you mean 'bloom'");
    expect(messages[1]).toContain("did you mean 'amount'");
  });
});

describe('FxChain', () => {
  it('runs passes in canonical order regardless of list order', () => {
    const chain = new FxChain(collect().warn);
    chain.use(['grain', 'bloom', 'grade', 'vignette']);
    expect(chain.names).toEqual(['grade', 'bloom', 'vignette', 'grain']);
  });

  it('honours an explicit order', () => {
    const chain = new FxChain(collect().warn);
    chain.use(['posterize', { name: 'outline', order: 21.5 }]);
    expect(chain.names).toEqual(['outline', 'posterize']);
  });

  it('keeps live params objects and resets them when a pass is re-declared', () => {
    const chain = new FxChain(collect().warn);
    chain.use([{ name: 'bloom', strength: 1.5 }]);
    const p = chain.params('bloom');
    expect(p.strength).toBe(1.5);
    p.strength = 3;
    chain.use([{ name: 'bloom', strength: 1.5 }]); // identical list (per-frame call): untouched
    expect(chain.params('bloom')).toBe(p);
    expect(p.strength).toBe(3);
    chain.use(['bloom']); // different declaration: reset to defaults, same object
    expect(chain.params('bloom')).toBe(p);
    expect(p.strength).toBe(PASSES.bloom.params.strength.def);
    expect(p.mix).toBe(1);
    expect(p.enabled).toBe(true);
  });

  it('add replaces, remove drops, onChange fires, single specs are tolerated', () => {
    const chain = new FxChain(collect().warn);
    let changes = 0;
    chain.onChange(() => changes++);
    chain.use('vignette' as never);
    expect(chain.names).toEqual(['vignette']);
    chain.add({ name: 'vignette', amount: 0.8 });
    chain.add('bloom');
    expect(chain.names).toEqual(['bloom', 'vignette']);
    expect(chain.params('vignette').amount).toBe(0.8);
    chain.remove('bloom');
    chain.remove('bloom');
    expect(chain.names).toEqual(['vignette']);
    chain.use(null);
    expect(chain.names).toEqual([]);
    expect(changes).toBe(5);
  });

  it('tolerates varargs, false/none and add(name, params) / add([...])', () => {
    const { warn, messages } = collect();
    const chain = new FxChain(warn);
    (chain.use as (...a: unknown[]) => void)('grain', { name: 'bloom', strength: 1.2 });
    expect(chain.names).toEqual(['bloom', 'grain']);
    expect(chain.params('bloom').strength).toBe(1.2);
    chain.use(false as never);
    expect(chain.names).toEqual([]);
    chain.use(['vignette']);
    chain.use('none' as never);
    expect(chain.names).toEqual([]);
    chain.add('vignette', { amount: 0.7 });
    expect(chain.params('vignette').amount).toBe(0.7);
    chain.add(['grain', { name: 'letterbox', ratio: 2 }] as never);
    expect(chain.names).toEqual(['vignette', 'grain', 'letterbox']);
    expect(chain.params('letterbox').ratio).toBe(2);
    expect(messages).toEqual([]);
  });

  it('warns about duplicates and keeps the last one', () => {
    const { warn, messages } = collect();
    const chain = new FxChain(warn);
    chain.use([{ name: 'grain', amount: 0.1 }, { name: 'grain', amount: 0.3 }]);
    expect(chain.names).toEqual(['grain']);
    expect(chain.params('grain').amount).toBe(0.3);
    expect(messages.join()).toContain('listed twice');
  });
});

describe('ParamReader', () => {
  it('clamps, coerces and falls back without rewriting the live object', () => {
    const { warn, messages } = collect();
    const chain = new FxChain(warn);
    const reader = new ParamReader(warn);
    chain.use(['bloom']);
    const pass = chain.list[0];
    pass.params.strength = 99;
    expect(reader.num(pass, 'strength')).toBe(PASSES.bloom.params.strength.max);
    expect(pass.params.strength).toBe(99);
    pass.params.strength = '0.5';
    expect(reader.num(pass, 'strength')).toBe(0.5);
    pass.params.strength = Number.NaN;
    expect(reader.num(pass, 'strength')).toBe(PASSES.bloom.params.strength.def);
    expect(reader.num(pass, 'strength')).toBe(PASSES.bloom.params.strength.def);
    expect(messages).toHaveLength(1);
  });

  it('turns enabled=false into a zero mix', () => {
    const chain = new FxChain(collect().warn);
    const reader = new ParamReader(collect().warn);
    chain.use([{ name: 'grain', mix: 0.5 }]);
    const pass = chain.list[0];
    expect(reader.mix(pass)).toBe(0.5);
    pass.params.enabled = false;
    expect(reader.enabled(pass)).toBe(false);
    expect(reader.mix(pass)).toBe(0);
  });

  it('reads colors as 0–1 RGB and falls back on bad input', () => {
    const chain = new FxChain(collect().warn);
    const reader = new ParamReader(collect().warn);
    chain.use([{ name: 'vignette', color: '#ff0000' }]);
    const pass = chain.list[0];
    expect(reader.color(pass, 'color')).toEqual([1, 0, 0]);
    pass.params.color = 'not a color';
    expect(reader.color(pass, 'color')).toEqual([0, 0, 0]);
  });
});

describe('colors', () => {
  it('parses the CSS forms AI code uses', () => {
    expect(parseColor('#fff')).toEqual([1, 1, 1]);
    expect(parseColor('#ff000080')).toEqual([1, 0, 0]);
    expect(parseColor('rgb(255, 128, 0)')?.map((v) => Math.round(v * 255))).toEqual([255, 128, 0]);
    expect(parseColor('rgba(0 0 255 / 50%)')).toEqual([0, 0, 1]);
    expect(parseColor('hsl(120, 100%, 50%)')?.map((v) => Math.round(v * 255))).toEqual([0, 255, 0]);
    expect(parseColor('Teal')?.map((v) => Math.round(v * 255))).toEqual([0, 128, 128]);
    expect(parseColor(0x336699)?.map((v) => Math.round(v * 255))).toEqual([0x33, 0x66, 0x99]);
    expect(parseColor('banana')).toBeNull();
    expect(parseColor(undefined)).toBeNull();
  });

  it('formats and falls back', () => {
    expect(rgbToCss([1, 0.5, 0], 0.25)).toBe('rgba(255,128,0,0.25)');
    expect(colorOr('nope', [0.2, 0.2, 0.2])).toEqual([0.2, 0.2, 0.2]);
  });
});

describe('warn helpers', () => {
  it('warns once per key', () => {
    const { warn, messages } = collect();
    warn('a', 'first');
    warn('a', 'again');
    warn('b');
    expect(messages).toEqual(['[CV.fx] first', '[CV.fx] b']);
  });

  it('suggests close names only', () => {
    expect(didYouMean('vignete', FX_NAMES)).toContain("'vignette'");
    expect(didYouMean('zzzzzz', FX_NAMES)).toBe('');
    expect(didYouMean(5, FX_NAMES)).toBe('');
  });
});
