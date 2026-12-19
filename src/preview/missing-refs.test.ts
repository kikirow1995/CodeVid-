import { describe, expect, it } from 'vitest';
import { missingIndexRefs } from './index';

const f = (content: string) => ({ content });

describe('missingIndexRefs', () => {
  it('lists local scripts and stylesheets index.html loads that are not written yet', () => {
    const html = '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><canvas></canvas><script src="main.js"></script><script src="https://cdn.jsdelivr.net/npm/x.js"></script></body></html>';
    expect(missingIndexRefs({ 'index.html': f(html) })).toEqual(['./style.css', 'main.js']);
    expect(missingIndexRefs({ 'index.html': f(html), 'main.js': f('') })).toEqual(['./style.css']);
    expect(missingIndexRefs({ 'index.html': f(html), 'main.js': f(''), 'style.css': f('') })).toEqual([]);
  });

  it('is empty without index.html or without references', () => {
    expect(missingIndexRefs({ 'main.js': f('CV.stage()') })).toEqual([]);
    expect(missingIndexRefs({ 'index.html': f('<h1>Hi</h1><script>CV.stage()</script>') })).toEqual([]);
  });
});
