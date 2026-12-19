/** Fixture data for the ui-shell harness: projects with drawn thumbnails, runs, pending shortcuts. */
import type { AspectRatio, ProjectKind, ProjectSummary, RunState, Shortcut, StyleId } from '../../../src/types';

const MIN = 60_000;

function svg(w: number, h: number, body: string): string {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc)}`;
}

const THUMBS = {
  neon: svg(
    320,
    180,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14002e"/><stop offset="1" stop-color="#3a0057"/></linearGradient></defs>
     <rect width="320" height="180" fill="url(#g)"/>
     <path d="M-20 150 L340 40" stroke="#ff4fd8" stroke-width="10" opacity=".7"/><path d="M-20 175 L340 70" stroke="#00f5d4" stroke-width="5" opacity=".8"/>
     <text x="24" y="102" font-family="Arial Black,Arial" font-size="44" font-weight="900" fill="#fff">DROP</text>
     <circle cx="262" cy="64" r="26" fill="#ff4f3f"/>`,
  ),
  sleep: svg(
    180,
    320,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1a3a"/><stop offset="1" stop-color="#3b2a6b"/></linearGradient></defs>
     <rect width="180" height="320" fill="url(#g)"/>
     <circle cx="128" cy="70" r="26" fill="#ffe9a8"/><circle cx="140" cy="62" r="24" fill="#0f1f45"/>
     <g fill="#fff" opacity=".8"><circle cx="30" cy="40" r="2"/><circle cx="70" cy="90" r="1.5"/><circle cx="40" cy="140" r="2"/><circle cx="150" cy="150" r="1.5"/></g>
     <rect x="18" y="200" width="144" height="70" rx="12" fill="#ffffff22"/>
     <text x="32" y="244" font-family="Arial" font-size="26" font-weight="700" fill="#fff">Tip #3</text>`,
  ),
  fox: svg(
    320,
    180,
    `<rect width="320" height="180" fill="#2b1d4f"/><circle cx="250" cy="48" r="22" fill="#ffd27a"/>
     <path d="M0 130 Q80 90 160 128 T320 118 V180 H0Z" fill="#1f5c46"/><rect y="150" width="320" height="30" fill="#14382c"/>
     <rect x="70" y="122" width="22" height="16" fill="#ff8a3d"/><rect x="88" y="116" width="10" height="10" fill="#ff8a3d"/>
     <g fill="#e7ff6b"><circle cx="140" cy="90" r="3"/><circle cx="196" cy="70" r="3"/><circle cx="226" cy="104" r="3"/></g>
     <text x="16" y="26" font-family="monospace" font-size="16" fill="#fff">★ 12</text>`,
  ),
  lighthouse: svg(
    336,
    144,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f08a4b"/><stop offset=".6" stop-color="#6d3b67"/><stop offset="1" stop-color="#1c2a4a"/></linearGradient></defs>
     <rect width="336" height="144" fill="url(#g)"/><rect y="104" width="336" height="40" fill="#14284a"/>
     <path d="M220 104 L228 46 L240 46 L248 104Z" fill="#f4efe6"/><rect x="226" y="40" width="16" height="8" fill="#ffd166"/>
     <path d="M234 44 L336 10 L336 70Z" fill="#ffd16655"/>
     <path d="M60 112 Q90 92 120 112" stroke="#0d1a33" stroke-width="10" fill="none"/>`,
  ),
  coffee: svg(
    240,
    300,
    `<rect width="240" height="300" fill="#f6efe6"/><rect x="20" y="24" width="200" height="40" rx="8" fill="#6f4e37"/>
     <text x="36" y="51" font-family="Arial" font-size="18" font-weight="700" fill="#fff">Farm → Cup</text>
     <circle cx="70" cy="130" r="34" fill="#c08552"/><circle cx="170" cy="130" r="34" fill="#895737"/>
     <rect x="30" y="196" width="40" height="70" fill="#d9a066"/><rect x="100" y="176" width="40" height="90" fill="#b5703f"/><rect x="170" y="216" width="40" height="50" fill="#7a4a2a"/>`,
  ),
  rain: svg(
    320,
    180,
    `<rect width="320" height="180" fill="#0a0f1e"/><rect x="20" y="20" width="60" height="120" fill="#1b2b55"/><rect x="230" y="10" width="70" height="130" fill="#26164a"/>
     <rect x="34" y="40" width="30" height="10" fill="#00e5ff"/><rect x="244" y="36" width="40" height="12" fill="#ff3d81"/>
     <rect y="140" width="320" height="40" fill="#121a33"/><rect x="34" y="150" width="30" height="6" fill="#00e5ff55"/><rect x="244" y="152" width="40" height="6" fill="#ff3d8155"/>
     <g stroke="#9fb4ff" stroke-width="1" opacity=".5"><path d="M100 0 l-8 40"/><path d="M150 20 l-8 40"/><path d="M200 5 l-8 40"/><path d="M120 80 l-8 40"/><path d="M180 70 l-8 40"/></g>`,
  ),
};

function project(id: string, title: string, kind: ProjectKind, aspect: AspectRatio, minutesAgo: number, thumbnail?: string, style: StyleId = 'auto'): ProjectSummary {
  return { id, title, kind, aspect, style, thumbnail, fileCount: 3 + (id.length % 4), assetCount: id.length % 3, updatedAt: Date.now() - minutesAgo * MIN };
}

export function fixtureProjects(): ProjectSummary[] {
  return [
    project('p-neon', 'Neon earbuds teaser', 'video', '16:9', 3, THUMBS.neon, 'cyberpunk'),
    project('p-sleep', '5 tips for better sleep', 'video', '9:16', 50, THUMBS.sleep),
    project('p-fox', 'Firefly fox platformer', 'game', '16:9', 60 * 5, THUMBS.fox, 'pixel-art'),
    project('p-light', 'The lighthouse keeper', 'movie', '21:9', 60 * 26, THUMBS.lighthouse, 'storybook'),
    project('p-isles', 'Floating islands at sunset', 'environment', '16:9', 60 * 24 * 3),
    project('p-coffee', 'Coffee: from farm to cup', 'graphic', '4:5', 60 * 24 * 6, THUMBS.coffee),
    project('p-rain', 'Rainy neon street', 'scene', '16:9', 60 * 24 * 12, THUMBS.rain, 'cinematic'),
    project('p-untitled', 'Untitled project', 'auto', '16:9', 60 * 24 * 40),
  ];
}

const agent = (id: string, title: string, status: RunState['agents'][number]['status']) =>
  ({ id, role: 'builder', title, model: 'claude-sonnet-5-5', status, text: '', thinking: '', toolCalls: [], usage: {}, turns: 1 }) as unknown as RunState['agents'][number];

export function fixtureRuns(): Record<string, RunState> {
  const now = Date.now();
  const base = {
    agents: [],
    usage: {},
    learnedShortcuts: [],
    pendingMedia: 0,
    log: [],
  };
  const a = {
    ...base,
    id: 'run-1',
    projectId: 'p-neon',
    request: { prompt: 'Make the drop hit harder' },
    status: 'building',
    decision: { agents: 3 },
    agents: [agent('a1', 'Visuals', 'running'), agent('a2', 'Sound', 'running'), agent('a3', 'Director', 'done')],
    startedAt: now - 40_000,
  } as unknown as RunState;
  const b = {
    ...base,
    id: 'run-2',
    projectId: 'p-fox',
    request: { prompt: 'Add a third level' },
    status: 'planning',
    startedAt: now - 8_000,
  } as unknown as RunState;
  return { [a.id]: a, [b.id]: b };
}

export function fixtureShortcuts(): Shortcut[] {
  const now = Date.now();
  const s = (id: string, name: string, title: string): Shortcut => ({
    id,
    name,
    kind: 'code',
    title,
    description: 'Learned from a recent build.',
    whenToUse: 'When a similar effect is requested.',
    tags: ['learned'],
    content: '() => {}',
    createdBy: 'ai',
    status: 'pending',
    version: 1,
    stats: { uses: 0, wins: 0, losses: 0 },
    createdAt: now,
    updatedAt: now,
  });
  return [s('s1', 'neonStreaks', 'Neon light streaks'), s('s2', 'bassDropShake', 'Bass drop camera shake'), s('s3', 'kineticCaption', 'Kinetic captions')];
}

/** A fake key for the harness only (never a real credential). */
export const FAKE_ANTHROPIC_KEY = 'sk-ant-api03-HARNESS0000000000000000000000000000000000-FAKE';
export const FAKE_OPENAI_KEY = 'sk-proj-HARNESS000000000000000000000-FAKE';
