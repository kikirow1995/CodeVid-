/**
 * Built-in 3D code shortcut. Uses CV.three when the 3D bundle is present (the preview loads it
 * because this code mentions CV.three) and falls back to a 2D pseudo-3D turntable otherwise,
 * so the same call always produces a finished product shot.
 */
import { js, type SeedShortcut } from './types';

const productTurntable3D: SeedShortcut = {
  seedVersion: 1,
  name: 'productTurntable3D',
  kind: 'code',
  title: 'Product turntable 3D (studio-lit hero product spin)',
  description: 'A premium product shot: the product floats and turns above a pedestal with a glowing accent ring in a soft studio light setup with real shadows and gentle bloom, the camera slowly pushes in, and the name, tagline and a call-to-action pill animate in. Shows a procedural smartphone by default, or your glTF/GLB model asset. Falls back to a 2D pseudo-3D turntable when 3D is unavailable.',
  whenToUse: 'Product launches, app promos, e-commerce ads, unboxing or feature teasers, hero shots of a 3D model, tech announcements.',
  tags: ['3d', 'product', 'turntable', 'commercial', 'studio', 'hero-shot', 'advertising', 'phone'],
  params: js`
    model: glTF/GLB asset name (optional; default: a procedural smartphone)
    name: product name (default 'Nova Phone'); tagline (default 'Brighter. Faster. Yours.')
    cta: call-to-action pill text (default 'Available now'; '' hides it)
    color: product body color (default '#2a3040'); accent: screen/ring/CTA color (default '#6c8cff')
    background: solid backdrop color (default: dark studio gradient)
    speed: turns per second (default 0.12); at: seconds before the titles appear (default 0.6)
    text: false hides the titles (default true)
    returns { world (null in the 2D fallback), product, destroy() }
  `,
  content: js`
    function productTurntable3D(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var name = opts.name == null ? 'Nova Phone' : String(opts.name);
      var tagline = opts.tagline == null ? 'Brighter. Faster. Yours.' : String(opts.tagline);
      var cta = opts.cta == null ? 'Available now' : String(opts.cta);
      var body = opts.color || '#2a3040', accent = opts.accent || '#6c8cff';
      var bgc = opts.background || null;
      var rgb = CV.color.parse(bgc || '#1a1d24');
      var dark = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255 < 0.5;
      var ink = dark ? '#ffffff' : '#14121c';
      var turn = num(opts.speed, 0.12) * Math.PI * 2;
      var at = num(opts.at, 0.6);
      var outCubic = CV.ease.get('outCubic'), outExpo = CV.ease.get('outExpo'), inOutSine = CV.ease.get('inOutSine');
      var screenStops = [accent, CV.color.mix(accent, '#ff6ad5', 0.6), '#ffb36b'];
      function wide() { return CV.current.width > CV.current.height; }
      function spin(t) { return -0.6 + t * turn; }

      // Lock-screen wallpaper shared by the 3D screen texture and the 2D fallback.
      function drawScreen(g, w, h) {
        var grad = g.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, screenStops[0]); grad.addColorStop(0.55, screenStops[1]); grad.addColorStop(1, screenStops[2]);
        g.fillStyle = grad; g.fillRect(0, 0, w, h);
        g.fillStyle = 'rgba(255,255,255,0.16)';
        g.beginPath(); g.arc(w * 0.72, h * 0.3, w * 0.48, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
        g.font = '600 ' + Math.round(w * 0.27) + 'px Inter, system-ui, sans-serif';
        g.fillText('9:41', w / 2, h * 0.25);
        g.font = '500 ' + Math.round(w * 0.07) + 'px Inter, system-ui, sans-serif';
        g.fillText('Thursday, June 12', w / 2, h * 0.31);
        for (var i = 0; i < 4; i++) {
          g.fillStyle = 'rgba(255,255,255,' + (0.26 + i * 0.05) + ')';
          g.beginPath(); g.arc(w * (0.2 + i * 0.2), h * 0.86, w * 0.072, 0, Math.PI * 2); g.fill();
        }
      }

      var world = null, product = null, parts = [], nodes = [];
      var three = CV.three;
      if (three && typeof three.world === 'function') {
        // Landscape: product right of the titles. Portrait: centred, smaller pedestal, camera further back.
        var px = wide() ? 0.95 : 0, pr = wide() ? 1.1 : 0.85, dist = wide() ? 1 : 1.27;
        var wopts = { camera: { fov: 30, position: [0, 1.45, 6.9 * dist], lookAt: [0, 0.95, 0] }, lights: 'studio', shadows: true, toneMapping: 'aces' };
        if (bgc) wopts.background = bgc;
        if (dark) { wopts.post = ['bloom']; wopts.bloom = { strength: 0.35, radius: 0.5, threshold: 0.85 }; }
        world = three.world(wopts);
        var THREE = world.THREE;
        parts.push(world.ground({ size: 30, color: bgc || '#2d313a' }));
        parts.push(world.cylinder({ radius: pr, height: 0.16, position: [px, 0.08, 0], material: 'plastic', color: dark ? '#30353f' : CV.color.mix(bgc, '#ffffff', 0.55) }));
        parts.push(world.cylinder({ radius: pr + 0.018, height: 0.014, position: [px, 0.08, 0], material: 'neon', color: accent }));
        var group = new THREE.Group();
        group.position.set(px, 0.2, 0);
        var rounded = function (w, h, r) {
          var s = new THREE.Shape(), x = -w / 2, y = -h / 2;
          s.moveTo(x + r, y);
          s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
          s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
          s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
          s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
          return s;
        };
        var mesh = function (geo, mat, x, y, z) {
          var m = new THREE.Mesh(geo, mat);
          m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
          group.add(m);
          return m;
        };
        if (opts.model) {
          world.loadModel(opts.model).then(function (obj) {
            var box = new THREE.Box3().setFromObject(obj), size = new THREE.Vector3(), center = new THREE.Vector3();
            box.getSize(size); box.getCenter(center);
            var s = 1.7 / Math.max(size.x, size.y, size.z, 0.001);
            obj.scale.setScalar(s);
            obj.position.set(-center.x * s, 0.05 - box.min.y * s, -center.z * s);
            obj.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
            group.add(obj);
          }).catch(function (err) { CV.debug.log('productTurntable3D: the model could not be loaded', err && err.message); });
        } else {
          // Procedural phone: rounded aluminium body, black glass front, lit screen, camera bump.
          var depth = 0.07, bev = 0.012, cy = 0.86;
          var bodyGeo = new THREE.ExtrudeGeometry(rounded(0.76, 1.6, 0.11), { depth: depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 4, curveSegments: 18 });
          bodyGeo.translate(0, 0, -depth / 2);
          mesh(bodyGeo, world.material('metal', { color: body, roughness: 0.32 }), 0, cy, 0);
          var front = depth / 2 + bev;
          mesh(new THREE.ShapeGeometry(rounded(0.77, 1.61, 0.11), 18), world.material('plastic', { color: '#06070b' }), 0, cy, front + 0.0006);
          var canvas = document.createElement('canvas');
          canvas.width = 360; canvas.height = 780;
          drawScreen(canvas.getContext('2d'), 360, 780);
          var tex = new THREE.CanvasTexture(canvas);
          if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
          var sw = 0.7, sh = 1.52, screenGeo = new THREE.ShapeGeometry(rounded(sw, sh, 0.085), 18);
          var pos = screenGeo.attributes.position, uv = screenGeo.attributes.uv;
          for (var i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / sw + 0.5, pos.getY(i) / sh + 0.5);
          uv.needsUpdate = true;
          mesh(screenGeo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), 0, cy, front + 0.0012).castShadow = false;
          var bumpGeo = new THREE.ExtrudeGeometry(rounded(0.3, 0.3, 0.075), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 3, curveSegments: 12 });
          var bx = 0.17, by = cy + 0.6;
          mesh(bumpGeo, world.material('plastic', { color: CV.color.mix(body, '#ffffff', 0.12) }), bx, by, -front - 0.024);
          var ringGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.02, 32), lensGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.024, 32);
          var ringMat = world.material('chrome', { color: '#a4abba' }), lensMat = world.material('plastic', { color: '#05060a' });
          [[0.07, 0.07], [-0.07, 0.07], [0.07, -0.07]].forEach(function (o) {
            mesh(ringGeo, ringMat, bx + o[0], by + o[1], -front - 0.034).rotation.x = Math.PI / 2;
            mesh(lensGeo, lensMat, bx + o[0], by + o[1], -front - 0.036).rotation.x = Math.PI / 2;
          });
          mesh(new THREE.SphereGeometry(0.018, 16, 12), world.material('emissive', { color: '#fff1d6', emissiveIntensity: 1.5 }), bx - 0.07, by - 0.07, -front - 0.03);
          var keyMat = world.material('metal', { color: body });
          mesh(new THREE.BoxGeometry(0.012, 0.2, 0.03), keyMat, 0.392, cy + 0.32, 0);
          mesh(new THREE.BoxGeometry(0.012, 0.14, 0.03), keyMat, -0.392, cy + 0.42, 0);
          mesh(new THREE.BoxGeometry(0.012, 0.14, 0.03), keyMat, -0.392, cy + 0.24, 0);
        }
        world.add(group);
        world.onFrame(function (dt, t) {
          group.rotation.y = spin(t);
          group.position.y = 0.2 + 0.03 * Math.sin(t * 1.4);
          var e = inOutSine(clamp01(t / 5));
          world.camera.position.set(0, 1.45 - 0.2 * e, (6.9 - 1.2 * e) * dist);
          world.camera.lookAt(0, 0.95, 0);
        });
        product = group;
        parts.push(group);
      } else {
        // 2D fallback: the same shot as a pseudo-3D turntable (horizontal foreshortening + edge band).
        nodes.push(CV.node(function (ctx, t) {
          var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
          var cx = wide() ? W * 0.68 : W / 2, base = wide() ? H * 0.8 : H * 0.72;
          if (bgc) CV.draw.rect(0, 0, W, H, { fill: bgc });
          else CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, ['#2b313c', '#1a1d24', '#121419']) });
          CV.draw.circle(cx, base - 380 * u, 620 * u, { fill: CV.draw.radialGradient(cx, base - 380 * u, 0, 620 * u, [CV.color.alpha('#ffffff', dark ? 0.08 : 0.4), CV.color.alpha('#ffffff', 0)]) });
          var R = 300 * u, ry = 56 * u, ph = 40 * u;
          var pedTop = dark ? '#4a515f' : CV.color.mix(bgc, '#ffffff', 0.6), pedSide = dark ? '#2f343f' : CV.color.mix(bgc, '#000000', 0.12);
          CV.draw.ellipse(cx, base + ph + 14 * u, R * 1.15, ry * 1.2, 0, { fill: 'rgba(0,0,0,0.28)' });
          CV.draw.ellipse(cx, base + ph, R, ry, 0, { fill: pedSide });
          CV.draw.rect(cx - R, base, 2 * R, ph, { fill: pedSide });
          ctx.save();
          ctx.beginPath(); ctx.ellipse(cx, base + ph / 2, R + 2 * u, ry, 0, 0, Math.PI);
          ctx.strokeStyle = accent; ctx.lineWidth = 4 * u; ctx.shadowColor = accent; ctx.shadowBlur = 18 * u; ctx.stroke();
          ctx.restore();
          CV.draw.ellipse(cx, base, R, ry, 0, { fill: pedTop });
          var ang = spin(t), c = Math.cos(ang), s = Math.sin(ang);
          var pw = 300 * u, phh = 630 * u, depth = 34 * u, bob = Math.sin(t * 1.4) * 10 * u;
          var top = base - phh - 46 * u + bob;
          var shw = (Math.abs(c) * pw * 0.5 + Math.abs(s) * depth) * 1.1 + 24 * u;
          ctx.save();
          ctx.translate(cx, base); ctx.scale(1, ry * 0.5 / shw);
          CV.draw.circle(0, 0, shw, { fill: CV.draw.radialGradient(0, 0, 0, shw, [[0, 'rgba(0,0,0,0.32)'], [0.6, 'rgba(0,0,0,0.16)'], [1, 'rgba(0,0,0,0)']]) });
          ctx.restore();
          var faceW = pw * Math.abs(c), edgeW = depth * Math.abs(s), side = -(Math.sign(s * c) || 1);
          var fx = cx - side * edgeW / 2;
          if (edgeW > 0.5) {
            var ex = side > 0 ? fx + faceW / 2 - 6 * u : fx - faceW / 2 - edgeW;
            CV.draw.roundRect(ex, top + 6 * u, edgeW + 6 * u, phh - 12 * u, Math.min(edgeW, 20 * u), { fill: CV.draw.linearGradient(0, top, 0, top + phh, [CV.color.mix(body, '#ffffff', 0.25), CV.color.darken(body, 0.15)]) });
          }
          ctx.save();
          ctx.translate(fx, 0);
          ctx.scale(Math.max(0.002, Math.abs(c)), 1);
          var r = 46 * u;
          if (c >= 0) {
            CV.draw.roundRect(-pw / 2, top, pw, phh, r, { fill: '#06070b' });
            ctx.save();
            ctx.beginPath(); ctx.roundRect(-pw / 2 + 12 * u, top + 12 * u, pw - 24 * u, phh - 24 * u, r - 10 * u); ctx.clip();
            ctx.translate(-pw / 2 + 12 * u, top + 12 * u);
            drawScreen(ctx, pw - 24 * u, phh - 24 * u);
            ctx.restore();
          } else {
            CV.draw.roundRect(-pw / 2, top, pw, phh, r, { fill: CV.draw.linearGradient(-pw / 2, top, pw / 2, top + phh, [CV.color.mix(body, '#ffffff', 0.18), body, CV.color.darken(body, 0.1)]) });
            var bxx = -pw / 2 + 24 * u, byy = top + 24 * u, bs = 116 * u;
            CV.draw.roundRect(bxx, byy, bs, bs, 30 * u, { fill: CV.color.mix(body, '#ffffff', 0.12) });
            [[0.3, 0.3], [0.7, 0.3], [0.3, 0.7]].forEach(function (o) {
              CV.draw.circle(bxx + bs * o[0], byy + bs * o[1], 19 * u, { fill: '#a4abba' });
              CV.draw.circle(bxx + bs * o[0], byy + bs * o[1], 13 * u, { fill: '#05060a' });
            });
            CV.draw.circle(bxx + bs * 0.7, byy + bs * 0.7, 7 * u, { fill: '#fff1d6' });
          }
          CV.draw.roundRect(-pw / 2, top, pw * 0.2, phh, r, { fill: CV.color.alpha('#ffffff', 0.06 + 0.06 * Math.max(0, s)) });
          ctx.restore();
        }, { layer: 'background', z: -20 }));
        product = nodes[0];
      }

      if (opts.text !== false) {
        nodes.push(CV.node(function (ctx, t) {
          if (t < at) return;
          var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080, land = wide();
          var x = land ? W * 0.08 : W / 2, align = land ? 'left' : 'center', y = land ? H * 0.42 : H * 0.11;
          var p1 = outExpo(clamp01((t - at) / 0.9)), p2 = outCubic(clamp01((t - at - 0.35) / 0.8)), p3 = outCubic(clamp01((t - at - 0.7) / 0.7));
          var mw = land ? W * 0.44 : W * 0.9;
          CV.draw.text(name, x - (land ? (1 - p1) * 40 * u : 0), y, { size: 108 * u, weight: 800, color: ink, align: align, baseline: 'alphabetic', letterSpacing: -2 * u, alpha: p1, maxWidth: mw });
          if (tagline) CV.draw.text(tagline, x, y + 70 * u + (1 - p2) * 16 * u, { size: 40 * u, weight: 500, color: CV.color.alpha(ink, 0.72), align: align, baseline: 'alphabetic', alpha: p2, maxWidth: mw });
          if (cta && p3 > 0) {
            var cs = { size: 32 * u, weight: 700, color: '#ffffff', align: 'center', baseline: 'middle' };
            var cw = CV.text.measure(cta, cs).width + 76 * u;
            var cxp = land ? x + cw / 2 : W / 2, cyp = land ? y + 160 * u : H * 0.9;
            CV.draw.roundRect(cxp - cw / 2 * p3, cyp - 36 * u, cw * p3, 72 * u, 36 * u, { fill: accent, shadow: { color: CV.color.alpha(accent, 0.5), blur: 26 * u, y: 8 * u } });
            if (p3 > 0.6) CV.draw.text(cta, cxp, cyp, Object.assign({ alpha: (p3 - 0.6) / 0.4 }, cs));
          }
        }, { layer: 'ui', z: 30 }));
      }
      return {
        world: world,
        product: product,
        destroy: function () {
          nodes.forEach(function (n) { n.destroy(); });
          if (world) parts.forEach(function (p) { world.remove(p); });
        }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(8);
    CV.lib.productTurntable3D({ name: 'Nova Phone', tagline: 'Brighter. Faster. Yours.', cta: 'Pre-order today', accent: '#6c8cff' });
  `,
};

export const THREE_D_SEEDS: SeedShortcut[] = [productTurntable3D];
