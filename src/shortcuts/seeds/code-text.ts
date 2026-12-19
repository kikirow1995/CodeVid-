/**
 * Built-in code shortcuts: titles and text (CV.lib.<name>). Each `content` is ONE function
 * expression; drawing is a pure function of clock time so seeking and export are exact.
 */
import { js, type SeedShortcut } from './types';

const lowerThird: SeedShortcut = {
  seedVersion: 1,
  name: 'lowerThird',
  kind: 'code',
  title: 'Lower third (name + role)',
  description: 'Broadcast-style lower third: an accent bar grows, a plate wipes in, the name slides up and the role follows; it exits cleanly. Adapts to 16:9 and 9:16.',
  whenToUse: 'Introduce a speaker, interviewee, character, location or product on screen. Use in documentaries, interviews, explainers and news-style videos.',
  tags: ['titles', 'broadcast', 'interview', 'lower-third', 'typography', 'motion-graphics'],
  params: js`
    name: string — main line (default 'Alex Morgan')
    role: string — second line ('' hides it)
    at: seconds — entrance start (default 0.5)
    out: seconds — exit start (default: stays)
    side: 'left' | 'right' — screen side (default 'left')
    style: 'plate' | 'minimal' | 'glass' — background treatment (default 'plate')
    accent: color — bar/role color (default '#ff4d5a')
    color: color — name color (default '#ffffff')
    font: CSS font stack (default Inter)
    y: number — top of the block in design units (default 74% of the stage height)
    returns { node, show(at), hide(at), destroy() }
  `,
  content: js`
    function lowerThird(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var name = String(opts.name == null ? 'Alex Morgan' : opts.name);
      var role = String(opts.role == null ? 'Creative Director' : opts.role);
      var at = num(opts.at, 0.5);
      var out = opts.out == null ? Infinity : num(opts.out, Infinity);
      var side = opts.side === 'right' ? 'right' : 'left';
      var style = opts.style === 'minimal' || opts.style === 'glass' ? opts.style : 'plate';
      var accent = opts.accent || '#ff4d5a';
      var color = opts.color || '#ffffff';
      var font = opts.font || "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
      var outExpo = CV.ease.get('outExpo'), outQuart = CV.ease.get('outQuart'), outCubic = CV.ease.get('outCubic'), inCubic = CV.ease.get('inCubic');

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height;
        var u = Math.min(W, H) / 1080;
        var e = out === Infinity ? 0 : inCubic(clamp01((t - out) / 0.5));
        if (e >= 1) return;
        var nameStyle = { font: font, size: 66 * u, weight: 800, color: color, baseline: 'top', letterSpacing: -0.5 * u };
        var roleStyle = { font: font, size: 33 * u, weight: 600, color: style === 'minimal' ? accent : 'rgba(255,255,255,0.78)', baseline: 'top', letterSpacing: 2.5 * u, uppercase: true };
        var nw = CV.text.measure(name, nameStyle).width;
        var rw = role ? CV.text.measure(role, roleStyle).width : 0;
        var padX = 34 * u, padY = 22 * u, bar = 10 * u;
        var boxW = Math.max(nw, rw) + padX * 2;
        var boxH = padY * 2 + 68 * u + (role ? 50 * u : 0);
        var margin = W * (W > H ? 0.07 : 0.08);
        var y = num(opts.y, H * (W > H ? 0.74 : 0.7));
        var x = side === 'left' ? margin : W - margin - boxW - bar;
        var p1 = outExpo(clamp01((t - at) / 0.45));
        var p2 = outQuart(clamp01((t - at - 0.12) / 0.65));
        var p3 = outCubic(clamp01((t - at - 0.28) / 0.6));
        var p4 = outCubic(clamp01((t - at - 0.45) / 0.6));
        var a = 1 - e;
        var drop = 14 * u * e;
        ctx.save();
        ctx.globalAlpha *= a;
        ctx.translate(0, drop);
        var bx = side === 'left' ? x : x + boxW;
        CV.draw.rect(bx, y + boxH * (1 - p1) * 0.5, bar, boxH * p1, { fill: accent });
        var plateX = side === 'left' ? x + bar : x;
        var plateW = boxW * p2;
        if (style !== 'minimal' && plateW > 1) {
          var px = side === 'left' ? plateX : plateX + boxW - plateW;
          var fill = style === 'glass' ? 'rgba(255,255,255,0.14)' : 'rgba(10,12,18,0.82)';
          CV.draw.rect(px, y, plateW, boxH, { fill: fill, shadow: { color: 'rgba(0,0,0,0.35)', blur: 30 * u, y: 8 * u } });
          if (style === 'glass') CV.draw.rect(px, y, plateW, 2 * u, { fill: 'rgba(255,255,255,0.5)' });
        }
        ctx.save();
        ctx.beginPath();
        var clipX = side === 'left' ? plateX : plateX + boxW - Math.max(plateW, style === 'minimal' ? boxW : 0);
        ctx.rect(clipX, y, style === 'minimal' ? boxW : plateW, boxH);
        ctx.clip();
        var tx = side === 'left' ? plateX + padX : plateX + boxW - padX;
        var align = side === 'left' ? 'left' : 'right';
        nameStyle.align = align;
        nameStyle.alpha = p3;
        CV.draw.text(name, tx, y + padY + (1 - p3) * 40 * u, nameStyle);
        if (role) {
          roleStyle.align = align;
          roleStyle.alpha = p4;
          CV.draw.text(role, tx, y + padY + 76 * u + (1 - p4) * 24 * u, roleStyle);
        }
        ctx.restore();
        ctx.restore();
      }

      var node = CV.node(draw, { layer: 'ui', z: 50 });
      return {
        node: node,
        show: function (t) { at = num(t, CV.clock.time); out = Infinity; },
        hide: function (t) { out = num(t, CV.clock.time); },
        destroy: function () { node.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#1b2230' });
    CV.duration(7);
    CV.onDraw(function (ctx, t) {
      var g = CV.draw.linearGradient(0, 0, 1920, 1080, ['#27344a', '#0e1219']);
      CV.draw.rect(0, 0, 1920, 1080, { fill: g });
      CV.draw.circle(1280 + Math.sin(t * 0.4) * 40, 430, 260, { fill: 'rgba(255,180,120,0.18)' });
    }, -3000);
    CV.lib.lowerThird({ name: 'Dr. Maya Okafor', role: 'Marine Biologist', at: 0.6, out: 5.6 });
  `,
};

const titleCard: SeedShortcut = {
  seedVersion: 1,
  name: 'titleCard',
  kind: 'code',
  title: 'Kinetic title card (style presets)',
  description: 'A big animated title with per-letter entrances, an accent rule and a subtitle, in six art-directed presets: cinematic, bold, neon, minimal, pop and elegant.',
  whenToUse: 'Openers, chapter cards, trailer titles, end cards, product names — any moment a single headline must land with impact.',
  tags: ['titles', 'typography', 'kinetic-type', 'opener', 'trailer', 'motion-graphics'],
  params: js`
    text: string — the title (default 'Your Title')
    subtitle: string — optional smaller line under it
    preset: 'cinematic' | 'bold' | 'neon' | 'minimal' | 'pop' | 'elegant' (default 'cinematic')
    at: seconds — entrance start (default 0.3)
    out: seconds — exit start (default: stays)
    x, y: center in design units (default stage center)
    size: font size in design units (default by preset, fitted to 86% of the width)
    color, accent: override the preset colors
    background: true — paint a matching backdrop behind everything (default false; it follows node.visible/alpha)
    returns { node, backdrop, out(at), destroy() }
  `,
  content: js`
    function titleCard(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var PRESETS = {
        cinematic: { font: "'Cinzel', 'Trajan Pro', Georgia, serif", weight: 600, size: 128, track: 0.28, color: '#f3ead8', accent: '#e8a15c', bg: ['#1a2a33', '#05080b'], enter: 'track', stagger: 0.06, dur: 1.6, upper: true },
        bold: { font: "'Anton', 'Bebas Neue', Impact, 'Arial Black', sans-serif", weight: 400, size: 210, track: 0.01, color: '#ffffff', accent: '#ff3d57', bg: ['#202024', '#0b0b0d'], enter: 'rise', stagger: 0.035, dur: 0.7, upper: true },
        neon: { font: "'Orbitron', 'Rajdhani', 'Arial Black', sans-serif", weight: 800, size: 140, track: 0.12, color: '#e9fbff', accent: '#ff2a6d', glow: '#05d9e8', bg: ['#1a0638', '#05010d'], enter: 'flicker', stagger: 0.05, dur: 0.9, upper: true },
        minimal: { font: "'Inter', system-ui, sans-serif", weight: 300, size: 130, track: -0.02, color: '#111111', accent: '#ff3b30', bg: ['#fafaf8', '#ecebe7'], enter: 'fade', stagger: 0.03, dur: 0.9, upper: false },
        pop: { font: "'Lilita One', 'Fredoka', 'Arial Rounded MT Bold', sans-serif", weight: 400, size: 180, track: 0.02, color: '#ffffff', accent: '#ffd23f', stroke: '#2b2d42', bg: ['#ff5e5b', '#c9184a'], enter: 'pop', stagger: 0.05, dur: 0.6, upper: false },
        elegant: { font: "'Playfair Display', 'Bodoni 72', Didot, Georgia, serif", weight: 700, size: 140, track: 0.02, color: '#f5efe6', accent: '#c9a96e', bg: ['#2b2420', '#0f0c0a'], enter: 'drift', stagger: 0.045, dur: 1.2, upper: false, italic: true }
      };
      var P = PRESETS[opts.preset] || PRESETS.cinematic;
      var text = String(opts.text == null ? 'Your Title' : opts.text);
      if (P.upper) text = text.toUpperCase();
      var subtitle = opts.subtitle ? String(opts.subtitle) : '';
      var at = num(opts.at, 0.3);
      var out = opts.out == null ? Infinity : num(opts.out, Infinity);
      var color = opts.color || P.color, accent = opts.accent || P.accent;
      var rng = CV.rng('titleCard:' + text);
      var chars = text.split('');
      var flick = chars.map(function () { return rng.float(0, 0.6); });
      var outCubic = CV.ease.get('outCubic'), outExpo = CV.ease.get('outExpo'), outBack = CV.ease.get('outBack'), inOutCubic = CV.ease.get('inOutCubic'), inCubic = CV.ease.get('inCubic');

      // The backdrop lives on the background layer but follows the title node's visibility/alpha.
      var backdrop = null;
      if (opts.background) {
        backdrop = CV.node(function (ctx, t) {
          if (!node || !node.visible || node.alpha <= 0) return;
          var st = CV.current;
          var g = CV.draw.radialGradient(st.cx, st.cy * 0.9, 0, Math.max(st.width, st.height) * 0.75, P.bg);
          CV.draw.rect(0, 0, st.width, st.height, { fill: g, alpha: node.alpha });
        }, { layer: 'background', z: -10 });
      }

      function style(size, track) {
        return { font: P.font, size: size, weight: P.weight, italic: !!P.italic, color: color, baseline: 'middle', align: 'left', letterSpacing: track };
      }

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height;
        var cx = num(opts.x, st.cx), cy = num(opts.y, st.cy - (subtitle ? H * 0.03 : 0));
        var size = num(opts.size, P.size * Math.min(W, H) / 1080);
        var e = out === Infinity ? 0 : inCubic(clamp01((t - out) / 0.7));
        if (e >= 1) return;
        var local = t - at;
        // letter widths (re-measured each frame so late-loading web fonts stay correct)
        var s = style(size, 0);
        var widths = [], total = 0;
        for (var i = 0; i < chars.length; i++) { widths.push(CV.text.measure(chars[i], s).width); total += widths[i]; }
        var track = size * P.track;
        var full = total + track * Math.max(0, chars.length - 1);
        if (full > W * 0.86) { var k = (W * 0.86) / full; size *= k; track *= k; total *= k; for (var j = 0; j < widths.length; j++) widths[j] *= k; full *= k; s = style(size, 0); }
        var spread = P.enter === 'track' ? (1 - outCubic(clamp01(local / P.dur))) * size * 0.35 : 0;
        var trackNow = track + spread;
        var width = total + trackNow * Math.max(0, chars.length - 1);
        var x = cx - width / 2;
        ctx.save();
        ctx.globalAlpha *= 1 - e;
        if (e > 0) { ctx.translate(cx, cy); ctx.scale(1 + e * 0.05, 1 + e * 0.05); ctx.translate(-cx, -cy); }
        for (var n = 0; n < chars.length; n++) {
          var ch = chars[n], w = widths[n];
          var p = clamp01((local - n * P.stagger) / P.dur);
          var gx = x + w / 2;
          x += w + trackNow;
          if (ch === ' ' || p <= 0) continue;
          var alpha = 1, dy = 0, sc = 1, rot = 0, glow = null;
          if (P.enter === 'track') { alpha = outCubic(p); }
          else if (P.enter === 'rise') { dy = (1 - outExpo(p)) * size * 0.9; }
          else if (P.enter === 'fade') { alpha = outCubic(p); dy = (1 - outCubic(p)) * size * 0.18; }
          else if (P.enter === 'pop') { sc = outBack(p); rot = (1 - p) * (n % 2 ? 0.25 : -0.25); }
          else if (P.enter === 'drift') { alpha = inOutCubic(p); dy = (1 - outCubic(p)) * -size * 0.12; sc = 1.08 - 0.08 * outCubic(p); }
          else if (P.enter === 'flicker') {
            var on = local > flick[n] + 0.5 ? 1 : (Math.sin((local + flick[n]) * 70) > 0.2 && local > flick[n] ? 1 : 0.15);
            var hum = 0.92 + 0.08 * Math.sin(t * 13 + n * 1.7);
            alpha = on * hum;
            glow = { color: P.glow || accent, blur: size * 0.35 };
          }
          if (alpha <= 0.001 || sc <= 0.001) continue;
          ctx.save();
          if (P.enter === 'rise') { ctx.beginPath(); ctx.rect(gx - w, cy - size * 0.75, w * 2, size * 1.5); ctx.clip(); }
          ctx.translate(gx, cy + dy);
          if (rot) ctx.rotate(rot);
          if (sc !== 1) ctx.scale(sc, sc);
          var cs = style(size, 0);
          cs.align = 'center';
          cs.alpha = alpha;
          if (glow) cs.glow = glow;
          if (P.stroke) { cs.stroke = { color: P.stroke, width: size * 0.07 }; cs.shadow = { color: 'rgba(0,0,0,0.35)', blur: 0, x: size * 0.03, y: size * 0.05 }; }
          CV.draw.text(ch, 0, 0, cs);
          ctx.restore();
        }
        // accent rule + subtitle
        var u = Math.min(W, H) / 1080;
        var lineP = outExpo(clamp01((local - P.dur * 0.6 - chars.length * P.stagger * 0.5) / 0.8));
        var ly = cy + size * 0.72;
        if (lineP > 0) {
          var lw = Math.min(width, size * 3.2) * lineP;
          CV.draw.rect(cx - lw / 2, ly, lw, Math.max(2 * u, size * 0.025), { fill: accent, glow: P.glow ? { color: P.glow, blur: 18 * u } : undefined });
        }
        if (subtitle) {
          var sp = outCubic(clamp01((local - P.dur * 0.7 - chars.length * P.stagger * 0.5) / 0.9));
          if (sp > 0) {
            var subSize = Math.max(30 * u, size * 0.24);
            CV.draw.text(subtitle, cx, ly + subSize * 1.5 + (1 - sp) * 16 * u, {
              font: "'Inter', system-ui, sans-serif", size: subSize, weight: 500, color: P.enter === 'fade' ? '#555555' : 'rgba(255,255,255,0.82)',
              align: 'center', baseline: 'middle', letterSpacing: subSize * 0.3, uppercase: true, alpha: sp
            });
          }
        }
        ctx.restore();
      }

      var node = CV.node(draw, { layer: 'ui', z: 40 });
      return { node: node, backdrop: backdrop, out: function (t) { out = num(t, CV.clock.time); }, destroy: function () { node.destroy(); if (backdrop) backdrop.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(6);
    CV.lib.titleCard({ text: 'The Last Lighthouse', subtitle: 'A short film', preset: 'cinematic', at: 0.3, out: 5, background: true });
  `,
};

const logoReveal: SeedShortcut = {
  seedVersion: 1,
  name: 'logoReveal',
  kind: 'code',
  title: 'Logo reveal (ring, burst, wordmark, tagline)',
  description: 'A polished brand sting: a glowing ring draws on, sparks burst, the mark pops in and slides aside as the wordmark wipes out, a light sweep crosses it and the tagline fades up — with whoosh/impact/sparkle sound.',
  whenToUse: 'Intros and outros of brand videos, app promos, YouTube intros, end cards — whenever a name or logo needs a premium reveal. Pass image: "logo.png" to use a real logo asset.',
  tags: ['logo', 'brand', 'intro', 'outro', 'reveal', 'motion-graphics', 'sound'],
  params: js`
    text: string — brand name (default 'NOVA')
    tagline: string — line under the wordmark (default '')
    image: asset name of a logo image to use as the mark (optional; falls back to initials)
    at: seconds — start (default 0.2)
    out: seconds — fade out start (default: stays)
    color: wordmark color (default '#ffffff'); accent: ring/spark color (default '#5b8cff')
    shape: 'circle' | 'hex' | 'square' — mark outline (default 'circle')
    sound: true — schedule whoosh, impact and sparkle SFX (default true)
    returns { node, destroy() }
  `,
  content: js`
    function logoReveal(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var text = String(opts.text == null ? 'NOVA' : opts.text);
      var tagline = opts.tagline ? String(opts.tagline) : '';
      var at = num(opts.at, 0.2);
      var out = opts.out == null ? Infinity : num(opts.out, Infinity);
      var color = opts.color || '#ffffff', accent = opts.accent || '#5b8cff';
      var shape = opts.shape === 'hex' || opts.shape === 'square' ? opts.shape : 'circle';
      var image = opts.image && CV.assets.has(opts.image) ? opts.image : null;
      var initials = text.split(/\s+/).filter(Boolean).map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase() || 'N';
      var outCubic = CV.ease.get('outCubic'), outBack = CV.ease.get('outBack'), outExpo = CV.ease.get('outExpo'), inOutCubic = CV.ease.get('inOutCubic'), inCubic = CV.ease.get('inCubic');
      var display = "'Montserrat', 'Inter', system-ui, sans-serif";
      var burstDone = false, sparks = null;
      if (opts.sound !== false && CV.audio) {
        try {
          CV.audio.sfx('whoosh', { at: at, volume: 0.5 });
          CV.audio.sfx('impact', { at: at + 0.75, volume: 0.6 });
          CV.audio.sfx('sparkle', { at: at + 2.0, volume: 0.35 });
        } catch (err) { /* audio is optional */ }
      }

      function outline(x, y, r, style) {
        if (shape === 'circle') CV.draw.circle(x, y, r, style);
        else if (shape === 'hex') CV.draw.ngon(x, y, r, 6, Math.PI / 6, style);
        else CV.draw.roundRect(x - r, y - r, r * 2, r * 2, r * 0.22, style);
      }

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height;
        var u = Math.min(W, H) / 1080;
        var local = t - at;
        var e = out === Infinity ? 0 : inCubic(clamp01((t - out) / 0.6));
        if (e >= 1) return;
        var R = 120 * u;
        var wordStyle = { font: display, size: 132 * u, weight: 800, color: color, baseline: 'middle', align: 'left', letterSpacing: 10 * u };
        var wordW = CV.text.measure(text, wordStyle).width;
        var slide = inOutCubic(clamp01((local - 1.25) / 0.8));
        var gap = 56 * u;
        var markX = st.cx - (wordW + gap) / 2 * slide;
        var y = st.cy - (tagline ? 30 * u : 0);
        ctx.save();
        ctx.globalAlpha *= 1 - e;
        // ring draw-on
        var ring = outCubic(clamp01(local / 0.9));
        if (ring > 0) {
          ctx.save();
          ctx.translate(markX, y);
          ctx.rotate(-Math.PI / 2);
          CV.draw.arc(0, 0, R, 0, Math.PI * 2 * ring, { stroke: accent, lineWidth: 7 * u, glow: { color: accent, blur: 24 * u }, lineCap: 'round' });
          ctx.restore();
        }
        // flash ring at impact
        var hit = clamp01((local - 0.75) / 0.5);
        if (hit > 0 && hit < 1) outline(markX, y, R * (1 + hit * 0.9), { stroke: accent, lineWidth: 4 * u * (1 - hit), alpha: 1 - hit });
        if (!burstDone && local >= 0.75 && CV.particles) {
          burstDone = true;
          try { sparks = CV.particles('sparks', { x: markX, y: y, burst: 70, rate: 0, colors: ['#ffffff', accent], speed: [300 * u, 900 * u], life: [0.4, 1.1], layer: 'ui', z: 49 }); } catch (err) { /* particles optional */ }
        }
        // mark
        var mp = outBack(clamp01((local - 0.72) / 0.55));
        if (mp > 0) {
          ctx.save();
          ctx.translate(markX, y);
          ctx.scale(mp, mp);
          outline(0, 0, R * 0.86, { fill: accent, shadow: { color: 'rgba(0,0,0,0.35)', blur: 30 * u, y: 10 * u } });
          if (image) CV.draw.image(image, 0, 0, R * 1.2, R * 1.2, { fit: 'contain', anchor: 'center' });
          else CV.draw.text(initials, 0, 4 * u, { font: display, size: 104 * u, weight: 800, color: '#ffffff', align: 'center', baseline: 'middle' });
          ctx.restore();
        }
        // wordmark wipe
        var wp = outExpo(clamp01((local - 1.45) / 0.9));
        if (wp > 0) {
          var wx = markX + R + gap * 0.6;
          ctx.save();
          ctx.beginPath();
          ctx.rect(wx - 4, y - 100 * u, (wordW + 20 * u) * wp, 200 * u);
          ctx.clip();
          wordStyle.alpha = wp;
          CV.draw.text(text, wx + (1 - wp) * -40 * u, y, wordStyle);
          // light sweep: the wordmark drawn again with a moving highlight band (stays inside the glyphs)
          var sw = clamp01((local - 2.2) / 0.9);
          if (sw > 0 && sw < 1) {
            var sx = wx - 120 * u + (wordW + 240 * u) * inOutCubic(sw);
            var shine = CV.color.mix(accent, '#ffffff', 0.55);
            var g = CV.draw.linearGradient(sx - 110 * u, 0, sx + 110 * u, 0, [[0, CV.color.alpha(shine, 0)], [0.5, shine], [1, CV.color.alpha(shine, 0)]]);
            CV.draw.text(text, wx, y, { font: display, size: 132 * u, weight: 800, color: g, baseline: 'middle', align: 'left', letterSpacing: 10 * u, glow: { color: accent, blur: 26 * u } });
          }
          ctx.restore();
        }
        if (tagline) {
          var tp = outCubic(clamp01((local - 2.1) / 0.8));
          if (tp > 0) CV.draw.text(tagline, st.cx, y + R + 70 * u + (1 - tp) * 14 * u, { font: "'Inter', system-ui, sans-serif", size: 34 * u, weight: 500, color: 'rgba(255,255,255,0.8)', align: 'center', baseline: 'middle', letterSpacing: 9 * u, uppercase: true, alpha: tp });
        }
        ctx.restore();
      }
      var node = CV.node(draw, { layer: 'ui', z: 48 });
      return { node: node, destroy: function () { node.destroy(); if (sparks) sparks.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#0b0f19' });
    CV.duration(5);
    CV.onDraw(function () {
      var g = CV.draw.radialGradient(960, 540, 0, 1100, ['#1b2440', '#07090f']);
      CV.draw.rect(0, 0, 1920, 1080, { fill: g });
    }, -3000);
    CV.lib.logoReveal({ text: 'Northwind', tagline: 'Built for the long haul', accent: '#4f8cff', at: 0.2 });
  `,
};

const countdownTimer: SeedShortcut = {
  seedVersion: 1,
  name: 'countdownTimer',
  kind: 'code',
  title: 'Countdown timer (ring + pulse + GO)',
  description: 'A big countdown number inside a depleting progress ring; each second pulses with a tick, and the end bursts into a "GO!" (or custom) word with a flash and a gong.',
  whenToUse: 'Launch countdowns, race starts, game "3-2-1-GO", New Year, product drops, timers in workouts or quizzes.',
  tags: ['countdown', 'timer', 'numbers', 'game', 'event', 'sound'],
  params: js`
    from: whole seconds to count down from (default 5)
    at: seconds — start (default 0.2)
    endText: word shown at zero (default 'GO!')
    x, y: center (default stage center); size: number size in design units (default 300)
    color: number color (default '#ffffff'); accent: ring color (default '#ffcc33')
    ring: true — draw the progress ring (default true)
    sound: true — tick each second and a gong at the end (default true)
    onDone: function called at zero
    returns { node, endTime, destroy() }
  `,
  content: js`
    function countdownTimer(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var from = Math.max(1, Math.min(99, Math.round(num(opts.from, 5))));
      var at = num(opts.at, 0.2);
      var end = at + from;
      var endText = opts.endText == null ? 'GO!' : String(opts.endText);
      var color = opts.color || '#ffffff', accent = opts.accent || '#ffcc33';
      var font = opts.font || "'Anton', 'Bebas Neue', Impact, 'Arial Black', sans-serif";
      var outBack = CV.ease.get('outBack'), outCubic = CV.ease.get('outCubic'), outExpo = CV.ease.get('outExpo');
      if (opts.sound !== false && CV.audio) {
        try {
          for (var s = 0; s < from; s++) CV.audio.sfx(s >= from - 3 ? 'blip' : 'tick', { at: at + s, volume: 0.5, pitch: s >= from - 3 ? 1.2 : 1 });
          CV.audio.sfx('gong', { at: end, volume: 0.6 });
        } catch (err) { /* audio optional */ }
      }
      var flashed = false;
      if (typeof opts.onDone === 'function') CV.after(Math.max(0, end - CV.clock.time), opts.onDone);

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, u = Math.min(st.width, st.height) / 1080;
        var x = num(opts.x, st.cx), y = num(opts.y, st.cy);
        var size = num(opts.size, 300) * u;
        var R = size * 0.95;
        if (t < end) {
          var el = t - at;
          var n = from - Math.floor(el);
          var f = el - Math.floor(el);
          if (opts.ring !== false) {
            CV.draw.circle(x, y, R, { stroke: 'rgba(255,255,255,0.12)', lineWidth: size * 0.06 });
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(-Math.PI / 2);
            var left = 1 - el / from;
            CV.draw.arc(0, 0, R, 0, Math.PI * 2 * left, { stroke: accent, lineWidth: size * 0.06, lineCap: 'round', glow: { color: accent, blur: 20 * u } });
            ctx.restore();
            var dotA = -Math.PI / 2 + Math.PI * 2 * left;
            CV.draw.circle(x + Math.cos(dotA) * R, y + Math.sin(dotA) * R, size * 0.05, { fill: '#ffffff' });
          }
          var pop = outBack(clamp01(f / 0.35));
          var sc = 0.6 + 0.4 * pop;
          var alpha = f > 0.8 ? 1 - (f - 0.8) / 0.2 * 0.6 : 1;
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(sc, sc);
          CV.draw.text(String(n), 0, size * 0.04, { font: font, size: size, color: n <= 3 ? accent : color, align: 'center', baseline: 'middle', alpha: alpha, shadow: { color: 'rgba(0,0,0,0.4)', blur: 30 * u, y: 10 * u } });
          ctx.restore();
        } else {
          var g = t - end;
          if (!flashed && CV.fx && g < 0.2) { flashed = true; try { CV.fx.flash(accent, 0.35); } catch (err) { /* fx optional */ } }
          var gp = outExpo(clamp01(g / 0.5));
          var fade = 1 - clamp01((g - 1.2) / 0.6);
          if (fade <= 0) return;
          CV.draw.circle(x, y, R * (0.9 + gp * 0.6), { stroke: accent, lineWidth: size * 0.05 * (1 - gp) + 1, alpha: (1 - gp) * fade });
          ctx.save();
          ctx.translate(x, y);
          var sc2 = 0.4 + 0.6 * outBack(clamp01(g / 0.4));
          ctx.scale(sc2, sc2);
          CV.draw.text(endText, 0, size * 0.04, { font: font, size: size * 0.9, color: accent, align: 'center', baseline: 'middle', alpha: fade, glow: { color: accent, blur: 40 * u } });
          ctx.restore();
        }
      }
      var node = CV.node(draw, { layer: 'ui', z: 45 });
      return { node: node, endTime: end, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#101522' });
    CV.duration(6.5);
    CV.onDraw(function () { CV.draw.sky(['#1c2540', '#0b0e18']); }, -3000);
    CV.lib.countdownTimer({ from: 5, at: 0.3, endText: 'LAUNCH', accent: '#ffcc33', onDone: function () { CV.debug.log('liftoff'); } });
  `,
};

const neonSign: SeedShortcut = {
  seedVersion: 1,
  name: 'neonSign',
  kind: 'code',
  title: 'Neon sign (power-on flicker, glow tubes)',
  description: 'Glowing neon-tube lettering with a white-hot core, colored bloom, an optional tube frame and brick wall, a deterministic power-on flicker and a subtle live hum.',
  whenToUse: 'Night city scenes, bars and diners, cyberpunk and synthwave looks, retro titles, music visuals, "open" signs and glowing words of any kind.',
  tags: ['neon', 'glow', 'typography', 'cyberpunk', 'night', 'retro', 'signage'],
  params: js`
    text: string (default 'OPEN'); use '\n' for two lines
    x, y: center (default stage center); size: letter size in design units (default 150)
    color: tube color (default '#ff2a6d'); frameColor: tube frame color (default '#05d9e8')
    font: CSS stack (default a rounded script/sans)
    at: seconds — power-on time (default 0.2)
    flicker: true — power-on flicker + occasional stutter (default true)
    frame: true — rounded tube frame around the text (default true)
    wall: false — paint a dark brick wall behind (default false)
    sound: true — a buzz when it powers on (default true)
    returns { node, setColor(c), destroy() }
  `,
  content: js`
    function neonSign(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var lines = String(opts.text == null ? 'OPEN' : opts.text).split('\n');
      var at = num(opts.at, 0.2);
      var color = opts.color || '#ff2a6d';
      var frameColor = opts.frameColor || '#05d9e8';
      var font = opts.font || "'Pacifico', 'Kaushan Script', 'Brush Script MT', 'Trebuchet MS', cursive";
      var flicker = opts.flicker !== false;
      var rng = CV.rng('neon:' + lines.join('|'));
      var pattern = [];
      for (var i = 0; i < 10; i++) pattern.push(rng.chance(0.55));
      var stutterSeed = rng.int(1, 9999);
      if (opts.sound !== false && CV.audio) { try { CV.audio.sfx('zap', { at: at, volume: 0.35 }); } catch (err) { /* optional */ } }

      function power(t) {
        var l = t - at;
        if (l < 0) return 0;
        if (!flicker) return 1;
        if (l < 1.0) return pattern[Math.floor(l * 10)] ? 1 : 0.08;
        var slot = Math.floor(t * 12);
        var h = Math.sin(slot * 12.9898 + stutterSeed) * 43758.5453;
        h = h - Math.floor(h);
        return h > 0.985 ? 0.25 : 0.94 + 0.06 * Math.sin(t * 31);
      }

      function draw(ctx, t) {
        var st = CV.current, u = Math.min(st.width, st.height) / 1080;
        var size = num(opts.size, 150) * u;
        var x = num(opts.x, st.cx), y = num(opts.y, st.cy);
        if (opts.wall) {
          CV.draw.rect(0, 0, st.width, st.height, { fill: '#17121a' });
          var bh = 46 * u, bw = 120 * u;
          for (var row = 0; row * bh < st.height; row++) {
            for (var col = -1; col * bw < st.width; col++) {
              var bx = col * bw + (row % 2 ? bw / 2 : 0);
              CV.draw.rect(bx + 3 * u, row * bh + 3 * u, bw - 6 * u, bh - 6 * u, { fill: (row * 7 + col * 3) % 5 === 0 ? '#2a1d26' : '#231922' });
            }
          }
          var spill = CV.draw.radialGradient(x, y, 0, size * 5, [CV.color.alpha(color, 0.28 * power(t)), CV.color.alpha(color, 0)]);
          CV.draw.rect(0, 0, st.width, st.height, { fill: spill });
        }
        var p = power(t);
        var lineH = size * 1.25;
        var top = y - (lines.length - 1) * lineH / 2;
        var widest = 0;
        for (var m = 0; m < lines.length; m++) widest = Math.max(widest, CV.text.measure(lines[m], { font: font, size: size }).width);
        if (opts.frame !== false) {
          var fw = widest + size * 1.1, fh = lines.length * lineH + size * 0.5;
          var fp = power(t - 0.35);
          var frameStyle = { stroke: fp > 0.5 ? '#ffffff' : CV.color.mix(frameColor, '#000000', 0.6), lineWidth: 5 * u, glow: fp > 0.5 ? { color: frameColor, blur: 26 * u * fp } : undefined, alpha: 0.35 + 0.65 * fp };
          CV.draw.roundRect(x - fw / 2, y - fh / 2, fw, fh, size * 0.4, frameStyle);
          if (fp > 0.5) CV.draw.roundRect(x - fw / 2, y - fh / 2, fw, fh, size * 0.4, { stroke: frameColor, lineWidth: 11 * u, alpha: 0.35 * fp });
        }
        for (var n = 0; n < lines.length; n++) {
          var ly = top + n * lineH;
          var base = { font: font, size: size, align: 'center', baseline: 'middle' };
          if (p < 0.5) {
            base.color = CV.color.mix(color, '#000000', 0.55);
            base.alpha = 0.7;
            CV.draw.text(lines[n], x, ly, base);
            continue;
          }
          var halo = { font: font, size: size, align: 'center', baseline: 'middle', color: color, alpha: 0.9 * p, glow: { color: color, blur: size * 0.45 } };
          CV.draw.text(lines[n], x, ly, halo);
          var core = { font: font, size: size, align: 'center', baseline: 'middle', color: CV.color.mix(color, '#ffffff', 0.75), alpha: p, stroke: { color: color, width: size * 0.035 }, glow: { color: color, blur: size * 0.15 } };
          CV.draw.text(lines[n], x, ly, core);
        }
      }
      var node = CV.node(draw, { layer: 'world', z: 5 });
      return { node: node, setColor: function (c) { color = c; }, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#0b0710' });
    CV.duration(6);
    CV.lib.neonSign({ text: 'Late Night\nDiner', color: '#ff3c8e', frameColor: '#29e3ff', wall: true, at: 0.3 });
  `,
};

const glitchTitle: SeedShortcut = {
  seedVersion: 1,
  name: 'glitchTitle',
  kind: 'code',
  title: 'Glitch title (scramble, RGB split, slices)',
  description: 'Text that decodes from random glyphs, then holds with RGB channel splitting, sliced displacement bursts and scanline flicker at deterministic moments.',
  whenToUse: 'Tech, gaming, cyberpunk, hacker and music videos; error/alert moments; edgy social intros; any title that should feel digital or corrupted.',
  tags: ['glitch', 'titles', 'typography', 'cyberpunk', 'tech', 'rgb-split'],
  params: js`
    text: string (default 'SYSTEM FAILURE')
    x, y: center (default stage center); size: design units (default 150)
    color: main color (default '#e8fbff'); split: [left, right] channel colors (default ['#ff2a6d', '#05d9e8'])
    at: seconds — start of the decode (default 0.2); out: seconds — glitch out (default: stays)
    intensity: 0–1 burst strength/frequency (default 0.6)
    font: CSS stack (default a heavy condensed sans)
    returns { node, burst(at), destroy() }
  `,
  content: js`
    function glitchTitle(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var text = String(opts.text == null ? 'SYSTEM FAILURE' : opts.text);
      var at = num(opts.at, 0.2);
      var out = opts.out == null ? Infinity : num(opts.out, Infinity);
      var color = opts.color || '#e8fbff';
      var split = Array.isArray(opts.split) && opts.split.length === 2 ? opts.split : ['#ff2a6d', '#05d9e8'];
      var intensity = clamp01(num(opts.intensity, 0.6));
      var font = opts.font || "'Rubik Glitch', 'Anton', 'Bebas Neue', Impact, sans-serif";
      var rng = CV.rng('glitch:' + text);
      var GLYPHS = '!<>-_\\/[]{}=+*^?#01ABCDEFXYZ';
      var bursts = [];
      var tt = at + 1.2;
      while (tt < at + 120) { var len = rng.float(0.08, 0.28); bursts.push([tt, len]); tt += rng.float(2.4, 4.2) * (1.2 - intensity) + len; }
      var manual = [];

      function burstAt(t) {
        var all = bursts.concat(manual);
        for (var i = 0; i < all.length; i++) if (t >= all[i][0] && t < all[i][0] + all[i][1]) return 1 - (t - all[i][0]) / all[i][1];
        return 0;
      }
      function hash(n) { var h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); }

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, u = Math.min(st.width, st.height) / 1080;
        var x = num(opts.x, st.cx), y = num(opts.y, st.cy);
        var size = num(opts.size, 150) * u;
        var local = t - at;
        var outP = out === Infinity ? 0 : clamp01((t - out) / 0.5);
        if (outP >= 1) return;
        // decode: chars resolve left to right
        var shown = '';
        var frame = Math.floor(t * 24);
        for (var i = 0; i < text.length; i++) {
          var ch = text[i];
          var resolveAt = 0.15 + i * 0.045;
          if (ch === ' ' || local > resolveAt + 0.25) shown += ch;
          else if (local < resolveAt - 0.2) shown += ' ';
          else shown += GLYPHS[Math.floor(hash(frame + i * 13) * GLYPHS.length)];
        }
        if (outP > 0) {
          var keep = '';
          for (var j = 0; j < shown.length; j++) keep += hash(frame + j) < outP ? ' ' : shown[j];
          shown = keep;
        }
        var b = Math.max(burstAt(t), outP, local < 0.6 ? 1 - local / 0.6 : 0) * (0.4 + intensity);
        var style = { font: font, size: size, weight: 400, align: 'center', baseline: 'middle', letterSpacing: size * 0.04, uppercase: true };
        var off = (6 + 26 * b) * u;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        style.color = split[0]; style.alpha = 0.85;
        CV.draw.text(shown, x - off, y, style);
        style.color = split[1];
        CV.draw.text(shown, x + off, y + off * 0.25, style);
        ctx.restore();
        style.color = color; style.alpha = 1;
        if (b < 0.05) {
          CV.draw.text(shown, x, y, style);
        } else {
          var slices = 7;
          var bandH = size * 1.4 / slices;
          for (var s = 0; s < slices; s++) {
            var sy = y - size * 0.7 + s * bandH;
            var dx = (hash(frame * 3 + s) - 0.5) * 140 * u * b;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, sy, st.width, bandH + 1);
            ctx.clip();
            CV.draw.text(shown, x + dx, y, style);
            ctx.restore();
          }
          for (var k = 0; k < 3; k++) {
            if (hash(frame + k * 7) > b) continue;
            var ry = y + (hash(frame * 5 + k) - 0.5) * size * 1.4;
            CV.draw.rect(x - size * 4, ry, size * 8, 3 * u + hash(k + frame) * 10 * u, { fill: k % 2 ? split[0] : split[1], alpha: 0.5 * b, blend: 'lighter' });
          }
        }
        // faint scanlines over the text block
        for (var line = 0; line < size * 1.4; line += 6 * u) CV.draw.rect(x - size * 4, y - size * 0.7 + line, size * 8, 1.5 * u, { fill: '#000000', alpha: 0.18 });
      }
      var node = CV.node(draw, { layer: 'ui', z: 42 });
      return {
        node: node,
        burst: function (t) { manual.push([num(t, CV.clock.time), 0.25]); },
        destroy: function () { node.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#07060c' });
    CV.duration(6);
    CV.onDraw(function (ctx, t) {
      CV.draw.rect(0, 0, 1920, 1080, { fill: '#07060c' });
      for (var x = 0; x < 1920; x += 80) CV.draw.line(x, 0, x, 1080, { stroke: 'rgba(5,217,232,0.07)', lineWidth: 2 });
    }, -3000);
    var title = CV.lib.glitchTitle({ text: 'Access Granted', at: 0.3, intensity: 0.7 });
    title.burst(3.2);
  `,
};

const quoteCard: SeedShortcut = {
  seedVersion: 1,
  name: 'quoteCard',
  kind: 'code',
  title: 'Quote card (word-by-word reveal)',
  description: 'An elegant full-frame quote: oversized quotation mark, the quote revealed word by word with a soft rise, then the author line with an accent rule. Dark, light and warm themes; wraps for 16:9, 1:1 and 9:16.',
  whenToUse: 'Quotes, testimonials, key takeaways, lyrics, social posts and reels with a single strong sentence, chapter epigraphs.',
  tags: ['quote', 'typography', 'testimonial', 'social', 'text-reveal'],
  params: js`
    quote: string (default a sample line)
    author: string — attribution (default '')
    theme: 'dark' | 'light' | 'warm' (default 'dark')
    accent: color (default per theme)
    at: seconds — start (default 0.3); out: seconds — fade out (default: stays)
    wordsPerSecond: reveal speed (default 7)
    size: quote size in design units (default fitted)
    background: true — paint the themed backdrop (default true)
    returns { node, endTime, destroy() }
  `,
  content: js`
    function quoteCard(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var THEMES = {
        dark: { bg: ['#1d2230', '#0c0e14'], ink: '#f4f1ea', soft: 'rgba(244,241,234,0.6)', accent: '#ffb454' },
        light: { bg: ['#fbfaf7', '#eceae4'], ink: '#15161a', soft: 'rgba(21,22,26,0.55)', accent: '#e4572e' },
        warm: { bg: ['#f3dfc1', '#e2b989'], ink: '#3b2516', soft: 'rgba(59,37,22,0.6)', accent: '#a4462a' }
      };
      var T = THEMES[opts.theme] || THEMES.dark;
      var quote = String(opts.quote == null ? 'Simplicity is the ultimate sophistication.' : opts.quote);
      var author = opts.author ? String(opts.author) : '';
      var accent = opts.accent || T.accent;
      var at = num(opts.at, 0.3);
      var out = opts.out == null ? Infinity : num(opts.out, Infinity);
      var wps = Math.max(1, num(opts.wordsPerSecond, 7));
      var words = quote.split(/\s+/).filter(Boolean);
      var endTime = at + 0.5 + words.length / wps + 1.2;
      var serif = "'Playfair Display', 'DM Serif Display', Georgia, serif";
      var outCubic = CV.ease.get('outCubic'), inCubic = CV.ease.get('inCubic'), outExpo = CV.ease.get('outExpo');

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        if (opts.background !== false) {
          var g = CV.draw.linearGradient(0, 0, W * 0.3, H, T.bg);
          CV.draw.rect(0, 0, W, H, { fill: g });
        }
        if (t < at) return;
        var local = t - at;
        var e = out === Infinity ? 0 : inCubic(clamp01((t - out) / 0.6));
        if (e >= 1) return;
        var maxW = W * (W > H ? 0.68 : 0.82);
        var size = num(opts.size, Math.max(46 * u, Math.min(96 * u, (maxW * 1.9) / Math.sqrt(Math.max(12, quote.length) * 6.5))));
        var style = { font: serif, size: size, weight: 600, color: T.ink, baseline: 'top', align: 'left' };
        var lineH = size * 1.28;
        var space = CV.text.measure(' ', style).width || size * 0.28;
        var lines = [[]], lineW = [0];
        for (var i = 0; i < words.length; i++) {
          var w = CV.text.measure(words[i], style).width;
          var cur = lines.length - 1;
          var add = (lines[cur].length ? space : 0) + w;
          if (lines[cur].length && lineW[cur] + add > maxW) { lines.push([]); lineW.push(0); cur++; add = w; }
          lines[cur].push({ word: words[i], w: w, index: i });
          lineW[cur] += add;
        }
        var blockH = lines.length * lineH;
        var top = H / 2 - blockH / 2 - (author ? 30 * u : 0) + size * 0.45;
        ctx.save();
        ctx.globalAlpha *= 1 - e;
        var qp = outExpo(clamp01(local / 0.8));
        CV.draw.text('\u201C', W / 2, top - size * 0.3 + (1 - qp) * 30 * u, { font: serif, size: size * 2.6, weight: 700, color: accent, alpha: 0.9 * qp, align: 'center', baseline: 'middle' });
        for (var l = 0; l < lines.length; l++) {
          var x = W / 2 - lineW[l] / 2;
          for (var k = 0; k < lines[l].length; k++) {
            var it = lines[l][k];
            var p = clamp01((local - 0.45 - it.index / wps) / 0.45);
            if (p > 0) {
              style.alpha = outCubic(p);
              CV.draw.text(it.word, x, top + l * lineH + (1 - outCubic(p)) * size * 0.35, style);
            }
            x += it.w + space;
          }
        }
        if (author) {
          var ap = outCubic(clamp01((local - 0.6 - words.length / wps) / 0.7));
          if (ap > 0) {
            var ay = top + blockH + 44 * u;
            var rule = 64 * u * ap;
            CV.draw.rect(W / 2 - rule / 2, ay, rule, 3 * u, { fill: accent });
            CV.draw.text(author, W / 2, ay + 28 * u + (1 - ap) * 10 * u, { font: "'Inter', system-ui, sans-serif", size: 34 * u, weight: 600, color: T.soft, align: 'center', baseline: 'top', letterSpacing: 4 * u, uppercase: true, alpha: ap });
          }
        }
        ctx.restore();
      }
      var node = CV.node(draw, { layer: 'background', z: 5 });
      return { node: node, endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '1:1' });
    CV.duration(7);
    CV.lib.quoteCard({ quote: 'The best way to predict the future is to invent it.', author: 'Alan Kay', theme: 'dark', at: 0.3 });
  `,
};

const creditsRoll: SeedShortcut = {
  seedVersion: 1,
  name: 'creditsRoll',
  kind: 'code',
  title: 'Credits roll (end credits scroll)',
  description: 'Classic end credits: an optional title, then role/name sections scrolling smoothly upward with soft fades at the edges. Timing is computed from the content, or fitted to a duration.',
  whenToUse: 'The end of short films, trailers, game endings, event recaps and "thanks for watching" moments.',
  tags: ['credits', 'ending', 'film', 'typography', 'scroll'],
  params: js`
    title: string — heading at the top (default 'Credits')
    sections: [{ role: 'Directed by', names: ['Ana Ruiz'] }, …] (default sample)
    at: seconds — start (default 0); duration: seconds for the full roll (default from speed)
    speed: design units per second when no duration (default 90)
    color: names color (default '#ffffff'); accent: roles color (default 'rgba(255,255,255,0.6)')
    align: 'center' | 'split' — split puts roles left and names right of center (default 'center')
    returns { node, endTime, destroy() }
  `,
  content: js`
    function creditsRoll(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function smooth(e0, e1, x) { var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }
      var sections = Array.isArray(opts.sections) && opts.sections.length ? opts.sections : [
        { role: 'Directed by', names: ['Ana Ruiz'] },
        { role: 'Written by', names: ['Sam Okoye', 'Lena Park'] },
        { role: 'Music', names: ['The Night Owls'] },
        { role: 'Made with', names: ['CodeVid Studio'] }
      ];
      var title = opts.title == null ? 'Credits' : String(opts.title);
      var at = num(opts.at, 0);
      var color = opts.color || '#ffffff';
      var accent = opts.accent || 'rgba(255,255,255,0.6)';
      var split = opts.align === 'split';
      var serif = "'Playfair Display', Georgia, serif", sans = "'Inter', system-ui, sans-serif";
      var items = [];
      var y = 0;
      if (title) { items.push({ kind: 'title', text: title, y: y }); y += 200; }
      for (var i = 0; i < sections.length; i++) {
        var s = sections[i] || {};
        var names = Array.isArray(s.names) ? s.names : [s.names || s.name || ''];
        if (split) {
          items.push({ kind: 'role', text: String(s.role || ''), y: y, split: true });
          for (var j = 0; j < names.length; j++) { items.push({ kind: 'name', text: String(names[j]), y: y + j * 58, split: true }); }
          y += Math.max(1, names.length) * 58 + 50;
        } else {
          items.push({ kind: 'role', text: String(s.role || ''), y: y });
          y += 52;
          for (var k = 0; k < names.length; k++) { items.push({ kind: 'name', text: String(names[k]), y: y }); y += 60; }
          y += 70;
        }
      }
      var contentH = y;
      var duration = opts.duration != null ? Math.max(1, num(opts.duration, 10)) : null;
      var endTime = at + (duration || 0);

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var speed = duration ? (H / u + contentH) / duration : num(opts.speed, 90);
        var scroll = (t - at) * speed;
        if (scroll > H / u + contentH + 40) return;
        for (var n = 0; n < items.length; n++) {
          var it = items[n];
          var yy = (H / u - scroll + it.y) * u;
          if (yy < -120 * u || yy > H + 120 * u) continue;
          var alpha = smooth(H * 0.02, H * 0.16, yy) * (1 - smooth(H * 0.84, H * 0.98, yy));
          if (alpha <= 0.01) continue;
          var style;
          if (it.kind === 'title') style = { font: serif, size: 92 * u, weight: 700, color: color, align: 'center', letterSpacing: 6 * u };
          else if (it.kind === 'role') style = { font: sans, size: 28 * u, weight: 600, color: accent, align: split ? 'right' : 'center', letterSpacing: 5 * u, uppercase: true };
          else style = { font: sans, size: 44 * u, weight: 500, color: color, align: split ? 'left' : 'center' };
          style.baseline = 'top';
          style.alpha = alpha;
          var x = W / 2;
          if (it.split) x = it.kind === 'role' ? W / 2 - 24 * u : W / 2 + 24 * u;
          if (it.split && it.kind === 'role') style.baseline = 'top';
          CV.draw.text(it.text, x, yy + (it.split && it.kind === 'role' ? 10 * u : 0), style);
        }
      }
      var node = CV.node(draw, { layer: 'ui', z: 30 });
      return { node: node, endTime: endTime || at + (1080 + contentH) / num(opts.speed, 90), destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#000000' });
    CV.duration(12);
    CV.lib.creditsRoll({
      title: 'The Last Lighthouse',
      duration: 12,
      sections: [
        { role: 'Directed by', names: ['Ana Ruiz'] },
        { role: 'Cast', names: ['Theo Grant', 'Mira Sol', 'June Hart'] },
        { role: 'Music', names: ['Northern Arc Ensemble'] },
        { role: 'Special thanks', names: ['Everyone who believed'] }
      ]
    });
  `,
};

export const TEXT_SEEDS: SeedShortcut[] = [lowerThird, titleCard, logoReveal, countdownTimer, neonSign, glitchTitle, quoteCard, creditsRoll];
