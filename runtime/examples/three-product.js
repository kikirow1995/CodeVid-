// three-product — product turntable: chrome, glass and gold pieces on a slowly turning
// plinth, studio lighting with soft shadows and reflections, a gold 3D title and a slow push-in.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-three --modules=gfx,fx
//   node runtime/dev/harness.mjs runtime/examples/three-product.js --runtime-dir=/tmp/cv-three \
//     --mode=headless --3d --duration=12 --captures=0.5,4,8,11.5 --out=/tmp/cv-three/out-three-product

CV.duration(12);
const stage = CV.stage();
const THREE = CV.three.THREE;

const world = CV.three.world({
  camera: { fov: 30, position: [0, 2.3, 9.2], lookAt: [0, 1.25, 0] },
  lights: 'studio',
  post: ['bloom'],
  bloom: { strength: 0.4, radius: 0.5 }, // threshold follows the lighting: only speculars and the gold glint bloom
});
world.ground({ size: 40, color: '#a39e96' }); // seamless studio floor (fades into the backdrop)

// The turntable: a dark plinth carrying the three pieces.
const turntable = new THREE.Group();
world.add(turntable);
turntable.add(world.cylinder({ radius: 2.3, height: 0.22, position: [0, 0.11, 0], material: 'plastic', color: '#1f2228' }));

const ball = world.sphere({ radius: 0.55, position: [-1.25, 0.77, 0.4], material: 'chrome' });
const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.4, 0.14, 200, 28), world.material('glass', { color: '#cdeeff' }));
knot.position.set(1.25, 0.92, 0.35);
const ring = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.13, 40, 120), world.material('gold'));
ring.position.set(0, 0.87, -0.95);
turntable.add(ball, knot, ring);

const title = world.text3d('AURUM', { size: 0.6, depth: 0.16, material: 'gold', position: [0, 2.85, -1.8] });

world.onFrame((dt, t) => {
  turntable.rotation.y = t * 0.42;
  knot.rotation.set(t * 0.35, t * 0.8, 0);
  ring.rotation.set(0.25 * Math.sin(t * 0.9), t * 0.6, 0);
  title.position.y = 2.85 + Math.sin(t * 1.3) * 0.04;
  title.rotation.y = Math.sin(t * 0.5) * 0.12;
});

// Slow push-in over the whole clip.
world.cameraMove.dolly([0, 2.3, 9.2], [0, 1.95, 7.6], { duration: 12, lookAt: [0, 1.3, 0], ease: 'inOutSine' });

// 2D tagline at the top of the frame, over the dark backdrop.
CV.onDraw((ctx, t) => {
  const a = Math.min(1, Math.max(0, (t - 0.8) / 1.2));
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = a * 0.8;
  ctx.fillStyle = '#dfe3ea';
  ctx.font = `500 ${Math.round(Math.min(stage.width, stage.height) * 0.026)}px Inter, system-ui, sans-serif`; // portrait-safe
  ctx.textAlign = 'center';
  ctx.fillText('C H R O M E   ·   G L A S S   ·   G O L D', stage.width / 2, stage.height * 0.07);
  ctx.restore();
});
