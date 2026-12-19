// The project the mocked builder agent "writes" during the end-to-end run, plus the answers of the
// router, the QA reviewer and the librarian. The project is a real CV-API piece (see
// runtime/src/api.ts and runtime/docs/*.md): an animated kinetic title, particles, beat-synced
// rings and a procedural soundtrack with sound effects. The headless QA run executes it for real.

export const PROMPT = 'An 8-second neon title sting that says NEON PULSE, with sparkles and a synthwave beat';

export const PROJECT_TITLE = 'Neon Pulse';

export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Neon Pulse</title>
</head>
<body>
  <script src="main.js"></script>
</body>
</html>
`;

export const MAIN_JS = `// Neon Pulse — an 8-second kinetic title sting: neon type, sparkles, beat-synced rings
// and a procedural synthwave soundtrack with sound effects. Everything runs on CV time.
(function () {
  const PINK = '#ff4fd8';
  const CYAN = '#7cf7ff';
  const D = CV.draw;

  CV.stage({ aspect: '16:9', background: '#07060f' });
  CV.duration(8);

  // Backdrop: a deep night gradient with a vignette.
  CV.node(() => {
    D.sky(['#07060f', '#160c33', '#3a0f4d']);
    D.vignette(0.55);
  }, { layer: 'background' });

  // Music first, so the rings can follow its beat.
  const music = CV.audio.music({ mood: 'uplifting', genre: 'synthwave', duration: 8, intensity: 0.7 });

  // Rings that pulse on every beat behind the title.
  CV.onDraw((ctx) => {
    const pulse = 1 - ((music.beat || 0) % 1);
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = 0.22 - i * 0.06;
      ctx.strokeStyle = i % 2 ? CYAN : PINK;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(960, 520, 250 + i * 130 + pulse * 28, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, -100);

  // Particles: a star field, a sparkle cloud around the title and a burst on the impact.
  CV.particles('stars');
  CV.particles('magic', { x: 960, y: 520, scale: 1.4 });
  const burst = CV.particles('explosion', { x: 960, y: 500, autoStart: false, colors: ['#ffffff', PINK, CYAN] });

  // Kinetic type.
  CV.text.create('NEON PULSE', {
    y: 500,
    size: 190,
    weight: 900,
    effect: 'slideUp',
    by: 'char',
    at: 0.4,
    duration: 0.8,
    gradient: ['#ffffff', PINK],
    glow: { color: 'rgba(255,79,216,0.55)', blur: 40 },
    idle: 'float',
  });
  CV.text.create('made with CodeVid Studio', {
    y: 680,
    size: 56,
    weight: 600,
    color: CYAN,
    effect: 'fade',
    at: 1.6,
    duration: 0.9,
    letterSpacing: 6,
  });

  // Sound design on the timeline.
  CV.audio.sfx('whoosh', { at: 0.35 });
  CV.audio.sfx('impact', { at: 1.25 });
  CV.audio.sfx('sparkle', { at: 1.7 });
  CV.after(1.25, () => burst.burst());
})();
`;

export const ROUTER_ANSWER = {
  kind: 'video',
  complexity: 'simple',
  agents: 1,
  needs: { threeD: false, game: false, voice: false, music: true, sfx: true, realisticMedia: false },
  explanation: 'An 8-second neon kinetic title sting with sparkles and a synthwave beat.',
};

export const REVIEW_ANSWER = {
  pass: true,
  score: 8,
  issues: [],
  summary: 'Bold, readable neon title with depth from the rings and sparkles; ready to share.',
};

/** A learned code shortcut (validated by the app with a real headless run of `example`) and a recipe. */
export const LIBRARIAN_ANSWER = {
  shortcuts: [
    {
      name: 'beatRings',
      kind: 'code',
      title: 'Beat-synced neon rings',
      description: 'Concentric glowing rings that pulse on every beat of a CV.audio.music track (or a fixed BPM).',
      whenToUse: 'Title stings, music visualisers and logo reveals that need a rhythmic backdrop behind centred text.',
      tags: ['rings', 'beat', 'neon', 'background'],
      content: `function (opts = {}) {
  const x = opts.x ?? CV.current.cx;
  const y = opts.y ?? CV.current.cy;
  const colors = opts.colors || ['#ff4fd8', '#7cf7ff'];
  const count = Math.max(1, Math.min(8, Math.round(opts.count ?? 3)));
  const radius = opts.radius ?? 250;
  const gap = opts.gap ?? 130;
  const bpm = opts.bpm ?? 120;
  const track = opts.track || null;
  const node = CV.node((ctx, t) => {
    const beat = track && typeof track.beat === 'number' ? track.beat : (t * bpm) / 60;
    const pulse = 1 - (beat % 1);
    for (let i = 0; i < count; i++) {
      ctx.globalAlpha = Math.max(0.04, 0.22 - i * 0.06);
      ctx.strokeStyle = colors[i % colors.length];
      ctx.lineWidth = opts.lineWidth ?? 6;
      ctx.beginPath();
      ctx.arc(x, y, radius + i * gap + pulse * 28, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, { layer: opts.layer || 'background' });
  return { node, destroy() { CV.remove(node); } };
}`,
      params: [
        'x, y: number — centre (stage centre)',
        "colors: string[] — ring colours, cycled (['#ff4fd8', '#7cf7ff'])",
        'count: number — rings, 1–8 (3)',
        'radius / gap: number — first ring radius and spacing in design units (250 / 130)',
        'bpm: number — pulse tempo when no track is given (120)',
        'track: MusicTrack — follow this CV.audio.music track instead of bpm',
        "layer: string — display layer ('background')",
      ].join('\n'),
      example: `CV.stage({ aspect: '16:9', background: '#07060f' });
CV.duration(4);
const music = CV.audio.music({ mood: 'uplifting', genre: 'synthwave', duration: 4 });
CV.lib.beatRings({ track: music });
CV.text.create('ON THE BEAT', { size: 140, weight: 900, effect: 'pop' });`,
    },
    {
      name: 'neonTitleSting',
      kind: 'recipe',
      title: 'Neon title sting in 8 seconds',
      description: 'How to build a short neon title sting: slide-up gradient title, sparkles, an impact burst and a synthwave bed.',
      whenToUse: 'Short intros, logo or title stings and channel bumpers with a neon or synthwave look.',
      tags: ['title', 'neon', 'sting', 'kinetic'],
      content: [
        '## Neon title sting',
        '',
        "1. `CV.stage({ background: '#07060f' })`, `CV.duration(8)`; sky gradient + vignette on the background layer.",
        "2. `CV.audio.music({ mood: 'uplifting', genre: 'synthwave', duration: 8 })` first, so visuals can follow `track.beat`.",
        "3. Title: `CV.text.create(text, { effect: 'slideUp', by: 'char', at: 0.4, duration: 0.8, size: 190, weight: 900, gradient: ['#fff', '#ff4fd8'], glow: { blur: 40 }, idle: 'float' })`.",
        "4. Subtitle 0.8–1.2 s later with `effect: 'fade'` and `letterSpacing: 6`.",
        "5. `CV.particles('magic')` around the title, `CV.particles('stars')` behind, and an `explosion` burst (`autoStart: false`) fired with `CV.after` on the impact.",
        "6. Sound: whoosh just before the title, impact on the burst, sparkle on the subtitle.",
        '',
        'Pitfall: keep the title under ~12 characters at 190 px so it fits 9:16 too.',
      ].join('\n'),
    },
  ],
};

export const BUILDER_THINKING = [
  'The user wants a short neon title sting. ',
  'Plan: a dark night gradient, the title sliding up per character with a pink gradient and glow, ',
  'sparkles around it, a burst on the impact, rings that pulse with a synthwave track, and three timed sound effects. ',
  'I will write index.html and main.js, then run the preview to check for errors.',
];

export const BUILDER_INTRO = "I'll build the sting as one main.js on the CV runtime: kinetic title, particles, beat-synced rings and a synthwave soundtrack.";

export const BUILDER_AFTER_WRITE = 'Both files are written. Let me run the preview to check it.';

export const BUILDER_SUMMARY =
  '**Neon Pulse** is ready: an 8-second title sting where NEON PULSE slides up letter by letter in a pink neon gradient, ' +
  'rings pulse on the synthwave beat, sparkles drift around the title and a burst hits on the impact, with whoosh, impact and sparkle sound effects. ' +
  'Ask me to change the words, colours or length.';

// ── A follow-up change in the same project (second run: one edit, no rewrite).
export const FOLLOWUP_PROMPT = 'Make the title glow cyan instead of pink';
export const FOLLOWUP_FIND = "gradient: ['#ffffff', PINK],";
export const FOLLOWUP_REPLACE = "gradient: ['#ffffff', CYAN],";
export const FOLLOWUP_INTRO = 'Switching the title gradient from pink to cyan; everything else stays as it is.';
export const FOLLOWUP_SUMMARY = 'Done: NEON PULSE now slides up in a cyan neon gradient. The rings, sparkles and sound are unchanged.';
/** The librarian finds nothing new in a one-line colour change. */
export const LIBRARIAN_NOTHING = { shortcuts: [] };
