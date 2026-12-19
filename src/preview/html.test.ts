import { describe, expect, it } from 'vitest';
import { decodeEntities, escapeHtml, getAttr, lineCounter, serializeAttrs, tokenizeHtml, type StartTagToken } from './html';

const starts = (src: string) => tokenizeHtml(src).filter((t): t is StartTagToken => t.type === 'start');

describe('tokenizeHtml', () => {
  it('splits tags, text and comments with exact source offsets', () => {
    const src = '<!doctype html><p class="a">Hi <b>there</b></p><!-- note -->';
    const tokens = tokenizeHtml(src);
    expect(tokens.map((t) => src.slice(t.start, t.end)).join('')).toBe(src);
    expect(tokens.map((t) => t.type)).toEqual(['comment', 'start', 'text', 'start', 'text', 'end', 'end', 'comment']);
  });

  it('never sees markup inside comments or raw-text elements', () => {
    const src = '<!-- <body> --><script>if (a < b) document.write("<body>")</script><style>p{}/*</body>*/</style><body>';
    const bodies = starts(src).filter((t) => t.name === 'body');
    expect(bodies).toHaveLength(1);
    expect(bodies[0].start).toBe(src.lastIndexOf('<body>'));
    const raw = tokenizeHtml(src).filter((t) => t.type === 'raw');
    expect(src.slice(raw[0].start, raw[0].end)).toBe('if (a < b) document.write("<body>")');
  });

  it('closes raw text only at a real end tag, case-insensitively', () => {
    const src = '<SCRIPT>var s = "</scripts>"; x</Script >after';
    const tokens = tokenizeHtml(src);
    const raw = tokens.find((t) => t.type === 'raw')!;
    expect(src.slice(raw.start, raw.end)).toBe('var s = "</scripts>"; x');
    expect(tokens.at(-1)!.type).toBe('text');
  });

  it('treats <script … /> as a complete element (XHTML habit)', () => {
    const src = '<script src="a.js"/><script src="b.js"></script><div>';
    const names = starts(src).map((t) => t.name);
    expect(names).toEqual(['script', 'script', 'div']);
    expect(starts(src)[0].selfClosing).toBe(true);
  });

  it('parses quoted, unquoted and bare attributes and decodes entities', () => {
    const [tag] = starts(`<script type=module src='a&amp;b.js' defer data-x="&quot;q&quot; &#65;&#x42;">`);
    expect(tag.attrs).toEqual([
      { name: 'type', value: 'module' },
      { name: 'src', value: 'a&b.js' },
      { name: 'defer', value: null },
      { name: 'data-x', value: '"q" AB' },
    ]);
    expect(getAttr(tag, 'defer')).toBeNull();
    expect(getAttr(tag, 'missing')).toBeUndefined();
  });

  it('degrades gracefully on malformed input', () => {
    expect(() => tokenizeHtml('<div class="x')).not.toThrow();
    expect(() => tokenizeHtml('a < b <<< <!-- open')).not.toThrow();
    const t = tokenizeHtml('1 < 2');
    expect(t.every((x) => x.type === 'text')).toBe(true);
  });
});

describe('html helpers', () => {
  it('escapes text and attributes', () => {
    expect(escapeHtml(`<a href="x">&</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });
  it('decodes only known entities', () => {
    expect(decodeEntities('&lt;&unknown;&#0;')).toBe('<&unknown;&#0;');
  });
  it('serializes attributes, skipping omitted ones', () => {
    expect(serializeAttrs([{ name: 'src', value: 'a.js' }, { name: 'type', value: 'mod"ule' }, { name: 'async', value: null }], ['src'])).toBe(' type="mod&quot;ule" async');
  });
  it('counts lines', () => {
    const at = lineCounter('a\nb\n\nc');
    expect([at(0), at(2), at(4), at(5)]).toEqual([1, 2, 3, 4]);
  });
});
