import { describe, expect, it } from 'vitest';
import { parse } from 'acorn';
import { checkApi, type AstNode } from './api-check';
import { ApiTypes, apiTypes, splitTop } from './api-types';
import { checkFile, checkProject } from './lint';
import { BUILTIN_SEEDS } from '../shortcuts/seeds';

const examples = import.meta.glob<string>('../../runtime/examples/**/*.js', { query: '?raw', import: 'default', eager: true });
const guides = import.meta.glob<string>('../../runtime/docs/*.md', { query: '?raw', import: 'default', eager: true });

function ast(code: string): AstNode {
  return parse(code, { ecmaVersion: 'latest', sourceType: 'script', locations: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true }) as unknown as AstNode;
}
const said = (code: string) => checkApi(ast(code)).map((i) => `${i.severity}: ${i.message}`);
const parses = (code: string) => {
  try {
    ast(code);
    return true;
  } catch {
    return false;
  }
};

describe('what the API declaration says', () => {
  it('reads every kind of type in api.ts', () => {
    const api = apiTypes();
    expect(api.root.members.size).toBeGreaterThan(50);
    expect(api.root.open).toBe(false);
    const names = (type: string, kind?: string) => [...(api.shapeOf(type, kind)?.members.keys() ?? [])];
    expect(names('ShapeOptions')).toEqual(expect.arrayContaining(['r', 'x', 'alpha', 'fill'])); // its own, picked and inherited
    expect(names('Entity')).toEqual(expect.arrayContaining(['vx', 'rotation'])); // from Node2D
    expect(names('MovieElement', 'bars')).toEqual(expect.arrayContaining(['data', 'highlight', 'x']));
    expect(names('MovieElement', 'bars')).not.toContain('walkTo'); // another type's
    expect(names("Omit<Partial<ParticleOptions>, 'alpha'>")).not.toContain('alpha');
    expect(api.shapeOf('Color')).toBeNull();
    expect(api.shapeOf('(t: number) => Vec2')).toBeNull();
    expect(api.shapeOf('string | CanvasImageSource')?.open).toBe(true); // from outside api.ts
    expect(api.itemOf('MovieScene[]')).toBe('MovieScene');
  });

  it('splits outside brackets and strings only', () => {
    expect(splitTop("a: Record<string, number>, b?: (x: 'a,b', y: { c: 1 }) => void", ',')).toEqual(['a: Record<string, number>', "b?: (x: 'a,b', y: { c: 1 }) => void"]);
  });

  it('copes with a type that contains itself and with an empty declaration', () => {
    const api = new ApiTypes('export interface CVApi { tree(t: Tree): void; }\nexport type Tree = { kids?: Tree[]; name: string } | Tree;');
    expect(api.shapeOf('Tree')?.members.has('kids')).toBe(true);
    expect(checkApi(ast('CV.anything()'), { api: new ApiTypes('') })).toEqual([]);
  });
});

describe('code that works', () => {
  const units: [string, string][] = [
    ...Object.entries(examples).map(([p, code]): [string, string] => [p.replace(/^.*examples\//, ''), code]),
    ...Object.entries(guides).flatMap(([p, md]) => [...md.matchAll(/```(?:js|javascript)\n([\s\S]*?)```/g)].map((m, i): [string, string] => [`${p.replace(/^.*\//, '')} #${i + 1}`, m[1]])),
    ...BUILTIN_SEEDS.flatMap((s): [string, string][] => [
      ...(s.kind === 'code' ? [[s.name, `(${(s.content ?? '').trim().replace(/;$/, '')})`] as [string, string]] : []),
      ...Object.entries(s.files ?? {}).filter(([f]) => f.endsWith('.js')).map(([f, code]): [string, string] => [`${s.name}/${f}`, code]),
    ]),
  ];

  // Also keeps api.ts true: an option the framework reads and the guides use must be declared.
  it('gets no complaints: every example, guide snippet and built-in shortcut', () => {
    const found = units.filter(([, code]) => parses(code)).flatMap(([name, code]) => said(code).map((m) => `${name} — ${m}`));
    expect(found).toEqual([]);
    expect(units.filter(([, code]) => parses(code)).length).toBeGreaterThan(130);
  });

  it('leaves alone what it cannot be sure of', () => {
    for (const code of [
      'CV.lib.anything(1, 2)',
      'if (CV.future) CV.future()',
      'CV.future?.()',
      "typeof CV.future === 'function' && CV.future()",
      'function f(title) { title.whatever() } const title = CV.text.create("a")', // which title?
      'let a = CV.text.create("a"); a = other(); a.whatever()',
      'const n = CV.add(CV.shape("rect")); n.hp = 3; n.hp -= 1; n.hit = () => {}; n.hit()',
      'const n = Object.assign(CV.add(CV.shape("rect")), { hit() {} }); n.hit()',
      'const w = CV.three.world(); w.scene.traverse(x); w.camera.position.set(0, 1, 2)',
      'CV.load.image("a.png").then(use); CV.stage().ctx.save()',
      'CV.shape("rect", { ...base, [key]: 1 })',
      'CV.fx.add("bloom", { anything: 1 })',
      'CV.tween(state, { score: 10 })',
    ]) expect([code, said(code)]).toEqual([code, []]);
  });
});

describe('names that do not exist', () => {
  it.each([
    ['CV.clamp(1, 0, 2)', /^error: CV\.clamp\(\) doesn't exist: use CV\.math\.clamp\(v: number/],
    ['CV.shake(10)', /use CV\.camera\.shake\(/],
    ['CV.loadImage("a.png")', /use CV\.load\.image\(name: string\)/],
    ['CV.setDuration(10)', /use CV\.duration\(seconds: number\)/],
    ['CV.audio.setVolume(1)', /use CV\.audio\.volume: number/],
    ['CV.playSound("a")', /CV\.audio\.play\(/],
    ['CV.scene({})', /CV\.scenes\.define\(/],
    ['CV.wait(1)', /use CV\.after\(/],
    ['CV.draw.rectangle(0, 0, 1, 1)', /CV\.draw has rect\(\), roundRect\(\)/],
    ['CV.color.lerp("a", "b", 1)', /CV\.color has .*mix\(\).*There is also CV\.math\.lerp\(/],
    ['CV.random()', /^error: CV\.random is not a function: it has seed, next\(\)/],
    ['CV.clock.time()', /^error: CV\.clock\.time is a number, not a function/],
    ['CV.particles.create("fire")', /^error: CV\.particles is a function, so it has no \.create: call CV\.particles\(…\) itself/],
    ['const w = CV.stage.width', /^error: CV\.stage is a function, so it has no \.width: write CV\.stage\(…\)\.width/],
    ['const w = CV.width', /^warning: CV\.width doesn't exist: use CV\.current\.width/],
    ['const { width, h } = CV.stage()', /^error: CV\.stage\(…\) has no h: use CV\.stage\(…\)\.height/],
    ['window.CV.clamp(1)', /CV\.math\.clamp/],
  ])('%s', (code, answer) => {
    const all = said(code);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatch(answer);
  });

  it('knows what calls return, through variables, chains and generics', () => {
    expect(said('const t = CV.text.create("a"); t.fadeIn()')[0]).toMatch(/^error: t\.fadeIn\(\) doesn't exist: use t\.enter\(/);
    expect(said('let tl; CV.start(() => { tl = CV.timeline(); tl.to(a, {}, {}).fromm(1) })')[0]).toMatch(/fromm\(\) doesn't exist: use tl\.to\(…\)\.from\(/);
    expect(said('const n = CV.add(CV.shape("rect")); n.explode()')[0]).toMatch(/n\.explode\(\) doesn't exist\. n has /);
    expect(said('const { draw } = CV; draw.rectangle()')[0]).toMatch(/draw\.rectangle\(\) doesn't exist/);
    expect(said('CV.start(async () => { const w = await CV.three.world(); w.createBox() })')[0]).toMatch(/use w\.box\(/);
  });
});

describe('options and animated properties nothing reads', () => {
  it.each([
    ['CV.shape("circle", { radius: 50 })', /^warning: CV\.shape: "radius" isn't an option here: use r$/],
    ['CV.shape("rect", { width: 5 })', /use w$/],
    ['CV.draw.text("a", 0, 0, { fontSize: 40 })', /use size$/],
    ['CV.draw.rect(0, 0, 1, 1, { colour: "red" })', /It takes fill, stroke/],
    ['CV.audio.music({ tempo: 120 })', /use bpm$/],
    ['CV.audio.sfx("pop", { vol: 1 })', /use volume$/],
    ['CV.tween(n, { x: 1 }, { easing: "outBack" })', /use ease$/],
    ['CV.text.create("a", { stroke: { colour: "red", width: 2 } })', /"colour" isn't an option here: use color$/],
    ['CV.character({ accessory: "hat" })', /use outfit: \{ accessory: … \}$/],
    ['CV.movie({ scenes: [{ elements: [{ type: "text", text: "a", radius: 3 }] }] })', /"radius" isn't an option of type 'text'/],
  ])('%s', (code, answer) => {
    const all = said(code);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatch(answer);
  });

  it('checks tweens against what they animate', () => {
    expect(said('const n = CV.add(CV.shape("rect")); CV.tween(n, { opacity: 0, x: 5 })')).toEqual(['warning: CV.tween: n has no "opacity", so nothing visible changes: use alpha']);
    expect(said('const n = CV.add(CV.shape("rect")); CV.timeline().fromTo(n, { angle: 0 }, { rotation: 1 })')[0]).toMatch(/use rotation$/);
    expect(said('const n = CV.add(CV.shape("rect")); CV.tween(n, { "style.lineWidth": 4 })')).toEqual([]);
  });

  it('notices a property set by a name from elsewhere, unless the project uses that name itself', () => {
    expect(said('const t = CV.text.create("a"); t.opacity = 0;')).toEqual(['warning: Setting t.opacity changes nothing: use t.alpha']);
    expect(said('const n = CV.shape("rect"); n.width = 300; layout(n.width)')).toEqual([]);
    expect(said('const n = CV.shape("rect"); n.speed = 3')).toEqual([]);
  });
});

describe('in a project', () => {
  it('reports with file and line, and says each thing once', () => {
    const issues = checkFile('main.js', 'CV.stage();\nCV.onDraw(() => {\n  CV.clamp(1);\n  CV.clamp(2);\n});\n');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: 'main.js', line: 3, column: 3, severity: 'error' });
  });

  it("knows the names the project's other files put on CV", () => {
    const files = { 'a.js': { content: 'CV.score = (n) => n;\n' }, 'main.js': { content: 'CV.score(1);\nCV.scor(1);\n' } };
    expect(checkProject(files).map((i) => `${i.file}:${i.line}`)).toEqual(['main.js:2']);
  });
});
