import { describe, expect, it } from 'vitest';
import { containment, jaccard, splitWords, stem, tokenize, tokenSet } from './tokenize';

describe('splitWords', () => {
  it('splits camelCase, PascalCase and acronyms and keeps the compound', () => {
    expect(splitWords('lowerThird')).toEqual(['lower', 'third', 'lowerthird']);
    expect(splitWords('HTMLParser')).toEqual(['html', 'parser', 'htmlparser']);
    expect(splitWords('productTurntable3D')).toEqual(['product', 'turntable', '3d', 'productturntable3d']);
  });

  it('splits snake_case, kebab-case and dotted paths, adding joined compounds', () => {
    expect(splitWords('lower_third')).toEqual(['lower', 'third', 'lowerthird']);
    expect(splitWords('bar-chart-race')).toEqual(['bar', 'chart', 'race', 'barchartrace']);
    expect(splitWords('CV.lib.titleCard')).toEqual(['cv', 'lib', 'title', 'card', 'titlecard']);
  });

  it('strips punctuation and diacritics and lowercases', () => {
    expect(splitWords('Café — “Neon” sign!')).toEqual(['cafe', 'neon', 'sign']);
    expect(splitWords('9:16 reel, 60fps')).toEqual(['9', '16', 'reel', '60', 'fps', '60fps']);
  });
});

describe('stem', () => {
  it('maps inflections to a shared stem', () => {
    const forms = ['animation', 'animations', 'animated', 'animate', 'animating'];
    expect(new Set(forms.map(stem)).size).toBe(1);
    expect(stem('titles')).toBe(stem('title'));
    expect(stem('cities')).toBe(stem('city'));
    expect(stem('running')).toBe(stem('runs'));
    expect(stem('waves')).toBe(stem('wave'));
    expect(stem('boxes')).toBe(stem('box'));
  });

  it('leaves short words, numbers and protected endings alone', () => {
    expect(stem('box')).toBe('box');
    expect(stem('3d')).toBe('3d');
    expect(stem('glass')).toBe('glass');
    expect(stem('status')).toBe('status');
    expect(stem('speed')).toBe('speed');
  });
});

describe('tokenize', () => {
  it('drops stopwords and single letters, keeps meaningful terms', () => {
    expect(tokenize('Use this when you want a title for the video')).toEqual(['titl', 'video']);
    expect(tokenize('a b c 1 x')).toEqual(['1']);
  });

  it('is consistent between identifiers and prose', () => {
    const a = tokenSet('kenBurnsSlideshow');
    const b = tokenSet('Ken Burns slideshow');
    for (const t of b) expect(a.has(t)).toBe(true);
  });
});

describe('set similarity', () => {
  it('computes jaccard and containment', () => {
    const a = new Set(['a', 'b', 'c']);
    const b = new Set(['b', 'c', 'd', 'e']);
    expect(jaccard(a, b)).toBeCloseTo(2 / 5);
    expect(containment(a, b)).toBeCloseTo(2 / 3);
    expect(jaccard(new Set(), new Set())).toBe(0);
  });
});
