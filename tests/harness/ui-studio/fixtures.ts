/** Realistic fixtures for the ui-studio harness: a project, runs (running + finished), export jobs, shortcuts. */
import type { AgentState, AssetMeta, ChatMessage, Project, ProjectFile, ProjectVersion, RunState, Shortcut, ToolCallState } from '../../../src/types';
import { ZERO_USAGE } from '../../../src/types';

export const NOW = Date.now();
const min = 60_000;
const hour = 60 * min;
const day = 24 * hour;

const file = (path: string, content: string, updatedAt = NOW - 5 * min): ProjectFile => ({ path, content, updatedAt });

export const SCENE_JS = `// Neon Rain City: a 12-second vertical loop
CV.duration(12);
const stage = CV.stage({ aspect: '9:16', background: '#05060a' });
const drops = CV.range(260).map(() => ({
  x: CV.random() * stage.width,
  y: CV.random() * stage.height,
  speed: 600 + CV.random() * 900,
}));

CV.scene('skyline', (t) => {
  CV.draw.image('skyline.png', 0, 0, stage.width, stage.height, { fit: 'cover' });
  CV.fx.glow({ strength: 0.6 + 0.2 * Math.sin(t * 2) });
});

CV.scene('rain', (t, dt) => {
  for (const d of drops) {
    d.y = (d.y + d.speed * dt) % stage.height;
    CV.draw.line(d.x, d.y, d.x - 4, d.y + 18, { color: 'rgba(120,200,255,0.55)', width: 1.5 });
  }
});

CV.timeline()
  .at(0, () => CV.audio.play('rain-loop.mp3', { loop: true, volume: 0.6 }))
  .at(1.2, () => CV.title('NEON RAIN', { font: 'Space Grotesk', glow: '#ff4f3f' }))
  .at(8, () => CV.fade.out(4));
`;

const INDEX_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <script src="scene.js"></script>
    <script src="main.js"></script>
  </body>
</html>
`;

const STYLE_CSS = `html, body { margin: 0; height: 100%; background: #05060a; }
canvas { display: block; width: 100%; height: 100%; }
`;

const MAIN_JS = `CV.start({ loop: true });
CV.on('tap', () => CV.audio.play('thunder.mp3'));
`;

export const PROJECT_ID = 'p-neon';
export const RUN_DONE_ID = 'run-1';
export const RUN_ACTIVE_ID = 'run-2';

const files: Record<string, ProjectFile> = {
  'index.html': file('index.html', INDEX_HTML, NOW - 2 * hour),
  'style.css': file('style.css', STYLE_CSS, NOW - 2 * hour),
  'scene.js': file('scene.js', SCENE_JS),
  'main.js': file('main.js', MAIN_JS, NOW - 2 * hour),
};

export function makeAssets(): AssetMeta[] {
  return [
    { id: 'a-skyline', name: 'skyline.png', kind: 'image', mime: 'image/png', size: 1_240_000, width: 1080, height: 1920, source: 'generated', provider: 'openai:gpt-image-1', prompt: 'A rain-soaked neon city skyline at night, cyberpunk, reflections on wet streets, vertical', status: 'ready', createdAt: NOW - 2 * hour },
    { id: 'a-rain', name: 'rain-loop.mp3', kind: 'audio', mime: 'audio/mpeg', size: 412_000, duration: 24, source: 'generated', provider: 'elevenlabs:sound-generation', prompt: 'Steady city rain on pavement, distant traffic', status: 'ready', createdAt: NOW - 2 * hour },
    { id: 'a-ref', name: 'reference.jpg', kind: 'image', mime: 'image/jpeg', size: 380_000, width: 1200, height: 1600, source: 'upload', status: 'ready', createdAt: NOW - 3 * hour },
    { id: 'a-thunder', name: 'thunder.mp3', kind: 'audio', mime: 'audio/mpeg', size: 0, source: 'generated', provider: 'elevenlabs:sound-generation', prompt: 'A rolling thunder crack', status: 'pending', createdAt: NOW - 25_000 },
    { id: 'a-broll', name: 'street-broll.mp4', kind: 'video', mime: 'video/mp4', size: 0, source: 'generated', provider: 'gemini:veo-3.1-generate-preview', prompt: 'Slow dolly down a neon alley in the rain', status: 'failed', error: 'The provider rejected the request (content policy). Try rephrasing the prompt.', createdAt: NOW - 40 * min },
    { id: 'a-narr', name: 'narration-1.mp3', kind: 'audio', mime: 'audio/mpeg', size: 96_000, duration: 6, source: 'generated', provider: 'elevenlabs:eleven_multilingual_v2', prompt: 'In this city, it never stops raining.', status: 'ready', createdAt: NOW - 90 * min },
  ];
}

const messages: ChatMessage[] = [
  { id: 'm1', role: 'user', text: 'A vertical 12 second neon city in the rain, cyberpunk vibe, with a glowing title.', createdAt: NOW - 2 * hour - 4 * min, runId: RUN_DONE_ID, attachments: ['a-ref'] },
  {
    id: 'm2',
    role: 'assistant',
    text: 'Done! **Neon Rain City** is a 12-second vertical loop:\n\n- a generated skyline with a soft neon glow\n- 260 rain streaks with motion blur\n- the title flickers on at 1.2 s, then everything fades out\n\nTap the preview to hear thunder.',
    createdAt: NOW - 2 * hour,
    runId: RUN_DONE_ID,
  },
  { id: 'm3', role: 'user', text: 'Make the rain heavier and add lightning flashes that light up the skyline.', createdAt: NOW - 50_000, runId: RUN_ACTIVE_ID },
];

const versions: ProjectVersion[] = [
  { id: 'v1', createdAt: NOW - 2 * hour - 2 * min, label: 'First build', runId: RUN_DONE_ID, files: { 'index.html': files['index.html'], 'style.css': files['style.css'], 'scene.js': file('scene.js', '// first draft\nCV.duration(10);\n'), 'main.js': files['main.js'] } },
  { id: 'v2', createdAt: NOW - 2 * hour, label: 'Neon Rain City', runId: RUN_DONE_ID, files: { ...files, 'scene.js': file('scene.js', SCENE_JS.replace('260', '200')) } },
  { id: 'v3', createdAt: NOW - 30 * min, label: 'Before “Make the rain heavier”', files: { ...files } },
];

export function makeProject(): Project {
  return {
    id: PROJECT_ID,
    title: 'Neon Rain City',
    kind: 'video',
    style: 'cyberpunk',
    aspect: '9:16',
    durationSec: 12,
    files: { ...files },
    assets: makeAssets(),
    messages: [...messages],
    versions: [...versions],
    createdAt: NOW - 3 * hour,
    updatedAt: NOW - 5 * min,
  };
}

export function makeEmptyProject(kind: Project['kind'] = 'auto'): Project {
  return {
    id: 'p-empty',
    title: 'Untitled project',
    kind,
    style: 'auto',
    aspect: '16:9',
    files: {},
    assets: [],
    messages: [],
    versions: [],
    createdAt: NOW - min,
    updatedAt: NOW - min,
  };
}

const usage = (input: number, output: number, cacheRead = 0) => ({ input, output, cacheRead, cacheWrite: 0 });

function call(id: string, name: string, inputPreview: string, status: ToolCallState['status'], summary?: string, ago = 30_000): ToolCallState {
  return { id, name, status, inputPreview, summary, startedAt: NOW - ago, endedAt: status === 'done' ? NOW - ago + 4000 : undefined };
}

const baseRequest = (prompt: string): RunState['request'] => ({
  projectId: PROJECT_ID,
  prompt,
  kind: 'video',
  style: 'cyberpunk',
  aspect: '9:16',
  durationSec: 12,
  prefs: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true },
});

export function makeDoneRun(screens: string[]): RunState {
  const agents: AgentState[] = [
    { id: 'ag-r', role: 'router', title: 'Router', model: 'claude-haiku-5-5', status: 'done', text: '', thinking: '', toolCalls: [], usage: usage(1200, 180), turns: 1, startedAt: NOW - 2 * hour - 4 * min, endedAt: NOW - 2 * hour - 4 * min + 3000 },
    {
      id: 'ag-d',
      role: 'director',
      title: 'Director',
      model: 'claude-opus-5-5',
      effort: 'high',
      status: 'done',
      text: 'Planned three tasks: skyline art, rain system and title timing.',
      thinking: '',
      toolCalls: [call('t1', 'plan', '{"title":"Neon Rain City"}', 'done', 'Planned 3 tasks')],
      usage: usage(9800, 2100, 4000),
      turns: 2,
    },
    {
      id: 'ag-v',
      role: 'visual',
      title: 'Skyline & rain',
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      status: 'done',
      text: 'Built the rain particle system and the glow pass.',
      thinking: '',
      toolCalls: [call('t2', 'write_file', '{"path":"scene.js","content":"// Neon Rain City"}', 'done', 'Wrote scene.js (31 lines)'), call('t3', 'generate_image', '{"name":"skyline.png"}', 'done', 'Generated skyline.png')],
      usage: usage(22_000, 6400, 12_000),
      turns: 4,
    },
    { id: 'ag-q', role: 'qa', title: 'QA', model: 'claude-sonnet-5-5', status: 'done', text: 'Ran 12 s headless: no errors, title readable, rain visible.', thinking: '', toolCalls: [call('t4', 'run_preview', '{"seconds":12}', 'done', 'Ran 12 s, 0 errors')], usage: usage(8000, 900), turns: 1 },
    { id: 'ag-l', role: 'librarian', title: 'Librarian', model: 'claude-haiku-5-5', status: 'done', text: 'Saved the rain system as a reusable shortcut.', thinking: '', toolCalls: [call('t5', 'save_shortcut', '{"name":"neonRain"}', 'done', 'Saved neonRain')], usage: usage(3000, 500), turns: 1 },
  ];
  return {
    id: RUN_DONE_ID,
    projectId: PROJECT_ID,
    request: { ...baseRequest('A vertical 12 second neon city in the rain, cyberpunk vibe, with a glowing title.'), attachments: ['a-ref'] },
    status: 'done',
    decision: {
      kind: 'video',
      complexity: 'moderate',
      leadModel: 'claude-opus-5-5',
      workerModel: 'claude-sonnet-5-5',
      leadEffort: 'high',
      workerEffort: 'medium',
      agents: 3,
      needs: { threeD: false, game: false, voice: false, music: false, sfx: true, realisticMedia: true },
      reasoning: 'A short stylised loop with one generated backdrop and a particle system: a director plus two workers is enough, and Sonnet handles the drawing code well.',
      auto: { model: true, effort: true, agents: true, kind: false },
    },
    plan: {
      title: 'Neon Rain City',
      summary: 'Generated skyline, particle rain, glowing title.',
      contract: 'scene.js owns drawing; main.js starts playback.',
      tasks: [
        { id: 'k1', role: 'media', title: 'Generate the skyline', instructions: '', files: [], dependsOn: [] },
        { id: 'k2', role: 'visual', title: 'Rain system and glow', instructions: '', files: ['scene.js'], dependsOn: [] },
        { id: 'k3', role: 'writer', title: 'Title timing', instructions: '', files: ['main.js'], dependsOn: ['k2'] },
      ],
    },
    agents,
    qa: {
      ok: true,
      errors: [],
      warnings: ['The title is close to the top safe area on 9:16 phones.'],
      screenshots: screens,
      review: { pass: true, issues: [], summary: 'Moody and readable; the rain reads well against the skyline.' },
    },
    usage: usage(44_000, 10_080, 16_000),
    costUsd: 0.42,
    learnedShortcuts: ['s-neonrain'],
    pendingMedia: 0,
    log: [],
    summary: 'Neon Rain City is ready.',
    startedAt: NOW - 2 * hour - 4 * min,
    endedAt: NOW - 2 * hour,
  };
}

export function makeActiveRun(): RunState {
  const agents: AgentState[] = [
    { id: 'b-r', role: 'router', title: 'Router', model: 'claude-haiku-5-5', status: 'done', text: '', thinking: '', toolCalls: [], usage: usage(900, 120), turns: 1 },
    {
      id: 'b-d',
      role: 'director',
      title: 'Director',
      model: 'claude-opus-5-5',
      effort: 'high',
      status: 'done',
      text: 'Split the work: heavier rain + lightning in scene.js, thunder audio from the sound provider.',
      thinking: 'Lightning should briefly brighten the skyline; drive it from the timeline so exports stay frame-exact.',
      toolCalls: [call('c1', 'plan', '{}', 'done', 'Planned 3 tasks', 40_000)],
      usage: usage(7400, 1500, 3000),
      turns: 1,
    },
    {
      id: 'b-v',
      role: 'visual',
      title: 'Lightning & heavier rain',
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      status: 'running',
      text: 'Doubling the drop count and adding a lightning flash every few seconds that lifts the skyline exposure',
      thinking: 'Use an exponential decay for the flash so it feels natural.',
      toolCalls: [
        call('c2', 'read_file', '{"path":"scene.js"}', 'done', 'Read scene.js', 30_000),
        call('c3', 'write_file', '{"path":"scene.js","content":"// Neon Rain City: heavier rain\\nCV.duration(12);\\nconst stage = CV.stage({ aspect: \'9:16\' });\\nconst drops = CV.range(520).map(() => ({', 'streaming', undefined, 6000),
      ],
      usage: usage(15_000, 2800, 8000),
      turns: 2,
      startedAt: NOW - 30_000,
    },
    {
      id: 'b-a',
      role: 'audio',
      title: 'Thunder',
      model: 'claude-sonnet-5-5',
      effort: 'low',
      status: 'running',
      text: 'Requested a rolling thunder crack from ElevenLabs.',
      thinking: '',
      toolCalls: [call('c4', 'generate_sound', '{"name":"thunder.mp3","prompt":"A rolling thunder crack"}', 'running', undefined, 25_000)],
      usage: usage(4000, 400),
      turns: 1,
      startedAt: NOW - 28_000,
    },
  ];
  return {
    id: RUN_ACTIVE_ID,
    projectId: PROJECT_ID,
    request: baseRequest('Make the rain heavier and add lightning flashes that light up the skyline.'),
    status: 'building',
    decision: {
      kind: 'video',
      complexity: 'simple',
      leadModel: 'claude-opus-5-5',
      workerModel: 'claude-sonnet-5-5',
      leadEffort: 'high',
      workerEffort: 'medium',
      agents: 3,
      needs: { threeD: false, game: false, voice: false, music: false, sfx: true, realisticMedia: false },
      reasoning: 'An edit to an existing piece plus one sound effect: two workers in parallel keep it fast.',
      auto: { model: true, effort: true, agents: true, kind: false },
    },
    plan: {
      title: 'Heavier rain + lightning',
      summary: '',
      contract: '',
      tasks: [
        { id: 'k1', role: 'visual', title: 'Lightning & heavier rain', instructions: '', files: ['scene.js'], dependsOn: [] },
        { id: 'k2', role: 'audio', title: 'Thunder', instructions: '', files: [], dependsOn: [] },
        { id: 'k3', role: 'integrator', title: 'Sync thunder to flashes', instructions: '', files: ['main.js'], dependsOn: ['k1', 'k2'] },
      ],
    },
    agents,
    usage: usage(27_300, 4820, 11_000),
    costUsd: 0.18,
    learnedShortcuts: [],
    pendingMedia: 1,
    log: [],
    startedAt: NOW - 48_000,
  };
}

/** Text streamed into the running visual agent, word by word. */
export const STREAM_WORDS = (
  ' so storms feel alive. The flash uses an exponential decay over 180 ms, then a softer afterglow. ' +
  'I am also adding a subtle camera shake on the biggest strikes and syncing the thunder sound with a short delay, ' +
  'like real lightning. Rain streaks now vary in length with speed for a stronger sense of depth.'
).split(/(?<=\s)/);

export const STREAM_CODE = `
  x: CV.random() * stage.width,
  y: CV.random() * stage.height,
  speed: 900 + CV.random() * 1400,
  len: 12 + CV.random() * 26,
}));

let flash = 0;
CV.every(3.4, () => {
  flash = 1;
  CV.audio.play('thunder.mp3', { delay: 0.35 });
});

CV.scene('skyline', (t, dt) => {
  flash *= Math.exp(-dt / 0.18);
  CV.draw.image('skyline.png', 0, 0, stage.width, stage.height, { fit: 'cover', brightness: 1 + flash * 1.6 });
});
`;

// ───────────────────────────── shortcuts ─────────────────────────────

const shortcutBase = {
  tags: [] as string[],
  version: 1,
  stats: { uses: 0, wins: 0, losses: 0 },
};

export function makeShortcuts(): Shortcut[] {
  const list: Shortcut[] = [
    {
      ...shortcutBase,
      id: 's-neonrain',
      name: 'neonRain',
      kind: 'code',
      title: 'Neon rain particles',
      description: 'Fast, glowing rain streaks with depth, tuned for night city scenes.',
      whenToUse: 'Rainy, night-time, cyberpunk or noir scenes that need atmosphere.',
      tags: ['rain', 'particles', 'weather', 'neon'],
      content: '(stage, opts = {}) => {\n  const count = opts.count ?? 260;\n  const drops = CV.range(count).map(() => ({ x: CV.random() * stage.width, y: CV.random() * stage.height, v: 600 + CV.random() * 900 }));\n  return (dt) => {\n    for (const d of drops) {\n      d.y = (d.y + d.v * dt) % stage.height;\n      CV.draw.line(d.x, d.y, d.x - 4, d.y + 18, { color: opts.color ?? "rgba(120,200,255,.55)" });\n    }\n  };\n}',
      params: 'stage: the CV stage to draw on\nopts.count: number of drops (default 260)\nopts.color: CSS color of the streaks',
      example: "const rain = CV.lib.neonRain(CV.current, { count: 300 });\nCV.scene('rain', (t, dt) => rain(dt));",
      createdBy: 'ai',
      status: 'active',
      version: 2,
      history: [
        { version: 1, content: '(stage) => { /* first version */ }', updatedAt: NOW - 3 * day, note: 'Learned by AI' },
        { version: 2, content: '(stage, opts = {}) => { /* … */ }', updatedAt: NOW - 2 * hour, note: 'Improved by AI — configurable count and color' },
      ],
      stats: { uses: 6, wins: 5, losses: 1, lastUsedAt: NOW - 2 * hour },
      sourceProjectId: PROJECT_ID,
      createdAt: NOW - 2 * day,
      updatedAt: NOW - 2 * hour,
    },
    {
      ...shortcutBase,
      id: 's-lightning',
      name: 'lightningFlash',
      kind: 'code',
      title: 'Lightning flash',
      description: 'A natural-looking lightning flash with exponential decay and optional thunder.',
      whenToUse: 'Storms, horror beats, dramatic reveals.',
      tags: ['weather', 'flash', 'storm'],
      content: '(opts = {}) => {\n  let v = 0;\n  return { strike() { v = 1; }, step(dt) { v *= Math.exp(-dt / (opts.decay ?? 0.18)); return v; } };\n}',
      createdBy: 'ai',
      status: 'pending',
      history: [{ version: 1, content: '…', updatedAt: NOW - 20 * min, note: 'Learned by AI' }],
      createdAt: NOW - 20 * min,
      updatedAt: NOW - 20 * min,
    },
    {
      ...shortcutBase,
      id: 's-titleupdate',
      name: 'glowTitleUpdate',
      kind: 'code',
      title: 'Glowing title (update)',
      description: 'Adds a flicker-on intro and a configurable glow color to the glowing title.',
      whenToUse: 'Titles in neon, retro or cyberpunk pieces.',
      tags: ['text', 'title', 'neon'],
      content: '(text, opts = {}) => CV.title(text, { glow: opts.glow ?? "#ff4f3f", flicker: true })',
      createdBy: 'ai',
      status: 'pending',
      history: [{ version: 1, content: '…', updatedAt: NOW - 70 * min, note: 'Proposed update of "glowTitle" — flicker intro' }],
      createdAt: NOW - 70 * min,
      updatedAt: NOW - 70 * min,
    },
    {
      ...shortcutBase,
      id: 's-glowtitle',
      name: 'glowTitle',
      kind: 'code',
      title: 'Glowing title',
      description: 'Big display title with a soft bloom, centred in the safe area.',
      whenToUse: 'Any piece that opens with a title card.',
      tags: ['text', 'title'],
      content: '(text, opts = {}) => CV.title(text, { glow: opts.glow ?? "#ff4f3f" })',
      createdBy: 'builtin',
      status: 'active',
      stats: { uses: 14, wins: 11, losses: 2, lastUsedAt: NOW - day },
      createdAt: NOW - 30 * day,
      updatedAt: NOW - 30 * day,
    },
    {
      ...shortcutBase,
      id: 's-tpl-platformer',
      name: 'platformerStarter',
      kind: 'template',
      title: 'Platformer starter',
      description: 'A tiny side-scrolling platformer with touch controls, coins and a goal flag.',
      whenToUse: 'When someone asks for a platform game or a jump-and-run.',
      tags: ['game', 'platformer', 'touch'],
      content: 'Touch buttons on the left and right, jump on tap. Levels are arrays of strings in level.js.',
      files: { 'index.html': '<!doctype html>\n<script src="game.js"></script>', 'game.js': "CV.game.platformer({ level: 'level-1' });", 'level.js': "export const level1 = ['....', '..C.', '####'];" },
      createdBy: 'builtin',
      status: 'active',
      stats: { uses: 3, wins: 2, losses: 0, lastUsedAt: NOW - 4 * day },
      createdAt: NOW - 30 * day,
      updatedAt: NOW - 10 * day,
    },
    {
      ...shortcutBase,
      id: 's-recipe-kinetic',
      name: 'kineticTypography',
      kind: 'recipe',
      title: 'Kinetic typography',
      description: 'How to time words to a voice-over so captions feel punchy.',
      whenToUse: 'Lyric videos, explainers, social clips with captions.',
      tags: ['text', 'captions', 'timing'],
      content: '## Steps\n\n1. Split the script into **beats** of 1–3 words.\n2. Enter each beat with `easeOutBack` over 180 ms.\n3. Hold for the spoken length, then exit with a quick fade.\n\n> Keep captions inside the 9:16 safe area.',
      createdBy: 'user',
      status: 'active',
      stats: { uses: 2, wins: 2, losses: 0, lastUsedAt: NOW - 3 * day },
      createdAt: NOW - 12 * day,
      updatedAt: NOW - 3 * day,
    },
    {
      ...shortcutBase,
      id: 's-prompt-product',
      name: 'productHeroShot',
      kind: 'prompt',
      title: 'Product hero shot',
      description: 'Image prompt for a clean studio product photo with soft shadows.',
      whenToUse: 'Ads and product showcases.',
      tags: ['image', 'product', 'ad'],
      content: 'Studio photo of {product} on a seamless {color} backdrop, soft key light, gentle shadow, 85mm, high detail',
      createdBy: 'builtin',
      status: 'active',
      createdAt: NOW - 30 * day,
      updatedAt: NOW - 20 * day,
    },
    {
      ...shortcutBase,
      id: 's-style-synth',
      name: 'synthSunset',
      kind: 'style',
      title: 'Synth sunset',
      description: 'Magenta-to-orange gradients, chrome type and a slow scanline shimmer.',
      whenToUse: 'Retro, vaporwave and 80s-inspired pieces.',
      tags: ['retro', 'palette'],
      content: '{"palette":["#2b1055","#d53369","#daae51"],"font":"Space Grotesk","fx":["scanlines","bloom"],"motion":"slow"}',
      createdBy: 'ai',
      status: 'active',
      stats: { uses: 4, wins: 3, losses: 1, lastUsedAt: NOW - 2 * day },
      createdAt: NOW - 3 * day,
      updatedAt: NOW - 3 * day,
    },
    {
      ...shortcutBase,
      id: 's-pref-vertical',
      name: 'prefersVertical',
      kind: 'preference',
      title: 'Prefers vertical with bold captions',
      description: 'Most projects are 9:16 with big, high-contrast captions.',
      whenToUse: 'When the request does not specify an aspect ratio or caption style.',
      tags: ['taste'],
      content: 'Default to 9:16 and bold white captions with a dark outline.',
      createdBy: 'ai',
      status: 'active',
      stats: { uses: 9, wins: 7, losses: 1, lastUsedAt: NOW - 2 * hour },
      createdAt: NOW - 5 * day,
      updatedAt: NOW - 5 * day,
    },
    {
      ...shortcutBase,
      id: 's-old-glitch',
      name: 'oldGlitch',
      kind: 'code',
      title: 'Old glitch effect',
      description: 'An early RGB-split glitch; replaced by the built-in fx.glitch.',
      whenToUse: 'Never: use CV.fx.glitch instead.',
      tags: ['fx'],
      content: '(amount) => CV.fx.rgbSplit(amount)',
      createdBy: 'ai',
      status: 'archived',
      createdAt: NOW - 20 * day,
      updatedAt: NOW - 9 * day,
    },
  ];
  return list.map((s) => ({ ...s, history: s.history ?? [{ version: s.version, content: s.content, updatedAt: s.updatedAt, note: s.createdBy === 'builtin' ? 'Built-in' : 'Created' }] }));
}

export { ZERO_USAGE };
