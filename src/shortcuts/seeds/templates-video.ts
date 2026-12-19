/**
 * Built-in starter projects for timed pieces (kind 'template'): trailer, vertical reel,
 * narrated explainer, infographic and a two-character short. Each is a complete project in the
 * generated-project format (index.html + classic scripts sharing `window.App`), with the parts
 * people change as named constants at the top, and leans on the built-in code shortcuts.
 */
import { js, md, type SeedShortcut } from './types';

const INDEX = (title: string, scripts: string[]) =>
  `<!doctype html>\n<html>\n  <head>\n    <title>${title}</title>\n  </head>\n  <body>\n${scripts.map((s) => `    <script src="${s}"></script>`).join('\n')}\n  </body>\n</html>\n`;

/** Shared by the 2D templates: show a set of nodes only inside a time window (pure function of t). */
const SHOT_JS = js`
  // shot.js — App.shot(start, end, parts, { fadeIn, fadeOut }) shows the given nodes (or shortcut
  // results with a .node) only between start and end, with optional fades. Visibility is a pure
  // function of the clock, so pausing, seeking, looping and export stay frame-exact.
  (() => {
    const App = (window.App ??= {});
    App.shot = (start, end, parts, opts) => {
      const o = opts || {};
      const fin = o.fadeIn || 0, fout = o.fadeOut || 0;
      const nodes = parts.map((p) => (p && p.node) || p).filter((n) => n && typeof n === 'object' && 'visible' in n);
      const level = (t) => {
        if (t < start || t >= end) return 0;
        const a = fin > 0 ? Math.min(1, (t - start) / fin) : 1;
        const b = fout > 0 ? Math.min(1, (end - t) / fout) : 1;
        return Math.min(a, b);
      };
      const apply = (t) => {
        const a = level(t);
        for (const n of nodes) { n.visible = a > 0; n.alpha = a; }
      };
      apply(CV.clock.time);
      CV.onUpdate((dt, t) => apply(t));
      return nodes;
    };
  })();
`;

// ───────────────────────────── cinematic trailer ─────────────────────────────

const cinematicTrailer: SeedShortcut = {
  seedVersion: 1,
  name: 'cinematicTrailer',
  kind: 'template',
  title: 'Cinematic trailer (16:9, 20 s)',
  description: 'A complete movie-trailer starter: four story beats cut on the bars of a trailer score (misty dawn, lightning storm, hyperspace jump, held title card), a teal-orange grade with letterbox bars, flashes and impacts on every cut, thunder, a riser into the title.',
  whenToUse: 'Movie or game trailers, teasers, dramatic announcements, "coming soon" pieces, epic intros — any widescreen piece that should feel like a film trailer.',
  tags: ['trailer', 'cinematic', 'teaser', '16:9', 'epic', 'movie', 'starter'],
  content: md`
    # Cinematic trailer

    Four beats on a bar grid (BPM in main.js): **dawn → storm → warp → title**. Every cut lands on a
    bar with a white flash and an impact; the title holds until the end.

    - **main.js** — the words (TITLE, TAGLINE, LINES), the look (LOOK, a cinematicLook preset), the
      tempo (BPM) and the cut points (CUTS, in bars).
    - **shots.js** — the shot list. Each shot is a list of built-in shortcuts (parallaxLandscape,
      rainAndLightning, starfieldWarp, titleCard, glitchTitle) shown only inside its window by
      App.shot. Swap a shot's scenery for generated images (kenBurnsSlideshow) or video assets.
    - **sound.js** — score hits, thunder, risers and ambience beds, all scheduled on the cut times.
    - **shot.js** — the App.shot helper (pure function of time: seek/export-safe).

    Adapt: change the lines and title first; keep 3–6 words per line. Add a beat by adding a cut
    and a shot. For a photoreal trailer, generate 3–4 stills or clips and use them as the shot
    backgrounds; keep the grade, flashes and sound as they are.
  `,
  files: {
    'index.html': INDEX('Trailer', ['shot.js', 'shots.js', 'sound.js', 'main.js']),
    'shot.js': SHOT_JS,
    'shots.js': js`
      // shots.js — the shot list: what is on screen between each pair of cuts.
      (() => {
        const App = (window.App ??= {});

        App.buildShots = () => {
          const [c0, c1, c2, c3, end] = App.CUTS;
          const L = App.LINES;
          // 1 · Dawn: misty ridges drift past while the first line fades up.
          App.shot(c0, c1, [
            CV.lib.parallaxLandscape({ preset: 'misty', speed: 40, fog: 0.75, seed: 4 }),
            CV.lib.titleCard({ text: L[0], preset: 'elegant', at: c0 + 1, out: c1 - 0.9, size: 72 }),
          ], { fadeIn: 1.2 });
          // 2 · Storm: rain, two lightning strikes, the second line slams in.
          App.shot(c1, c2, [
            CV.lib.rainAndLightning({ intensity: 0.85, strikes: [c1 + 0.35, c1 + 3.1], sound: false, seed: 3 }),
            CV.lib.titleCard({ text: L[1], preset: 'bold', at: c1 + 0.9, out: c2 - 0.5, size: 110 }),
          ]);
          // 3 · Warp: the jump to hyperspace — the turn of the story.
          App.shot(c2, c3, [
            CV.lib.starfieldWarp({ at: c2, warpAt: c2 + 0.4, ramp: 1, sound: false, flash: false }),
            CV.lib.glitchTitle({ text: L[2], at: c2 + 0.35, size: 130, intensity: 0.35 }),
          ]);
          // 4 · Title: holds to the end.
          App.shot(c3, end + 1, [
            CV.lib.titleCard({ text: App.TITLE, subtitle: App.TAGLINE, preset: 'cinematic', at: c3 + 0.5, background: true }),
          ]);
        };
      })();
    `,
    'sound.js': js`
      // sound.js — the score is procedural; hits, thunder and beds are scheduled on the cuts.
      (() => {
        const App = (window.App ??= {});

        App.buildSound = () => {
          const [c0, c1, c2, c3, end] = App.CUTS;
          CV.audio.music({ mood: App.MOOD, genre: 'trailer', bpm: App.BPM, duration: end, volume: 0.8 });
          for (const c of [c1, c2, c3]) {
            CV.audio.sfx('impact', { at: c, volume: 0.9 });
            CV.after(c, () => CV.fx.flash('#ffffff', 0.18));
          }
          CV.audio.sfx('whoosh', { at: c0 + 0.9, volume: 0.45 });
          CV.audio.sfx('thunder', { at: c1 + 0.6 });
          CV.audio.sfx('thunder', { at: c1 + 3.4, volume: 0.8 });
          CV.audio.sfx('riser', { at: c3 - 2.2, volume: 0.7 });
          CV.audio.sfx('boom', { at: c3 + 0.5 });
          const wind = CV.audio.ambience('wind', { at: c0, fadeIn: 1.5, volume: 0.35 });
          const storm = CV.audio.ambience('storm', { at: c1, fadeIn: 0.2, volume: 0.7 });
          CV.after(c1, () => wind.stop(0.3));
          CV.after(c2, () => storm.stop(0.3));
        };
      })();
    `,
    'main.js': js`
      // Cinematic trailer (16:9) — edit the words, the look and the tempo here.
      (() => {
        const App = (window.App ??= {});

        // ── Story ───────────────────────────────────────────────────────────
        App.TITLE = 'ECLIPSE';
        App.TAGLINE = 'COMING SOON';
        App.LINES = ['THEY SAID THE SKY WOULD FALL', 'NO ONE LISTENED', 'UNTIL NOW'];
        // ── Look & sound ────────────────────────────────────────────────────
        const LOOK = 'teal-orange'; // cinematicLook: teal-orange | warm | cold | noir | vintage | bleach
        App.BPM = 96;               // cuts land on the bars of the score
        App.MOOD = 'epic';
        // Cut points in bars: dawn | storm | warp | title | end
        const CUT_BARS = [0, 2, 4, 5, 8];

        const BAR = 240 / App.BPM;
        App.CUTS = CUT_BARS.map((b) => b * BAR);

        CV.stage({ aspect: '16:9', background: '#000000' });
        CV.duration(App.CUTS[App.CUTS.length - 1]);

        CV.start(() => {
          CV.lib.cinematicLook({ preset: LOOK, barsAt: 0.1 });
          App.buildShots();
          App.buildSound();
        });
      })();
    `,
  },
};

// ───────────────────────────── vertical social reel ─────────────────────────────

const socialReel: SeedShortcut = {
  seedVersion: 1,
  name: 'socialReel',
  kind: 'template',
  title: 'Social reel 9:16 with voice-over and word captions',
  description: 'A vertical reel starter: hook title in the first second, full-bleed Ken Burns visuals (your images, or drawn placeholders), story-style progress segments, a voice-over script with word-by-word pop captions timed to the voice, an upbeat music bed that ducks under the voice, swooshes on slide changes and a call-to-action end card.',
  whenToUse: 'TikTok, Reels and Shorts: tips and listicles, product or travel reels, quick explainers, anything 9:16 with a voice-over and captions.',
  tags: ['reel', 'tiktok', 'shorts', '9:16', 'vertical', 'captions', 'voiceover', 'social', 'starter'],
  content: md`
    # Social reel (9:16)

    - **main.js** — HOOK, SCRIPT (one voice line per beat), IMAGES (asset names; empty = all image
      assets, or drawn placeholders), CTA, ACCENT, CAPTION_STYLE ('bold' | 'box' | 'karaoke' |
      'minimal'), music mood/genre.
    - **visuals.js** — Ken Burns slides (one per script line), scrims, progress segments, hook and CTA.
    - The captions are built from the voice lines' real timing (socialReelCaptions), so they stay
      in sync when you swap device speech for generated speech assets: add \`asset\` per line in
      SCRIPT_ASSETS.

    Keep the hook under 5 words and on screen in the first second. Keep essential content out of
    the bottom 18% (app UI). One idea per line; 6–10 words per line reads well.
  `,
  files: {
    'index.html': INDEX('Reel', ['visuals.js', 'main.js']),
    'visuals.js': js`
      // visuals.js — everything on screen except the captions.
      (() => {
        const App = (window.App ??= {});
        const outBack = CV.ease.get('outBack');

        // lines: the voice lines ({ start, duration }) that pace the slides and progress segments.
        App.buildVisuals = (lines, opts) => {
          const S = CV.current;
          const end = opts.end;
          const images = opts.images.length ? opts.images : CV.assets.list().filter((a) => a.kind === 'image').map((a) => a.name);
          // One slide per line (the first slide also covers the hook).
          const each = end / Math.max(1, lines.length);
          CV.lib.kenBurnsSlideshow({ images, each: each + 0.6, fade: 0.6, fadeIn: 0.2, zoom: 0.16, placeholders: lines.length, seed: 'reel' });
          for (let i = 1; i < lines.length; i++) CV.audio.sfx('swoosh', { at: i * each, volume: 0.35 });

          // Scrims keep the top bar and the captions readable on any image.
          CV.node(() => {
            CV.draw.rect(0, 0, S.width, S.height * 0.22, { fill: CV.draw.linearGradient(0, 0, 0, S.height * 0.22, ['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']) });
            CV.draw.rect(0, S.height * 0.45, S.width, S.height * 0.55, { fill: CV.draw.linearGradient(0, S.height * 0.45, 0, S.height, ['rgba(0,0,0,0)', 'rgba(0,0,0,0.6)']) });
          }, { layer: 'fx', z: 0 });

          // Story-style progress segments, one per line.
          CV.node((ctx, t) => {
            const m = 48, gap = 10, w = (S.width - m * 2 - gap * (lines.length - 1)) / lines.length;
            lines.forEach((l, i) => {
              const x = m + i * (w + gap);
              const p = Math.max(0, Math.min(1, (t - l.start) / Math.max(0.1, l.duration)));
              CV.draw.roundRect(x, 56, w, 8, 4, { fill: 'rgba(255,255,255,0.3)' });
              if (p > 0) CV.draw.roundRect(x, 56, w * p, 8, 4, { fill: '#ffffff' });
            });
          }, { layer: 'ui', z: 10 });

          // Hook: big and early.
          CV.lib.titleCard({ text: opts.hook, preset: 'pop', at: 0.1, out: Math.max(1.6, lines[0].start + lines[0].duration - 0.2), y: S.height * 0.24, size: 120 });
          CV.audio.sfx('pop', { at: 0.15, volume: 0.6 });

          // Call to action on the last line.
          const last = lines[lines.length - 1];
          CV.node((ctx, t) => {
            const k = (t - last.start) / 0.5;
            if (k <= 0) return;
            const s = outBack(Math.min(1, k));
            const cs = { size: 62, weight: 800, color: '#111111', align: 'center', baseline: 'middle' };
            const w = CV.text.measure(opts.cta, cs).width + 130;
            const y = S.height * 0.36 + Math.sin(t * 4) * 6;
            ctx.save();
            ctx.translate(S.width / 2, y);
            ctx.scale(s, s);
            CV.draw.roundRect(-w / 2, -66, w, 132, 66, { fill: opts.accent, shadow: { color: 'rgba(0,0,0,0.35)', blur: 30, y: 10 } });
            CV.draw.text(opts.cta, 0, 2, cs);
            ctx.restore();
          }, { layer: 'ui', z: 20 });
          CV.audio.sfx('success', { at: last.start + 0.1, volume: 0.5 });
        };
      })();
    `,
    'main.js': js`
      // Social reel (9:16) — edit the hook, the script and the look here.
      (() => {
        const App = (window.App ??= {});

        // ── Content ─────────────────────────────────────────────────────────
        const HOOK = '3 travel hacks';
        const SCRIPT = [
          'Three travel hacks I wish I knew sooner.',
          'One: roll your clothes, never fold them.',
          'Two: screenshot your boarding pass.',
          'Three: pack a power bank in your carry-on.',
          'Follow for more travel tips!',
        ];
        const SCRIPT_ASSETS = []; // generated speech asset per line (same order); empty = device voice
        const IMAGES = [];        // image asset names; empty = every image asset (or drawn placeholders)
        const CTA = 'Follow for more';
        // ── Look & sound ────────────────────────────────────────────────────
        const ACCENT = '#ffd23f';
        const CAPTION_STYLE = 'bold'; // bold | box | karaoke | minimal
        const MUSIC = { mood: 'uplifting', genre: 'house', bpm: 118, volume: 0.5 };

        CV.stage({ aspect: '9:16', background: '#000000' });
        CV.captions.enabled = false; // the reel draws its own word captions

        CV.start(() => {
          const lines = CV.voice.script(SCRIPT.map((text, i) => ({ text, asset: SCRIPT_ASSETS[i], at: i === 0 ? 0.5 : undefined, gap: 0.3 })));
          const last = lines[lines.length - 1];
          const end = last.start + last.duration + 1.4;
          CV.duration(end);
          CV.audio.music(Object.assign({ duration: end }, MUSIC));
          App.buildVisuals(lines, { hook: HOOK, images: IMAGES, cta: CTA, accent: ACCENT, end });
          // Build the captions on the first frame, when every line's real timing is known.
          let captions = null;
          CV.onUpdate(() => {
            if (captions) return;
            captions = CV.lib.socialReelCaptions({
              lines: lines.map((l) => ({ text: l.text, start: l.start, duration: l.duration })),
              style: CAPTION_STYLE, highlight: ACCENT, y: 0.62,
            });
          });
        });
      })();
    `,
  },
};

// ───────────────────────────── narrated explainer ─────────────────────────────

const narratedExplainer: SeedShortcut = {
  seedVersion: 1,
  name: 'narratedExplainer',
  kind: 'template',
  title: 'Narrated explainer (16:9) with chapters, icons and captions',
  description: 'An explainer starter driven by its voice-over: a title, then chapters whose headline, bullet points and animated icon appear exactly when the narration reaches them, a presenter lower third, chapter progress, burned-in captions, a calm music bed ducked under the voice and an outro card.',
  whenToUse: 'How-it-works videos, tutorials, lessons, product walkthroughs, science or history explainers, onboarding videos — anything narrated that teaches step by step.',
  tags: ['explainer', 'narration', 'voiceover', 'education', 'tutorial', 'captions', '16:9', 'starter'],
  content: md`
    # Narrated explainer

    The narration is the timeline: every visual reads its timing from the voice lines, so editing
    the script re-times the whole piece.

    - **script.js** — TOPIC, PRESENTER, CHAPTERS ({ title, icon, say: [lines], points: [bullets] },
      one bullet per line works best) and OUTRO.
    - **icons.js** — animated, drawn icons: sun, atom, bolt, bulb, globe, chart, leaf, shield.
    - **chapters.js** — layout and motion of the chapter slides, progress bar and outro.
    - **main.js** — style, voice, captions and music.

    For an exported video, generate speech for each line and put the asset names in the
    chapter's \`assets\` array (same order as \`say\`); device speech plays only in the preview.
  `,
  files: {
    'index.html': INDEX('Explainer', ['script.js', 'icons.js', 'chapters.js', 'main.js']),
    'script.js': js`
      // script.js — what the piece says. Each chapter: a title, an icon, voice lines, bullet points.
      (() => {
        const App = (window.App ??= {});
        App.TOPIC = 'How solar panels work';
        App.INTRO = 'Here is how a solar panel turns sunlight into electricity.';
        App.PRESENTER = { name: 'Dr. Maya Chen', role: 'Energy researcher' };
        App.CHAPTERS = [
          {
            title: 'Sunlight carries energy', icon: 'sun',
            say: ['Sunlight is a stream of tiny packets of energy called photons.', 'At noon, about a thousand watts land on every square metre.'],
            points: ['Light is made of photons', 'About 1,000 W per m² at noon'],
          },
          {
            title: 'Silicon frees electrons', icon: 'atom',
            say: ['When a photon hits a silicon cell, it knocks an electron loose.', 'The cell is built so those electrons can only flow one way.'],
            points: ['Photons knock electrons loose', 'A built-in field pushes them one way'],
          },
          {
            title: 'Current flows home', icon: 'bolt',
            say: ['That flow is an electric current.', 'An inverter turns it into the power your home uses.'],
            points: ['Moving electrons = current', 'The inverter makes it household power'],
          },
        ];
        App.OUTRO = 'Clean power, straight from the sun.';
      })();
    `,
    'icons.js': js`
      // icons.js — animated icons drawn with paths: App.icon(name, ctx, x, y, r, t, colors).
      (() => {
        const App = (window.App ??= {});
        const TAU = Math.PI * 2;

        const ICONS = {
          sun(ctx, r, t, c) {
            ctx.rotate(t * 0.3);
            for (let i = 0; i < 12; i++) {
              const a = (i / 12) * TAU, l = r * (0.78 + 0.08 * Math.sin(t * 3 + i));
              CV.draw.line(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, Math.cos(a) * l, Math.sin(a) * l, { stroke: c.accent, lineWidth: r * 0.07, lineCap: 'round' });
            }
            CV.draw.circle(0, 0, r * 0.42, { fill: c.accent });
          },
          atom(ctx, r, t, c) {
            for (let i = 0; i < 3; i++) {
              CV.draw.ellipse(0, 0, r * 0.85, r * 0.3, (i * TAU) / 3, { stroke: c.ink, lineWidth: r * 0.035 });
              const a = t * (1.6 + i * 0.3) + i * 2;
              const ex = Math.cos(a) * r * 0.85, ey = Math.sin(a) * r * 0.3, rot = (i * TAU) / 3;
              CV.draw.circle(ex * Math.cos(rot) - ey * Math.sin(rot), ex * Math.sin(rot) + ey * Math.cos(rot), r * 0.075, { fill: c.accent });
            }
            CV.draw.circle(0, 0, r * 0.16, { fill: c.accent });
          },
          bolt(ctx, r, t, c) {
            const p = 0.5 + 0.5 * Math.sin(t * 4);
            CV.draw.polygon([[0.12, -0.9], [-0.45, 0.12], [-0.02, 0.12], [-0.14, 0.9], [0.45, -0.18], [0.02, -0.18]].map((q) => ({ x: q[0] * r, y: q[1] * r })), { fill: c.accent, shadow: { color: c.accent, blur: r * (0.1 + 0.25 * p) } });
          },
          bulb(ctx, r, t, c) {
            CV.draw.circle(0, -r * 0.18, r * 0.5, { fill: c.accent, shadow: { color: c.accent, blur: r * (0.2 + 0.1 * Math.sin(t * 3)) } });
            CV.draw.roundRect(-r * 0.22, r * 0.3, r * 0.44, r * 0.34, r * 0.06, { fill: c.ink });
          },
          globe(ctx, r, t, c) {
            CV.draw.circle(0, 0, r * 0.75, { stroke: c.ink, lineWidth: r * 0.05 });
            for (let i = 0; i < 3; i++) {
              const k = Math.cos(t * 0.8 + (i * Math.PI) / 3);
              CV.draw.ellipse(0, 0, Math.abs(k) * r * 0.75, r * 0.75, 0, { stroke: c.accent, lineWidth: r * 0.035 });
            }
            CV.draw.line(-r * 0.75, 0, r * 0.75, 0, { stroke: c.ink, lineWidth: r * 0.035 });
          },
          chart(ctx, r, t, c) {
            [0.45, 0.7, 0.55, 0.95].forEach((h, i) => {
              const hh = h * r * 1.2 * (0.85 + 0.15 * Math.sin(t * 2 + i));
              CV.draw.roundRect(-r * 0.7 + i * r * 0.38, r * 0.6 - hh, r * 0.26, hh, r * 0.05, { fill: i === 3 ? c.accent : c.ink });
            });
          },
          leaf(ctx, r, t, c) {
            ctx.rotate(Math.sin(t * 1.2) * 0.12);
            ctx.save(); ctx.scale(r, r);
            CV.draw.path('M 0 -0.85 C 0.75 -0.45 0.7 0.45 0 0.85 C -0.7 0.45 -0.75 -0.45 0 -0.85 Z', { fill: c.accent });
            ctx.restore();
            CV.draw.line(0, -r * 0.6, 0, r * 0.95, { stroke: c.ink, lineWidth: r * 0.05, lineCap: 'round' });
          },
          shield(ctx, r, t, c) {
            ctx.save(); ctx.scale(r, r);
            CV.draw.path('M 0 -0.85 L 0.7 -0.55 C 0.7 0.2 0.4 0.65 0 0.9 C -0.4 0.65 -0.7 0.2 -0.7 -0.55 Z', { fill: c.accent });
            ctx.restore();
            CV.draw.polyline([{ x: -0.28 * r, y: 0 }, { x: -0.05 * r, y: 0.25 * r }, { x: 0.32 * r, y: -0.2 * r }], { stroke: c.bg, lineWidth: r * 0.09, lineCap: 'round', lineJoin: 'round' });
          },
        };

        App.icon = (name, ctx, x, y, r, t, colors) => {
          const draw = ICONS[name] || ICONS.bulb;
          ctx.save();
          ctx.translate(x, y);
          try { draw(ctx, r, t, colors); } finally { ctx.restore(); }
        };
        App.ICON_NAMES = Object.keys(ICONS);
      })();
    `,
    'chapters.js': js`
      // chapters.js — chapter slides driven by the voice lines' timing.
      (() => {
        const App = (window.App ??= {});
        const outCubic = CV.ease.get('outCubic'), outBack = CV.ease.get('outBack');
        const clamp01 = (v) => Math.max(0, Math.min(1, v));

        // chapters: [{ title, icon, points, lines: VoiceLine[] }], look: the applied style.
        App.buildChapters = (chapters, look, outro) => {
          const S = CV.current;
          const colors = { bg: look.background, ink: look.ink, accent: look.accent };
          const startOf = (ch) => ch.lines[0].start - 0.4;
          const endOf = (i) => (i + 1 < chapters.length ? startOf(chapters[i + 1]) : outro.start);

          CV.node((ctx, t) => {
            const i = chapters.findIndex((ch, k) => t >= startOf(ch) && t < endOf(k));
            if (i < 0) return;
            const ch = chapters[i], t0 = startOf(ch), fadeOut = clamp01((endOf(i) - t) / 0.35);
            ctx.save();
            ctx.globalAlpha *= fadeOut;
            const left = S.width * 0.08, top = S.height * 0.2;
            const e = outCubic(clamp01((t - t0) / 0.7));
            CV.draw.text(String(i + 1).padStart(2, '0') + '  /  ' + String(chapters.length).padStart(2, '0'), left, top, { size: 34, weight: 700, color: colors.accent, letterSpacing: 6, baseline: 'top', alpha: e });
            // The title may wrap: the bullets start below however many lines it takes.
            const titleStyle = { size: 96, weight: 800, font: look.fonts.display, color: colors.ink, baseline: 'top', lineHeight: 1.08, maxWidth: S.width * 0.52, alpha: e };
            CV.draw.text(ch.title, left - (1 - e) * 40, top + 64, titleStyle);
            const bulletsTop = top + 64 + CV.text.measure(ch.title, titleStyle).height + 80;
            ch.points.forEach((p, k) => {
              const line = ch.lines[Math.min(k, ch.lines.length - 1)];
              const q = outCubic(clamp01((t - line.start) / 0.5));
              if (q <= 0) return;
              const y = bulletsTop + k * 104;
              CV.draw.circle(left + 20, y + 4, 20 * outBack(q), { fill: colors.accent });
              CV.draw.polyline([{ x: left + 11, y: y + 4 }, { x: left + 18, y: y + 12 }, { x: left + 30, y: y - 4 }], { stroke: colors.bg, lineWidth: 5, lineCap: 'round', lineJoin: 'round', alpha: q });
              CV.draw.text(p, left + 64 + (1 - q) * 30, y + 4, { size: 50, weight: 500, font: look.fonts.body, color: colors.ink, baseline: 'middle', alpha: q });
            });
            // Icon disc on the right, popping in with the chapter.
            const s = outBack(clamp01((t - t0 - 0.15) / 0.7));
            const cx = S.width * 0.74, cy = S.height * 0.46, r = 230 * s;
            if (r > 1) {
              CV.draw.circle(cx, cy, r * 1.25, { fill: CV.color.alpha(colors.accent, 0.12) });
              CV.draw.circle(cx, cy, r, { fill: CV.color.mix(colors.bg, colors.ink, 0.06) });
              App.icon(ch.icon, ctx, cx, cy, r * 0.62, t, colors);
            }
            ctx.restore();
          }, { layer: 'world', z: 10 });

          // Chapter progress along the top.
          CV.node((ctx, t) => {
            const first = startOf(chapters[0]);
            if (t < first) return;
            const m = S.width * 0.08, w = S.width - m * 2, y = 70;
            CV.draw.rect(m, y, w, 4, { fill: CV.color.alpha(colors.ink, 0.12) });
            CV.draw.rect(m, y, w * clamp01((t - first) / Math.max(0.1, outro.start - first)), 4, { fill: colors.accent });
            chapters.forEach((ch, k) => {
              const x = m + w * clamp01((startOf(ch) - first) / Math.max(0.1, outro.start - first));
              CV.draw.circle(x, y + 2, 9, { fill: t >= startOf(ch) ? colors.accent : CV.color.mix(colors.bg, colors.ink, 0.25) });
            });
          }, { layer: 'ui', z: 5 });

          // Whoosh on each chapter.
          chapters.forEach((ch) => CV.audio.sfx('whoosh', { at: startOf(ch), volume: 0.3 }));
        };
      })();
    `,
    'main.js': js`
      // Narrated explainer (16:9) — the voice lines time everything. Content lives in script.js.
      (() => {
        const App = (window.App ??= {});
        const STYLE = 'minimal';                 // any CV.style id
        const GAP = 0.35;                        // seconds between lines inside a chapter
        const MUSIC = { mood: 'calm', genre: 'piano', bpm: 84, volume: 0.35 };

        CV.stage({ aspect: '16:9' });
        const look = CV.style.apply(STYLE);
        CV.captions.enabled = true;
        CV.captions.style({ position: 'bottom', box: true, size: 46, margin: 60 });

        CV.start(() => {
          // One script for the whole piece: intro, every chapter's lines, outro.
          const script = [{ text: App.INTRO, at: 1.6 }];
          App.CHAPTERS.forEach((ch) => ch.say.forEach((text, i) => script.push({ text, asset: ch.assets && ch.assets[i], gap: i === 0 ? 0.9 : GAP })));
          script.push({ text: App.OUTRO, gap: 0.9 });
          const lines = CV.voice.script(script);
          let k = 1;
          const chapters = App.CHAPTERS.map((ch) => Object.assign({}, ch, { lines: ch.say.map(() => lines[k++]) }));
          const outro = lines[lines.length - 1];
          const end = outro.start + outro.duration + 1.6;
          CV.duration(end);
          CV.audio.music(Object.assign({ duration: end }, MUSIC));

          const S = CV.current;
          CV.lib.titleCard({ text: App.TOPIC, preset: 'minimal', at: 0.2, out: lines[1].start - 0.9, y: S.height * 0.4, color: look.ink, accent: look.accent });
          App.buildChapters(chapters, look, outro);
          // Presenter name above the caption area.
          CV.lib.lowerThird({ name: App.PRESENTER.name, role: App.PRESENTER.role, at: 1.4, out: lines[1].start - 0.6, y: S.height * 0.6, accent: look.accent, style: 'minimal', color: look.ink });
          CV.lib.titleCard({ text: App.OUTRO, preset: 'minimal', at: outro.start, color: look.ink, accent: look.accent });
        });
      })();
    `,
  },
};

// ───────────────────────────── animated infographic ─────────────────────────────

const animatedInfographic: SeedShortcut = {
  seedVersion: 1,
  name: 'animatedInfographic',
  kind: 'template',
  title: 'Animated infographic (data story in three sections)',
  description: 'A data-story starter: a headline with three counting KPI stats, an animated bar chart with a highlighted bar, and a donut chart with legend and a takeaway line — crossfaded sections, a source footer, a light music bed and pops as numbers land. Works in 16:9, 1:1 and 9:16.',
  whenToUse: 'Reports, survey results, social data posts, company metrics, sports or finance stats, "by the numbers" videos.',
  tags: ['infographic', 'data', 'chart', 'stats', 'kpi', 'donut', 'bar-chart', 'starter'],
  content: md`
    # Animated infographic

    - **data.js** — TITLE, SOURCE, STATS (3 KPIs), BARS (+ which bar to highlight), SHARES (donut
      slices) and TAKEAWAY. Replace with real numbers; values can be any size (they compact to
      1.2K / 3.4M where useful).
    - **donut.js** — the donut chart (animated sweep, centre total, legend).
    - **main.js** — section timing (SECTIONS in seconds), theme colors and music.

    Each section is built from built-in shortcuts (statCounter, animatedBarChart) plus the donut,
    shown by App.shot with crossfades. Keep one message per section and say it in the heading.
  `,
  files: {
    'index.html': INDEX('Infographic', ['shot.js', 'data.js', 'donut.js', 'main.js']),
    'shot.js': SHOT_JS,
    'data.js': js`
      // data.js — the numbers and the words.
      (() => {
        const App = (window.App ??= {});
        App.DATA = {
          title: 'Remote work in 2025',
          source: 'Source: sample survey of 2,400 knowledge workers',
          stats: [
            { value: 58, suffix: '%', label: 'work remotely part-time' },
            { value: 3.2, decimals: 1, label: 'office days per week' },
            { value: 71, suffix: '%', label: 'would switch jobs for it' },
          ],
          barsTitle: 'Top reasons to stay remote',
          bars: [
            { label: 'No commute', value: 82 },
            { label: 'Focus time', value: 64 },
            { label: 'Flexible hours', value: 61 },
            { label: 'Family', value: 47 },
            { label: 'Savings', value: 39 },
          ],
          highlight: 'No commute',
          sharesTitle: 'Where people work best',
          shares: [
            { label: 'Home', value: 46 },
            { label: 'Office', value: 31 },
            { label: 'Cafe / co-working', value: 15 },
            { label: 'Anywhere else', value: 8 },
          ],
          takeaway: 'Flexibility is now the default, not a perk.',
        };
      })();
    `,
    'donut.js': js`
      // donut.js — App.donut({ data, at, colors, ink, title, takeaway }) → node.
      (() => {
        const App = (window.App ??= {});
        const outCubic = CV.ease.get('outCubic');
        const clamp01 = (v) => Math.max(0, Math.min(1, v));

        App.donut = (o) => CV.node((ctx, t) => {
          const S = CV.current, u = Math.min(S.width, S.height) / 1080, wide = S.width >= S.height;
          const total = o.data.reduce((s, d) => s + d.value, 0) || 1;
          const cx = wide ? S.width * 0.34 : S.width / 2, cy = wide ? S.height * 0.55 : S.height * 0.42;
          const R = (wide ? 300 : 330) * u, th = 92 * u;
          const k = outCubic(clamp01((t - o.at) / 1.6));
          CV.draw.text(o.title, wide ? S.width * 0.08 : S.width / 2, S.height * (wide ? 0.13 : 0.1), { size: 64 * u, weight: 800, color: o.ink, align: wide ? 'left' : 'center', alpha: clamp01((t - o.at + 0.4) / 0.5) });
          CV.draw.circle(cx, cy, R, { stroke: CV.color.alpha(o.ink, 0.08), lineWidth: th });
          let a0 = -Math.PI / 2;
          o.data.forEach((d, i) => {
            const sweep = (d.value / total) * Math.PI * 2 * k;
            if (sweep > 0.002) {
              ctx.beginPath();
              ctx.arc(cx, cy, R, a0 + 0.012, a0 + sweep - 0.012);
              ctx.strokeStyle = o.colors[i % o.colors.length]; ctx.lineWidth = th; ctx.lineCap = 'butt'; ctx.stroke();
            }
            a0 += sweep;
          });
          CV.draw.text(Math.round(o.data[0].value * k) + '%', cx, cy - 10 * u, { size: 110 * u, weight: 800, color: o.ink, align: 'center', baseline: 'middle' });
          CV.draw.text(o.data[0].label, cx, cy + 70 * u, { size: 34 * u, weight: 600, color: CV.color.alpha(o.ink, 0.7), align: 'center', baseline: 'middle' });
          // Legend
          const lx = wide ? S.width * 0.6 : S.width * 0.16, ly = wide ? S.height * 0.36 : S.height * 0.66;
          o.data.forEach((d, i) => {
            const q = outCubic(clamp01((t - o.at - 0.3 - i * 0.15) / 0.5));
            const y = ly + i * 84 * u;
            CV.draw.roundRect(lx, y - 18 * u, 36 * u, 36 * u, 9 * u, { fill: o.colors[i % o.colors.length], alpha: q });
            CV.draw.text(d.label, lx + 60 * u + (1 - q) * 20 * u, y, { size: 40 * u, weight: 500, color: o.ink, baseline: 'middle', alpha: q });
            CV.draw.text(d.value + '%', lx + (wide ? 640 : 760) * u, y, { size: 40 * u, weight: 800, color: o.ink, baseline: 'middle', align: 'right', alpha: q });
          });
          if (o.takeaway) {
            const q = outCubic(clamp01((t - o.at - 1.6) / 0.6));
            CV.draw.text(o.takeaway, wide ? S.width * 0.6 : S.width / 2, wide ? S.height * 0.78 : S.height * 0.88, { size: 44 * u, weight: 700, color: o.accent, align: wide ? 'left' : 'center', alpha: q, maxWidth: wide ? S.width * 0.34 : S.width * 0.86 });
          }
        }, { layer: 'world', z: 5 });
      })();
    `,
    'main.js': js`
      // Animated infographic — three sections: stats, bars, donut. Numbers live in data.js.
      (() => {
        const App = (window.App ??= {});
        // ── Timing (seconds) and look ───────────────────────────────────────
        const SECTIONS = [0, 6, 12.5, 19.5]; // stats | bars | donut | end
        const THEME = { bg: '#0f1222', ink: '#f4f6ff', accent: '#4ade80', palette: ['#4ade80', '#60a5fa', '#f472b6', '#facc15', '#a78bfa'] };
        const MUSIC = { mood: 'uplifting', genre: 'lofi', bpm: 88, volume: 0.45 };

        const S = CV.stage({ background: THEME.bg });
        const [s0, s1, s2, end] = SECTIONS;
        CV.duration(end);

        CV.start(() => {
          const D = App.DATA;
          CV.audio.music(Object.assign({ duration: end }, MUSIC));
          [s1, s2].forEach((s) => CV.audio.sfx('swoosh', { at: s - 0.1, volume: 0.35 }));

          // Soft backdrop glow that drifts behind every section.
          CV.node((ctx, t) => {
            const g = CV.draw.radialGradient(S.width * (0.3 + 0.1 * Math.sin(t * 0.3)), S.height * 0.3, 0, S.width * 0.7, [CV.color.alpha(THEME.accent, 0.12), CV.color.alpha(THEME.accent, 0)]);
            CV.draw.rect(0, 0, S.width, S.height, { fill: g });
          }, { layer: 'background', z: 0 });

          // 1 · Headline + KPIs
          App.shot(s0, s1, [
            CV.text.create(D.title, { x: S.width / 2, y: S.height * 0.2, size: 88, weight: 800, color: THEME.ink, align: 'center', effect: 'slideUp', by: 'word', at: 0.2 }),
            CV.lib.statCounter({ items: D.stats, at: 0.8, accent: THEME.accent, color: THEME.ink }),
          ], { fadeIn: 0.3, fadeOut: 0.4 });

          // 2 · Bars with a highlight
          App.shot(s1, s2, [
            CV.lib.animatedBarChart({ data: D.bars, title: D.barsTitle, at: s1 + 0.2, highlight: D.highlight, suffix: '%', colors: THEME.palette, accent: THEME.accent, theme: 'dark' }),
          ], { fadeIn: 0.4, fadeOut: 0.4 });

          // 3 · Donut + takeaway
          App.shot(s2, end + 1, [
            App.donut({ data: D.shares, at: s2 + 0.3, colors: THEME.palette, ink: THEME.ink, accent: THEME.accent, title: D.sharesTitle, takeaway: D.takeaway }),
          ], { fadeIn: 0.4 });

          // Source footer, always on.
          CV.node(() => {
            CV.draw.text(D.source, S.width * 0.04, S.height - 40, { size: 26, color: CV.color.alpha(THEME.ink, 0.5), baseline: 'bottom' });
          }, { layer: 'ui', z: 1 });
        });
      })();
    `,
  },
};

// ───────────────────────────── two-character short ─────────────────────────────

const twoCharacterShort: SeedShortcut = {
  seedVersion: 1,
  name: 'twoCharacterShort',
  kind: 'template',
  title: 'Short movie with two characters (CV.movie)',
  description: 'A cartoon short starter built on CV.movie: two characters with lip-synced, captioned dialogue, walk-ins, actions and expressions across three scenes (park at day, a lake at sunset, a starry night), drawn scenery, camera moves, transitions, ambience per scene, a music score and a title and end card.',
  whenToUse: 'Animated stories, sketches and skits, kids\' stories, dialogues, character-driven ads, explainers told by two characters.',
  tags: ['movie', 'story', 'characters', 'dialogue', 'cartoon', 'short-film', 'lip-sync', 'starter'],
  content: md`
    # Two-character short (CV.movie)

    - **cast.js** — the two characters (CharacterSpec: species, hair, outfit, colors) and their
      element ids (used as \`speaker\` for lip sync).
    - **scenery.js** — drawn set pieces: ground and hills, trees, a bench, a lake with reflections.
    - **main.js** — the movie: scenes with backgrounds, elements (characters, set pieces, titles),
      voice lines, sfx, ambience, camera moves and transitions. Scene length follows the dialogue.

    Tell the story in 3 scenes: setup, turn, payoff. Keep lines short (≤ 12 words) and give each
    line a reaction (action/expression on the listener). For an exported video, generate speech
    assets and set \`asset\` on each voice line; device speech plays only in the preview.
  `,
  files: {
    'index.html': INDEX('Short', ['cast.js', 'scenery.js', 'main.js']),
    'cast.js': js`
      // cast.js — who is in the film.
      (() => {
        const App = (window.App ??= {});
        App.CAST = {
          mia: { name: 'Mia', species: 'human', style: 'cartoon', hair: { style: 'ponytail', color: '#5a2d1a' }, outfit: { top: '#ff7a59', bottom: '#2f4a7a', shoes: '#ffffff' } },
          bolt: { name: 'Bolt', species: 'robot', style: 'cartoon', skin: '#9fb4c8', outfit: { accessory: 'headphones', top: '#4a90d9' } },
        };
      })();
    `,
    'scenery.js': js`
      // scenery.js — set pieces drawn in scene coordinates (1920 × 1080 design units).
      (() => {
        const App = (window.App ??= {});
        const W = 1920, H = 1080, GROUND = 860;

        App.ground = (colors) => (ctx, t) => {
          const [far, near, grass] = colors;
          ctx.fillStyle = far;
          ctx.beginPath(); ctx.moveTo(0, GROUND - 120);
          for (let x = 0; x <= W; x += 40) ctx.lineTo(x, GROUND - 140 + Math.sin(x * 0.004 + 1) * 50 + Math.sin(x * 0.011) * 18);
          ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
          ctx.fillStyle = near;
          ctx.beginPath(); ctx.moveTo(0, GROUND - 40);
          for (let x = 0; x <= W; x += 40) ctx.lineTo(x, GROUND - 50 + Math.sin(x * 0.006 + 3) * 26);
          ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
          CV.draw.rect(0, GROUND, W, H - GROUND, { fill: grass });
        };

        App.tree = (x, scale, colors) => (ctx, t) => {
          const s = scale || 1, sway = Math.sin(t * 0.9 + x) * 4 * s;
          CV.draw.roundRect(x - 18 * s, GROUND - 230 * s, 36 * s, 240 * s, 12 * s, { fill: '#6b4a32' });
          [[0, -300, 120], [-80, -240, 95], [80, -240, 100], [0, -200, 110]].forEach((b) => CV.draw.circle(x + b[0] * s + sway, GROUND + b[1] * s, b[2] * s, { fill: colors[0] }));
          CV.draw.circle(x - 30 * s + sway, GROUND - 330 * s, 50 * s, { fill: colors[1] });
        };

        App.bench = (x) => () => {
          CV.draw.rect(x - 170, GROUND - 120, 340, 22, { fill: '#8a5a3b' });
          CV.draw.rect(x - 170, GROUND - 82, 340, 26, { fill: '#9c6845' });
          [-150, 140].forEach((dx) => CV.draw.rect(x + dx, GROUND - 60, 14, 60, { fill: '#3d3d46' }));
        };

        App.lake = (colors) => (ctx, t) => {
          const y = GROUND + 40;
          CV.draw.ellipse(W * 0.62, y + 60, 620, 90, 0, { fill: colors[0] });
          for (let i = 0; i < 6; i++) {
            const w = 120 + 60 * Math.sin(t * 0.8 + i), yy = y + 20 + i * 18;
            CV.draw.line(W * 0.62 - w, yy, W * 0.62 + w, yy, { stroke: colors[1], lineWidth: 4, alpha: 0.5 - i * 0.06 });
          }
        };

        App.stars = (ctx, t) => {
          const rng = CV.rng('stars');
          for (let i = 0; i < 140; i++) {
            const x = rng.next() * W, y = rng.next() * 620, r = 1 + rng.next() * 2.2;
            CV.draw.circle(x, y, r, { fill: '#ffffff', alpha: 0.45 + 0.45 * Math.sin(t * (1 + rng.next() * 2) + i) });
          }
          CV.draw.circle(1560, 190, 70, { fill: '#fff6d8', shadow: { color: '#fff6d8', blur: 60 } });
        };
      })();
    `,
    'main.js': js`
      // Two-character short — the whole film as one CV.movie spec. Edit the dialogue here.
      (() => {
        const App = (window.App ??= {});
        const C = App.CAST;
        const TITLE = 'The Lost Signal';

        CV.stage({ aspect: '16:9' });

        CV.movie({
          title: TITLE,
          style: 'cartoon',
          music: { mood: 'playful', genre: 'orchestral', volume: 0.35 },
          captions: { position: 'bottom', box: true, size: 46 },
          transition: { type: 'crossfade', duration: 0.7 },
          scenes: [
            {
              id: 'park',
              background: { sky: 'day' },
              ambience: 'birds',
              camera: { from: { zoom: 1.04, x: -30 }, to: { zoom: 1.1, x: 30 }, ease: 'inOutSine' },
              elements: [
                { type: 'custom', z: -5, draw: App.ground(['#9fd49a', '#7cc37f', '#5fae66']) },
                { type: 'custom', z: -4, draw: App.tree(330, 1.15, ['#3f9a52', '#57b866']) },
                { type: 'custom', z: -3, draw: App.bench(1000) },
                { type: 'title', text: TITLE, layout: 'upper', out: 2.6 },
                { id: 'mia', type: 'character', character: C.mia, x: -160, y: 860, action: 'walk', walkTo: [{ x: 760, at: 0.3 }] },
                { id: 'bolt', type: 'character', character: C.bolt, x: 1260, y: 860, facing: -1, action: 'sad', expression: 'sad' },
              ],
              voice: [
                { text: 'Bolt? Why the long face?', speaker: 'mia', at: 2.8 },
                { text: 'I lost my signal. I cannot hear the music anymore.', speaker: 'bolt' },
                { text: 'Then let us find it together!', speaker: 'mia' },
              ],
              sfx: [{ name: 'step', at: 0.6, volume: 0.4 }, { name: 'step', at: 1.2, volume: 0.4 }],
            },
            {
              id: 'lake',
              background: { sky: 'sunset' },
              ambience: 'river',
              transition: { type: 'wipeLeft', duration: 0.8 },
              camera: { from: { zoom: 1.12, x: 60 }, to: { zoom: 1, x: 0 }, ease: 'inOutCubic' },
              elements: [
                { type: 'custom', z: -5, draw: App.ground(['#c98a6b', '#a86d5a', '#6f8f4e']) },
                { type: 'custom', z: -4, draw: App.lake(['#f2a37a', '#ffd9b8']) },
                { id: 'mia', type: 'character', character: C.mia, x: 520, y: 860, action: 'point', expression: 'surprised' },
                { id: 'bolt', type: 'character', character: C.bolt, x: 860, y: 860, facing: -1, action: 'think', expression: 'neutral' },
                { type: 'particles', preset: 'fireflies', x: 1300, y: 640 },
              ],
              voice: [
                { text: 'Look! The lake reflects every sound in town.', speaker: 'mia', at: 0.8 },
                { text: 'Wait, I hear something. A beat!', speaker: 'bolt' },
              ],
              sfx: [{ name: 'chime', at: 3.6, volume: 0.5 }],
            },
            {
              id: 'night',
              background: { gradient: ['#0b1030', '#2b2156', '#4a2d5c'], angle: 90 },
              ambience: 'night',
              transition: { type: 'fade', duration: 1 },
              elements: [
                { type: 'custom', z: -6, draw: App.stars },
                { type: 'custom', z: -5, draw: App.ground(['#1d2346', '#161b36', '#121a2a']) },
                { id: 'mia', type: 'character', character: C.mia, x: 760, y: 860, action: 'dance', expression: 'happy' },
                { id: 'bolt', type: 'character', character: C.bolt, x: 1120, y: 860, facing: -1, action: 'dance', expression: 'love' },
                { type: 'particles', preset: 'confetti', x: 960, y: -40 },
                { type: 'title', text: 'The End', layout: 'upper', in: 4.2 },
              ],
              voice: [
                { text: 'Signal found! Best night ever!', speaker: 'bolt', at: 0.6 },
                { text: 'Told you. Music is everywhere.', speaker: 'mia' },
              ],
              sfx: [{ name: 'success', at: 0.4, volume: 0.6 }],
            },
          ],
        });
      })();
    `,
  },
};

export const VIDEO_TEMPLATES: SeedShortcut[] = [cinematicTrailer, socialReel, narratedExplainer, animatedInfographic, twoCharacterShort];
