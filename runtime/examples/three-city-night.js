// three-city-night — procedural neon city at night: lit windows, neon signs and edge strips,
// street lamps, moving traffic, bloom; a low dolly down the avenue, then a crane up to the skyline.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-three --modules=gfx,fx
//   node runtime/dev/harness.mjs runtime/examples/three-city-night.js --runtime-dir=/tmp/cv-three \
//     --mode=headless --3d --duration=16 --captures=1,5,9,12,15.5 --out=/tmp/cv-three/out-three-city-night

CV.duration(16);

const world = CV.three.world({
  camera: { fov: 50, position: [0, 4, 104], lookAt: [0, 16, -60] },
  post: ['bloom'],
  bloom: { strength: 0.85, radius: 0.5, threshold: 0.8 },
});

// night: true picks the night look (dark sky, moonlight, fog) and lights every window;
// neon adds signs, rooftop edge strips and coloured light on the streets.
world.city({ blocks: 6, seed: 4, night: true, neon: true });
world.sky({ preset: 'night', stars: true });

// 0–9 s: glide down the middle of the main avenue (x = 0), eyes on the towers ahead.
world.cameraMove.dolly([0, 4, 104], [0, 7, 26], { duration: 9, lookAt: [0, 16, -60], ease: 'inOutSine' });

// 9–16 s: cut to a crane that rises from street level and swings round the central
// intersection to reveal the skyline (radius 72 keeps it above the z = 72 cross street).
world.cameraMove.crane({ target: [0, 16, 0], fromHeight: -10, toHeight: 54, radius: 72, duration: 7, at: 9 });
