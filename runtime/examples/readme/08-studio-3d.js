// 3D studio: a presenter beside a spinning product, orbiting camera, bloom
CV.duration(10);
const world = CV.three.world({
  lights: 'studio', post: ['bloom'],
  camera: { fov: 35, position: [0, 2.4, 10], lookAt: [0, 1.2, 0] },
});
world.ground({ color: '#b4b8c0', size: 40 });   // a light floor: glass shows it, chrome and gold reflect the studio
const host = world.character({ style: 'toon', top: '#ff5e5b', hair: '#2b1d14', name: 'host', position: [-1.8, 0, 0] });
host.play('wave', { duration: 2.5 });
CV.after(2.6, () => host.play('talk'));
CV.after(2.6, () => host.lookAt([1.4, 1.4, 0]));

const bottle = world.cylinder({ radius: 0.45, height: 1.6, material: 'glass', color: '#8fd3ff', position: [1.4, 0.8, 0] });
const cap = world.cylinder({ radius: 0.22, height: 0.32, material: 'gold', position: [1.4, 1.76, 0] });
world.sphere({ radius: 0.18, material: 'neon', color: '#ff2a6d', position: [1.4, 2.25, 0] });
world.onFrame((dt, t) => { bottle.rotation.y = t * 0.8; cap.rotation.y = t * 0.8; });   // t = clock time

world.text3d('AQUA', { size: 0.7, depth: 0.15, material: 'gold', position: [0, 3.2, -1.5] });
world.cameraMove.orbit([0, 1.2, 0], { radius: 10, height: 2.6, speed: 0.08 });

CV.voice.say('Meet Aqua. The bottle that reminds you to drink.', { at: 2.8, speaker: 'host' });
CV.audio.music({ mood: 'uplifting', genre: 'house', duration: 10, volume: 0.4 });
