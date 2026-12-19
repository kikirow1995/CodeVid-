import { describe, expect, it } from 'vitest';
import { applyEdit, applyEdits } from './edit';

const FILE = `(() => {
  const S = CV.stage({ background: '#000' });
  CV.duration(8);
  const title = 'Hello';
  CV.start(async () => {
    const a = 1;
    const a2 = 1;
  });
})();
`;

describe('applyEdit', () => {
  it('replaces an exact unique match', () => {
    const r = applyEdit(FILE, { find: "const title = 'Hello';", replace: "const title = 'Neon';" });
    expect(r).toMatchObject({ ok: true, count: 1 });
    expect(r.ok && r.content).toContain("const title = 'Neon';");
    expect(r.ok && r.content).not.toContain('Hello');
  });

  it('refuses ambiguous matches and lists the lines', () => {
    const r = applyEdit(FILE, { find: '= 1;', replace: '= 2;' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/matches 2 places \(lines 6, 7\)/);
    expect(!r.ok && r.error).toMatch(/replaceAll/);
  });

  it('replaces every occurrence with replaceAll', () => {
    const r = applyEdit(FILE, { find: '= 1;', replace: '= 2;', replaceAll: true });
    expect(r).toMatchObject({ ok: true, count: 2 });
    expect(r.ok && r.content.match(/= 2;/g)?.length).toBe(2);
  });

  it('treats $ patterns in the replacement literally', () => {
    const r = applyEdit('price = X;', { find: 'X', replace: "'$&$1$$'" });
    expect(r.ok && r.content).toBe("price = '$&$1$$';");
  });

  it('rejects empty and no-op edits', () => {
    expect(applyEdit(FILE, { find: '', replace: 'x' })).toMatchObject({ ok: false });
    expect(applyEdit(FILE, { find: 'CV', replace: 'CV' })).toMatchObject({ ok: false, error: expect.stringMatching(/identical/) });
  });

  it('points at text that differs only in whitespace', () => {
    const r = applyEdit(FILE, { find: "const S = CV.stage({background: '#000'});\nCV.duration(8);", replace: 'x' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toBe(
      "`find` was not found in the file. The closest match is around line 2; the file currently reads:\n   1| (() => {\n   2|   const S = CV.stage({ background: '#000' });\n   3|   CV.duration(8);\n   4|   const title = 'Hello';\n   5|   CV.start(async () => {\n   6|     const a = 1;\n   7|     const a2 = 1;\n   8|   });\nRead the file again (read_file) and copy the text exactly, or rewrite the whole file with write_file.",
    );
  });

  it('shows the same text when only indentation differs', () => {
    const r = applyEdit(FILE, { find: "const S = CV.stage({ background: '#000' });\n    CV.duration(8);", replace: 'x' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/different whitespace or indentation at lines 2-3/);
    expect(!r.ok && r.error).toContain("   2|   const S = CV.stage({ background: '#000' });");
  });

  it('explains when nothing similar exists', () => {
    const r = applyEdit(FILE, { find: 'zzz qqq', replace: 'x' });
    expect(!r.ok && r.error).toMatch(/The file has 9 lines/);
  });

  it('matches LF find text against CRLF files', () => {
    const crlf = 'a\r\nb\r\nc\r\n';
    const r = applyEdit(crlf, { find: 'a\nb', replace: 'x\ny' });
    expect(r.ok && r.content).toBe('x\r\ny\r\nc\r\n');
  });
});

describe('applyEdits', () => {
  it('applies pairs in order and stops at the first failure', () => {
    const ok = applyEdits('one two three', [
      { find: 'one', replace: '1' },
      { find: '1 two', replace: '1 2' },
    ]);
    expect(ok).toMatchObject({ ok: true, content: '1 2 three', count: 2, applied: 2 });
    const bad = applyEdits('one two', [
      { find: 'one', replace: '1' },
      { find: 'missing', replace: 'x' },
    ]);
    expect(bad).toMatchObject({ ok: false, applied: 1 });
    expect(!bad.ok && bad.error).toMatch(/^Change 2 of 2: /);
  });
});
