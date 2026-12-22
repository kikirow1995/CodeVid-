// 3D environment: a procedural valley at sunset with a camera fly-through (no assets needed)
CV.duration(16);
const world = CV.three.world({ camera: { fov: 55, position: [90, 32, 80], lookAt: [0, 6, 0] } });
world.sky({ preset: 'sunset' });
world.terrain({ biome: 'grassland', size: 220, height: 28, seed: 7, water: true });
world.trees({ count: 140, kind: 'pine', seed: 3 });       // placed on the terrain, off the water
world.trees({ count: 40, kind: 'birch', seed: 4 });
world.rocks({ count: 50, seed: 5 });
world.grass({ count: 7000, area: 60 });
world.clouds({ count: 12, height: 60 });
world.particles('fireflies', { count: 300, area: 60 });

// Clock-driven camera path (seek/export safe); flyThrough keeps the camera above the ground.
world.cameraMove.flyThrough(
  [[90, 32, 80], [40, 20, 40], [0, 14, 10], [-40, 18, -30], [-70, 28, -70]],
  { duration: 16, ease: 'inOutSine' },
);

// 2D on top of 3D: text and captions draw over the 3D view.
CV.text.create('The Valley', {
  x: 140, y: 150, align: 'left', size: 120, effect: 'blurIn', at: 0.5, out: 5,
  shadow: { color: 'rgba(0,0,0,0.5)', blur: 24 },
});
CV.audio.ambience('forest', { volume: 0.8 });
CV.audio.music({ mood: 'calm', genre: 'ambient', duration: 16, volume: 0.5 });
