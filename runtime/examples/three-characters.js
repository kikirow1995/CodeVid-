// three-characters — two characters meet in a park: they walk in, wave, chat (mouths move,
// speech bubbles follow their heads), then one dances while a robot naps on a bench; the
// camera orbits slowly the whole time.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-three --modules=gfx,fx
//   node runtime/dev/harness.mjs runtime/examples/three-characters.js --runtime-dir=/tmp/cv-three \
//     --mode=headless --3d --duration=16 --captures=1,4,6.5,9,12,15 --out=/tmp/cv-three/out-three-characters
//
// The script is a timeline of CV.after() calls, so every run and export is frame-identical.

CV.duration(16);
const stage = CV.stage();
const THREE = CV.three.THREE;

const world = CV.three.world({ camera: { fov: 40, position: [0, 1.8, 6.5], lookAt: [0, 1.05, 0] }, lights: 'golden' });
world.sky({ preset: 'sunset', sunElevation: 14, sunAzimuth: 30 });
world.ground({ size: 160, color: '#7fae5b' });
world.trees({ kind: 'oak', count: 26, area: 70, clear: 14, seed: 2 });
world.trees({ kind: 'birch', count: 18, area: 70, clear: 14, seed: 3 });
world.grass({ count: 6000, area: 26, color: '#86b85e', height: 0.22 }); // short lawn
world.rocks({ count: 10, area: 40, clear: 9, seed: 4 });

// A park bench for the robot.
const wood = world.material('wood', { color: '#9c6b43' });
const iron = world.material('metal', { color: '#2b2d31', roughness: 0.45 });
const bench = new THREE.Group();
for (const [y, z] of [[0.46, -0.08], [0.46, 0.12], [0.84, -0.22]]) {
  const slat = new THREE.Mesh(new THREE.BoxGeometry(2, 0.05, y > 0.5 ? 0.3 : 0.18), wood);
  slat.position.set(0, y, z);
  if (y > 0.5) slat.rotation.x = -0.25;
  bench.add(slat);
}
for (const x of [-0.85, 0.85]) {
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.5), iron);
  leg.position.set(x, 0.23, 0.02);
  bench.add(leg);
}
bench.position.set(3.2, 0, -3.4);
bench.rotation.y = -0.5;
world.add(bench);

// Cast: two people and a robot.
const ana = world.character({ name: 'Ana', style: 'lowpoly', top: '#e4572e', bottom: '#2e4057', hair: '#3b2416', position: [-5, 0, 0.8] });
const bo = world.character({ name: 'Bo', style: 'toon', top: '#3fa34d', bottom: '#33658a', hair: '#f2c14e', position: [4.6, 0, 0.6] });
const robo = world.character({ name: 'Robo', style: 'robot', position: [3.2, 0, -3.4] });
robo.object.rotation.y = -0.5; // same heading as the bench: sits facing out of it
robo.play('sit', { seat: 0.48 });

// 0 s: both walk in and meet in the middle. On arrival they turn half towards the camera
// (a stage "cheat") and look at each other.
ana.moveTo([-0.8, 0, 0.5]).then(() => {
  ana.face([0.8, 0, 1.4]);
  ana.lookAt(bo);
});
bo.moveTo([0.8, 0, 0.5], { speed: 1.15 }).then(() => {
  bo.face([-0.8, 0, 1.4]);
  bo.lookAt(ana);
});
ana.lookAt([0, 1.6, 6.5]); // Ana glances at the camera while she walks

const say = [];
// 4.2 s: Ana waves and says hi; 6.4 s: Bo answers; 9 s: Bo dances, Ana jumps for joy.
CV.after(4.2, () => {
  ana.play('wave', { duration: 1.6 });
  say.push({ who: ana, text: 'Hey Bo! Lovely evening.', from: 4.3, to: 6.3 });
});
CV.after(5.8, () => ana.play('talk', { duration: 0.6 }));
CV.after(6.4, () => {
  bo.play('talk', { duration: 2.2 });
  say.push({ who: bo, text: 'Want to see my new moves?', from: 6.5, to: 8.7 });
});
CV.after(9, () => {
  bo.play('dance');
  ana.play('jump');
});
CV.after(10.4, () => {
  ana.play('talk', { duration: 1.6 });
  say.push({ who: ana, text: 'Ha! Not bad at all!', from: 10.5, to: 12.3 });
});
CV.after(12.6, () => ana.play('dance', { speed: 0.9 }));

// Slow orbit around the pair.
world.cameraMove.orbit([0, 1.05, 0], { radius: 6.5, height: 0.75, speed: 0.04, start: -0.3 });

// Speech bubbles: project each speaker's head into the 2D stage.
const head = new THREE.Vector3();
CV.onDraw((ctx, t) => {
  for (const s of say) {
    if (t < s.from || t > s.to) continue;
    const a = Math.min(1, (t - s.from) / 0.25, (s.to - t) / 0.25);
    s.who.object.getWorldPosition(head);
    head.y += 2.25;
    head.project(world.camera);
    const x = (head.x * 0.5 + 0.5) * stage.width;
    const y = (-head.y * 0.5 + 0.5) * stage.height;
    const fs = Math.round(Math.min(stage.height * 0.032, stage.width * 0.045)); // portrait-safe
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    const w = ctx.measureText(s.text).width + fs * 1.3;
    const h = fs * 2;
    // Keep the bubble on screen; the tail still points at the speaker.
    const m = fs * 0.5;
    const bx = Math.min(Math.max(x, w / 2 + m), stage.width - w / 2 - m);
    const tx = Math.min(Math.max(x, bx - w / 2 + h / 2), bx + w / 2 - h / 2);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.beginPath();
    pill(ctx, bx - w / 2, y - h, w, h);
    ctx.moveTo(tx - fs * 0.4, y - 1);
    ctx.lineTo(tx, y + fs * 0.6);
    ctx.lineTo(tx + fs * 0.4, y - 1);
    ctx.fill();
    ctx.fillStyle = '#1d2430';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.text, bx, y - h / 2);
    ctx.restore();
  }
});

// Rounded pill path (ctx.roundRect is missing on iOS 15).
function pill(ctx, x, y, w, h) {
  const r = h / 2;
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
