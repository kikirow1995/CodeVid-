// movie-trailer — a cinematic teaser with CV.movie: the 'cinematic' style (grade, bloom,
// letterbox), huge kinetic titles, white flashes between beats, particles, camera shake,
// trailer music and hits.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-movie --modules=gfx,fx,audio,movie
//   node runtime/dev/harness.mjs runtime/examples/movie-trailer.js --runtime-dir=/tmp/cv-movie \
//     --mode=headless --duration=22 --out=/tmp/cv-movie/out-trailer --captures=1.5,4.5,7,10,14,18

CV.stage({ aspect: '16:9' });

CV.movie({
  title: 'Eclipse',
  style: 'cinematic',
  music: { mood: 'epic', genre: 'trailer' },
  transition: { type: 'flash', duration: 0.5 },
  captions: false,
  scenes: [
    {
      id: 'open',
      duration: 3.6,
      background: { sky: 'space' },
      camera: { from: { zoom: 1 }, to: { zoom: 1.12 }, ease: 'inOutSine' },
      transition: { type: 'fade', duration: 1.2 },
      elements: [
        { type: 'text', text: 'WHEN THE SUN GOES DARK', style: { size: 54, letterSpacing: 14, effect: 'fade', by: 'char' } },
      ],
      sfx: [{ name: 'riser', at: 0.6 }],
    },
    {
      id: 'hit',
      duration: 3,
      background: '#050608',
      camera: { shake: 10 },
      elements: [
        { type: 'particles', preset: 'embers' },
        { type: 'text', text: 'ONE LAST LIGHT', in: 0.1, style: { size: 150, weight: 800, effect: 'scaleIn', by: 'word' } },
      ],
      sfx: [{ name: 'impact', at: 0 }, { name: 'boom', at: 0.05 }],
    },
    {
      id: 'storm',
      duration: 3.4,
      background: { sky: 'storm', ground: 'stone' },
      camera: { from: { zoom: 1.08, x: 80 }, to: { zoom: 1, x: -40 } },
      elements: [
        { type: 'particles', preset: 'rain' },
        { id: 'hero', type: 'character', character: { species: 'human', hair: { style: 'short', color: '#1d1b24' }, outfit: { top: '#2a2d34', accessory: 'cape' } }, x: 1180, scale: 1.25, facing: -1, action: 'idle', expression: 'angry' },
        { type: 'text', text: 'Against the dark', x: 560, y: 470, style: { size: 70, effect: 'blurIn' } },
      ],
      sfx: [{ name: 'thunder', at: 0.4 }],
    },
    {
      id: 'title',
      duration: 5,
      background: '#000000',
      transition: { type: 'zoomIn', duration: 0.6 },
      fx: [{ name: 'bloom', strength: 0.6 }, 'vignette', 'grain', { name: 'letterbox', ratio: 2.39 }],
      elements: [
        { type: 'particles', preset: 'warp' },
        { type: 'title', text: 'ECLIPSE', subtitle: 'COMING SOON', style: { size: 230, letterSpacing: 40, effect: 'blurIn' } },
      ],
      sfx: [{ name: 'gong', at: 0.1 }],
    },
  ],
});
