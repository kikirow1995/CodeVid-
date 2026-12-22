// movie-explainer — a five-scene product explainer made with one CV.movie spec: a title card,
// a lower third, an animated bar chart, counters and a closing call to action, narrated (device
// speech in the preview, captions everywhere) over procedural music.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-movie --modules=gfx,fx,audio,movie
//   node runtime/dev/harness.mjs runtime/examples/movie-explainer.js --runtime-dir=/tmp/cv-movie \
//     --mode=headless --duration=34 --out=/tmp/cv-movie/out-explainer --captures=1.5,6,11,17,23,30

CV.stage({ aspect: '16:9' });

const movie = CV.movie({
  title: 'Nimbus',
  music: { mood: 'uplifting', genre: 'electronic', volume: 0.55 },
  transition: { type: 'crossfade', duration: 0.7 },
  scenes: [
    {
      id: 'intro',
      background: { gradient: ['#1b2250', '#3a1f5c', '#0f1330'], angle: 35 },
      elements: [
        { type: 'particles', preset: 'stars' },
        { type: 'title', text: 'Nimbus', subtitle: 'Notes that organise themselves' },
      ],
      voice: [{ text: 'Meet Nimbus. Notes that organise themselves.' }],
      sfx: [{ name: 'whoosh', at: 0.2 }],
    },
    {
      id: 'founder',
      background: { sky: 'dawn' },
      elements: [
        {
          id: 'maya',
          type: 'character',
          character: { species: 'human', hair: { style: 'long', color: '#2b1d16' }, outfit: { top: '#4d7cff', accessory: 'glasses' } },
          x: 1300,
          scale: 1.35,
          action: 'talk',
        },
        { type: 'text', text: 'Built by people\nwho hate messy notes', x: 'left', y: 330, style: { size: 64, align: 'left', effect: 'slideUp' } },
        { type: 'lowerThird', name: 'Maya Chen', role: 'Founder, Nimbus', in: 1.2 },
      ],
      voice: [{ text: 'I kept losing ideas in a hundred scattered notes. So we built something smarter.', speaker: 'maya' }],
    },
    {
      id: 'chart',
      background: '#101528',
      elements: [
        {
          type: 'bars',
          title: 'Minutes spent searching for notes, per week',
          data: [
            { label: 'Paper', value: 84 },
            { label: 'Docs', value: 61 },
            { label: 'Other apps', value: 47 },
            { label: 'Nimbus', value: 9 },
          ],
          highlight: 'Nimbus',
          suffix: ' min',
        },
      ],
      voice: [{ text: 'Teams using Nimbus spend nine minutes a week searching. Down from over an hour.' }],
    },
    {
      id: 'numbers',
      background: { pattern: 'dots', colors: ['#141a33', '#232c55'] },
      elements: [
        { type: 'counter', from: 0, to: 250000, suffix: '+', x: 560, y: 500 },
        { type: 'text', text: 'teams', x: 560, y: 640, style: { size: 44, color: '#9fb2ff' } },
        { type: 'counter', from: 0, to: 4.9, decimals: 1, suffix: ' ★', x: 1360, y: 500, style: { color: '#ffc94d' } },
        { type: 'text', text: 'average rating', x: 1360, y: 640, style: { size: 44, color: '#9fb2ff' } },
      ],
      voice: [{ text: 'A quarter of a million teams already rely on it, and they love it.' }],
      sfx: [{ name: 'chime', at: 2 }],
    },
    {
      id: 'cta',
      background: { gradient: ['#ff6b8b', '#a77bff'], angle: 120 },
      transition: { type: 'circleIn', duration: 0.9 },
      elements: [
        { type: 'title', text: 'Try Nimbus free', subtitle: 'nimbus.app', layout: 'center' },
        { type: 'particles', preset: 'confetti', in: 0.6 },
      ],
      voice: [{ text: 'Try Nimbus free today.' }],
      sfx: [{ name: 'success', at: 0.5 }],
    },
  ],
});

movie.on('scene', (i, id) => CV.debug?.log?.(`scene ${i}: ${id}`));
