// three-landscape — procedural valley: seeded terrain with a lake, pine/oak/birch forest, rocks,
// wind-blown grass, drifting clouds, a full morning → sunset → dusk cycle and a fly-through.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-three --modules=gfx,fx
//   node runtime/dev/harness.mjs runtime/examples/three-landscape.js --runtime-dir=/tmp/cv-three \
//     --mode=headless --3d --duration=20 --captures=1,6,11,16,19.5 --out=/tmp/cv-three/out-three-landscape
//
// Everything is seeded and driven by the CV clock, so every run (and every export) is identical.

CV.duration(20);
const stage = CV.stage();

const world = CV.three.world({
  camera: { fov: 55, position: [96, 34, 88], lookAt: [0, 6, 0] },
});

world.sky({ preset: 'day' });
const land = world.terrain({ biome: 'grassland', size: 240, height: 30, seed: 7, water: true });
world.trees({ count: 150, kind: 'pine', seed: 3 });
world.trees({ count: 45, kind: 'oak', seed: 4 });
world.trees({ count: 30, kind: 'birch', seed: 5 });
world.rocks({ count: 60, seed: 6 });
world.grass({ count: 9000, area: 70 });
world.clouds({ count: 16, height: 62 });

// 20 s of video = half a day: morning light at t=0, noon at t≈8, sunset at t≈18, dusk at the end.
world.dayNight({ cycle: 40, start: 0.3 });

// A slow sweep over the hills and down across the lake. flyThrough keeps the camera above the
// ground automatically, so the path can be sketched loosely.
world.cameraMove.flyThrough(
  [
    [96, 34, 88],
    [52, 24, 52],
    [16, 16, 30],
    [-22, 14, 10],
    [-52, 20, -26],
    [-70, 30, -70],
  ],
  { duration: 20, ease: 'inOutSine' },
);

// A small 2D title over the 3D frame (core canvas API, drawn after the 3D composite).
CV.onDraw((ctx, t) => {
  const a = Math.min(1, t / 1.2) * Math.min(1, Math.max(0, (6 - t) / 1.2));
  if (a <= 0) return;
  const s = stage;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  const u = Math.min(s.width, s.height); // type scale that also fits portrait stages
  ctx.font = `600 ${Math.round(u * 0.07)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText('The Valley', s.width * 0.06, s.height * 0.16);
  ctx.font = `400 ${Math.round(u * 0.03)}px Inter, system-ui, sans-serif`;
  ctx.fillText(`seeded terrain · ${land.size} m across · one day in 40 s`, s.width * 0.062, s.height * 0.215);
  ctx.restore();
});
