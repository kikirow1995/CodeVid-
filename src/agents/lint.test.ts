import { describe, expect, it } from 'vitest';
import { checkFile, checkProject, formatIssue } from './lint';

const f = (content: string) => ({ content });

describe('checkFile', () => {
  it('reports syntax errors with file, line and an explanation', () => {
    const issues = checkFile('main.js', 'const a = 1;\nconst b = ;\n');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: 'main.js', line: 2, severity: 'error' });
    expect(formatIssue(issues[0])).toMatch(/^main\.js:2:\d+ error: /);
  });

  it('explains module syntax and top-level await in classic scripts', () => {
    expect(checkFile('main.js', "import x from './x.js';\n")[0].message).toMatch(/classic scripts/);
    expect(checkFile('main.js', 'await CV.fonts.load();\n')[0].message).toMatch(/CV\.start\(async/);
  });

  it('checks inline scripts in HTML with the right line numbers, skipping src and non-JS scripts', () => {
    const html = '<!doctype html>\n<html>\n<body>\n<script src="main.js"></script>\n<script type="application/json">{not js</script>\n<script>\nconst x = ;\n</script>\n</body>\n</html>\n';
    const issues = checkFile('index.html', html);
    expect(issues).toHaveLength(1);
    expect(issues[0].line).toBe(7);
  });

  it('warns about real-time habits that break seeking and export', () => {
    const issues = checkFile('main.js', 'setTimeout(() => {}, 100);\nconst r = Math.random();\nsetInterval(tick, 50);\n');
    expect(issues.map((i) => i.severity)).toEqual(['warning', 'warning', 'warning']);
    expect(issues.map((i) => i.message).join('\n')).toMatch(/CV\.after[\s\S]*CV\.random[\s\S]*CV\.every/);
  });

  it('refuses top-level declarations that shadow the runtime', () => {
    const issues = checkFile('main.js', 'const CV = {};\nlet top = 1;\n');
    expect(issues.filter((i) => i.severity === 'error').map((i) => i.line)).toEqual([1, 2]);
  });

  it('ignores files that are not scripts', () => {
    expect(checkFile('style.css', 'body { color: red')).toEqual([]);
  });
});

describe('checkProject', () => {
  it('finds top-level let/const collisions across files', () => {
    const issues = checkProject({ 'a.js': f('const state = {};\n'), 'b.js': f('let state = 2;\n') });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: 'b.js', severity: 'error' });
    expect(issues[0].message).toContain('a.js:1, b.js:1');
  });

  it('only warns for functions defined in several files', () => {
    const issues = checkProject({ 'a.js': f('function draw() {}\n'), 'b.js': f('function draw() {}\n') });
    expect(issues).toEqual([expect.objectContaining({ severity: 'warning' })]);
  });

  it('accepts files that share state through a namespace', () => {
    const issues = checkProject({
      'scenes.js': f('(function () {\n  const scenes = [];\n  window.APP = Object.assign(window.APP || {}, { scenes });\n})();\n'),
      'main.js': f('(function () {\n  const scenes = APP.scenes;\n  CV.start(async () => { scenes.length; });\n})();\n'),
    });
    expect(issues).toEqual([]);
  });
});
