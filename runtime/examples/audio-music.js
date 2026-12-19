// audio-music — four generative pieces back to back (electronic, lofi, orchestral, synthwave).
// Each one is composed from its seed, so the export is note-for-note what you hear in the
// preview. Visuals follow the music through track.beat (a pure function of time) and the
// deterministic onBeat/onBar callbacks; intensity rises bar by bar.
CV.stage({ background: '#0a0b12' });

const SEG = 12;
const PIECES = [
  { genre: 'electronic', mood: 'uplifting', hue: 190 },
  { genre: 'lofi', mood: 'romantic', hue: 28 },
  { genre: 'orchestral', mood: 'heroic', hue: 45 },
  { genre: 'synthwave', mood: 'epic', hue: 300 },
];
CV.duration(SEG * PIECES.length);

const tracks = PIECES.map((p, i) => {
  // Every piece ends with a proper final chord at its duration; the next one starts on time.
  const track = CV.audio.music({ genre: p.genre, mood: p.mood, at: i * SEG, duration: SEG, seed: 7 + i, intensity: 0.35 });
  // Intensity changes are picked up from the next bar: build up as the piece goes on.
  track.onBar((bar) => {
    track.intensity = Math.min(1, 0.35 + bar * 0.12);
  });
  return track;
});

// A ring spawns on every beat of the current piece (callbacks fire from the update phase, in
// order, on every frame they cross — identical in the preview and the export).
const rings = [];
tracks.forEach((track, i) =>
  track.onBeat((beat) => {
    rings.push({ t: track.beatTime(beat), strong: beat % 4 === 0, hue: PIECES[i].hue });
    if (rings.length > 24) rings.shift();
  }),
);

const D = CV.draw;
CV.onDraw((ctx, t) => {
  const i = Math.min(PIECES.length - 1, Math.floor(t / SEG));
  const p = PIECES[i];
  const track = tracks[i];
  D.sky([`hsl(${p.hue}, 45%, 9%)`, `hsl(${p.hue + 30}, 50%, 4%)`]);

  // Beat pulse from the track's beat phase.
  const phase = track.beat - Math.floor(track.beat);
  const pulse = track.beat > 0 ? Math.pow(1 - phase, 3) : 0;
  for (const r of rings) {
    const age = t - r.t;
    if (age < 0 || age > 1.6) continue;
    D.circle(960, 520, 160 + age * (r.strong ? 520 : 320), {
      stroke: `hsla(${r.hue}, 90%, 65%, ${(1 - age / 1.6) * (r.strong ? 0.8 : 0.4)})`,
      lineWidth: r.strong ? 6 : 3,
    });
  }
  D.circle(960, 520, 150 + pulse * 30, { fill: `hsl(${p.hue}, 85%, ${45 + pulse * 20}%)` });
  D.text(p.genre, 960, 500, { size: 50, weight: 800, color: '#0a0b12', align: 'center', baseline: 'middle' });
  D.text(`${Math.round(track.bpm)} bpm · ${track.key}`, 960, 560, { size: 28, weight: 600, color: '#0a0b12', align: 'center', baseline: 'middle' });

  // Section, bar and intensity.
  const bar = Math.max(0, Math.floor(track.beat / 4));
  D.text(`${track.section || '…'}  ·  bar ${bar + 1}`, 960, 820, { size: 34, weight: 600, color: '#e8ecff', align: 'center' });
  D.roundRect(760, 880, 400, 14, 7, { fill: 'rgba(255,255,255,0.12)' });
  D.roundRect(760, 880, 400 * track.intensity, 14, 7, { fill: `hsl(${p.hue}, 90%, 60%)` });
  D.text('intensity', 960, 925, { size: 22, color: '#8890b8', align: 'center' });

  // Spectrum from the analyser (estimated from the composed notes: deterministic).
  const bands = CV.audio.analyser.bands(48);
  const w = 1500 / bands.length;
  bands.forEach((v, k) => {
    const h = 4 + v * 90;
    D.roundRect(210 + k * w + 2, 1060 - h, w - 4, h, 4, { fill: `hsla(${p.hue + k * 2}, 90%, 60%, 0.85)` });
  });
});
