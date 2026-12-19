/**
 * Built-in code shortcuts for photo/video-style pieces: slideshows, split screens, social
 * captions and the cinematic finishing look. Drawing is a pure function of clock time.
 */
import { js, type SeedShortcut } from './types';

const kenBurnsSlideshow: SeedShortcut = {
  seedVersion: 1,
  name: 'kenBurnsSlideshow',
  kind: 'code',
  title: 'Ken Burns slideshow (images with slow zoom/pan + crossfades)',
  description: 'Turns image assets into a documentary-style slideshow: each image slowly zooms and pans (alternating in/out, seeded directions), crossfades into the next and can carry a caption. Without images it paints tasteful procedural landscapes so the piece still looks finished.',
  whenToUse: 'Photo montages, travel/memory videos, documentary b-roll, product galleries, recap reels, generated-image stories — any sequence of stills that should feel alive.',
  tags: ['slideshow', 'images', 'photo', 'ken-burns', 'documentary', 'crossfade', 'montage'],
  params: js`
    images: asset names (default: every image asset of the project, in order)
    captions: strings shown on each slide (optional)
    at: seconds — start (default 0); each: seconds per slide incl. fade (default 4)
    fade: crossfade seconds (default 1); fadeIn: first slide fade from black (default 0.6)
    zoom: extra scale over a slide (default 0.12); pan: drift as a fraction of the width (default 0.04)
    placeholders: number of procedural slides when there are no images (default 4)
    accent: caption bar color (default '#ffcf70'); font: caption font stack
    seed: string/number for the move directions
    returns { node, slides: [{ start, end }], endTime, destroy() }
  `,
  content: js`
    function kenBurnsSlideshow(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var images = Array.isArray(opts.images)
        ? opts.images.filter(function (n) { return typeof n === 'string' && CV.assets.has(n); })
        : CV.assets.list().filter(function (a) { return a.kind === 'image'; }).map(function (a) { return a.name; });
      var captions = Array.isArray(opts.captions) ? opts.captions : [];
      var count = images.length || Math.max(1, Math.min(12, Math.round(num(opts.placeholders, 4))));
      var at = num(opts.at, 0);
      var each = Math.max(1, num(opts.each, 4));
      var fade = Math.max(0, Math.min(each * 0.5, num(opts.fade, 1)));
      var fadeIn = Math.max(0, num(opts.fadeIn, 0.6));
      var zoom = Math.max(0, num(opts.zoom, 0.12));
      var pan = Math.max(0, num(opts.pan, 0.04));
      var accent = opts.accent || '#ffcf70';
      var font = opts.font || "'Inter', system-ui, sans-serif";
      var rng = CV.rng('kenBurns:' + (opts.seed == null ? 1 : opts.seed));
      var step = each - fade;
      var slides = [];
      for (var i = 0; i < count; i++) {
        var ang = rng.float(0, Math.PI * 2);
        slides.push({ start: at + i * step, end: at + i * step + each, zoomIn: i % 2 === 0, dx: Math.cos(ang), dy: Math.sin(ang) * 0.6, seed: rng.float(0, 100) });
      }
      var endTime = at + (count - 1) * step + each;
      var inOutSine = CV.ease.get('inOutSine'), outCubic = CV.ease.get('outCubic');
      if (images.length && CV.load && CV.load.all) { try { CV.load.all(images).catch(function () {}); } catch (err) { /* preload is best-effort */ } }

      var SCENES = [
        { sky: ['#6f5e9e', '#ff7e8b', '#ffb38a'], sun: '#fff1c9', hills: ['#b07a96', '#7a4c74', '#3a2446'] },
        { sky: ['#7cc4f2', '#bfe6fb', '#f2f6e6'], sun: '#ffffff', hills: ['#9cc49a', '#5d9567', '#2d5b40'] },
        { sky: ['#0d1b3d', '#27416e', '#6a86b8'], sun: '#eef2ff', hills: ['#3b4f7a', '#24345a', '#111a33'] },
        { sky: ['#f2784b', '#ffab5e', '#ffd98f'], sun: '#fff6d6', hills: ['#e0975a', '#a85a32', '#5c2e1b'] },
        { sky: ['#2a7f9a', '#5fb8c4', '#bfeee6'], sun: '#f4fffd', hills: ['#58a7a2', '#2a7a80', '#11414f'] }
      ];
      function placeholder(ctx, W, H, s) {
        var S = SCENES[Math.floor(s.seed) % SCENES.length];
        CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H * 0.75, S.sky) });
        var u = Math.min(W, H) / 1080, sx = W * (0.25 + (s.seed % 10) / 20), sy = H * 0.36;
        CV.draw.circle(sx, sy, 120 * u, { fill: CV.draw.radialGradient(sx, sy, 0, 120 * u, [CV.color.alpha(S.sun, 0.5), CV.color.alpha(S.sun, 0)]) });
        CV.draw.circle(sx, sy, 46 * u, { fill: S.sun, glow: { color: S.sun, blur: 40 * u } });
        for (var k = 0; k < 3; k++) {
          var base = H * (0.6 + k * 0.11), amp = H * (0.07 - k * 0.012), pts = [{ x: 0, y: H }];
          for (var x = 0; x <= W + 1; x += W / 48) {
            var f = x / W;
            pts.push({ x: x, y: base - amp * (0.6 * Math.sin(f * (5 + k * 2) + s.seed + k) + 0.4 * Math.sin(f * (11 + k * 3) + s.seed * 2.3)) });
          }
          pts.push({ x: W, y: H });
          // aerial perspective: each ridge fades toward the horizon color at its crest
          CV.draw.polygon(pts, { fill: CV.draw.linearGradient(0, base - amp * 1.6, 0, H, [CV.color.mix(S.hills[k], S.sky[2], 0.32 - k * 0.1), S.hills[k]]) });
        }
      }

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        for (var i = 0; i < slides.length; i++) {
          var s = slides[i];
          if (t < s.start) break;
          var next = slides[i + 1];
          if (next && t >= next.start + fade) continue;
          var p = clamp01((t - s.start) / each);
          var e = inOutSine(p);
          var a = i === 0 ? (fadeIn > 0 ? outCubic(clamp01((t - s.start) / fadeIn)) : 1) : clamp01((t - s.start) / Math.max(0.001, fade));
          var scale = 1 + zoom * (s.zoomIn ? e : 1 - e);
          var ox = s.dx * pan * W * (e - 0.5), oy = s.dy * pan * H * (e - 0.5);
          ctx.save();
          ctx.globalAlpha *= a;
          if (images.length) {
            CV.draw.image(images[i], W / 2 + ox, H / 2 + oy, W * scale, H * scale, { fit: 'cover', anchor: 'center' });
          } else {
            ctx.translate(W / 2 + ox, H / 2 + oy);
            ctx.scale(scale, scale);
            ctx.translate(-W / 2, -H / 2);
            placeholder(ctx, W, H, s);
          }
          ctx.restore();
          var cap = captions[i];
          if (cap) {
            var cin = outCubic(clamp01((t - s.start - 0.35) / 0.6));
            var cout = next ? clamp01((t - (next.start - 0.15)) / 0.4) : 0;
            var ca = cin * (1 - cout);
            if (ca > 0.01) {
              var cx = W * 0.07, cy = H * (W > H ? 0.86 : 0.8);
              ctx.save();
              ctx.globalAlpha *= ca;
              CV.draw.rect(cx, cy - 64 * u, 72 * u * cin, 6 * u, { fill: accent });
              CV.draw.text(String(cap), cx, cy + (1 - cin) * 16 * u, { font: font, size: 58 * u, weight: 700, color: '#ffffff', baseline: 'alphabetic', maxWidth: W * 0.8, shadow: { color: 'rgba(0,0,0,0.55)', blur: 18 * u, y: 3 * u } });
              ctx.restore();
            }
          }
        }
      }

      var node = CV.node(draw, { layer: 'background', z: 0 });
      return { node: node, slides: slides.map(function (s) { return { start: s.start, end: s.end }; }), endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#000000' });
    CV.duration(13);
    // Uses the project's image assets when present; otherwise paints procedural landscapes.
    var show = CV.lib.kenBurnsSlideshow({ each: 4, fade: 1.2, captions: ['Day one: the coast', 'Up into the hills', 'Night on the ridge', 'Home before sunset'] });
    CV.debug.log('slideshow ends at', show.endTime);
  `,
};

const splitScreen: SeedShortcut = {
  seedVersion: 1,
  name: 'splitScreen',
  kind: 'code',
  title: 'Split screen (columns, rows, grid, diagonal, before/after slider)',
  description: 'Divides the frame into 2–4 animated panels that slide in with staggered timing and labels. Panels show an image asset, a color, or your own draw function (clipped to the panel). Includes a "compare" mode with a moving before/after divider.',
  whenToUse: 'Before/after comparisons, A vs B, multi-angle shots, reaction layouts, product variants, "three tips" grids, interviews with two people, transformation reels.',
  tags: ['split-screen', 'comparison', 'before-after', 'layout', 'panels', 'transition'],
  params: js`
    panels: [{ image?: asset, color?: color, draw?: (ctx, t, rect) => void, label?: string }] (2–4; default before/after colors)
    layout: 'columns' | 'rows' | 'grid' | 'diagonal' | 'compare' (default columns on landscape, rows on portrait)
    at: seconds — reveal start (default 0.2); stagger: seconds between panels (default 0.15); duration: reveal seconds (default 0.9)
    gap: design units between panels (default 12); gapColor: color behind the gaps (default '#0b0b0f')
    labelColor: label pill color (default 'rgba(0,0,0,0.55)')
    position: compare-mode divider position 0–1 (default: animates)
    returns { node, rects(), destroy() }  — rects() gives the current panel rectangles
  `,
  content: js`
    function splitScreen(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var panels = Array.isArray(opts.panels) && opts.panels.length ? opts.panels.slice(0, 4) : [{ color: '#3d5a80', label: 'Before' }, { color: '#ee6c4d', label: 'After' }];
      var LAYOUTS = { columns: 1, rows: 1, grid: 1, diagonal: 1, compare: 1 };
      var at = num(opts.at, 0.2), stagger = num(opts.stagger, 0.15), dur = Math.max(0.05, num(opts.duration, 0.9));
      var gapColor = opts.gapColor || '#0b0b0f';
      var labelColor = opts.labelColor || 'rgba(0,0,0,0.55)';
      var outExpo = CV.ease.get('outExpo'), outCubic = CV.ease.get('outCubic'), inOutSine = CV.ease.get('inOutSine');
      var last = [];

      function layoutOf(W, H) {
        var l = LAYOUTS[opts.layout] ? opts.layout : (panels.length > 2 ? 'grid' : (W >= H ? 'columns' : 'rows'));
        if ((l === 'diagonal' || l === 'compare') && panels.length < 2) l = 'columns';
        return l;
      }
      function rectsFor(l, W, H, g) {
        var n = panels.length, r = [], i;
        if (l === 'rows') { var h = (H - g * (n - 1)) / n; for (i = 0; i < n; i++) r.push({ x: 0, y: i * (h + g), w: W, h: h }); }
        else if (l === 'grid' && n === 4) { var w2 = (W - g) / 2, h2 = (H - g) / 2; for (i = 0; i < 4; i++) r.push({ x: (i % 2) * (w2 + g), y: Math.floor(i / 2) * (h2 + g), w: w2, h: h2 }); }
        else if (l === 'grid' && n === 3) {
          if (W >= H) { var wl = (W - g) / 2, hr = (H - g) / 2; r.push({ x: 0, y: 0, w: wl, h: H }, { x: wl + g, y: 0, w: wl, h: hr }, { x: wl + g, y: hr + g, w: wl, h: hr }); }
          else { var ht = (H - g) / 2, wb = (W - g) / 2; r.push({ x: 0, y: 0, w: W, h: ht }, { x: 0, y: ht + g, w: wb, h: ht }, { x: wb + g, y: ht + g, w: wb, h: ht }); }
        }
        else if (l === 'diagonal' || l === 'compare') { for (i = 0; i < n; i++) r.push({ x: 0, y: 0, w: W, h: H }); }
        else { var w = (W - g * (n - 1)) / n; for (i = 0; i < n; i++) r.push({ x: i * (w + g), y: 0, w: w, h: H }); }
        return r;
      }
      function paint(ctx, panel, rect, t) {
        if (typeof panel.draw === 'function') {
          ctx.save();
          try { panel.draw(ctx, t, rect); } finally { ctx.restore(); }
        } else if (panel.image && CV.assets.has(panel.image)) {
          CV.draw.image(panel.image, rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w, rect.h, { fit: 'cover', anchor: 'center' });
        } else {
          var c = panel.color || '#444a55';
          CV.draw.rect(rect.x, rect.y, rect.w, rect.h, { fill: CV.draw.linearGradient(rect.x, rect.y, rect.x + rect.w * 0.4, rect.y + rect.h, [CV.color.lighten(c, 0.08), CV.color.darken(c, 0.12)]) });
        }
      }
      function label(text, x, y, u, a) {
        if (!text || a <= 0.01) return;
        var style = { font: "'Inter', system-ui, sans-serif", size: 30 * u, weight: 800, color: '#ffffff', baseline: 'middle', letterSpacing: 3 * u, uppercase: true, alpha: a };
        var w = CV.text.measure(String(text).toUpperCase(), style).width + 44 * u;
        CV.draw.roundRect(x, y - 30 * u, w, 60 * u, 30 * u, { fill: labelColor, alpha: a });
        CV.draw.text(String(text), x + 22 * u, y, style);
      }

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var g = Math.max(0, num(opts.gap, 12)) * u;
        var l = layoutOf(W, H);
        var rects = rectsFor(l, W, H, l === 'compare' ? 0 : g);
        last = rects;
        CV.draw.rect(0, 0, W, H, { fill: gapColor });
        if (l === 'compare') {
          var rp = outExpo(clamp01((t - at) / dur));
          var pos = opts.position != null ? clamp01(num(opts.position, 0.5)) : 0.5 + 0.32 * Math.sin(Math.max(0, t - at - dur) * 0.9) * clamp01((t - at - dur) / 0.8);
          var dx = W * (1 - (1 - pos) * rp);
          ctx.save(); ctx.globalAlpha *= rp; paint(ctx, panels[0], rects[0], t); ctx.restore();
          ctx.save(); ctx.beginPath(); ctx.rect(dx, 0, W - dx, H); ctx.clip(); paint(ctx, panels[1], rects[1], t); ctx.restore();
          CV.draw.rect(dx - 3 * u, 0, 6 * u, H, { fill: '#ffffff', shadow: { color: 'rgba(0,0,0,0.4)', blur: 16 * u } });
          CV.draw.circle(dx, H / 2, 38 * u, { fill: '#ffffff', shadow: { color: 'rgba(0,0,0,0.35)', blur: 20 * u } });
          CV.draw.path('M ' + (dx - 8 * u) + ' ' + (H / 2 - 12 * u) + ' L ' + (dx - 20 * u) + ' ' + (H / 2) + ' L ' + (dx - 8 * u) + ' ' + (H / 2 + 12 * u) + ' M ' + (dx + 8 * u) + ' ' + (H / 2 - 12 * u) + ' L ' + (dx + 20 * u) + ' ' + (H / 2) + ' L ' + (dx + 8 * u) + ' ' + (H / 2 + 12 * u), { stroke: '#1b1b1f', lineWidth: 5 * u, lineCap: 'round', lineJoin: 'round' });
          var la = outCubic(clamp01((t - at - dur * 0.6) / 0.5));
          label(panels[0].label, 40 * u, H - 70 * u, u, la * clamp01((dx - 300 * u) / (200 * u)));
          if (panels[1].label) {
            var lw = CV.text.measure(String(panels[1].label).toUpperCase(), { font: "'Inter', system-ui, sans-serif", size: 30 * u, weight: 800, letterSpacing: 3 * u }).width + 44 * u;
            label(panels[1].label, W - 40 * u - lw, H - 70 * u, u, la * clamp01((W - dx - lw - 80 * u) / (200 * u)));
          }
          return;
        }
        for (var i = 0; i < panels.length; i++) {
          var r = rects[i];
          var p = outExpo(clamp01((t - at - i * stagger) / dur));
          if (p <= 0) continue;
          ctx.save();
          ctx.beginPath();
          if (l === 'diagonal' && i < 2) {
            var s = W * 0.08, mx = W / 2, half = g / 2;
            if (i === 0) { ctx.moveTo(0, 0); ctx.lineTo(mx + s - half, 0); ctx.lineTo(mx - s - half, H); ctx.lineTo(0, H); }
            else { ctx.moveTo(mx + s + half, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(mx - s + half, H); }
            ctx.closePath();
            ctx.clip();
            ctx.translate((1 - p) * (i === 0 ? -W * 0.6 : W * 0.6), 0);
          } else {
            ctx.rect(r.x, r.y, r.w, r.h);
            ctx.clip();
            var vertical = l === 'columns' || (l === 'grid' && r.h > r.w);
            if (vertical) ctx.translate(0, (1 - p) * r.h * (i % 2 ? 1 : -1));
            else ctx.translate((1 - p) * r.w * (i % 2 ? 1 : -1), 0);
          }
          ctx.globalAlpha *= 0.4 + 0.6 * p;
          paint(ctx, panels[i], r, t);
          ctx.restore();
          var lp = outCubic(clamp01((t - at - i * stagger - dur * 0.55) / 0.5));
          var lx = l === 'diagonal' ? (i === 0 ? 40 * u : W * 0.62) : r.x + 32 * u;
          label(panels[i].label, lx + (1 - lp) * -20 * u, r.y + r.h - 64 * u, u, lp);
        }
      }

      var node = CV.node(draw, { layer: 'background', z: 0 });
      return { node: node, rects: function () { return last.slice(); }, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(6);
    function room(dark) {
      return function (ctx, t, r) {
        CV.draw.rect(r.x, r.y, r.w, r.h, { fill: CV.draw.linearGradient(r.x, r.y, r.x, r.y + r.h, dark ? ['#2b2f3a', '#15171d'] : ['#fdf3e1', '#f1d9b5']) });
        var cx = r.x + r.w / 2, cy = r.y + r.h * 0.55;
        CV.draw.roundRect(cx - 260, cy, 520, 150, 30, { fill: dark ? '#4a4f5c' : '#e07a5f' });
        CV.draw.circle(cx + 200, r.y + r.h * 0.22, 60, { fill: dark ? '#6b7080' : '#ffd166', glow: dark ? undefined : { color: '#ffd166', blur: 60 } });
        CV.draw.rect(cx - 330, cy - 220, 160, 220, { fill: dark ? '#3a3e48' : '#81b29a' });
      };
    }
    CV.lib.splitScreen({ layout: 'compare', panels: [{ draw: room(true), label: 'Before' }, { draw: room(false), label: 'After' }] });
  `,
};

const socialReelCaptions: SeedShortcut = {
  seedVersion: 1,
  name: 'socialReelCaptions',
  kind: 'code',
  title: 'Social reel captions (bold word-by-word, 9:16)',
  description: 'TikTok/Reels-style captions: 1–3 huge words at a time, the spoken word pops and highlights, thick outlines for legibility on any footage. Timed from plain text (words per second) or from voice lines/segments with start and end times.',
  whenToUse: 'Vertical social videos, talking-head reels, voice-over explainers, hooks and punchlines, lyric videos — whenever words must be readable on a phone with the sound off.',
  tags: ['captions', 'subtitles', 'social', 'reels', 'tiktok', 'vertical', '9:16', 'typography', 'voice'],
  params: js`
    text: string — auto-timed from \`at\` at \`wordsPerSecond\` (default 2.6)
    lines: [{ text, start, end }] or [{ text, start, duration }] — e.g. from CV.voice.script(...) (overrides text)
    style: 'bold' | 'box' | 'karaoke' | 'minimal' (default 'bold')
    maxWords: words per page (default 3); y: vertical position 0–1 of the stage height (default 0.66)
    size: font size in design units (default 104 on 9:16)
    color, highlight: word colors (style defaults); font: CSS font stack
    returns { node, words: [{ word, start, end }], endTime, destroy() }
  `,
  content: js`
    function socialReelCaptions(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var STYLES = {
        bold: { weight: 900, color: '#ffffff', hi: '#ffe14d', stroke: '#000000', upper: true },
        box: { weight: 800, color: '#ffffff', hi: '#ffffff', box: '#ff2d6f', stroke: '#000000', upper: true },
        karaoke: { weight: 900, color: 'rgba(255,255,255,0.45)', hi: '#6cf0ff', stroke: '#000000', upper: true, fill: true },
        minimal: { weight: 700, color: '#ffffff', hi: '#ffffff', stroke: null, upper: false, dim: true }
      };
      var S = STYLES[opts.style] || STYLES.bold;
      var color = opts.color || S.color, hi = opts.highlight || S.hi;
      var font = opts.font || "'Montserrat', 'Inter', system-ui, sans-serif";
      var maxWords = Math.max(1, Math.round(num(opts.maxWords, 3)));
      var words = [];
      function addWords(text, start, end) {
        var list = String(text || '').split(/\s+/).filter(Boolean);
        if (!list.length) return;
        var weights = list.map(function (w) { return 1 + w.length * 0.35; });
        var total = weights.reduce(function (a, b) { return a + b; }, 0);
        var tt = start;
        for (var i = 0; i < list.length; i++) {
          var d = (end - start) * weights[i] / total;
          words.push({ word: S.upper ? list[i].toUpperCase() : list[i], start: tt, end: tt + d });
          tt += d;
        }
      }
      if (Array.isArray(opts.lines) && opts.lines.length) {
        opts.lines.forEach(function (l) {
          if (!l) return;
          var start = num(l.start, 0);
          var end = l.end != null ? num(l.end, start + 2) : start + num(l.duration, 2);
          addWords(l.text, start, Math.max(start + 0.2, end));
        });
      } else {
        var text = String(opts.text == null ? 'Stop scrolling. This changes everything you know about captions.' : opts.text);
        var wps = Math.max(0.5, num(opts.wordsPerSecond, 2.6));
        var count = text.split(/\s+/).filter(Boolean).length;
        var at0 = num(opts.at, 0.3);
        addWords(text, at0, at0 + count / wps);
      }
      words.sort(function (a, b) { return a.start - b.start; });
      var pages = [], cur = [];
      for (var i = 0; i < words.length; i++) {
        var w = words[i], prev = cur[cur.length - 1];
        if (cur.length && (cur.length >= maxWords || /[.!?,;:]$/.test(prev.word) || w.start - prev.end > 0.6)) { pages.push(cur); cur = []; }
        cur.push(w);
      }
      if (cur.length) pages.push(cur);
      pages.forEach(function (p, k) {
        p.start = p[0].start;
        p.end = k + 1 < pages.length ? Math.min(pages[k + 1][0].start, p[p.length - 1].end + 0.6) : p[p.length - 1].end + 0.6;
      });
      var endTime = pages.length ? pages[pages.length - 1].end : 0;
      var outBack = CV.ease.get('outBack'), outCubic = CV.ease.get('outCubic');

      function draw(ctx, t) {
        var page = null;
        for (var k = pages.length - 1; k >= 0; k--) { if (t >= pages[k].start - 0.02 && t < pages[k].end) { page = pages[k]; break; } }
        if (!page) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var size = num(opts.size, (W > H ? 84 : 104) * u);
        var base = { font: font, size: size, weight: S.weight, baseline: 'middle', align: 'left' };
        var space = size * 0.28, maxW = W * 0.86, lineH = size * 1.12;
        var rows = [[]], rowW = [0];
        for (var i = 0; i < page.length; i++) {
          var ww = CV.text.measure(page[i].word, base).width;
          var r = rows.length - 1;
          if (rows[r].length && rowW[r] + space + ww > maxW) { rows.push([]); rowW.push(0); r++; }
          rowW[r] += (rows[r].length ? space : 0) + ww;
          rows[r].push({ w: page[i], width: ww });
        }
        var fit = Math.min(1, maxW / Math.max.apply(null, rowW));
        var y0 = H * clamp01(num(opts.y, W > H ? 0.8 : 0.66)) - (rows.length - 1) * lineH * fit / 2;
        var pageIn = outCubic(clamp01((t - page.start) / 0.12));
        for (var rr = 0; rr < rows.length; rr++) {
          var x = W / 2 - rowW[rr] * fit / 2, y = y0 + rr * lineH * fit;
          for (var j = 0; j < rows[rr].length; j++) {
            var it = rows[rr][j], wd = it.w, wW = it.width * fit;
            var spoken = t >= wd.start - 0.03, active = spoken && t < wd.end;
            if (!spoken && !S.dim && !S.fill) { x += wW + space * fit; continue; }
            var pop = spoken ? outBack(clamp01((t - wd.start) / 0.22)) : 1;
            var sc = spoken ? 0.72 + 0.28 * pop : 1;
            var style = { font: font, size: size * fit, weight: S.weight, baseline: 'middle', align: 'center', color: active ? hi : color, alpha: pageIn * (S.dim && !spoken ? 0.45 : 1) };
            if (S.stroke) style.stroke = { color: S.stroke, width: size * fit * 0.16 };
            style.shadow = { color: 'rgba(0,0,0,0.45)', blur: size * 0.18, y: size * 0.05 };
            ctx.save();
            ctx.translate(x + wW / 2, y);
            ctx.scale(sc, sc);
            if (S.box && active) CV.draw.roundRect(-wW / 2 - size * 0.16, -size * 0.62 * fit, wW + size * 0.32, size * 1.18 * fit, size * 0.18, { fill: S.box, shadow: { color: 'rgba(0,0,0,0.35)', blur: size * 0.2, y: size * 0.06 } });
            if (S.fill && spoken) {
              style.color = color;
              CV.draw.text(wd.word, 0, 0, style);
              var fp = clamp01((t - wd.start) / Math.max(0.05, wd.end - wd.start));
              ctx.beginPath();
              ctx.rect(-wW / 2 - size * 0.2, -size, (wW + size * 0.4) * fp, size * 2);
              ctx.clip();
              style.color = hi;
              style.stroke = undefined;
              style.shadow = undefined;
              CV.draw.text(wd.word, 0, 0, style);
            } else {
              CV.draw.text(wd.word, 0, 0, style);
            }
            ctx.restore();
            x += wW + space * fit;
          }
        }
      }

      var node = CV.node(draw, { layer: 'ui', z: 60 });
      return { node: node, words: words.map(function (w) { return { word: w.word, start: w.start, end: w.end }; }), endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '9:16' });
    CV.duration(7);
    CV.onDraw(function (ctx, t) {
      CV.draw.rect(0, 0, 1080, 1920, { fill: CV.draw.linearGradient(0, 0, 0, 1920, ['#3a1c71', '#d76d77', '#ffaf7b']) });
      CV.draw.circle(540 + Math.sin(t * 0.7) * 60, 700, 300, { fill: 'rgba(255,255,255,0.12)' });
    }, -3000);
    CV.lib.socialReelCaptions({
      style: 'bold',
      lines: [
        { text: 'Three habits that changed', start: 0.4, end: 2.2 },
        { text: 'how I work. Number one:', start: 2.4, end: 4.0 },
        { text: 'protect your mornings.', start: 4.2, end: 6.0 }
      ]
    });
  `,
};

const cinematicLook: SeedShortcut = {
  seedVersion: 1,
  name: 'cinematicLook',
  kind: 'code',
  title: 'Cinematic look (letterbox, grade, bloom, grain, vignette)',
  description: 'One call turns any piece into a film: 2.39:1 bars that can slide in, a color grade preset (teal-orange, warm, cold, noir, vintage, bleach bypass), soft bloom, film grain and vignette. Uses CV.fx when WebGL is available and degrades to the 2D-capable passes otherwise.',
  whenToUse: 'Trailers, short films, dramatic product shots, travel films, moody intros — any time the result should feel shot on a cinema camera. Apply once at the start; tweak with CV.fx.params afterwards.',
  tags: ['cinematic', 'color-grade', 'letterbox', 'film-grain', 'look', 'fx', 'post-processing'],
  params: js`
    preset: 'teal-orange' | 'warm' | 'cold' | 'noir' | 'vintage' | 'bleach' (default 'teal-orange')
    ratio: letterbox aspect (default 2.39; 0 = no bars)
    barsAt: seconds — slide the bars in starting here (default: bars present from the start)
    grain: 0–0.3 (default by preset); vignette: 0–1 (default 0.35); bloom: 0–2 (default by preset)
    intensity: 0–1 — blend of the grade (default 1)
    returns { passes, setRatio(r), destroy() }
  `,
  content: js`
    function cinematicLook(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var PRESETS = {
        'teal-orange': { grade: { contrast: 1.14, saturation: 0.95, temperature: 0.05, lift: 0.015, shadows: '#1d6f7a', highlights: '#ffb06b', toning: 0.65 }, bloom: 0.35, grain: 0.05 },
        warm: { grade: { exposure: 0.05, contrast: 1.06, saturation: 1.08, temperature: 0.28, tint: 0.03, shadows: '#5a3b2a', highlights: '#ffd08a', toning: 0.5 }, bloom: 0.5, grain: 0.045 },
        cold: { grade: { contrast: 1.16, saturation: 0.82, temperature: -0.3, lift: 0.01, shadows: '#16304f', highlights: '#d6ebff', toning: 0.55 }, bloom: 0.25, grain: 0.05 },
        noir: { noir: { contrast: 1.55, grain: 0.22 }, bloom: 0.25, grain: 0.06 },
        vintage: { grade: { contrast: 0.9, saturation: 0.75, temperature: 0.18, lift: 0.07, gamma: 1.05, shadows: '#3d2f4a', highlights: '#ffe2b0', toning: 0.55 }, bloom: 0.35, grain: 0.1 },
        bleach: { grade: { contrast: 1.32, saturation: 0.5, temperature: -0.04, gain: 1.05, shadows: '#2b2b2b', highlights: '#ebe6da', toning: 0.3 }, bloom: 0.2, grain: 0.06 }
      };
      var P = PRESETS[opts.preset] || PRESETS['teal-orange'];
      var ratio = opts.ratio == null ? 2.39 : Math.max(0, num(opts.ratio, 2.39));
      var grain = Math.max(0, Math.min(0.3, num(opts.grain, P.grain)));
      var vignette = Math.max(0, Math.min(1, num(opts.vignette, 0.35)));
      var bloom = Math.max(0, Math.min(2, num(opts.bloom, P.bloom)));
      var intensity = Math.max(0, Math.min(1, num(opts.intensity, 1)));
      var fx = CV.fx;
      var passes = [];
      if (!fx) return { passes: passes, setRatio: function () {}, destroy: function () {} };
      var gpu = fx.supported !== false;
      if (gpu && P.grade) passes.push(Object.assign({ name: 'grade', mix: intensity }, P.grade));
      if (P.noir) passes.push(Object.assign({ name: 'noir', mix: intensity }, P.noir));
      if (gpu && bloom > 0) passes.push({ name: 'bloom', strength: bloom, threshold: 0.75, radius: 1.1 });
      if (vignette > 0) passes.push({ name: 'vignette', amount: vignette, softness: 0.6 });
      if (grain > 0) passes.push({ name: 'grain', amount: grain, size: 1.6, fps: 24 });
      if (ratio > 0) passes.push({ name: 'letterbox', ratio: ratio, amount: opts.barsAt != null ? 0 : 1 });
      fx.use(passes);
      if (ratio > 0 && opts.barsAt != null) {
        try { CV.tween(fx.params('letterbox'), { amount: 1 }, { duration: 1.2, ease: 'inOutCubic', at: num(opts.barsAt, 0) }); } catch (err) { fx.params('letterbox').amount = 1; }
      }
      return {
        passes: passes,
        setRatio: function (r) { r = num(r, ratio); if (r > 0) { fx.add({ name: 'letterbox', ratio: r }); } else { fx.remove('letterbox'); } },
        destroy: function () { passes.forEach(function (p) { fx.remove(p.name); }); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#0a0d12' });
    CV.duration(6);
    CV.onDraw(function (ctx, t) {
      var W = 1920, H = 1080;
      CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, ['#0e2a3a', '#2c5364', '#f6a45b']) });
      CV.draw.circle(1300, 620, 90, { fill: '#ffd9a0', glow: { color: '#ffb35c', blur: 80 } });
      CV.draw.polygon([{ x: 0, y: 1080 }, { x: 0, y: 760 }, { x: 420, y: 640 }, { x: 900, y: 760 }, { x: 1400, y: 690 }, { x: 1920, y: 780 }, { x: 1920, y: 1080 }], { fill: '#0b1a24' });
      CV.draw.rect(860 + t * 12, 700, 26, 90, { fill: '#05090d' });
    }, -3000);
    CV.lib.cinematicLook({ preset: 'teal-orange', barsAt: 0.5 });
    CV.lib.titleCard({ text: 'Homecoming', preset: 'cinematic', at: 1.4 });
  `,
};

export const MEDIA_SEEDS: SeedShortcut[] = [kenBurnsSlideshow, splitScreen, socialReelCaptions, cinematicLook];
