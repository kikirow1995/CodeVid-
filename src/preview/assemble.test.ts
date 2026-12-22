import { describe, expect, it } from 'vitest';
import { assembleDocument, detects3d, libTag, type AssembleInput } from './assemble';
import { compareScriptOrder, resolveProjectRef } from './paths';

const files = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, { content: v }]));
const input = (map: Record<string, string>, over: Partial<AssembleInput> = {}): AssembleInput => ({
  title: 'My piece',
  files: files(map),
  bundles: { core: '/*CORE*/' },
  libs: [],
  ...over,
});
/** Index of each needle in html (all must be present). */
const order = (html: string, ...needles: string[]) =>
  needles.map((n) => {
    const i = html.indexOf(n);
    expect(i, `missing ${n}`).toBeGreaterThanOrEqual(0);
    return i;
  });
const ascending = (xs: number[]) => xs.every((x, i) => i === 0 || xs[i - 1] < x);

describe('assembleDocument — ordering', () => {
  it('runs deferred scripts after the body markup, in document order', () => {
    const { html } = assembleDocument(
      input({
        'index.html':
          '<html><head><script defer src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>' +
          '<script src="main.js" defer></script><script src="early.js"></script></head>' +
          '<body><canvas id="c"></canvas><script async src="late.js"></script><p>end</p></body></html>',
        'main.js': '//MAIN',
        'early.js': '//EARLY',
        'late.js': '//LATE',
        'util.js': '//UTIL',
      }),
    );
    expect(ascending(order(html, '//EARLY', '</head>', '<canvas id="c"></canvas>', '<p>end</p>', 'gsap.min.js', '//UTIL', '//MAIN', '//LATE'))).toBe(true);
    // The moved CDN script blocks in place of defer; inlined copies carry neither attribute.
    expect(html).toContain('<script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>');
    expect(html).not.toMatch(/<script[^>]*\b(?:defer|async)\b/);
  });

  it('puts runtime → 3D → export → libs → unreferenced CSS → index head in the head', () => {
    const { html } = assembleDocument(
      input(
        {
          'index.html': '<html><head><title>x</title><style>/*HEADSTYLE*/</style></head><body><div id="app"></div></body></html>',
          'z.css': '/*Z*/',
          'a.css': '/*A*/',
        },
        { bundles: { core: '/*CORE*/', three: '/*THREE*/', exporter: '/*EXPORT*/' }, libs: [{ name: 'wave', code: 'function(){}' }] },
      ),
    );
    const head = html.slice(0, html.indexOf('</head>'));
    expect(ascending(order(head, '/*CORE*/', '/*THREE*/', '/*EXPORT*/', 'CV.lib.define("wave"', '/*A*/', '/*Z*/', '/*HEADSTYLE*/'))).toBe(true);
    // index.html's own <title> is dropped; the project title is used.
    expect(html).toContain('<title>My piece</title>');
    expect(html.match(/<title>/g)).toHaveLength(1);
  });

  it('appends unreferenced scripts alphabetically with main.js last', () => {
    const { html } = assembleDocument(input({ 'main.js': '//MAIN', 'b.js': '//B', 'a.js': '//A', 'lib/util.js': '//UTIL', 'scenes/main.js': '//SMAIN' }));
    const body = html.slice(html.indexOf('<body>'));
    expect(ascending(order(body, '//A', '//B', '//UTIL', '//SMAIN', '//MAIN'))).toBe(true);
    expect(['main.js', 'z.js', 'a.js'].sort(compareScriptOrder)).toEqual(['a.js', 'z.js', 'main.js']);
  });

  it('inlines referenced files in place and does not append them again', () => {
    const { html } = assembleDocument(
      input({
        'index.html': '<body><h1>Hi</h1><script src="./engine.js"></script><p>mid</p><script src="main.js"></script></body>',
        'engine.js': '//ENGINE',
        'main.js': '//MAIN',
        'helpers.js': '//HELPERS',
      }),
    );
    expect(html.match(/\/\/ENGINE/g)).toHaveLength(1);
    expect(html.match(/\/\/MAIN/g)).toHaveLength(1);
    // Unreferenced helpers go right before the in-place main.js so main.js still runs last.
    expect(ascending(order(html, '<h1>Hi</h1>', '//ENGINE', '<p>mid</p>', '//HELPERS', '//MAIN'))).toBe(true);
  });

  it('inlines referenced stylesheets in place, keeping media', () => {
    const { html } = assembleDocument(
      input({
        'index.html': '<head><link rel="stylesheet" href="css/theme.css" media="screen"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"></head><body></body>',
        'css/theme.css': 'body{color:red}',
        'extra.css': '/*EXTRA*/',
      }),
    );
    expect(html).toContain('<style media="screen">body{color:red}\n/*# sourceURL=css/theme.css */</style>');
    expect(html).toContain('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">');
    expect(html.match(/body\{color:red\}/g)).toHaveLength(1);
    expect(html).toContain('/*EXTRA*/');
  });
});

describe('assembleDocument — index.html handling', () => {
  it('uses the whole file as body markup when there is no <body>', () => {
    const { html } = assembleDocument(input({ 'index.html': '<canvas id="c"></canvas>\n<div class="hud">0</div>' }));
    const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
    expect(body).toContain('<canvas id="c"></canvas>\n<div class="hud">0</div>');
  });

  it('honours a lone <head> and drops doctype/html wrappers', () => {
    const { html } = assembleDocument(input({ 'index.html': '<!DOCTYPE html><html><head><style>.x{}</style></head><div>content</div></html>' }));
    expect(html).toContain('<style>.x{}</style>');
    const body = html.slice(html.indexOf('<body>'));
    expect(body).toContain('<div>content</div>');
    expect(html.match(/<!doctype/gi)).toHaveLength(1);
  });

  it('keeps body attributes and content after </body>', () => {
    const { html } = assembleDocument(input({ 'index.html': '<body class="dark" data-x="1"><main></main></body><script src="late.js"></script>', 'late.js': '//LATE' }));
    expect(html).toContain('<body class="dark" data-x="1">');
    expect(html).toContain('//LATE');
  });

  it('keeps head CDN scripts and preconnects but drops meta/title/base', () => {
    const { html } = assembleDocument(
      input({
        'index.html':
          '<head><meta name="viewport" content="x"><base href="/x/"><link rel="icon" href="f.ico"><link rel="preconnect" href="https://fonts.gstatic.com"><script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script></head><body></body>',
      }),
    );
    expect(html).toContain('<script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>');
    expect(html).toContain('<link rel="preconnect" href="https://fonts.gstatic.com">');
    expect(html).not.toContain('<base');
    expect(html).not.toContain('f.ico');
    expect(html).not.toContain('content="x"');
  });

  it('reports missing project files and blocked hosts inside the frame console', () => {
    const { html } = assembleDocument(
      input({ 'index.html': '<body><script src="nope.js"></script><script src="https://evil.example/x.js"></script><link rel="stylesheet" href="gone.css"></body>' }),
    );
    expect(html).toContain('console.error("[CodeVid] index.html loads \\"nope.js\\", but the project has no such file.');
    expect(html).toContain('https://evil.example/x.js\\" cannot load');
    expect(html).toContain('<script src="https://evil.example/x.js"></script>');
    expect(html).toContain('console.warn("[CodeVid] index.html links the stylesheet \\"gone.css\\"');
  });

  it('keeps script attributes such as type=module when inlining, and closes <script/> properly', () => {
    const { html, scripts } = assembleDocument(
      input({ 'index.html': '<body><script type="module" src="app.js" defer></script><script src="https://unpkg.com/x.js"/><p>after</p></body>', 'app.js': 'export const a = 1;' }),
    );
    expect(html).toContain('<script type="module" defer>export const a = 1;\n//# sourceURL=app.js</script>');
    expect(html).toContain('<script src="https://unpkg.com/x.js"></script><p>after</p>');
    expect(scripts.find((s) => s.file === 'app.js')?.module).toBe(true);
  });

  it('records inline index.html scripts with their position for syntax checks', () => {
    const { scripts } = assembleDocument(input({ 'index.html': '<body>\n<div></div>\n  <script>let a = 1;\nlet b = ;</script></body>' }));
    const inline = scripts.find((s) => s.file === 'index.html')!;
    expect(inline.lineOffset).toBe(2);
    expect(inline.columnOffset).toBe(10);
  });
});

describe('assembleDocument — escaping and source URLs', () => {
  it('escapes </script inside inlined files, libs and runtime text', () => {
    const { html } = assembleDocument(
      input(
        { 'main.js': 'const s = "</script><script>alert(1)</script>";', 'style.css': 'p::after{content:"</style>"}' },
        { bundles: { core: 'var x="</SCRIPT>";' }, libs: [{ name: 'evil', code: 'function(){return "</script>"}' }] },
      ),
    );
    // A real HTML parser sees exactly the four scripts we wrote (loop guard, runtime, lib, main.js), each intact.
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const scripts = [...parsed.querySelectorAll('script')];
    expect(scripts).toHaveLength(4);
    expect(scripts[0].textContent).toContain('//# sourceURL=codevid-loop-guard.js');
    expect(scripts[3].textContent).toContain('const s = "<\\/script><script>alert(1)<\\/script>";');
    expect(parsed.querySelectorAll('style')[1].textContent).toContain('content:"<\\/style>"');
    expect(html).toContain('var x="<\\/SCRIPT>";');
    expect(html).toContain('content:"<\\/style>"');
  });

  it('ends every inlined script with a sourceURL comment', () => {
    const { html } = assembleDocument(input({ 'scenes/intro.js': '//I', 'main.js': '//M' }, { libs: [{ name: 'glow', code: 'function(){}' }] }));
    expect(html).toContain('//I\n//# sourceURL=scenes/intro.js</script>');
    expect(html).toContain('//M\n//# sourceURL=main.js</script>');
    expect(html).toContain('//# sourceURL=codevid.js</script>');
    expect(html).toContain('//# sourceURL=lib/glow.js</script>');
  });

  it('wraps CV.lib code in a guarded define call', () => {
    expect(libTag('wave', 'function (t) { return t; };  ')).toBe(
      '<script>try{CV.lib.define("wave",(function (t) { return t; }\n))}catch(e){console.error("[CV.lib wave]",e)}\n//# sourceURL=lib/wave.js</script>',
    );
    // A trailing line comment cannot swallow the closing parenthesis.
    expect(libTag('x', 'function(){} // done')).toContain('// done\n))');
  });

  it('places the prelude before the runtime and the epilogue at the end of body', () => {
    const { html } = assembleDocument(input({ 'main.js': '//M' }, { headPrelude: '<!--PRE-->', bodyEpilogue: '<!--POST-->' }));
    expect(ascending(order(html, '<!--PRE-->', '/*CORE*/', '//M', '<!--POST-->', '</body>'))).toBe(true);
  });
});

describe('resolveProjectRef', () => {
  const f = { 'main.js': 1, 'js/Scene.js': 1, 'my file.js': 1 };
  it('resolves relative, rooted, escaped and differently-cased references', () => {
    expect(resolveProjectRef('./main.js?v=2#x', f)).toBe('main.js');
    expect(resolveProjectRef('/js/scene.js', f)).toBe('js/Scene.js');
    expect(resolveProjectRef('js/../main.js', f)).toBe('main.js');
    expect(resolveProjectRef('my%20file.js', f)).toBe('my file.js');
  });
  it('rejects external and unknown references', () => {
    expect(resolveProjectRef('https://cdn.jsdelivr.net/x.js', f)).toBeNull();
    expect(resolveProjectRef('//unpkg.com/x.js', f)).toBeNull();
    expect(resolveProjectRef('data:text/javascript,1', f)).toBeNull();
    expect(resolveProjectRef('other.js', f)).toBeNull();
  });
});

describe('detects3d', () => {
  it('detects CV.three, THREE, environments and 3D lib code', () => {
    expect(detects3d(files({ 'main.js': 'const w = CV.three.world();' }))).toBe(true);
    expect(detects3d(files({ 'main.js': 'const s = new THREE.Scene();' }))).toBe(true);
    expect(detects3d(files({ 'index.html': '<script>CV["three"].world()</script>' }))).toBe(true);
    expect(detects3d(files({ 'main.js': 'CV.onDraw(()=>{})' }), 'environment')).toBe(true);
    expect(detects3d(files({ 'main.js': 'CV.lib.terrain()' }), 'video', ['function(){ return CV.three.world(); }'])).toBe(true);
  });
  it('ignores 2D projects and non-code files', () => {
    expect(detects3d(files({ 'main.js': 'CV.onDraw((ctx)=>{ ctx.fillText("three", 0, 0) })', 'notes.md': 'Uses THREE.js later' }), 'video')).toBe(false);
  });
});
