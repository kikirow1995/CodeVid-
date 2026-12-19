/**
 * Built-in code shortcuts for procedural scenery and atmosphere. Every scene is a pure
 * function of clock time built from seeded tables (CV.rng), so seeking and export are exact.
 */
import { js, type SeedShortcut } from './types';

const parallaxLandscape: SeedShortcut = {
  seedVersion: 1,
  name: 'parallaxLandscape',
  kind: 'code',
  title: 'Parallax landscape (sky, sun, mountains, fog, birds)',
  description: 'A procedural vista: graded sky, glowing sun or moon with stars, soft clouds, 3–6 mountain ridges that scroll with parallax and fade into atmospheric haze, drifting fog bands and an optional flock of birds. Five time-of-day presets.',
  whenToUse: 'Establishing shots, title backgrounds, travel/adventure intros, calm ambient loops, game menu backdrops, story scenes without image assets.',
  tags: ['background', 'landscape', 'mountains', 'parallax', 'nature', 'sky', 'procedural', 'scenery'],
  params: js`
    preset: 'dawn' | 'day' | 'sunset' | 'night' | 'misty' (default 'sunset')
    speed: scroll speed in design units/s for the nearest ridge (default 60; 0 = still)
    layers: number of ridges 3–6 (default 5); fog: 0–1 (default 0.5)
    birds: true — a small flock crosses the sky (default true); sun: true (default true)
    seed: number/string for the terrain (default 1)
    layer: display layer (default 'background')
    returns { node, colors, destroy() }
  `,
  content: js`
    function parallaxLandscape(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var PRESETS = {
        dawn: { sky: ['#27325e', '#b86b8a', '#f7c48f'], sun: '#ffe3b3', far: '#a782a8', near: '#231d36', fog: '#f1b8a8', sunY: 0.33 },
        day: { sky: ['#3f86d4', '#8cc2ee', '#e3f3ff'], sun: '#fffbe6', far: '#9db9d7', near: '#24452f', fog: '#e8f3ff', sunY: 0.22 },
        sunset: { sky: ['#1d1b4b', '#b03a4c', '#fca46b'], sun: '#ffd27a', far: '#b65a6b', near: '#1c1124', fog: '#f59a76', sunY: 0.34 },
        night: { sky: ['#02040d', '#0a1835', '#1c3460'], sun: '#f4f1e6', far: '#283a63', near: '#05080f', fog: '#3b4f7a', sunY: 0.24, stars: true, moon: true },
        misty: { sky: ['#76838f', '#b7c1ca', '#e4e8eb'], sun: '#ffffff', far: '#b2bcc5', near: '#2b363b', fog: '#f0f2f4', sunY: 0.3, weakSun: true }
      };
      var P = PRESETS[opts.preset] || PRESETS.sunset;
      var speed = num(opts.speed, 60);
      var layers = Math.max(3, Math.min(6, Math.round(num(opts.layers, 5))));
      var fog = Math.max(0, Math.min(1, num(opts.fog, 0.5)));
      var rng = CV.rng('parallaxLandscape:' + (opts.seed == null ? 1 : opts.seed));
      var TABLE = [];
      for (var i = 0; i < 1024; i++) TABLE.push(rng.next());
      function noise1(x) {
        var i0 = Math.floor(x), f = x - i0, a = TABLE[((i0 % 1024) + 1024) % 1024], b = TABLE[(((i0 + 1) % 1024) + 1024) % 1024];
        return a + (b - a) * f * f * (3 - 2 * f);
      }
      function ridge(x, k, sharp) {
        var s = k * 97.3;
        var peaks = 1 - Math.abs(noise1(x * 1.3 + s + 7) * 2 - 1);
        var body = noise1(x + s) * 0.5 + noise1(x * 2.1 + s + 13) * 0.25;
        var detail = noise1(x * 4.7 + s + 31) * 0.15 + noise1(x * 9.3 + s + 57) * 0.1;
        return body * (1 - sharp) + peaks * peaks * sharp * 0.75 + detail;
      }
      var stars = [];
      if (P.stars) for (var j = 0; j < 160; j++) stars.push({ x: rng.next(), y: rng.next() * 0.6, r: rng.float(0.8, 2.4), tw: rng.float(0.5, 3), ph: rng.float(0, 6.28) });
      var clouds = [];
      for (var c = 0; c < 6; c++) {
        var puffs = [];
        for (var pf = rng.int(5, 8); pf > 0; pf--) puffs.push({ dx: rng.float(-0.5, 0.5), dy: rng.float(-0.12, 0.08), r: rng.float(0.12, 0.28) });
        clouds.push({ x: rng.next(), y: rng.float(0.08, 0.3), w: rng.float(0.16, 0.32), puffs: puffs });
      }
      var birds = [];
      for (var b = 0; b < 7; b++) birds.push({ dx: rng.float(-60, 60), dy: rng.float(-40, 40), ph: rng.float(0, 6.28), s: rng.float(0.8, 1.2) });

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H * 0.72, P.sky) });
        for (var s = 0; s < stars.length; s++) {
          var sr = stars[s];
          CV.draw.circle(sr.x * W, sr.y * H, sr.r * u, { fill: '#ffffff', alpha: 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * sr.tw + sr.ph)) });
        }
        if (opts.sun !== false) {
          var sx = W * 0.68, sy = H * P.sunY, R = (P.moon ? 52 : 70) * u;
          CV.draw.circle(sx, sy, R * 7, { fill: CV.draw.radialGradient(sx, sy, 0, R * 7, [CV.color.alpha(P.sun, P.weakSun ? 0.22 : 0.45), CV.color.alpha(P.sun, 0)]) });
          CV.draw.circle(sx, sy, R, { fill: P.sun, alpha: P.weakSun ? 0.7 : 1, glow: { color: P.sun, blur: 50 * u } });
          if (P.moon) { CV.draw.circle(sx - R * 0.35, sy - R * 0.2, R * 0.18, { fill: 'rgba(0,0,0,0.08)' }); CV.draw.circle(sx + R * 0.25, sy + R * 0.3, R * 0.12, { fill: 'rgba(0,0,0,0.07)' }); }
        }
        for (var q = 0; q < clouds.length; q++) {
          var cl = clouds[q];
          var cx = ((cl.x * W * 1.4 - t * speed * 0.08 * u) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2;
          var cy = cl.y * H, cw = cl.w * W, ccol = CV.color.mix(P.sky[2], '#ffffff', 0.4);
          for (var pf = 0; pf < cl.puffs.length; pf++) {
            var pu = cl.puffs[pf], px = cx + pu.dx * cw, py = cy + pu.dy * cw, pr = pu.r * cw;
            ctx.save();
            ctx.translate(px, py);
            ctx.scale(1, 0.45);
            CV.draw.circle(0, 0, pr, { fill: CV.draw.radialGradient(0, 0, 0, pr, [CV.color.alpha(ccol, P.stars ? 0.1 : 0.32), CV.color.alpha(ccol, 0)]) });
            ctx.restore();
          }
        }
        for (var k = 0; k < layers; k++) {
          var f = k / (layers - 1);
          var col = CV.color.mix(P.far, P.near, Math.pow(f, 0.85));
          var parallax = 0.15 + 0.85 * f * f;
          var base = H * (0.5 + 0.42 * f), amp = H * (0.26 - 0.13 * f);
          var scale = W * (0.55 - 0.25 * f);
          var off = t * speed * u * parallax;
          var pts = [{ x: 0, y: H }];
          for (var x = 0; x <= W + 1; x += W / 120) pts.push({ x: x, y: base - amp * ridge((x + off) / scale, k, 0.7 * (1 - f)) });
          pts.push({ x: W, y: H });
          CV.draw.polygon(pts, { fill: CV.draw.linearGradient(0, base - amp, 0, H, [CV.color.mix(col, P.fog, 0.25 * (1 - f)), col]) });
          if (fog > 0 && k < layers - 1) {
            var fy = base - amp * 0.15, fh = H * 0.16;
            var drift = Math.sin(t * 0.15 + k) * 0.5 + 0.5;
            CV.draw.rect(0, fy - fh, W, fh * 2, { fill: CV.draw.linearGradient(0, fy - fh, 0, fy + fh, [CV.color.alpha(P.fog, 0), CV.color.alpha(P.fog, fog * (0.35 + 0.15 * drift) * (1 - f)), CV.color.alpha(P.fog, 0)]) });
          }
        }
        if (opts.birds !== false) {
          var bt = ((t * 0.045) % 1.3) - 0.15;
          var fx = W * bt, fyb = H * 0.3 + Math.sin(t * 0.3) * 30 * u;
          for (var bi = 0; bi < birds.length; bi++) {
            var bd = birds[bi], flap = Math.sin(t * 9 * bd.s + bd.ph) * 10 * u * bd.s;
            var bx = fx + bd.dx * u, by = fyb + bd.dy * u;
            CV.draw.polyline([{ x: bx - 16 * u * bd.s, y: by - flap }, { x: bx, y: by }, { x: bx + 16 * u * bd.s, y: by - flap }], { stroke: CV.color.alpha(P.near, 0.75), lineWidth: 3 * u, lineCap: 'round', lineJoin: 'round' });
          }
        }
      }

      var node = CV.node(draw, { layer: opts.layer || 'background', z: -10 });
      return { node: node, colors: { sky: P.sky.slice(), far: P.far, near: P.near, fog: P.fog, sun: P.sun }, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(8);
    CV.lib.parallaxLandscape({ preset: 'sunset', speed: 80 });
    CV.text.create('NORTHERN TRAILS', { x: 960, y: 300, size: 120, weight: 800, letterSpacing: 18, color: '#fff4e6', effect: 'blurIn', at: 0.8, duration: 1.4, layer: 'ui' });
  `,
};

const starfieldWarp: SeedShortcut = {
  seedVersion: 1,
  name: 'starfieldWarp',
  kind: 'code',
  title: 'Starfield warp (space cruise → hyperspace jump)',
  description: 'A deep-space star field flying toward the camera; at warpAt it ramps into hyperspace with long light streaks, a blue-white core glow and a flash, then optionally drops out of warp. Speed is integrated analytically, so every frame is exact when seeking.',
  whenToUse: 'Sci-fi intros, space travel, "jump to the next chapter" transitions, game title screens, tech/launch announcements, energetic openers.',
  tags: ['space', 'stars', 'warp', 'hyperspace', 'sci-fi', 'background', 'transition'],
  params: js`
    at: seconds (default 0); count: stars (default 700)
    speed: cruise speed (default 1); warp: hyperspace speed multiplier (default 14)
    warpAt: seconds when the jump starts (default 2; null = never); ramp: seconds to full warp (default 1.2)
    exitAt: seconds to drop out of warp (optional)
    color: streak tint (default '#9fd3ff'); background: true — paint deep space (default true)
    flash: true — CV.fx.flash at full warp (default true); sound: true — whoosh/riser (default true)
    returns { node, destroy() }
  `,
  content: js`
    function starfieldWarp(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var at = num(opts.at, 0);
      var count = Math.max(50, Math.min(2000, Math.round(num(opts.count, 700))));
      var v0 = num(opts.speed, 1) * 0.12, v1 = v0 * Math.max(1, num(opts.warp, 14));
      var warpAt = opts.warpAt === null ? Infinity : num(opts.warpAt, 2);
      var ramp = Math.max(0.1, num(opts.ramp, 1.2));
      var exitAt = opts.exitAt == null ? Infinity : num(opts.exitAt, Infinity);
      var tint = opts.color || '#9fd3ff';
      var rng = CV.rng('starfieldWarp');
      var stars = [];
      for (var i = 0; i < count; i++) stars.push({ x: rng.float(-1, 1), y: rng.float(-1, 1), p: rng.next(), w: rng.float(0.6, 1.8), c: rng.next() });
      function integ(t, a, d) { if (t <= a) return 0; var x = (t - a) / d; if (x >= 1) return d / 2 + (t - a - d); return d * (x * x * x - x * x * x * x / 2); }
      function travel(t) { var s = t - at; return v0 * s + (v1 - v0) * (integ(s, warpAt - at, ramp) - integ(s, exitAt - at, ramp)); }
      function speedAt(t) { var s = t - at; var sm = function (a) { var x = Math.max(0, Math.min(1, (s - a) / ramp)); return x * x * (3 - 2 * x); }; return v0 + (v1 - v0) * (sm(warpAt - at) - sm(exitAt - at)); }
      if (opts.sound !== false && CV.audio && isFinite(warpAt)) {
        try { CV.audio.sfx('riser', { at: Math.max(0, warpAt - 0.8), volume: 0.4 }); CV.audio.sfx('whoosh', { at: warpAt + ramp * 0.7, volume: 0.6 }); } catch (err) { /* audio optional */ }
      }
      var flashed = false;
      var buckets = [[], [], [], []];

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var cx = W / 2, cy = H / 2, focal = Math.max(W, H) * 0.5;
        var v = speedAt(t), warpness = Math.max(0, Math.min(1, (v - v0) / Math.max(1e-6, v1 - v0)));
        if (opts.background !== false) {
          CV.draw.rect(0, 0, W, H, { fill: '#02030a' });
          CV.draw.circle(W * 0.3, H * 0.35, W * 0.4, { fill: CV.draw.radialGradient(W * 0.3, H * 0.35, 0, W * 0.4, ['rgba(70,40,140,0.28)', 'rgba(70,40,140,0)']) });
          CV.draw.circle(W * 0.75, H * 0.7, W * 0.35, { fill: CV.draw.radialGradient(W * 0.75, H * 0.7, 0, W * 0.35, ['rgba(20,90,150,0.22)', 'rgba(20,90,150,0)']) });
        }
        var dist = travel(t), trail = 0.012 + v * 0.55;
        for (var b = 0; b < 4; b++) buckets[b].length = 0;
        for (var i = 0; i < stars.length; i++) {
          var s = stars[i];
          var z = 1 - ((s.p + dist) % 1);
          if (z < 0.02) continue;
          var z2 = Math.min(1, z + trail * (0.4 + warpness));
          var x1 = cx + (s.x / z) * focal, y1 = cy + (s.y / z) * focal;
          if (x1 < -50 || x1 > W + 50 || y1 < -50 || y1 > H + 50) continue;
          var x2 = cx + (s.x / z2) * focal, y2 = cy + (s.y / z2) * focal;
          var bright = Math.min(3, Math.floor((1 - z) * 4));
          buckets[bright].push(x2, y2, x1, y1, s.w);
        }
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        for (var k = 0; k < 4; k++) {
          var list = buckets[k];
          if (!list.length) continue;
          ctx.strokeStyle = CV.color.mix('#ffffff', tint, warpness * 0.6);
          ctx.globalAlpha = 0.25 + k * 0.25;
          ctx.lineWidth = (1 + k * 0.9) * u * (1 + warpness * 0.6);
          ctx.beginPath();
          for (var n = 0; n < list.length; n += 5) {
            if (warpness < 0.05 && Math.abs(list[n] - list[n + 2]) + Math.abs(list[n + 1] - list[n + 3]) < 1.5 * u) { ctx.moveTo(list[n + 2], list[n + 3]); ctx.lineTo(list[n + 2] + 0.5, list[n + 3]); }
            else { ctx.moveTo(list[n], list[n + 1]); ctx.lineTo(list[n + 2], list[n + 3]); }
          }
          ctx.stroke();
        }
        ctx.restore();
        if (warpness > 0) {
          CV.draw.circle(cx, cy, W * 0.35, { fill: CV.draw.radialGradient(cx, cy, 0, W * 0.35, [CV.color.alpha('#e8f4ff', 0.55 * warpness), CV.color.alpha(tint, 0.18 * warpness), CV.color.alpha(tint, 0)]), blend: 'lighter' });
        }
        if (opts.flash !== false && !flashed && warpness > 0.92 && CV.fx) { flashed = true; try { CV.fx.flash('#dff1ff', 0.45); } catch (err) { /* fx optional */ } }
        if (warpness < 0.5) flashed = false;
      }
      var node = CV.node(draw, { layer: 'background', z: -5 });
      return { node: node, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(6);
    CV.lib.starfieldWarp({ warpAt: 2, exitAt: 4.6 });
    CV.text.create('CHAPTER TWO', { x: 960, y: 540, size: 110, weight: 800, letterSpacing: 24, color: '#e8f4ff', effect: 'scaleIn', at: 4.9, duration: 0.8, layer: 'ui' });
  `,
};

const rainAndLightning: SeedShortcut = {
  seedVersion: 1,
  name: 'rainAndLightning',
  kind: 'code',
  title: 'Rain and lightning storm',
  description: 'A full storm: dark rolling clouds, layered wind-driven rain with splashes, branching lightning bolts that light up the sky, and thunder that follows each strike with a natural delay (+ rain ambience). Use the background, or overlay just the rain and flashes on your own scene.',
  whenToUse: 'Moody or dramatic scenes, horror and thriller beats, weather explainers, cozy rainy-window loops, game levels at night, emotional story moments.',
  tags: ['weather', 'rain', 'storm', 'lightning', 'thunder', 'atmosphere', 'overlay', 'sound'],
  params: js`
    intensity: 0–1 rain density (default 0.7); wind: -1…1 slant (default 0.25)
    strikes: [seconds] lightning times (default: seeded, every 3–7 s from 1.2 s)
    background: true — stormy sky (default true); false = rain overlay only (layer 'fx')
    sound: true — rain/storm ambience + thunder (default true)
    color: rain color (default 'rgba(190,210,235,0.55)'); seed
    returns { node, strikes, destroy() }
  `,
  content: js`
    function rainAndLightning(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var intensity = clamp01(num(opts.intensity, 0.7));
      var wind = Math.max(-1, Math.min(1, num(opts.wind, 0.25)));
      var rainColor = opts.color || 'rgba(190,210,235,0.55)';
      var rng = CV.rng('rainAndLightning:' + (opts.seed == null ? 1 : opts.seed));
      var horizon = CV.clock.duration || 60;
      var strikes = Array.isArray(opts.strikes) ? opts.strikes.map(Number).filter(isFinite) : [];
      if (!Array.isArray(opts.strikes)) { for (var s = 1.2; s < horizon; s += rng.float(3, 7)) strikes.push(s); }
      var bolts = strikes.map(function (time) {
        var segs = [], x = rng.float(0.15, 0.85), y = 0, endY = rng.float(0.55, 0.85);
        var path = [{ x: x, y: y }];
        while (y < endY) { y += rng.float(0.03, 0.07); x += rng.float(-0.035, 0.035); path.push({ x: x, y: y }); }
        segs.push({ pts: path, w: 1 });
        for (var b = 2; b < path.length - 2; b++) {
          if (!rng.chance(0.35)) continue;
          var bx = path[b].x, by = path[b].y, dir = rng.sign(), br = [{ x: bx, y: by }];
          for (var n = rng.int(2, 5); n > 0; n--) { bx += dir * rng.float(0.01, 0.04); by += rng.float(0.02, 0.05); br.push({ x: bx, y: by }); }
          segs.push({ pts: br, w: 0.45 });
        }
        return { time: time, segs: segs, power: rng.float(0.7, 1), delay: rng.float(0.35, 1.4) };
      });
      var drops = [];
      var N = Math.round(140 + 560 * intensity);
      for (var i = 0; i < N; i++) drops.push({ x: rng.next(), p: rng.next(), v: rng.float(0.9, 1.4), len: rng.float(0.6, 1.2), depth: rng.next() });
      var splashes = [];
      for (var j = 0; j < Math.round(30 + 60 * intensity); j++) splashes.push({ x: rng.next(), p: rng.next(), y: rng.float(0.88, 0.99) });
      var clouds = [];
      for (var c = 0; c < 14; c++) clouds.push({ x: rng.next(), y: rng.float(-0.05, 0.3), r: rng.float(0.12, 0.26), ph: rng.next() * 10 });
      if (opts.sound !== false && CV.audio) {
        try {
          CV.audio.ambience(intensity > 0.6 ? 'storm' : 'rain', { volume: 0.5, fadeIn: 1.5 });
          bolts.forEach(function (b) { CV.audio.sfx('thunder', { at: b.time + b.delay, volume: 0.45 + 0.4 * b.power, variation: 0.3 }); });
        } catch (err) { /* audio optional */ }
      }
      function flashAt(t) {
        var f = 0;
        for (var i = 0; i < bolts.length; i++) {
          var d = t - bolts[i].time;
          if (d < 0 || d > 0.9) continue;
          var flick = d < 0.06 ? 1 : d < 0.12 ? 0.35 : d < 0.2 ? 0.9 : Math.exp(-(d - 0.2) * 6) * 0.6;
          f = Math.max(f, flick * bolts[i].power);
        }
        return f;
      }

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var flash = flashAt(t);
        if (opts.background !== false) {
          CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, [CV.color.mix('#0b0f18', '#8fa6c9', flash * 0.6), CV.color.mix('#1a2232', '#c8d6ea', flash * 0.5), '#06080c']) });
          for (var c = 0; c < clouds.length; c++) {
            var cl = clouds[c];
            var cx = ((cl.x + t * 0.008 * (1 + cl.ph % 1)) % 1.3 - 0.15) * W;
            CV.draw.circle(cx, cl.y * H, cl.r * W, { fill: CV.draw.radialGradient(cx, cl.y * H, 0, cl.r * W, [CV.color.mix('#2a3346', '#dfe8f5', flash * 0.7), 'rgba(20,26,38,0)']), alpha: 0.85 });
          }
          CV.draw.rect(0, H * 0.86, W, H * 0.14, { fill: CV.draw.linearGradient(0, H * 0.86, 0, H, ['rgba(10,14,20,0)', CV.color.mix('#0a0d12', '#5a6b85', flash * 0.4)]) });
        } else if (flash > 0) {
          CV.draw.rect(0, 0, W, H, { fill: 'rgba(210,225,255,1)', alpha: flash * 0.35, blend: 'screen' });
        }
        for (var b = 0; b < bolts.length; b++) {
          var bolt = bolts[b], d = t - bolt.time;
          if (d < 0 || d > 0.32) continue;
          var a = d < 0.06 ? 1 : d < 0.12 ? 0.25 : d < 0.22 ? 0.9 : 1 - (d - 0.22) / 0.1;
          for (var sgi = 0; sgi < bolt.segs.length; sgi++) {
            var seg = bolt.segs[sgi];
            var pts = seg.pts.map(function (p) { return { x: p.x * W, y: p.y * H }; });
            CV.draw.polyline(pts, { stroke: '#cfe3ff', lineWidth: 10 * u * seg.w, alpha: a * 0.35, glow: { color: '#9cc4ff', blur: 40 * u }, lineJoin: 'round', lineCap: 'round' });
            CV.draw.polyline(pts, { stroke: '#ffffff', lineWidth: 3.2 * u * seg.w, alpha: a, lineJoin: 'round', lineCap: 'round' });
          }
        }
        var slant = wind * 0.35;
        ctx.save();
        ctx.strokeStyle = rainColor;
        ctx.lineCap = 'round';
        for (var layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          ctx.lineWidth = (1.2 + layer * 0.9) * u;
          ctx.globalAlpha = (0.35 + layer * 0.25) * (0.7 + flash * 0.5);
          for (var i = layer; i < drops.length; i += 3) {
            var dr = drops[i];
            var speed = (1.6 + layer * 0.7) * dr.v;
            var y = (((dr.p + t * speed) % 1) * 1.2 - 0.1) * H;
            var x = (dr.x * 1.3 - 0.15) * W + slant * (y + H * 0.1);
            var len = (40 + layer * 30) * dr.len * u;
            ctx.moveTo(x, y);
            ctx.lineTo(x - slant * len, y - len);
          }
          ctx.stroke();
        }
        ctx.restore();
        for (var sp = 0; sp < splashes.length; sp++) {
          var sl = splashes[sp];
          var ph = (sl.p + t * 2.2) % 1;
          if (ph > 0.35) continue;
          var k = ph / 0.35;
          CV.draw.ellipse(sl.x * W, sl.y * H, (4 + 18 * k) * u, (1.5 + 5 * k) * u, 0, { stroke: rainColor, lineWidth: 1.6 * u, alpha: 1 - k });
        }
      }
      var node = CV.node(draw, { layer: opts.background === false ? 'fx' : 'background', z: 0 });
      return { node: node, strikes: strikes.slice(), destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(8);
    CV.lib.rainAndLightning({ intensity: 0.8, wind: 0.3, strikes: [1.4, 4.2, 6.1] });
    CV.onDraw(function (ctx, t) {
      // a lone house silhouette in front of the storm
      CV.draw.polygon([{ x: 1250, y: 960 }, { x: 1250, y: 760 }, { x: 1390, y: 650 }, { x: 1530, y: 760 }, { x: 1530, y: 960 }], { fill: '#05070a' });
      CV.draw.rect(1300, 800, 50, 60, { fill: '#ffcf6b', glow: { color: '#ffb84d', blur: 30 } });
      CV.draw.rect(0, 960, 1920, 120, { fill: '#05070a' });
    }, 0);
  `,
};

const oceanWaves: SeedShortcut = {
  seedVersion: 1,
  name: 'oceanWaves',
  kind: 'code',
  title: 'Ocean waves (layered sea, foam, sun glitter)',
  description: 'A living seascape: sky and sun or moon, a reflection path that glitters, and six layers of rolling waves from the horizon to the foreground with foam on the crests. Presets for day, sunset, night and tropical water, plus ocean ambience.',
  whenToUse: 'Calm or travel scenes, beach/holiday content, meditation and lo-fi loops, title backgrounds, pirate/sailing stories, ending shots.',
  tags: ['ocean', 'sea', 'waves', 'water', 'nature', 'background', 'scenery', 'loop'],
  params: js`
    preset: 'day' | 'sunset' | 'night' | 'tropical' (default 'sunset')
    horizon: 0–1 of the stage height (default 0.5); swell: wave height multiplier (default 1)
    speed: wave speed multiplier (default 1); sound: true — ocean ambience (default true)
    returns { node, horizonY(), destroy() }
  `,
  content: js`
    function oceanWaves(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var PRESETS = {
        day: { sky: ['#4b8fd6', '#9ccbf0', '#e9f5ff'], sun: '#fffdf0', far: '#4f8fbf', near: '#123e5c', foam: '#f4fbff', glitter: '#ffffff', sunY: 0.18 },
        sunset: { sky: ['#241f52', '#c0496b', '#ffb36b'], sun: '#ffd88a', far: '#8a4e73', near: '#1a1834', foam: '#ffd9c0', glitter: '#ffd27f', sunY: 0.78 },
        night: { sky: ['#02040b', '#0b1530', '#1d2f57'], sun: '#f1efe4', far: '#22365f', near: '#03070f', foam: '#9fb6d9', glitter: '#dfe9ff', sunY: 0.35, moon: true },
        tropical: { sky: ['#2f9fd8', '#7fd3f0', '#e6fbff'], sun: '#fffbe8', far: '#1fb3b3', near: '#04566e', foam: '#ffffff', glitter: '#ffffff', sunY: 0.2 }
      };
      var P = PRESETS[opts.preset] || PRESETS.sunset;
      var hz = Math.max(0.2, Math.min(0.8, num(opts.horizon, 0.5)));
      var swell = Math.max(0, num(opts.swell, 1));
      var speed = num(opts.speed, 1);
      var rng = CV.rng('oceanWaves');
      var glints = [];
      for (var i = 0; i < 90; i++) glints.push({ x: rng.gaussian(0, 0.35), y: Math.pow(rng.next(), 1.6), ph: rng.float(0, 6.28), f: rng.float(2, 5), w: rng.float(0.5, 1.5) });
      var LAYERS = 7;
      var waves = [];
      for (var k = 0; k < LAYERS; k++) waves.push({ f1: rng.float(2.5, 4) * (1 + k * 0.3), f2: rng.float(6, 9), s1: rng.float(0.4, 0.7), s2: rng.float(0.8, 1.3), p1: rng.float(0, 6.28), p2: rng.float(0, 6.28) });
      if (opts.sound !== false && CV.audio) { try { CV.audio.ambience('ocean', { volume: 0.55, fadeIn: 2 }); } catch (err) { /* audio optional */ } }

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var hy = H * hz;
        CV.draw.rect(0, 0, W, hy + 2, { fill: CV.draw.linearGradient(0, 0, 0, hy, P.sky) });
        var sx = W * 0.5, sy = P.moon ? H * P.sunY : hy * P.sunY, R = (P.moon ? 50 : 72) * u;
        CV.draw.circle(sx, sy, R * 6, { fill: CV.draw.radialGradient(sx, sy, 0, R * 6, [CV.color.alpha(P.sun, 0.4), CV.color.alpha(P.sun, 0)]) });
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, W, hy); ctx.clip();
        CV.draw.circle(sx, sy, R, { fill: P.sun, glow: { color: P.sun, blur: 50 * u } });
        ctx.restore();
        CV.draw.rect(0, hy, W, H - hy, { fill: CV.draw.linearGradient(0, hy, 0, H, [P.far, P.near]) });
        // soft reflection column (a squashed radial glow) + glitter
        ctx.save();
        ctx.translate(sx, hy);
        ctx.scale(0.16, 1);
        CV.draw.circle(0, 0, (H - hy) * 0.95, { fill: CV.draw.radialGradient(0, 0, 0, (H - hy) * 0.95, [CV.color.alpha(P.glitter, 0.45), CV.color.alpha(P.glitter, 0.12), CV.color.alpha(P.glitter, 0)]) });
        ctx.restore();
        for (var g = 0; g < glints.length; g++) {
          var gl = glints[g];
          var tw = Math.sin(t * gl.f * speed + gl.ph);
          if (tw < 0.2) continue;
          var gy = hy + gl.y * (H - hy) * 0.9 + 6 * u;
          var spread = 0.04 + gl.y * 0.18;
          CV.draw.rect(sx + gl.x * W * spread - 14 * u * gl.w, gy, 28 * u * gl.w * (0.5 + gl.y), 2.4 * u * (0.6 + gl.y), { fill: P.glitter, alpha: (tw - 0.2) * 0.9 });
        }
        // wave layers, far → near
        for (var k = 0; k < LAYERS; k++) {
          var f = k / (LAYERS - 1), wv = waves[k];
          var base = hy + (H - hy) * (0.08 + 0.92 * Math.pow(f, 1.3));
          var amp = (4 + 34 * f * f) * u * swell;
          var col = CV.color.mix(P.far, P.near, 0.25 + 0.75 * f);
          var pts = [{ x: 0, y: H }], ys = [];
          for (var x = 0; x <= W + 1; x += W / 120) {
            var nx = x / W;
            var env = 0.65 + 0.35 * Math.sin(nx * 2.3 + t * 0.15 * speed + k * 1.7);
            var a1 = nx * wv.f1 * 6.28 + t * wv.s1 * speed * (1 + f) + wv.p1;
            // sharpened crests: sin shifted toward peaks reads as water rather than a sine line
            var y = base - amp * env * (Math.pow(0.5 + 0.5 * Math.sin(a1), 1.6) * 1.3 - 0.5 + Math.sin(nx * wv.f2 * 6.28 - t * wv.s2 * speed + wv.p2) * 0.25);
            pts.push({ x: x, y: y });
            ys.push(y);
          }
          pts.push({ x: W, y: H });
          CV.draw.polygon(pts, { fill: CV.draw.linearGradient(0, base - amp * 1.4, 0, base + (H - hy) * 0.3, [CV.color.mix(col, P.sky[2], 0.18 * (1 - f) + 0.06), col]) });
          if (k > 0) {
            var step = W / 120;
            for (var c = 1; c < ys.length - 1; c++) {
              if (!(ys[c] <= ys[c - 1] && ys[c] <= ys[c + 1])) continue;
              var fw = (18 + 70 * f) * u;
              CV.draw.ellipse(c * step, ys[c] + 2 * u, fw, (1.5 + 3 * f) * u, 0, { fill: P.foam, alpha: 0.25 + 0.35 * f });
            }
          }
        }
      }
      var node = CV.node(draw, { layer: 'background', z: -10 });
      return { node: node, horizonY: function () { return CV.current.height * hz; }, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(8);
    CV.lib.oceanWaves({ preset: 'sunset' });
    CV.text.create('Slow Down', { x: 960, y: 260, size: 130, weight: 700, font: "'Playfair Display', Georgia, serif", color: '#fff3e3', effect: 'blurIn', at: 1, duration: 1.6, layer: 'ui' });
  `,
};

const campfire: SeedShortcut = {
  seedVersion: 1,
  name: 'campfire',
  kind: 'code',
  title: 'Campfire (flames, embers, smoke, flickering light)',
  description: 'A cozy procedural campfire: crossed logs in a ring of stones, layered flame tongues that dance and flicker, rising embers, soft smoke and a warm light pool that breathes — on a starry night background or on its own. With fire crackle ambience.',
  whenToUse: 'Storytelling scenes, cozy/lo-fi loops, camping and outdoor stories, game camps and save points, night-time character moments, warm intros.',
  tags: ['fire', 'campfire', 'night', 'cozy', 'flames', 'embers', 'nature', 'loop'],
  params: js`
    x, y: base of the fire in design units (default center, 76% height)
    size: scale (default 1.3); background: true — night sky + ground (default true)
    sound: true — fire ambience (default true); seed
    returns { node, light(t) → 0–1 flicker level, destroy() }
  `,
  content: js`
    function campfire(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var rng = CV.rng('campfire:' + (opts.seed == null ? 1 : opts.seed));
      var tongues = [];
      for (var i = 0; i < 9; i++) tongues.push({ off: rng.float(-1, 1), h: rng.float(0.6, 1), f: rng.float(2, 4), ph: rng.float(0, 6.28), w: rng.float(0.5, 0.9) });
      var embers = [];
      for (var e = 0; e < 60; e++) embers.push({ p: rng.next(), x: rng.float(-1, 1), v: rng.float(0.25, 0.5), sway: rng.float(10, 40), f: rng.float(1, 3), r: rng.float(1.5, 3.5) });
      var smoke = [];
      for (var s = 0; s < 10; s++) smoke.push({ p: rng.next(), x: rng.float(-0.3, 0.3), r: rng.float(30, 60) });
      var stars = [];
      for (var k = 0; k < 140; k++) stars.push({ x: rng.next(), y: rng.next() * 0.6, r: rng.float(0.7, 2), ph: rng.float(0, 6.28) });
      var stones = [];
      for (var q = 0; q < 11; q++) stones.push({ a: Math.PI * (0.05 + 0.9 * q / 10), r: rng.float(0.85, 1.1), s: rng.float(0.8, 1.2), c: rng.pick(['#4a4a52', '#57575f', '#3d3d45']) });
      if (opts.sound !== false && CV.audio) { try { CV.audio.ambience('fire', { volume: 0.6, fadeIn: 1 }); } catch (err) { /* audio optional */ } }
      function flicker(t) { return 0.75 + 0.12 * Math.sin(t * 7.3) + 0.08 * Math.sin(t * 13.1 + 1.3) + 0.05 * Math.sin(t * 23.7 + 2.1); }

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var sc = num(opts.size, 1.3) * u;
        var fx = num(opts.x, W / 2), fy = num(opts.y, H * 0.76);
        var fl = flicker(t);
        if (opts.background !== false) {
          CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, ['#03050c', '#0c1428', '#141018']) });
          for (var si = 0; si < stars.length; si++) { var sr = stars[si]; CV.draw.circle(sr.x * W, sr.y * H, sr.r * u, { fill: '#ffffff', alpha: 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(t * 1.7 + sr.ph)) }); }
          CV.draw.rect(0, fy - 40 * sc, W, H - fy + 40 * sc, { fill: CV.draw.linearGradient(0, fy - 40 * sc, 0, H, ['#120d10', '#07060a']) });
          CV.draw.polygon([{ x: 0, y: fy - 30 * sc }, { x: W * 0.2, y: fy - 140 * sc }, { x: W * 0.38, y: fy - 60 * sc }, { x: W * 0.62, y: fy - 120 * sc }, { x: W * 0.85, y: fy - 50 * sc }, { x: W, y: fy - 110 * sc }, { x: W, y: fy }, { x: 0, y: fy }], { fill: '#07090f' });
        }
        // warm light pool
        CV.draw.circle(fx, fy, 620 * sc * fl, { fill: CV.draw.radialGradient(fx, fy - 60 * sc, 0, 620 * sc * fl, ['rgba(255,140,50,0.38)', 'rgba(255,110,40,0.12)', 'rgba(255,90,30,0)']), blend: 'screen' });
        // smoke
        for (var m = 0; m < smoke.length; m++) {
          var sm = smoke[m], ph = (sm.p + t * 0.12) % 1;
          CV.draw.circle(fx + (sm.x * 120 + Math.sin(t * 0.8 + m) * 40 * ph) * sc, fy - (200 + ph * 520) * sc, sm.r * (0.6 + ph * 1.6) * sc, { fill: 'rgba(120,120,130,1)', alpha: 0.12 * Math.sin(ph * Math.PI) });
        }
        // stones (back half) and logs
        for (var b = 0; b < stones.length; b++) {
          var stn = stones[b];
          CV.draw.ellipse(fx + Math.cos(stn.a) * 150 * sc * stn.r, fy + 10 * sc - Math.sin(stn.a) * 34 * sc * stn.r, 36 * sc * stn.s, 22 * sc * stn.s, 0, { fill: stn.c });
        }
        ctx.save();
        ctx.translate(fx, fy);
        [[-0.42, '#5a3420'], [0.42, '#4b2b1a'], [0.05, '#633b24']].forEach(function (lg) {
          ctx.save();
          ctx.rotate(lg[0]);
          CV.draw.roundRect(-150 * sc, -18 * sc, 300 * sc, 36 * sc, 16 * sc, { fill: lg[1] });
          CV.draw.ellipse(150 * sc, 0, 10 * sc, 18 * sc, 0, { fill: '#c58a5c' });
          CV.draw.roundRect(-150 * sc, -4 * sc, 300 * sc, 6 * sc, 3 * sc, { fill: 'rgba(255,120,40,0.35)' });
          ctx.restore();
        });
        // flames: four passes from wide red to white-hot core
        var passes = [[1, ['rgba(255,70,20,0)', 'rgba(255,80,20,0.85)', 'rgba(220,40,10,0.9)']], [0.75, ['rgba(255,150,40,0)', 'rgba(255,150,40,0.9)', 'rgba(255,110,30,0.95)']], [0.5, ['rgba(255,220,90,0)', 'rgba(255,220,110,0.95)', 'rgba(255,190,70,1)']], [0.28, ['rgba(255,255,230,0)', 'rgba(255,250,220,0.95)', 'rgba(255,240,200,1)']]];
        ctx.globalCompositeOperation = 'lighter';
        for (var pi = 0; pi < passes.length; pi++) {
          var scale = passes[pi][0], cols = passes[pi][1];
          for (var ti = 0; ti < tongues.length; ti++) {
            var tg = tongues[ti];
            var hgt = 330 * sc * scale * tg.h * (0.75 + 0.25 * Math.sin(t * tg.f + tg.ph) + 0.12 * Math.sin(t * tg.f * 2.7 + tg.ph * 2));
            var bx = tg.off * 80 * sc * scale, bw = 70 * sc * scale * tg.w;
            var sway = Math.sin(t * tg.f * 1.3 + tg.ph) * 40 * sc * scale;
            var g = CV.draw.linearGradient(0, -hgt, 0, 0, cols);
            ctx.beginPath();
            ctx.moveTo(bx - bw, 0);
            ctx.quadraticCurveTo(bx - bw * 0.9 + sway * 0.3, -hgt * 0.55, bx + sway, -hgt);
            ctx.quadraticCurveTo(bx + bw * 0.9 + sway * 0.3, -hgt * 0.55, bx + bw, 0);
            ctx.closePath();
            ctx.fillStyle = g;
            ctx.fill();
          }
        }
        ctx.restore();
        // embers
        for (var en = 0; en < embers.length; en++) {
          var em = embers[en], ep = (em.p + t * em.v) % 1;
          var ex = fx + (em.x * 70 + Math.sin(t * em.f + en) * em.sway * ep) * sc, ey = fy - (60 + ep * 620) * sc;
          CV.draw.circle(ex, ey, em.r * sc * (1 - ep * 0.6), { fill: ep < 0.5 ? '#ffd27a' : '#ff7a2f', alpha: (1 - ep) * (0.6 + 0.4 * Math.sin(t * 20 + en)), glow: { color: '#ff8a3d', blur: 12 * sc } });
        }
      }
      var node = CV.node(draw, { layer: 'background', z: 0 });
      return { node: node, light: flicker, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(6);
    var fire = CV.lib.campfire({ size: 1.3 });
    CV.text.create('Stories by the fire', { x: 960, y: 170, size: 84, weight: 600, font: "'Caveat', 'Comic Sans MS', cursive", color: '#ffe2b8', effect: 'fade', at: 0.8, duration: 1.5, layer: 'ui' });
  `,
};

const cityscapeNight: SeedShortcut = {
  seedVersion: 1,
  name: 'cityscapeNight',
  kind: 'code',
  title: 'Night cityscape (skyline, windows, neon, traffic)',
  description: 'A procedural night skyline in three depth layers with thousands of lit windows that switch on and off, blinking antenna lights, a moon and stars, horizon light pollution, optional neon accents and light-trail traffic along the bottom. Drifts slowly with parallax.',
  whenToUse: 'Urban intros, lo-fi/synthwave loops, tech and finance content, crime/noir stories, music visuals, "late night" moods, cyberpunk scenes (neon: true).',
  tags: ['city', 'night', 'skyline', 'urban', 'neon', 'background', 'lofi', 'scenery'],
  params: js`
    neon: true — pink/cyan accents and signs (default false)
    traffic: true — light trails on a road at the bottom (default true)
    speed: parallax drift in design units/s (default 12); seed
    palette: { sky: [3 colors], window: color, neon: [colors] } overrides
    returns { node, destroy() }
  `,
  content: js`
    function cityscapeNight(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var pal = opts.palette || {};
      var neon = !!opts.neon;
      var sky = pal.sky || (neon ? ['#0b0221', '#2a0a4a', '#ff2a6d'] : ['#050913', '#0e1a33', '#2f3f63']);
      var winColor = pal.window || (neon ? '#ffd1f0' : '#ffd79a');
      var neonCols = pal.neon || ['#ff2a6d', '#05d9e8', '#f9f871'];
      var speed = num(opts.speed, 12);
      var rng = CV.rng('cityscapeNight:' + (opts.seed == null ? 1 : opts.seed));
      var LAYERS = [];
      for (var L = 0; L < 3; L++) {
        var list = [], x = 0, span = 2600;
        while (x < span) {
          var w = rng.float(70, 170) * (1 + L * 0.25), h = rng.float(180, 520) * (0.65 + L * 0.3);
          list.push({ x: x, w: w, h: h, roof: rng.int(0, 3), antenna: rng.chance(0.3), seed: rng.int(1, 1e6), neon: neon && L === 2 && rng.chance(0.35) ? rng.pick(neonCols) : null, cols: Math.max(2, Math.floor(w / 26)), rows: Math.floor(h / 34) });
          x += w + rng.float(4, 24);
        }
        LAYERS.push({ items: list, span: x });
      }
      var stars = [];
      for (var s = 0; s < 120; s++) stars.push({ x: rng.next(), y: rng.next() * 0.45, r: rng.float(0.6, 1.8), ph: rng.float(0, 6.28) });
      var cars = [];
      for (var c = 0; c < 26; c++) cars.push({ p: rng.next(), lane: rng.int(0, 3), v: rng.float(0.05, 0.11) });
      function hash(a, b) { var n = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return n - Math.floor(n); }

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var ground = H * (opts.traffic === false ? 1 : 0.88);
        CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, ground, sky) });
        for (var s = 0; s < stars.length; s++) { var sr = stars[s]; CV.draw.circle(sr.x * W, sr.y * H, sr.r * u, { fill: '#ffffff', alpha: 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2 + sr.ph)) }); }
        var mx = W * 0.8, my = H * 0.17;
        CV.draw.circle(mx, my, 260 * u, { fill: CV.draw.radialGradient(mx, my, 0, 260 * u, ['rgba(240,236,220,0.22)', 'rgba(240,236,220,0)']) });
        CV.draw.circle(mx, my, 48 * u, { fill: '#f1ede0', glow: { color: '#f1ede0', blur: 40 * u } });
        CV.draw.rect(0, ground - H * 0.35, W, H * 0.35, { fill: CV.draw.linearGradient(0, ground - H * 0.35, 0, ground, [CV.color.alpha(sky[2], 0), CV.color.alpha(neon ? '#ff6ec7' : '#ffb26b', 0.22)]) });
        for (var L = 0; L < 3; L++) {
          var layer = LAYERS[L];
          var shade = ['#1a2440', '#111a30', '#070b16'][L];
          if (neon) shade = ['#2a1748', '#1b0f33', '#0b0618'][L];
          var off = ((t * speed * (0.3 + L * 0.35)) % layer.span + layer.span) % layer.span;
          for (var rep = 0; rep < 2; rep++) {
            for (var i = 0; i < layer.items.length; i++) {
              var b = layer.items[i];
              var bx = (b.x - off + rep * layer.span) * u, bw = b.w * u, bh = b.h * u;
              if (bx > W || bx + bw < 0) continue;
              var top = ground - bh;
              CV.draw.rect(bx, top, bw, bh + 2, { fill: shade });
              if (b.roof === 1) CV.draw.rect(bx + bw * 0.2, top - 18 * u, bw * 0.6, 18 * u, { fill: shade });
              if (b.roof === 2) CV.draw.polygon([{ x: bx, y: top }, { x: bx + bw / 2, y: top - bw * 0.35 }, { x: bx + bw, y: top }], { fill: shade });
              if (b.antenna) {
                CV.draw.rect(bx + bw / 2 - 2 * u, top - 70 * u, 4 * u, 70 * u, { fill: shade });
                var blink = Math.sin(t * 3 + b.seed) > 0.6;
                if (blink) CV.draw.circle(bx + bw / 2, top - 72 * u, 5 * u, { fill: '#ff3b3b', glow: { color: '#ff3b3b', blur: 16 * u } });
              }
              var dim = [0.35, 0.6, 1][L];
              ctx.save();
              ctx.fillStyle = winColor;
              var ww = 9 * u * (1 + L * 0.2), wh = 13 * u * (1 + L * 0.2);
              var gx = (bw - b.cols * ww) / (b.cols + 1);
              for (var r = 0; r < b.rows; r++) {
                for (var cI = 0; cI < b.cols; cI++) {
                  var lit = hash(b.seed + r * 31, cI + Math.floor(t / 4 + hash(b.seed, r * 7 + cI) * 4) * 0.37);
                  if (lit < 0.62) continue;
                  ctx.globalAlpha = dim * (0.45 + 0.55 * hash(cI, r + b.seed));
                  ctx.fillRect(bx + gx + cI * (ww + gx), top + 16 * u + r * 30 * u * (1 + L * 0.15), ww, wh);
                }
              }
              ctx.restore();
              if (b.neon) {
                var nb = 0.75 + 0.25 * Math.sin(t * 9 + b.seed);
                CV.draw.rect(bx + 6 * u, top + 30 * u, 6 * u, Math.min(bh * 0.6, 260 * u), { fill: b.neon, alpha: nb, glow: { color: b.neon, blur: 24 * u } });
                CV.draw.rect(bx, top - 2 * u, bw, 4 * u, { fill: b.neon, alpha: 0.85 * nb, glow: { color: b.neon, blur: 18 * u } });
              }
            }
          }
        }
        if (opts.traffic !== false) {
          CV.draw.rect(0, ground, W, H - ground, { fill: '#05060a' });
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (var ci = 0; ci < cars.length; ci++) {
            var car = cars[ci];
            var dir = car.lane < 2 ? 1 : -1;
            var px = (((car.p + t * car.v * dir) % 1 + 1) % 1) * (W + 400 * u) - 200 * u;
            var py = ground + (12 + car.lane * 24) * u;
            var col = dir > 0 ? '#ff4d4d' : '#fff1c4';
            CV.draw.line(px, py, px - dir * 140 * u, py, { stroke: CV.draw.linearGradient(px, 0, px - dir * 140 * u, 0, [col, CV.color.alpha(col, 0)]), lineWidth: 5 * u, lineCap: 'round' });
          }
          ctx.restore();
        }
      }
      var node = CV.node(draw, { layer: 'background', z: -10 });
      return { node: node, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(8);
    CV.lib.cityscapeNight({ neon: false });
    CV.text.create('AFTER HOURS', { x: 960, y: 300, size: 140, weight: 800, letterSpacing: 20, color: '#fff3df', effect: 'slideUp', at: 0.6, duration: 1, layer: 'ui', glow: { color: '#ffb26b', blur: 30 } });
  `,
};

const dayNightCycle: SeedShortcut = {
  seedVersion: 1,
  name: 'dayNightCycle',
  kind: 'code',
  title: 'Day–night cycle (sky, sun and moon arcs, stars, scene tint)',
  description: 'A sky that moves through night, dawn, day and dusk on a loop: the sun and moon travel on arcs, stars fade in at night, the horizon glows at golden hour, and an optional tint overlay darkens and colors everything drawn in the world layer. Query daylight(t) to drive your own lights.',
  whenToUse: 'Time-lapses, "a day in the life" stories, farming/survival game backdrops, passage-of-time transitions, ambient loops, world-building scenes.',
  tags: ['sky', 'day-night', 'time-lapse', 'sun', 'moon', 'background', 'lighting', 'loop'],
  params: js`
    cycle: seconds per full day (default 16); start: 0–1 phase at t=0 (0 = midnight, 0.25 = sunrise, 0.5 = noon; default 0.2)
    horizon: 0–1 of the stage height (default 0.72)
    overlay: true — tint/darken the scene (fx layer) at night and golden hour (default true)
    ground: color of a simple ground band (default '#1f3b2c'; null = none)
    returns { node, overlay, phase(t), daylight(t), destroy() }
  `,
  content: js`
    function dayNightCycle(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var cycle = Math.max(2, num(opts.cycle, 16));
      var start = num(opts.start, 0.2);
      var hz = Math.max(0.3, Math.min(0.95, num(opts.horizon, 0.72)));
      var groundColor = opts.ground === null ? null : (opts.ground || '#1f3b2c');
      // sky keyframes by phase: [phase, top, horizon]
      var KEYS = [[0, '#02040c', '#0b1430'], [0.2, '#0b1430', '#2b2f5a'], [0.25, '#2d3a6e', '#f29a6b'], [0.31, '#4f86c9', '#f8d6a6'], [0.5, '#3d7fd0', '#b9e0ff'], [0.69, '#4f7fc0', '#ffd1a1'], [0.75, '#2a2556', '#f36f43'], [0.8, '#0d1433', '#3b2c55'], [1, '#02040c', '#0b1430']];
      var rng = CV.rng('dayNightCycle');
      var stars = [];
      for (var i = 0; i < 180; i++) stars.push({ x: rng.next(), y: rng.next(), r: rng.float(0.7, 2), ph: rng.float(0, 6.28) });
      function phase(t) { var p = (start + t / cycle) % 1; return p < 0 ? p + 1 : p; }
      function daylight(t) { var e = Math.sin((phase(t) - 0.25) * Math.PI * 2); return clamp01((e + 0.12) / 0.5); }
      function skyAt(p) {
        for (var k = 0; k < KEYS.length - 1; k++) {
          var a = KEYS[k], b = KEYS[k + 1];
          if (p >= a[0] && p <= b[0]) { var f = (p - a[0]) / (b[0] - a[0]); f = f * f * (3 - 2 * f); return [CV.color.mix(a[1], b[1], f), CV.color.mix(a[2], b[2], f)]; }
        }
        return [KEYS[0][1], KEYS[0][2]];
      }
      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var p = phase(t), hy = H * hz, sk = skyAt(p), day = daylight(t);
        CV.draw.rect(0, 0, W, hy + 2, { fill: CV.draw.linearGradient(0, 0, 0, hy, sk) });
        var night = 1 - clamp01(day * 1.6);
        if (night > 0.01) for (var s = 0; s < stars.length; s++) { var sr = stars[s]; CV.draw.circle(sr.x * W, sr.y * hy * 0.95, sr.r * u, { fill: '#ffffff', alpha: night * (0.35 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.2 + sr.ph))) }); }
        var cx = W / 2, rx = W * 0.46, ry = hy * 0.82;
        var sa = (p - 0.25) * Math.PI * 2;
        var sunX = cx - Math.cos(sa) * rx, sunY = hy - Math.sin(sa) * ry;
        var moonX = cx + Math.cos(sa) * rx, moonY = hy + Math.sin(sa) * ry;
        var golden = clamp01(1 - Math.abs(Math.sin(sa)) * 3);
        if (sunY < hy + 80 * u) {
          CV.draw.circle(sunX, sunY, 380 * u, { fill: CV.draw.radialGradient(sunX, sunY, 0, 380 * u, [CV.color.alpha(golden > 0.3 ? '#ffb36b' : '#fff6d8', 0.45), 'rgba(255,240,200,0)']) });
          CV.draw.circle(sunX, sunY, 62 * u, { fill: CV.color.mix('#fff7df', '#ffb057', golden), glow: { color: '#ffd38a', blur: 50 * u } });
        }
        if (moonY < hy + 60 * u) {
          CV.draw.circle(moonX, moonY, 46 * u, { fill: '#eeeadf', alpha: 0.4 + 0.6 * night, glow: { color: '#dfe6ff', blur: 30 * u } });
          CV.draw.circle(moonX + 16 * u, moonY - 8 * u, 40 * u, { fill: CV.color.alpha(sk[0], 0.85 * (0.4 + 0.6 * night)) });
        }
        CV.draw.rect(0, hy - H * 0.12, W, H * 0.12, { fill: CV.draw.linearGradient(0, hy - H * 0.12, 0, hy, ['rgba(255,170,110,0)', CV.color.alpha('#ffad6b', 0.35 * golden)]) });
        if (groundColor) CV.draw.rect(0, hy, W, H - hy, { fill: CV.draw.linearGradient(0, hy, 0, H, [CV.color.mix(groundColor, '#000000', night * 0.6), CV.color.mix(groundColor, '#000000', 0.35 + night * 0.5)]) });
      }
      function tint(ctx, t) {
        // The overlay follows the sky node, so hiding or fading the sky hides the tint too.
        if (opts.overlay === false || !node || !node.visible || node.alpha <= 0) return;
        ctx.globalAlpha *= node.alpha;
        var st = CV.current, W = st.width, H = st.height;
        var day = daylight(t), p = phase(t);
        var golden = clamp01(1 - Math.abs(Math.sin((p - 0.25) * Math.PI * 2)) * 3);
        var night = 1 - day;
        if (night > 0.01) CV.draw.rect(0, 0, W, H, { fill: '#0a1a4a', alpha: 0.45 * night, blend: 'multiply' });
        if (golden > 0.01) CV.draw.rect(0, 0, W, H, { fill: '#ff9a4a', alpha: 0.18 * golden, blend: 'soft-light' });
      }
      var node = CV.node(draw, { layer: 'background', z: -20 });
      var overlay = CV.node(tint, { layer: 'fx', z: -20 });
      return { node: node, overlay: overlay, phase: phase, daylight: daylight, destroy: function () { node.destroy(); overlay.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(12);
    var sky = CV.lib.dayNightCycle({ cycle: 12, start: 0.2 });
    CV.node(function (ctx, t) {
      // a small house whose window lights up when it gets dark
      CV.draw.rect(820, 640, 280, 160, { fill: '#6b4f3a' });
      CV.draw.polygon([{ x: 800, y: 640 }, { x: 960, y: 540 }, { x: 1120, y: 640 }], { fill: '#8a3b2e' });
      var lamp = 1 - sky.daylight(t);
      CV.draw.rect(900, 690, 60, 60, { fill: CV.color.mix('#2c2f38', '#ffcf6b', lamp), glow: lamp > 0.3 ? { color: '#ffb84d', blur: 40 * lamp } : undefined });
    }, { layer: 'world' });
  `,
};

const weatherSystem: SeedShortcut = {
  seedVersion: 1,
  name: 'weatherSystem',
  kind: 'code',
  title: 'Weather system (rain, snow, fog, wind-blown leaves; crossfades)',
  description: 'A weather overlay for any scene: rain, snow, drifting fog banks, storm (rain + flashes) or wind with blowing leaves, each at an intensity, with scheduled crossfades between them. Deterministic (pure function of time), drawn on the fx layer above the world.',
  whenToUse: 'Add atmosphere to existing scenes, games and stories: changing seasons, a storm rolling in, a snowy ending, foggy mystery scenes, windy autumn shots.',
  tags: ['weather', 'rain', 'snow', 'fog', 'wind', 'overlay', 'atmosphere', 'particles'],
  params: js`
    type: 'clear' | 'rain' | 'snow' | 'fog' | 'storm' | 'wind' (default 'snow')
    intensity: 0–1 (default 0.7); wind: -1…1 (default 0.2)
    schedule: [{ type, at, intensity?, fade? }] — later changes (seconds on the clock)
    sound: true — rain/storm/wind ambience for the starting type (default true)
    returns { node, set(type, { at, intensity, fade }), weightsAt(t), destroy() }
  `,
  content: js`
    function weatherSystem(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var TYPES = { clear: 1, rain: 1, snow: 1, fog: 1, storm: 1, wind: 1 };
      var wind = Math.max(-1, Math.min(1, num(opts.wind, 0.2)));
      var plan = [{ type: TYPES[opts.type] ? opts.type : 'snow', at: -1, intensity: clamp01(num(opts.intensity, 0.7)), fade: 0.001 }];
      (Array.isArray(opts.schedule) ? opts.schedule : []).forEach(function (s) { if (s && TYPES[s.type]) plan.push({ type: s.type, at: num(s.at, 0), intensity: clamp01(num(s.intensity, 0.7)), fade: Math.max(0.05, num(s.fade, 2)) }); });
      plan.sort(function (a, b) { return a.at - b.at; });
      var rng = CV.rng('weatherSystem');
      var P = [];
      for (var i = 0; i < 700; i++) P.push({ x: rng.next(), p: rng.next(), v: rng.float(0.8, 1.3), s: rng.float(0.5, 1.5), ph: rng.float(0, 6.28), d: rng.next() });
      var banks = [];
      for (var b = 0; b < 8; b++) banks.push({ y: rng.float(0.35, 0.95), w: rng.float(0.5, 1), v: rng.float(0.01, 0.03), ph: rng.next() });
      var flashes = [];
      for (var f = 2; f < 600; f += rng.float(3, 8)) flashes.push(f);
      var LEAF = ['#d9822b', '#c8553d', '#e0a84f', '#8c6a3f'];
      if (opts.sound !== false && CV.audio) {
        var bed = { rain: 'rain', storm: 'storm', wind: 'wind' }[plan[0].type];
        if (bed) { try { CV.audio.ambience(bed, { volume: 0.5, fadeIn: 1.5 }); } catch (err) { /* audio optional */ } }
      }
      function weightsAt(t) {
        var w = { clear: 0, rain: 0, snow: 0, fog: 0, storm: 0, wind: 0 };
        for (var i = 0; i < plan.length; i++) {
          var s = plan[i];
          if (t < s.at) break;
          var k = clamp01((t - s.at) / s.fade);
          for (var key in w) w[key] *= 1 - k;
          w[s.type] += k * s.intensity;
        }
        return w;
      }
      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var w = weightsAt(t);
        var rain = w.rain + w.storm, snow = w.snow, fog = w.fog + w.storm * 0.3, leaves = w.wind;
        var gust = wind + 0.25 * Math.sin(t * 0.7) * (0.3 + leaves);
        if (fog > 0.01) {
          for (var b = 0; b < banks.length; b++) {
            var bk = banks[b];
            var bx = (((bk.ph + t * bk.v * (1 + Math.abs(wind))) % 1.6) - 0.3) * W;
            var by = bk.y * H, bw = bk.w * W, bh = H * 0.22;
            CV.draw.ellipse(bx, by, bw, bh, 0, { fill: CV.draw.radialGradient(bx, by, 0, bw, ['rgba(225,230,236,0.5)', 'rgba(225,230,236,0)']), alpha: fog });
          }
          CV.draw.rect(0, 0, W, H, { fill: '#dfe4ea', alpha: 0.18 * fog });
        }
        if (rain > 0.01) {
          var n = Math.floor(P.length * rain);
          ctx.save();
          ctx.strokeStyle = 'rgba(200,215,235,0.6)';
          ctx.lineWidth = 2 * u;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (var i = 0; i < n; i++) {
            var d = P[i], y = (((d.p + t * 1.9 * d.v) % 1) * 1.15 - 0.08) * H;
            var x = d.x * W * 1.2 - W * 0.1 + gust * 0.4 * y;
            var len = (30 + 40 * d.d) * u;
            ctx.moveTo(x, y);
            ctx.lineTo(x - gust * 0.4 * len, y - len);
          }
          ctx.globalAlpha = 0.5 + 0.4 * rain;
          ctx.stroke();
          ctx.restore();
        }
        if (snow > 0.01) {
          var ns = Math.floor(P.length * 0.7 * snow);
          for (var j = 0; j < ns; j++) {
            var q = P[j], sy = (((q.p + t * 0.09 * q.v * (0.6 + q.d)) % 1) * 1.1 - 0.05) * H;
            var sx = ((q.x + gust * 0.05 * t * (0.5 + q.d) + Math.sin(t * 0.8 * q.v + q.ph) * 0.012) % 1 + 1) % 1 * W;
            CV.draw.circle(sx, sy, (2 + 4.5 * q.d) * u * q.s, { fill: '#ffffff', alpha: (0.5 + 0.5 * q.d) * Math.min(1, snow * 1.5) });
          }
        }
        if (leaves > 0.01) {
          var nl = Math.floor(70 * leaves);
          for (var l = 0; l < nl; l++) {
            var lf = P[l], lx = (((lf.p + t * 0.12 * lf.v * (wind >= 0 ? 1 : -1)) % 1 + 1) % 1) * W * 1.2 - W * 0.1;
            var ly = ((lf.x + t * 0.05 * lf.v) % 1) * H + Math.sin(t * 2 * lf.v + lf.ph) * 40 * u;
            ctx.save();
            ctx.translate(lx, ly);
            ctx.rotate(t * 3 * lf.v + lf.ph);
            ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(t * 4 * lf.v + lf.ph)));
            CV.draw.ellipse(0, 0, 14 * u * lf.s, 7 * u * lf.s, 0, { fill: LEAF[l % LEAF.length], alpha: Math.min(1, leaves * 1.5) });
            ctx.restore();
          }
        }
        if (w.storm > 0.05) {
          for (var fi = 0; fi < flashes.length; fi++) {
            var dt = t - flashes[fi];
            if (dt < 0) break;
            if (dt < 0.5) { var fa = dt < 0.06 ? 1 : dt < 0.12 ? 0.3 : Math.exp(-(dt - 0.12) * 7) * 0.8; CV.draw.rect(0, 0, W, H, { fill: '#dfe9ff', alpha: 0.45 * fa * w.storm, blend: 'screen' }); }
          }
        }
      }
      var node = CV.node(draw, { layer: 'fx', z: 10 });
      return {
        node: node,
        set: function (type, o) { o = o || {}; if (!TYPES[type]) return; plan.push({ type: type, at: num(o.at, CV.clock.time), intensity: clamp01(num(o.intensity, 0.7)), fade: Math.max(0.05, num(o.fade, 2)) }); plan.sort(function (a, b) { return a.at - b.at; }); },
        weightsAt: weightsAt,
        destroy: function () { node.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(10);
    CV.lib.parallaxLandscape({ preset: 'misty', speed: 30, birds: false });
    CV.lib.weatherSystem({ type: 'snow', intensity: 0.6, schedule: [{ type: 'fog', at: 4, fade: 2 }, { type: 'rain', at: 7, intensity: 0.8, fade: 1.5 }] });
  `,
};

export const SCENERY_SEEDS: SeedShortcut[] = [parallaxLandscape, starfieldWarp, rainAndLightning, oceanWaves, campfire, cityscapeNight, dayNightCycle, weatherSystem];
