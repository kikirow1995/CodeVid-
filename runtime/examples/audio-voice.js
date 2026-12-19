// audio-voice — a short scripted dialogue with captions, per-speaker lip sync and music that
// ducks under the voices. Without speech assets the lines use the device's speech synthesis in
// the interactive preview (not exported); timing, captions and the lip-sync envelope are
// deterministic everywhere. Pass { asset: 'line-1' } per line to use generated speech files —
// they play on the voice bus, set the timing from their real length and export with the video.
CV.stage({ background: '#101320' });

CV.audio.music({ genre: 'lofi', mood: 'calm', intensity: 0.45, seed: 4 });

const lines = CV.voice.script([
  { speaker: 'ava', at: 0.8, text: 'Hi, I am Ava. Everything you hear is made in the browser.' },
  { speaker: 'max', text: 'And I am Max. Our mouths follow the voice level, line by line.' },
  { speaker: 'ava', text: 'The music ducks under us while we talk.', gap: 0.5 },
  { speaker: 'max', text: 'And every line gets a caption, right on time.' },
]);
const last = lines[lines.length - 1];
CV.duration(last.start + last.duration + 1.5);

const D = CV.draw;
const PEOPLE = [
  { id: 'ava', name: 'Ava', x: 620, color: '#ff8fab' },
  { id: 'max', name: 'Max', x: 1300, color: '#7cc6ff' },
];

CV.onDraw((ctx, t) => {
  D.sky(['#141a2e', '#0b0e18']);
  for (const p of PEOPLE) {
    const open = CV.voice.level(p.id); // 0–1, this speaker only
    const bob = Math.sin(t * 2 + p.x) * 6;
    D.circle(p.x, 400 + bob, 180, { fill: p.color });
    D.circle(p.x - 58, 352 + bob, 17, { fill: '#1a1a2a' });
    D.circle(p.x + 58, 352 + bob, 17, { fill: '#1a1a2a' });
    D.ellipse(p.x, 462 + bob, 56, 8 + open * 44, 0, { fill: '#3a1426' });
    D.text(p.name, p.x, 630, { size: 40, weight: 700, color: open > 0.05 ? '#ffffff' : '#8a90b0', align: 'center' });
  }

  // Bus meters: the voice level and the (ducked) music level.
  const vm = CV.audio.analyser.level('voice');
  const mm = CV.audio.analyser.level('music');
  D.text('voice', 760, 715, { size: 22, color: '#8a90b0', align: 'right', baseline: 'middle' });
  D.roundRect(780, 706, 380 * vm + 4, 18, 9, { fill: '#ffd166' });
  D.text('music', 760, 755, { size: 22, color: '#8a90b0', align: 'right', baseline: 'middle' });
  D.roundRect(780, 746, 380 * mm + 4, 18, 9, { fill: '#06d6a0' });

  // CV.captions draws the captions when the graphics module provides it; otherwise draw the
  // current line ourselves.
  if (!CV.captions) {
    const line = lines.find((l) => t >= l.start && t < l.start + l.duration);
    if (line) D.text(line.text, 960, 975, { size: 40, weight: 600, color: '#ffffff', align: 'center', maxWidth: 1500 });
  }
});
