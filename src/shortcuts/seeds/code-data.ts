/**
 * Built-in code shortcuts for data storytelling: bar charts, bar chart races and counters.
 * Values animate as pure functions of clock time; numbers format with separators.
 */
import { js, type SeedShortcut } from './types';

const animatedBarChart: SeedShortcut = {
  seedVersion: 1,
  name: 'animatedBarChart',
  kind: 'code',
  title: 'Animated bar chart (title, grid, counting labels)',
  description: 'A clean, presentation-grade bar chart: title and subtitle, nice-number gridlines, bars that grow in with a stagger, values that count up, category labels, optional highlight of one bar. Vertical or horizontal, dark or light theme.',
  whenToUse: 'Infographics, explainers, reports, social posts with numbers, comparisons of a few categories (2–12). For rankings that change over time use barChartRace.',
  tags: ['chart', 'data', 'infographic', 'bar-chart', 'statistics', 'explainer'],
  params: js`
    data: [{ label, value, color? }] (default sample data)
    title, subtitle: strings (optional)
    orientation: 'vertical' | 'horizontal' (default vertical; horizontal on 9:16)
    theme: 'dark' | 'light' (default 'dark'); colors: palette array; accent: highlight color
    highlight: index or label of a bar to emphasize after the bars land
    at: seconds (default 0.3); stagger: seconds between bars (default 0.12); duration: grow seconds (default 1.1)
    prefix, suffix: value text (e.g. '$', '%'); decimals (default 0); compact: true → 1.2K / 3.4M
    max: axis maximum (default: nice number above the largest value)
    box: { x, y, w, h } chart area in design units (default fills the frame with margins)
    returns { node, endTime, destroy() }
  `,
  content: js`
    function animatedBarChart(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var data = (Array.isArray(opts.data) && opts.data.length ? opts.data : [
        { label: 'Mon', value: 42 }, { label: 'Tue', value: 58 }, { label: 'Wed', value: 51 },
        { label: 'Thu', value: 77 }, { label: 'Fri', value: 93 }, { label: 'Sat', value: 66 }
      ]).slice(0, 24).map(function (d, i) { return { label: String(d && d.label != null ? d.label : i + 1), value: Math.max(0, num(d && d.value, 0)), color: d && d.color }; });
      var THEMES = {
        dark: { bg: ['#141824', '#0b0d14'], ink: '#f2f4f8', soft: 'rgba(242,244,248,0.55)', grid: 'rgba(255,255,255,0.09)', colors: ['#5b8cff', '#7c5cff', '#22c1c3', '#ff6b6b', '#ffb347', '#4ade80'] },
        light: { bg: ['#fbfbfd', '#eef0f5'], ink: '#14161c', soft: 'rgba(20,22,28,0.55)', grid: 'rgba(20,22,28,0.08)', colors: ['#2563eb', '#7c3aed', '#0d9488', '#e11d48', '#f59e0b', '#16a34a'] }
      };
      var T = THEMES[opts.theme] || THEMES.dark;
      var colors = Array.isArray(opts.colors) && opts.colors.length ? opts.colors : T.colors;
      var at = num(opts.at, 0.3), stagger = num(opts.stagger, 0.12), dur = Math.max(0.1, num(opts.duration, 1.1));
      var decimals = Math.max(0, Math.min(4, Math.round(num(opts.decimals, 0))));
      var prefix = opts.prefix || '', suffix = opts.suffix || '';
      var hiIndex = typeof opts.highlight === 'number' ? opts.highlight : data.findIndex(function (d) { return d.label === opts.highlight; });
      var font = "'Inter', system-ui, sans-serif";
      var maxVal = Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1]));
      function niceStep(max, count) { var raw = max / count, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag; }
      var stepV = niceStep(opts.max != null ? num(opts.max, maxVal) : maxVal, 4);
      var axisMax = opts.max != null ? num(opts.max, maxVal) : Math.ceil(maxVal / stepV) * stepV;
      function fmt(v) {
        var s;
        if (opts.compact) {
          var a = Math.abs(v), units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
          for (var i = 0; i < units.length; i++) if (a >= units[i][0]) { s = (v / units[i][0]).toFixed(a >= units[i][0] * 100 ? 0 : 1) + units[i][1]; break; }
          if (!s) s = v.toFixed(decimals);
        } else {
          s = v.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        }
        return prefix + s + suffix;
      }
      var outExpo = CV.ease.get('outExpo'), outCubic = CV.ease.get('outCubic'), outBack = CV.ease.get('outBack');
      var endTime = at + 0.4 + (data.length - 1) * stagger + dur;

      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var horizontal = opts.orientation ? opts.orientation === 'horizontal' : H > W;
        var local = t - at;
        if (opts.background !== false) CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, T.bg) });
        var hasTitle = !!opts.title;
        var mx = W * 0.08, top = H * (hasTitle ? (H > W ? 0.2 : 0.24) : 0.1);
        var box = opts.box || { x: mx + (horizontal ? W * 0.16 : 60 * u), y: top, w: W - mx * 2 - (horizontal ? W * 0.16 : 60 * u), h: H * (H > W ? 0.68 : 0.62) - (hasTitle ? 0 : -H * 0.1) };
        var ta = outCubic(clamp01(local / 0.6));
        if (hasTitle) {
          CV.draw.text(String(opts.title), mx, top - (opts.subtitle ? 120 : 80) * u + (1 - ta) * 20 * u, { font: font, size: 64 * u, weight: 800, color: T.ink, baseline: 'alphabetic', alpha: ta, maxWidth: W - mx * 2 });
          if (opts.subtitle) CV.draw.text(String(opts.subtitle), mx, top - 64 * u, { font: font, size: 32 * u, weight: 500, color: T.soft, baseline: 'alphabetic', alpha: ta, maxWidth: W - mx * 2 });
        }
        // grid + ticks
        var ga = outCubic(clamp01((local - 0.15) / 0.6));
        for (var v = 0; v <= axisMax + 1e-9; v += stepV) {
          var f = v / axisMax;
          if (horizontal) {
            var gx = box.x + box.w * f;
            CV.draw.line(gx, box.y, gx, box.y + box.h, { stroke: T.grid, lineWidth: 2 * u, alpha: ga });
            CV.draw.text(fmt(v), gx, box.y + box.h + 34 * u, { font: font, size: 26 * u, weight: 500, color: T.soft, align: 'center', baseline: 'middle', alpha: ga });
          } else {
            var gy = box.y + box.h * (1 - f);
            CV.draw.line(box.x, gy, box.x + box.w, gy, { stroke: T.grid, lineWidth: 2 * u, alpha: ga });
            CV.draw.text(fmt(v), box.x - 16 * u, gy, { font: font, size: 26 * u, weight: 500, color: T.soft, align: 'right', baseline: 'middle', alpha: ga });
          }
        }
        var n = data.length, slot = (horizontal ? box.h : box.w) / n, thick = slot * 0.62;
        var settled = clamp01((local - (0.4 + (n - 1) * stagger + dur)) / 0.5);
        for (var i = 0; i < n; i++) {
          var d = data[i];
          var p = clamp01((local - 0.4 - i * stagger) / dur);
          var g = outExpo(p);
          var len = (d.value / axisMax) * (horizontal ? box.w : box.h) * g;
          var col = d.color || colors[i % colors.length];
          var dim = hiIndex >= 0 && i !== hiIndex ? 1 - 0.55 * settled : 1;
          if (hiIndex >= 0 && i === hiIndex && opts.accent) col = opts.accent;
          var la = outCubic(clamp01((local - 0.3 - i * stagger) / 0.5));
          var valueText = fmt(d.value * g);
          if (horizontal) {
            var by = box.y + slot * i + (slot - thick) / 2;
            CV.draw.roundRect(box.x, by, Math.max(0, len), thick, Math.min(thick / 2, 10 * u), { fill: col, alpha: dim });
            CV.draw.text(d.label, box.x - 18 * u, by + thick / 2, { font: font, size: Math.min(34 * u, thick * 0.6), weight: 600, color: T.ink, align: 'right', baseline: 'middle', alpha: la * (0.55 + 0.45 * dim), maxWidth: W * 0.15 });
            if (p > 0) CV.draw.text(valueText, box.x + len + 14 * u, by + thick / 2, { font: font, size: Math.min(34 * u, thick * 0.6), weight: 800, color: T.ink, baseline: 'middle', alpha: outCubic(clamp01(p * 3)) * (0.55 + 0.45 * dim) });
          } else {
            var bx = box.x + slot * i + (slot - thick) / 2;
            var r = Math.min(thick / 2, 12 * u);
            if (len > 0.5) CV.draw.roundRect(bx, box.y + box.h - len, thick, len, Math.min(r, len / 2), { fill: CV.draw.linearGradient(0, box.y + box.h - len, 0, box.y + box.h, [CV.color.lighten(col, 0.08), col]), alpha: dim });
            CV.draw.text(d.label, bx + thick / 2, box.y + box.h + 38 * u, { font: font, size: Math.min(30 * u, slot * 0.28), weight: 600, color: T.ink, align: 'center', baseline: 'middle', alpha: la * (0.55 + 0.45 * dim), maxWidth: slot * 0.95 });
            if (p > 0) {
              var pop = hiIndex === i ? 1 + 0.15 * outBack(settled) : 1;
              CV.draw.text(valueText, bx + thick / 2, box.y + box.h - len - 26 * u, { font: font, size: Math.min(36 * u, slot * 0.3) * pop, weight: 800, color: T.ink, align: 'center', baseline: 'middle', alpha: outCubic(clamp01(p * 3)) * (0.55 + 0.45 * dim) });
            }
          }
        }
        CV.draw.line(box.x, box.y + box.h, box.x + (horizontal ? 0 : box.w), box.y + (horizontal ? 0 : box.h), { stroke: T.soft, lineWidth: 3 * u, alpha: ga });
      }

      var node = CV.node(draw, { layer: 'world', z: 0 });
      return { node: node, endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(6);
    CV.lib.animatedBarChart({
      title: 'Weekly active players',
      subtitle: 'Thousands, sample data',
      data: [
        { label: 'Mon', value: 42.5 }, { label: 'Tue', value: 58.1 }, { label: 'Wed', value: 51.9 },
        { label: 'Thu', value: 77.3 }, { label: 'Fri', value: 93.4 }, { label: 'Sat', value: 120.2 }, { label: 'Sun', value: 88 }
      ],
      suffix: 'K',
      decimals: 1,
      highlight: 'Sat',
      accent: '#ffb347'
    });
  `,
};

const barChartRace: SeedShortcut = {
  seedVersion: 1,
  name: 'barChartRace',
  kind: 'code',
  title: 'Bar chart race (animated ranking over time)',
  description: 'The classic ranking race: horizontal bars sorted by value, smoothly overtaking each other as the data moves through periods, values counting continuously, a big period label (e.g. the year) ticking in the corner.',
  whenToUse: 'Rankings that change over time: popularity, sales, followers, population, scores by year/month/round. Great as a 15–60 s social or explainer piece.',
  tags: ['chart', 'data', 'ranking', 'bar-chart-race', 'timeline', 'infographic'],
  params: js`
    periods: ['2019', '2020', …] — one label per keyframe
    series: { 'Name': [v0, v1, …], … } — one value per period
    top: bars shown (default 8); at: start seconds (default 0.5); step: seconds per period (default 1.4)
    title: string; colors: { Name: color } or palette array; prefix, suffix, decimals, compact (as animatedBarChart)
    returns { node, endTime, destroy() }
  `,
  content: js`
    function barChartRace(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var periods = Array.isArray(opts.periods) && opts.periods.length ? opts.periods.map(String) : ['2019', '2020', '2021', '2022', '2023', '2024'];
      var series = opts.series && typeof opts.series === 'object' ? opts.series : {
        Alpha: [12, 18, 25, 31, 36, 40], Bravo: [20, 22, 24, 27, 33, 45], Charlie: [8, 15, 27, 36, 41, 43],
        Delta: [25, 26, 26, 28, 29, 30], Echo: [5, 9, 16, 24, 38, 52], Foxtrot: [15, 17, 20, 21, 22, 24],
        Golf: [10, 12, 13, 19, 26, 35], Hotel: [18, 19, 21, 22, 24, 25], India: [3, 6, 11, 17, 20, 28]
      };
      var names = Object.keys(series);
      var K = periods.length;
      var top = Math.max(1, Math.min(20, Math.round(num(opts.top, 8))));
      var at = num(opts.at, 0.5), step = Math.max(0.2, num(opts.step, 1.4));
      var decimals = Math.max(0, Math.min(3, Math.round(num(opts.decimals, 0))));
      var prefix = opts.prefix || '', suffix = opts.suffix || '';
      var PALETTE = Array.isArray(opts.colors) ? opts.colors : ['#ff6b6b', '#ffb347', '#ffd93d', '#6bcb77', '#4d96ff', '#9b5de5', '#f15bb5', '#00bbf9', '#00f5d4', '#fee440', '#ef476f', '#06d6a0'];
      var colorOf = {};
      names.forEach(function (n, i) { colorOf[n] = (opts.colors && !Array.isArray(opts.colors) && opts.colors[n]) || PALETTE[i % PALETTE.length]; });
      function val(n, k) { var a = series[n]; return Math.max(0, num(a && a[Math.max(0, Math.min(k, a.length - 1))], 0)); }
      function valAt(n, f) { var k0 = Math.floor(f), k1 = Math.min(K - 1, k0 + 1); return val(n, k0) + (val(n, k1) - val(n, k0)) * (f - k0); }
      // Ranks are sampled RES times per period from interpolated values (cached), so a swap
      // happens where two values cross and takes 1/RES of a period — stateless and seek-safe.
      var RES = 4, rankCache = {};
      function ranksAt(i) {
        if (rankCache[i]) return rankCache[i];
        var f = Math.max(0, Math.min(K - 1, i / RES));
        var sorted = names.slice().sort(function (a, b) { return valAt(b, f) - valAt(a, f) || (a < b ? -1 : 1); });
        var r = {};
        sorted.forEach(function (n, j) { r[n] = j; });
        rankCache[i] = r;
        return r;
      }
      var numeric = periods.every(function (p) { return /^-?\d+(\.\d+)?$/.test(p); });
      var font = "'Inter', system-ui, sans-serif";
      var inOutCubic = CV.ease.get('inOutCubic'), outCubic = CV.ease.get('outCubic');
      var endTime = at + (K - 1) * step + 1;
      function fmt(v) {
        if (opts.compact) {
          var a = Math.abs(v);
          if (a >= 1e9) return prefix + (v / 1e9).toFixed(1) + 'B' + suffix;
          if (a >= 1e6) return prefix + (v / 1e6).toFixed(1) + 'M' + suffix;
          if (a >= 1e3) return prefix + (v / 1e3).toFixed(1) + 'K' + suffix;
        }
        return prefix + v.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + suffix;
      }

      function draw(ctx, t) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        if (opts.background !== false) CV.draw.rect(0, 0, W, H, { fill: CV.draw.linearGradient(0, 0, 0, H, ['#151a28', '#0a0c13']) });
        var f = Math.max(0, Math.min(K - 1, (t - at) / step));
        var k0 = Math.floor(f), k1 = Math.min(K - 1, k0 + 1), frac = f - k0;
        var qi = Math.floor(f * RES), e = inOutCubic(f * RES - qi), rA = ranksAt(qi), rB = ranksAt(qi + 1);
        var intro = outCubic(clamp01((t - at + 0.5) / 0.8));
        var mx = W * 0.06, left = mx + W * 0.16, right = W - mx - W * 0.1;
        var y0 = H * (H > W ? 0.2 : 0.18), areaH = H * (H > W ? 0.62 : 0.7);
        var slot = areaH / top, thick = slot * 0.78;
        if (opts.title) CV.draw.text(String(opts.title), mx, y0 - 50 * u, { font: font, size: 56 * u, weight: 800, color: '#f2f4f8', baseline: 'alphabetic', alpha: intro, maxWidth: W - mx * 2 });
        var vals = {}, maxV = 1e-9;
        names.forEach(function (n) { vals[n] = val(n, k0) + (val(n, k1) - val(n, k0)) * frac; if (vals[n] > maxV) maxV = vals[n]; });
        for (var i = 0; i < names.length; i++) {
          var n = names[i];
          var pos = rA[n] + (rB[n] - rA[n]) * e;
          if (pos > top) continue;
          var a = intro * clamp01(top - pos);
          var y = y0 + pos * slot + (slot - thick) / 2;
          var w = (right - left) * (vals[n] / maxV);
          var col = colorOf[n];
          CV.draw.roundRect(left, y, Math.max(2 * u, w), thick, Math.min(10 * u, thick / 2), { fill: CV.draw.linearGradient(left, 0, left + Math.max(1, w), 0, [CV.color.darken(col, 0.08), col]), alpha: a });
          var ls = { font: font, size: Math.min(32 * u, thick * 0.55), weight: 700, color: '#f2f4f8', align: 'right', baseline: 'middle', alpha: a, maxWidth: W * 0.15 };
          CV.draw.text(n, left - 14 * u, y + thick / 2, ls);
          CV.draw.text(fmt(vals[n]), left + w + 12 * u, y + thick / 2, { font: font, size: Math.min(30 * u, thick * 0.5), weight: 600, color: 'rgba(242,244,248,0.85)', baseline: 'middle', alpha: a });
        }
        var label = numeric ? String(Math.round(Number(periods[k0]) + (Number(periods[k1]) - Number(periods[k0])) * frac)) : periods[frac < 0.5 ? k0 : k1];
        CV.draw.text(label, W - mx, y0 + areaH, { font: font, size: 150 * u, weight: 900, color: 'rgba(242,244,248,0.22)', align: 'right', baseline: 'bottom', alpha: intro });
        var prog = (t - at) / ((K - 1) * step);
        CV.draw.rect(mx, y0 + areaH + 30 * u, (W - mx * 2) * clamp01(prog), 4 * u, { fill: 'rgba(242,244,248,0.35)', alpha: intro });
      }
      var node = CV.node(draw, { layer: 'world', z: 0 });
      return { node: node, endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(9);
    CV.lib.barChartRace({ title: 'Team points by season (sample data)', step: 1.4, top: 7 });
  `,
};

const statCounter: SeedShortcut = {
  seedVersion: 1,
  name: 'statCounter',
  kind: 'code',
  title: 'Stat counters (big numbers counting up)',
  description: 'One to four headline numbers that count up with an eased finish, each with a label, an accent ring or underline and a landing pop (+ soft click sound). Lays out in a row on landscape and a column on portrait.',
  whenToUse: 'Key metrics, milestones, "by the numbers" slides, fundraising/impact videos, app store stats, year-in-review reels.',
  tags: ['numbers', 'counter', 'stats', 'kpi', 'infographic', 'data'],
  params: js`
    items: [{ value, label, prefix?, suffix?, decimals? }] (1–4; default sample)
    at: seconds (default 0.3); stagger: seconds (default 0.25); duration: count seconds (default 1.8)
    accent: color (default '#4ade80'); color: number color (default '#ffffff'); decor: 'ring' | 'underline' | 'none' (default 'ring')
    sound: true — a pop when each number lands (default true)
    returns { node, endTime, destroy() }
  `,
  content: js`
    function statCounter(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var items = (Array.isArray(opts.items) && opts.items.length ? opts.items : [
        { value: 12500, label: 'Trees planted', suffix: '+' }, { value: 98.6, label: 'Survival rate', suffix: '%', decimals: 1 }, { value: 42, label: 'Countries' }
      ]).slice(0, 4);
      var at = num(opts.at, 0.3), stagger = num(opts.stagger, 0.25), dur = Math.max(0.2, num(opts.duration, 1.8));
      var accent = opts.accent || '#4ade80', color = opts.color || '#ffffff';
      var decor = opts.decor === 'underline' || opts.decor === 'none' ? opts.decor : 'ring';
      var font = "'Inter', system-ui, sans-serif";
      var outExpo = CV.ease.get('outExpo'), outCubic = CV.ease.get('outCubic'), outBack = CV.ease.get('outBack');
      var endTime = at + (items.length - 1) * stagger + dur + 0.5;
      if (opts.sound !== false && CV.audio) {
        try { items.forEach(function (it, i) { CV.audio.sfx('pop', { at: at + i * stagger + dur, volume: 0.35, pitch: 1 + i * 0.08 }); }); } catch (err) { /* audio optional */ }
      }
      function fmt(it, v) {
        var d = Math.max(0, Math.min(3, Math.round(num(it.decimals, 0))));
        var compact = it.compact != null ? !!it.compact : opts.compact != null ? !!opts.compact : Math.abs(num(it.value, 0)) >= 100000;
        var s;
        if (compact && Math.abs(v) >= 1000) {
          var a = Math.abs(v), unit = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
          var x = v / unit[0];
          s = x.toFixed(x >= 100 ? 0 : 1).replace(/\.0$/, '') + unit[1];
        } else {
          s = v.toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        }
        return (it.prefix || '') + s + (it.suffix || '');
      }
      function draw(ctx, t) {
        if (t < at) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var n = items.length, portrait = H > W;
        for (var i = 0; i < n; i++) {
          var it = items[i];
          var local = t - at - i * stagger;
          if (local < 0) continue;
          var p = clamp01(local / dur);
          var cx = portrait ? W / 2 : W * (i + 0.5) / n;
          var cy = portrait ? H * (i + 0.5) / n : H / 2;
          var cell = portrait ? Math.min(W, H / n) : Math.min(W / n, H);
          var R = Math.min(cell * 0.36, 230 * u);
          var appear = outCubic(clamp01(local / 0.4));
          var land = clamp01((local - dur) / 0.35);
          var pop = 1 + 0.08 * Math.sin(land * Math.PI);
          var value = num(it.value, 0) * outExpo(p);
          var text = fmt(it, value);
          var size = Math.min(R * 0.62, (R * 1.7) / Math.max(3, fmt(it, num(it.value, 0)).length * 0.62));
          ctx.save();
          ctx.globalAlpha *= appear;
          if (decor === 'ring') {
            CV.draw.circle(cx, cy, R, { stroke: CV.color.alpha(accent, 0.16), lineWidth: 14 * u });
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(-Math.PI / 2);
            CV.draw.arc(0, 0, R, 0, Math.PI * 2 * outExpo(p), { stroke: accent, lineWidth: 14 * u, lineCap: 'round', glow: { color: accent, blur: 18 * u } });
            ctx.restore();
          } else if (decor === 'underline') {
            var uw = R * 1.3 * outExpo(p);
            CV.draw.rect(cx - uw / 2, cy + size * 0.62, uw, 8 * u, { fill: accent });
          }
          ctx.translate(cx, cy);
          ctx.scale(pop, pop);
          CV.draw.text(text, 0, decor === 'ring' ? -size * 0.12 : 0, { font: font, size: size, weight: 800, color: color, align: 'center', baseline: 'middle', letterSpacing: -size * 0.02 });
          CV.draw.text(String(it.label || ''), 0, decor === 'ring' ? Math.max(size * 0.55, R * 0.32) : size * 1.05, { font: font, size: Math.min(R * 0.15, 30 * u), weight: 600, color: CV.color.alpha(color, 0.7), align: 'center', baseline: 'middle', letterSpacing: 2 * u, uppercase: true, maxWidth: R * 1.6 });
          ctx.restore();
        }
      }
      var node = CV.node(draw, { layer: 'ui', z: 20 });
      return { node: node, endTime: endTime, destroy: function () { node.destroy(); } };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#0f1720' });
    CV.duration(5);
    CV.onDraw(function () {
      CV.draw.rect(0, 0, 1920, 1080, { fill: CV.draw.radialGradient(960, 540, 0, 1100, ['#16323a', '#0b1116']) });
    }, -3000);
    CV.lib.statCounter({
      items: [
        { value: 2400000, label: 'Downloads', suffix: '+' },
        { value: 4.9, label: 'App rating', decimals: 1 },
        { value: 120, label: 'Countries' }
      ],
      accent: '#38bdf8'
    });
  `,
};

export const DATA_SEEDS: SeedShortcut[] = [animatedBarChart, barChartRace, statCounter];
