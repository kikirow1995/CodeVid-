// movie-story — a short cartoon told with CV.movie: characters that talk (lip-sync + captions;
// device speech in the interactive preview), walk and run to marks, react with expressions,
// ambience beds per scene, transitions, and a custom-drawn kite.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-movie --modules=gfx,fx,audio,movie
//   node runtime/dev/harness.mjs runtime/examples/movie-story.js --runtime-dir=/tmp/cv-movie \
//     --mode=headless --duration=30 --out=/tmp/cv-movie/out-story --captures=2,6,10,13,19,24

CV.stage({ aspect: '16:9' });

const lily = { species: 'human', name: 'Lily', hair: { style: 'ponytail', color: '#7a3e1d' }, outfit: { top: '#ffcf3f', bottom: '#3d4f7a' } };
const biscuit = { species: 'dog', name: 'Biscuit', skin: '#d9a066', outfit: { accessory: 'scarf' } };
const fox = { species: 'fox', name: 'Professor Fox', skin: '#f07a2a', outfit: { accessory: 'glasses', top: '#3b4a6b' } };

// The kite: a diamond with a bow tail, drawn in scene coordinates.
function drawKite(ctx, x, y, t, sway) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(t * 1.7) * sway);
  ctx.fillStyle = '#e8505b';
  ctx.strokeStyle = '#2b2235';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, -70);
  ctx.lineTo(48, 0);
  ctx.lineTo(0, 90);
  ctx.lineTo(-48, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -70);
  ctx.lineTo(0, 90);
  ctx.moveTo(-48, 0);
  ctx.lineTo(48, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 90);
  for (let i = 1; i <= 4; i++) ctx.quadraticCurveTo(Math.sin(t * 3 + i) * 30, 90 + i * 34 - 17, Math.sin(t * 3 + i + 0.5) * 12, 90 + i * 34);
  ctx.stroke();
  ctx.restore();
}

CV.movie({
  title: 'The Lost Kite',
  music: { mood: 'playful', genre: 'orchestral', volume: 0.4 },
  transition: { type: 'wipeLeft', duration: 0.8 },
  scenes: [
    {
      id: 'meadow',
      background: { sky: 'day', ground: 'grass' },
      ambience: 'birds',
      elements: [
        { type: 'title', text: 'The Lost Kite', layout: 'upper', out: 2.6 },
        { id: 'lily', type: 'character', character: lily, x: 760, action: 'sad', expression: 'sad' },
        { id: 'biscuit', type: 'character', character: biscuit, x: 1120, scale: 0.8, facing: -1, animate: [{ at: 5, action: 'jump' }, { at: 5.8, action: 'idle', expression: 'happy' }] },
      ],
      voice: [
        { text: 'Oh no, Biscuit! My kite flew away!', speaker: 'lily', at: 1.2 },
        { text: "Don't worry, Lily. We'll find it!", speaker: 'biscuit' },
      ],
    },
    {
      id: 'oak',
      background: { sky: 'sunset', ground: 'grass' },
      ambience: 'wind',
      camera: { from: { zoom: 1.05, x: -60 }, to: { zoom: 1.12, x: 40 }, ease: 'inOutSine' },
      elements: [
        {
          type: 'custom',
          x: 1605,
          y: 'floor',
          z: -1,
          draw: (ctx, t) => {
            // the old oak with the kite stuck in it, standing where the characters stand
            ctx.fillStyle = '#5a3a28';
            ctx.fillRect(-35, -400, 70, 400);
            ctx.fillStyle = '#3f7a4a';
            for (const [cx, cy, r] of [[0, -490, 190], [-125, -420, 130], [125, -420, 140], [0, -360, 150]]) {
              ctx.beginPath();
              ctx.arc(cx, cy, r, 0, Math.PI * 2);
              ctx.fill();
            }
            drawKite(ctx, 85, -530, t, 0.05);
          },
        },
        { id: 'lily', type: 'character', character: lily, x: 240, walkTo: [{ x: 720, at: 0.3 }] },
        { id: 'biscuit', type: 'character', character: biscuit, x: 80, scale: 0.8, walkTo: [{ x: 900, at: 0.4, run: true }] },
        { id: 'fox', type: 'character', character: fox, x: 1300, facing: -1, action: 'point', expression: 'happy' },
      ],
      voice: [
        { text: 'Looking for a red kite? It is stuck in the old oak tree!', speaker: 'fox', at: 2.2 },
        { text: 'Thank you, Professor Fox!', speaker: 'lily' },
      ],
      sfx: [{ name: 'wind-gust', at: 1 }],
    },
    {
      id: 'night',
      background: { sky: 'night', ground: 'grass' },
      ambience: 'night',
      transition: { type: 'fade', duration: 1 },
      elements: [
        { type: 'particles', preset: 'fireflies' },
        { type: 'custom', x: 840, y: 'floor', draw: (ctx, t) => {
          // the rescued kite flying high on its string, from Lily's hand
          ctx.strokeStyle = 'rgba(255,255,255,0.7)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(0, -250);
          ctx.quadraticCurveTo(310, -410, 610 + Math.sin(t) * 20, -620);
          ctx.stroke();
          drawKite(ctx, 610 + Math.sin(t) * 20, -620 + Math.cos(t * 1.3) * 12, t, 0.18);
        } },
        { id: 'lily', type: 'character', character: lily, x: 780, action: 'cheer' },
        { id: 'biscuit', type: 'character', character: biscuit, x: 1060, scale: 0.8, facing: -1, action: 'dance' },
        { type: 'title', text: 'The End', layout: 'upper', in: 4.2 },
      ],
      voice: [{ text: 'We got it back! Best day ever!', speaker: 'lily', at: 0.8 }],
    },
  ],
});
