// three-weather — one valley, five kinds of weather: clear → rain → thunderstorm (lightning,
// gusts, heavy rain) → snow → fog. Every change blends over ~2.5 s; rain and snow follow the
// camera, trees and grass lean with the wind.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-three --modules=gfx,fx
//   node runtime/dev/harness.mjs runtime/examples/three-weather.js --runtime-dir=/tmp/cv-three \
//     --mode=headless --3d --duration=22 --captures=2,6,10.5,15.5,20.5 --out=/tmp/cv-three/out-three-weather
//
// weather() calls form a timeline (pure function of clock time), so seeking and exports replay
// the same storm, lightning strikes included.

CV.duration(22);
const stage = CV.stage();

const world = CV.three.world({ camera: { fov: 50, lookAt: [0, 3, 0] } });
world.sky({ preset: 'day', sunElevation: 38, sunAzimuth: -40 });
const land = world.terrain({ biome: 'grassland', size: 160, height: 16, seed: 21, water: true });
world.trees({ kind: 'pine', count: 120, seed: 8 });
world.trees({ kind: 'birch', count: 30, seed: 9 });
world.rocks({ count: 30, seed: 10 });
world.grass({ count: 8000, area: 50 });
world.clouds({ count: 12, height: 46 });

// A slow arc around the valley for the whole piece, 13 m above the local ground so the camera
// clears the tree tops wherever the seeded hills are.
const path = [];
for (let i = 0; i <= 12; i++) {
  const a = 0.85 + i * 0.11;
  const x = Math.cos(a) * 42;
  const z = Math.sin(a) * 42;
  path.push([x, Math.max(land.heightAt(x, z), land.waterLevel ?? -1e9) + 13, z]);
}
world.camera.position.set(...path[0]);
world.cameraMove.flyThrough(path, { duration: 22, lookAt: [0, 3, 0], ease: 'linear' });

// The forecast.
const forecast = [
  [0, 'clear', 'Clear skies'],
  [3.5, 'rain', 'Rain'],
  [8, 'storm', 'Thunderstorm'],
  [13, 'snow', 'Snow'],
  [17.5, 'fog', 'Fog'],
];
world.weather('clear');
for (const [at, kind] of forecast) if (at > 0) CV.after(at, () => world.weather(kind));

// Caption: the current weather, cross-faded.
CV.onDraw((ctx, t) => {
  for (let i = 0; i < forecast.length; i++) {
    const from = forecast[i][0];
    const to = i + 1 < forecast.length ? forecast[i + 1][0] : 99;
    const a = Math.min(1, (t - from) / 0.6, (to - t) / 0.6);
    if (a <= 0) continue;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 14;
    ctx.font = `600 ${Math.round(Math.min(stage.width, stage.height) * 0.055)}px Inter, system-ui, sans-serif`; // portrait-safe
    ctx.fillText(forecast[i][2], stage.width * 0.05, stage.height * 0.9);
    ctx.restore();
  }
});
