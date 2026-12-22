import { describe, expect, it } from 'vitest';
import { InlineParser, type InlineOp, saysItContinues, stripInlineBlocks } from './inline-protocol';

/** Feed `text` in chunks of `size` and collect every operation. */
function parseChunks(text: string, size: number): { ops: InlineOp[]; end: ReturnType<InlineParser['end']>; parser: InlineParser } {
  const p = new InlineParser();
  const ops: InlineOp[] = [];
  for (let i = 0; i < text.length; i += size) ops.push(...p.pushDelta(text.slice(i, i + size)));
  const end = p.end();
  ops.push(...end.ops);
  return { ops, end, parser: p };
}

const ANSWER = `I'll build a neon title.

=====FILE: index.html=====
<!doctype html>
<title>Neon</title>
=====END FILE=====

=====FILE: main.js=====
(() => {
  const S = CV.stage();
  CV.duration(8);
})();
=====END FILE=====

=====EDIT: style.css=====
<<<<<<< FIND
color: red;
=======
color: hotpink;
>>>>>>> REPLACE
<<<<<<< FIND
margin: 0;
=======
margin: 4px;
>>>>>>> REPLACE
=====END EDIT=====

=====DELETE: old.js=====

=====MEDIA: image=====
{"name": "city.png", "prompt": "neon city at night", "aspect": "16:9"}
=====END MEDIA=====

=====SHORTCUT=====
{"name": "neonTitle", "kind": "recipe", "title": "Neon title", "description": "d", "whenToUse": "w", "tags": ["neon"], "content": "# Neon"}
=====END SHORTCUT=====

Enjoy! Try a 9:16 version next.`;

describe('InlineParser', () => {
  it('parses every block kind and keeps the prose', () => {
    const { ops, end, parser } = parseChunks(ANSWER, ANSWER.length);
    expect(ops.map((o) => o.type)).toEqual(['file', 'file', 'edit', 'delete', 'media', 'shortcut']);
    expect(ops[0]).toEqual({ type: 'file', path: 'index.html', content: '<!doctype html>\n<title>Neon</title>\n' });
    expect(ops[1]).toMatchObject({ type: 'file', path: 'main.js' });
    expect((ops[1] as { content: string }).content).toBe('(() => {\n  const S = CV.stage();\n  CV.duration(8);\n})();\n');
    expect(ops[2]).toEqual({
      type: 'edit',
      path: 'style.css',
      edits: [
        { find: 'color: red;', replace: 'color: hotpink;' },
        { find: 'margin: 0;', replace: 'margin: 4px;' },
      ],
    });
    expect(ops[3]).toEqual({ type: 'delete', path: 'old.js' });
    expect(ops[4]).toMatchObject({ type: 'media', capability: 'image', request: { name: 'city.png', prompt: 'neon city at night', aspect: '16:9' } });
    expect(ops[5]).toMatchObject({ type: 'shortcut', draft: { name: 'neonTitle', kind: 'recipe' } });
    expect(end.truncated).toBeNull();
    expect(end.wantsContinue).toBe(false);
    expect(parser.prose).toContain("I'll build a neon title.");
    expect(parser.prose).toContain('Enjoy! Try a 9:16 version next.');
    expect(parser.prose).not.toContain('CV.stage');
    expect(parser.closing.trim()).toBe('Enjoy! Try a 9:16 version next.');
  });

  it('tells the closing words from what comes before and between the blocks', () => {
    const closing = (text: string) => parseChunks(text, 5).parser.closing.trim();
    expect(closing('Just an answer.')).toBe('Just an answer.');
    expect(closing('First.\n=====FILE: a.js=====\nx();\n=====END FILE=====\nNext.\n=====DELETE: b.js=====\nAll done.')).toBe('All done.');
    expect(closing('First.\n=====FILE: a.js=====\nx();\n=====END FILE=====\n')).toBe('');
  });

  it('gives identical results for any chunking, emitting each op exactly once', () => {
    const whole = parseChunks(ANSWER, ANSWER.length).ops;
    for (const size of [1, 2, 3, 7, 13, 64, 500]) {
      const { ops } = parseChunks(ANSWER, size);
      expect(ops).toEqual(whole);
    }
  });

  it('emits an operation as soon as its block closes', () => {
    const p = new InlineParser();
    expect(p.pushDelta('=====FILE: a.js=====\nconst a = 1;\n')).toEqual([]);
    expect(p.isOpen).toBe(true);
    const ops = p.pushDelta('=====END FILE=====\n');
    expect(ops).toEqual([{ type: 'file', path: 'a.js', content: 'const a = 1;\n' }]);
    expect(p.isOpen).toBe(false);
    expect(p.opsEmitted).toBe(1);
  });

  it('accepts whole-text updates (onText semantics) and ignores text that does not extend', () => {
    const p = new InlineParser();
    const ops: InlineOp[] = [];
    const full = '=====FILE: a.js=====\nx();\n=====END FILE=====\nok';
    for (let i = 5; i <= full.length; i += 5) ops.push(...p.pushText(full.slice(0, i)));
    ops.push(...p.pushText(full));
    expect(p.pushText('something else entirely that is longer than before......................')).toEqual([]);
    expect(p.diverged).toBe(true);
    ops.push(...p.end().ops);
    expect(ops).toEqual([{ type: 'file', path: 'a.js', content: 'x();\n' }]);
    expect(p.prose.trim()).toBe('ok');
  });

  it('tolerates CRLF line endings and a missing final newline', () => {
    const text = '=====FILE: a.js=====\r\nline1();\r\nline2();\r\n=====END FILE=====';
    const { ops, end } = parseChunks(text, 4);
    expect(ops).toEqual([{ type: 'file', path: 'a.js', content: 'line1();\nline2();\n' }]);
    expect(end.truncated).toBeNull();
  });

  it('strips code fences around blocks and around file content', () => {
    const text = 'Here:\n```\n=====FILE: a.js=====\n```js\nrun();\n```\n=====END FILE=====\n```\nDone';
    const { ops, parser } = parseChunks(text, 9);
    expect(ops).toEqual([{ type: 'file', path: 'a.js', content: 'run();\n' }]);
    expect(parser.prose).toBe('Here:\nDone\n');
  });

  it('keeps fences that are part of a markdown file body', () => {
    const text = '=====FILE: notes.md=====\n# Notes\n```js\ncode();\n```\nEnd.\n=====END FILE=====\n';
    const { ops } = parseChunks(text, 11);
    expect((ops[0] as { content: string }).content).toBe('# Notes\n```js\ncode();\n```\nEnd.\n');
  });

  it('closes a block implicitly when the next one starts without an END marker', () => {
    const text = '=====FILE: a.js=====\na();\n=====FILE: b.js=====\nb();\n=====END FILE=====\n';
    const { ops } = parseChunks(text, 6);
    expect(ops).toEqual([
      { type: 'file', path: 'a.js', content: 'a();\n', implicitClose: true },
      { type: 'file', path: 'b.js', content: 'b();\n' },
    ]);
  });

  it('accepts loose marker spellings', () => {
    const text = '=== FILE: `a.js` ===\nA\n=== END_FILE ===\n====EDIT: a.js====\n<<<<<<< SEARCH\nA\n=======\nB\n>>>>>>>\n==== END EDIT ====\n';
    const { ops } = parseChunks(text, 5);
    expect(ops).toEqual([
      { type: 'file', path: 'a.js', content: 'A\n' },
      { type: 'edit', path: 'a.js', edits: [{ find: 'A', replace: 'B' }] },
    ]);
  });

  it('reports a truncated block at the end with its partial content', () => {
    const text = 'Start\n=====FILE: main.js=====\nconst a = 1;\nconst b =';
    const { ops, end } = parseChunks(text, 8);
    expect(ops).toEqual([]);
    expect(end.truncated).toMatchObject({ kind: 'file', path: 'main.js', partial: 'const a = 1;\nconst b =', content: 'const a = 1;\nconst b =\n' });
  });

  it('reports a truncated edit block', () => {
    const { end } = parseChunks('=====EDIT: a.js=====\n<<<<<<< FIND\nfoo', 4);
    expect(end.truncated).toMatchObject({ kind: 'edit', path: 'a.js' });
  });

  it('detects a CONTINUE marker and continuation phrases', () => {
    expect(parseChunks('=====FILE: a.js=====\na\n=====END FILE=====\n=====CONTINUE=====\n', 5).end.wantsContinue).toBe(true);
    expect(parseChunks('Part one done. I will continue with the audio in the next message.', 7).end.wantsContinue).toBe(true);
    expect(parseChunks('All done — enjoy!', 7).end.wantsContinue).toBe(false);
  });

  it('tells a promise to go on from an offer of more work', () => {
    for (const promise of [
      "I'll continue with the remaining files in the next message.",
      '(Continued in the next message.)',
      'To be continued',
      'Part 1 of 2, continuing in the next reply.',
      'I ran out of room. I will finish main.js in the next part. Continuing in the following response.',
    ]) {
      expect(saysItContinues(promise), promise).toBe(true);
    }
    for (const offer of [
      "Your neon title glows in on a dark street. Happy to continue refining it — just send another message with what you'd like next, like a punchier intro or a 9:16 version.",
      "Let me know in your next message if you'd like me to continue.",
      'Next, you could ask me to continue the story in another part.',
      'I can continue in another message if you want more scenes.',
      'Want me to continue with a sequel in another part?',
      'All done — enjoy!',
    ]) {
      expect(saysItContinues(offer), offer).toBe(false);
    }
  });

  it('a CONTINUE marker followed by more blocks no longer asks to continue', () => {
    const { end } = parseChunks('=====CONTINUE=====\n=====FILE: a.js=====\na\n=====END FILE=====\n', 5);
    expect(end.wantsContinue).toBe(false);
  });

  it('reports malformed edit, media and shortcut blocks as op errors', () => {
    const text = [
      '=====EDIT: a.js=====',
      'no find section here',
      '=====END EDIT=====',
      '=====MEDIA: hologram=====',
      '=====MEDIA: image=====',
      'not json',
      '=====END MEDIA=====',
      '=====SHORTCUT=====',
      '[1, 2]',
      '=====END SHORTCUT=====',
      '',
    ].join('\n');
    const { ops } = parseChunks(text, 3);
    expect(ops.map((o) => o.type)).toEqual(['edit', 'media', 'media', 'shortcut']);
    expect((ops[0] as { error?: string }).error).toMatch(/FIND/);
    expect((ops[1] as { error?: string }).error).toMatch(/Unknown media kind/);
    expect((ops[2] as { error?: string }).error).toMatch(/JSON object/);
    expect((ops[3] as { error?: string }).error).toMatch(/JSON object/);
  });

  it('tolerates a missing >>>>>>> REPLACE before END EDIT', () => {
    const { ops } = parseChunks('=====EDIT: a.js=====\n<<<<<<< FIND\nold\n=======\nnew\n=====END EDIT=====\n', 4);
    expect(ops).toEqual([{ type: 'edit', path: 'a.js', edits: [{ find: 'old', replace: 'new' }] }]);
  });

  it('keeps multi-line find/replace text and blank lines inside them', () => {
    const { ops } = parseChunks('=====EDIT: a.js=====\n<<<<<<< FIND\na\n\nb\n=======\nc\n\n\nd\n>>>>>>> REPLACE\n=====END EDIT=====\n', 2);
    expect(ops).toEqual([{ type: 'edit', path: 'a.js', edits: [{ find: 'a\n\nb', replace: 'c\n\n\nd' }] }]);
  });

  it('parses JSON media requests with fences and trailing commas', () => {
    const { ops } = parseChunks('=====MEDIA: music=====\n```json\n{"name": "bed.mp3", "prompt": "lofi", "durationSec": 12,}\n```\n=====END MEDIA=====\n', 6);
    expect(ops[0]).toMatchObject({ type: 'media', capability: 'music', request: { name: 'bed.mp3', prompt: 'lofi', durationSec: 12 } });
  });

  it('shows the block being written for live previews', () => {
    const p = new InlineParser();
    p.pushDelta('=====FILE: main.js=====\n```js\nconst a = 1;\nconst b = 2;\n');
    expect(p.openBlock(14)).toEqual({ kind: 'file', path: 'main.js', preview: 'const a = 1;\nc', lines: 3 });
    p.pushDelta('=====END FILE=====\n');
    expect(p.openBlock()).toBeNull();
  });

  it('does nothing after end()', () => {
    const p = new InlineParser();
    p.pushDelta('hello');
    p.end();
    expect(p.pushDelta('=====DELETE: a.js=====\n')).toEqual([]);
    expect(p.end()).toEqual({ ops: [], truncated: null, wantsContinue: false });
  });
});

describe('stripInlineBlocks', () => {
  it('leaves only the prose', () => {
    expect(stripInlineBlocks(ANSWER)).toBe("I'll build a neon title.\n\nEnjoy! Try a 9:16 version next.");
  });
});
