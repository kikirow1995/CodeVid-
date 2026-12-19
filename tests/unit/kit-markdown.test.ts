import { describe, expect, it } from 'vitest';
import { parseBlocks } from '../../src/ui/kit/markdown';

describe('kit markdown parser', () => {
  it('parses headings, lists, code and paragraphs', () => {
    const md = '# Title\n\nSome *text* with `code`.\n\n- one\n- two\n  continued\n\n1. first\n2. second\n\n```js\nconst a = 1;\n```\n\n> quote\n\n---\nend';
    const blocks = parseBlocks(md);
    expect(blocks.map((b) => b.t)).toEqual(['h', 'p', 'ul', 'ol', 'code', 'quote', 'hr', 'p']);
    const ul = blocks[2] as { items: string[] };
    expect(ul.items).toEqual(['one', 'two\ncontinued']);
    const code = blocks[4] as { lang: string; text: string; closed: boolean };
    expect(code).toMatchObject({ lang: 'js', text: 'const a = 1;', closed: true });
  });

  it('treats an unclosed fence as code to the end (streaming)', () => {
    const blocks = parseBlocks('Writing:\n```js\nfunction x() {\n  return 1;');
    expect(blocks[1]).toMatchObject({ t: 'code', closed: false, text: 'function x() {\n  return 1;' });
  });
});

describe('kit inline renderer', () => {
  it('does not treat identifiers with underscores as emphasis and only links http(s)', async () => {
    const { renderInline } = await import('../../src/ui/kit/markdown');
    const parts = renderInline('use window.__CV_BOOT__ and snake_case_name, **bold** [x](javascript:alert(1)) https://example.com.');
    const strings = parts.filter((p) => typeof p === 'string').join('');
    expect(strings).toContain('window.__CV_BOOT__ and snake_case_name');
    const vnodes = parts.filter((p) => typeof p === 'object' && p !== null) as { type: string; props: Record<string, unknown> }[];
    expect(vnodes.map((v) => v.type)).toEqual(['strong', 'span', 'a']);
    expect(vnodes[2].props.href).toBe('https://example.com');
  });
});
