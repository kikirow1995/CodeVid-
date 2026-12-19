/**
 * Built-in recipes (kind 'recipe'): step-by-step production knowledge for the agents, written
 * against the runtime API (runtime/src/api.ts), the built-in code shortcuts and the media tools
 * (generate_image / generate_video / generate_speech / generate_sound / generate_music).
 */
import { md, type SeedShortcut } from './types';

const recipe = (r: Omit<SeedShortcut, 'kind' | 'seedVersion'>): SeedShortcut => ({ seedVersion: 1, kind: 'recipe', ...r });

const photorealLook = recipe({
  name: 'photorealLook',
  title: 'Photoreal look: generated stills and clips, camera moves, grade, grain and a sound bed',
  description: 'How to make a piece that looks filmed rather than drawn: plan shots, generate consistent stills (and one or two hero clips), move them with Ken Burns, unify them with a grade, grain and vignette, and sell it with a layered sound bed.',
  whenToUse: 'Any request for realistic, photographic, documentary, travel, food, nature, real-estate or "make it look real" pieces — whenever image/video generation is available.',
  tags: ['photoreal', 'realistic', 'generated-images', 'ken-burns', 'grade', 'documentary'],
  content: md`
    # Photoreal look

    1. **Shot list first.** Write 4–8 shots (wide → medium → close → detail → wide). Give each a
       purpose, a camera move and a duration (3–5 s; hero shots 6–8 s).
    2. **Generate stills** with \`generate_image\` (aspect = the project's), one per shot, using the
       photoreal image prompt anatomy (\`photorealImagePrompt\`). Keep a shared *look line* in every
       prompt (time of day, lens, palette, film stock) so the set matches. Leave negative space
       where titles go ("subject on the right third, soft sky on the left").
    3. **One or two hero clips** with \`generate_video\` (image-to-video from your best still keeps
       continuity). Clips cost the most: use them for the opening or the climax only.
    4. **Move every still** — nothing photographic should sit frozen:
       \`\`\`js
       const show = CV.lib.kenBurnsSlideshow({ images: ['s1.png', 's2.png', 's3.png'], each: 4.5, fade: 1, zoom: 0.1, pan: 0.03 });
       \`\`\`
       Alternate push-in / pull-out, keep pans slow (≤ 4% of the width per shot), crossfade 0.8–1.2 s.
       Play clips with \`CV.load.video(name)\` drawn by \`CV.draw.image(video, 0, 0, S.width, S.height, { fit: 'cover' })\`,
       or \`{ type: 'video', asset }\` elements in \`CV.movie\`.
    5. **Unify with a grade**: \`CV.style.apply('photoreal')\` (gentle grade, bloom, vignette, grain) or
       \`CV.lib.cinematicLook({ preset: 'warm', ratio: 0, grain: 0.04 })\` for a filmic finish.
       Grain and vignette hide the seams between different generated images.
    6. **Type like a documentary**: small lower thirds (\`CV.lib.lowerThird({ style: 'glass' })\`),
       clean sans, sentence case, never over faces.
    7. **Sound sells realism** (see \`layeredSoundDesign\`): an ambience bed that matches the place
       (\`CV.audio.ambience('ocean' | 'city' | 'forest' …)\` or \`generate_sound\` with \`loop: true\`),
       spot effects on visible actions, a calm music bed (\`CV.audio.music({ mood: 'calm', genre: 'ambient' })\`
       or \`generate_music\`) ducked under any voice.

    **Fallback without generators:** \`kenBurnsSlideshow\` paints procedural landscapes, and
    \`parallaxLandscape\` / \`oceanWaves\` / \`cityscapeNight\` give painterly stand-ins — say so in
    the summary and keep the grade and sound the same.

    **Checks:** consistent light direction and time of day across shots; no text over busy detail
    without a scrim; every shot moves; the cut points land on music bars.
  `,
});

const cartoonLook = recipe({
  name: 'cartoonLook',
  title: 'Cartoon look: bold outlines, flat colors, bouncy motion and characters',
  description: 'How to build a polished 2D cartoon: the cartoon style preset, thick-outlined flat shapes, squash-and-stretch motion with overshoot, CV.character actors with expressions and lip sync, and playful sound.',
  whenToUse: 'Kids content, funny shorts, mascots, playful explainers and social posts that should feel animated rather than filmed.',
  tags: ['cartoon', 'flat', 'outline', 'characters', 'bouncy', 'kids'],
  content: md`
    # Cartoon look

    1. \`const look = CV.style.apply('cartoon')\` — palette, rounded display font, ink outline width
       (\`look.outline\`, ≈6), soft grade. Draw with \`look.palette\` and \`look.ink\`.
    2. **Shapes:** flat fills + thick dark outlines, no gradients except the sky. Give every shape
       \`{ fill, stroke: look.ink, lineWidth: look.outline }\`. A soft ellipse contact shadow under
       anything that stands on the ground.
    3. **Characters:** \`CV.character({ style: 'cartoon', species, hair, outfit })\` — set
       \`action\` ('walk', 'wave', 'jump', 'cheer', 'think'…) and \`expression\` per beat; \`say()\` gives
       lip sync and a bubble. Stage them on thirds, facing each other in dialogue.
    4. **Motion:** pops with \`outBack\`, settles with \`outElastic\` sparingly, anticipation (a small
       squash before a jump), squash on landing, 2–4 frame holds on key poses. Everything idles
       a little (bob 4–8 units, blink, sway).
       \`\`\`js
       node.scale = 0;
       CV.tween(node, { scale: 1 }, { duration: 0.5, ease: 'outBack', at: 1.2 });
       \`\`\`
    5. **Type:** chunky rounded display font with an ink stroke and offset shadow:
       \`{ font: look.fonts.display, stroke: { color: look.ink, width: 8 }, shadow: { color: look.ink, blur: 0, x: 0, y: 8 } }\`.
    6. **Transitions:** wipes, circleIn/circleOut (iris) and pops — not slow crossfades.
    7. **Sound:** \`CV.audio.music({ mood: 'playful', genre: 'orchestral' })\`, 'pop', 'bubble',
       'jump' and 'land' effects on every appearance and bounce, 'whoosh' on fast moves.

    **With generated images:** prompt "2D cartoon illustration, bold clean outlines, flat vibrant
    colors" (see \`styleCartoon\`) and use them as backgrounds behind drawn characters.
  `,
});

const animeLook = recipe({
  name: 'animeLook',
  title: 'Anime look: luminous skies, cel shading, speed lines and emotional beats',
  description: 'How to get an anime feel: the anime style preset, huge luminous gradient skies with bloom, cel-shaded shapes with one shadow tone, petals and sparkles, speed lines and snap zooms, and orchestral or J-pop flavored music.',
  whenToUse: 'Anime-inspired stories, emotional or action moments, character edits, "make it look like an anime" requests.',
  tags: ['anime', 'cel-shading', 'sky', 'speed-lines', 'sparkles', 'emotional'],
  content: md`
    # Anime look

    1. \`const look = CV.style.apply('anime')\` (cel-friendly grade + bloom, rounded type).
    2. **Sky is the hero:** a tall gradient (deep blue → cyan → warm horizon) with soft clouds and a
       bloom-catching sun or moon; for night, stars and a glowing city line. With generators, prompt
       "modern anime film key visual, luminous sky, detailed painted background" for backgrounds.
    3. **Cel shading:** flat base color + ONE shadow tone (darken 12–18%) with a hard edge, thin dark
       lines (≈3 units), a white rim highlight on the light side.
    4. **Atmosphere:** \`CV.particles('petals')\` or \`'glitter'\` drifting slowly; light leaks and lens
       flares on bright beats; \`CV.lib.dayNightCycle\` for time-lapse skies.
    5. **Camera grammar:** slow pans across skies; snap zoom (0.15 s, \`outExpo\`) + speed lines on
       action; a still frame held 1–2 s on emotional beats; impact frames with \`CV.fx.flash('#fff', 0.1)\`.
       Speed lines: 40–80 thin white lines radiating from the focal point, alpha flickering per frame.
    6. **Type:** rounded bold font with a colored stroke; short lines; Japanese-style vertical
       captions are optional flair.
    7. **Sound:** \`CV.audio.music({ mood: 'uplifting', genre: 'orchestral', bpm: 120 })\` or a
       generated "anime opening, energetic J-pop rock" track; 'whoosh' + 'impact' on hits, 'sparkle' on reveals.
  `,
});

const pixelArtLook = recipe({
  name: 'pixelArtLook',
  title: 'Pixel-art look: crisp low-res sprites, limited palette, stepped motion, chiptune',
  description: 'How to make convincing pixel art: the pixel-art style preset with smoothing off, shapes aligned to the pixel grid, CV.sprites for characters and items, stepped animation, pixel fonts and chiptune audio.',
  whenToUse: 'Retro games, 8/16-bit nostalgia, chiptune pieces, pixel animations and game trailers.',
  tags: ['pixel-art', 'retro', 'sprites', 'chiptune', '8-bit', 'game'],
  content: md`
    # Pixel-art look

    1. \`CV.stage({ smoothing: false })\` then \`const look = CV.style.apply('pixel-art')\` — the FX
       pixelate the frame (about 6 design units per pixel) and dither gradients.
    2. **Draw on the grid:** sizes and positions in multiples of 6, from \`look.palette\` only; no soft
       shadows, blur or anti-aliased hairlines (lines ≥ 6 units).
    3. **Sprites:** \`CV.sprites.make('hero' | 'slime' | 'coin' | …, { pixel: 6 })\` gives a sheet +
       animations; draw with \`CV.sprite(sheet.canvas, { frameWidth, frameHeight, animations })\` or as
       a game entity \`sprite\`. Pixel games: \`CV.game.create({ pixelArt: true })\`.
    4. **Motion:** stepped — quantize positions to 6 units and animate at 8–12 fps
       (\`CV.ease.steps(n)\` for tweens; \`Math.floor(t * 10)\` for frame indices). Blink text at 2 Hz.
    5. **Type:** pixel fonts (\`look.fonts.display\`), sizes 24/32/48/64, no letterSpacing fractions.
    6. **Backgrounds:** 2–3 parallax layers of flat silhouettes; a dithered sky (2–3 bands).
    7. **Sound:** \`CV.audio.music({ genre: 'chiptune', mood: 'playful', bpm: 140 })\` and
       'coin', 'jump', 'blip', 'powerup' effects; keep everything short and bright.
  `,
});

const layeredSoundDesign = recipe({
  name: 'layeredSoundDesign',
  title: 'Layered sound design: ambience, spot effects, music and voice ducking',
  description: 'A complete mix in four layers — ambience beds per place, spot effects on visible actions, a music bed timed to the cut, and voice on top with automatic ducking — with levels that work on phone speakers.',
  whenToUse: 'Every timed piece with sound: videos, movies, trailers, explainers, reels — especially anything with voice-over or dialogue.',
  tags: ['sound', 'audio', 'mix', 'ambience', 'sfx', 'music', 'ducking', 'voice'],
  content: md`
    # Layered sound design

    Build the mix bottom-up; each layer has its own bus ('ambience', 'sfx', 'music', 'voice').

    1. **Ambience (bed of the place):** one loop per location, crossfaded at scene changes.
       \`\`\`js
       const bed = CV.audio.ambience('forest', { at: 0, fadeIn: 1.5, volume: 0.5 });
       CV.after(sceneEnd, () => bed.stop(1));
       \`\`\`
       Options: rain, storm, wind, ocean, forest, night, city, fire, space, cave, underwater, crowd,
       cafe, river, birds, room-tone — or \`generate_sound\` with \`loop: true\` for something specific.
    2. **Spot effects on what we see:** whoosh/swoosh on fast entrances, impact/hit on landings,
       pop/blip on UI, riser 1.5–2.5 s before a reveal, boom/impact on the reveal, chime/sparkle on
       success. Schedule them on the same times as the motion: \`CV.audio.sfx('whoosh', { at: t0 - 0.05 })\`
       (start a hair early — sound leads picture). Use \`variation\` and slight \`pitch\` changes for repeats.
    3. **Music:** \`const music = CV.audio.music({ mood, genre, bpm, duration })\` sized to the piece
       so it resolves at the end; land cuts on \`music.barTime(n)\` and hits on \`music.beatTime(n)\`.
       A generated track (\`generate_music\`, instrumental, matching length) plays with
       \`CV.audio.play(name, { bus: 'music', volume: 0.7, fadeOut: 1 })\`.
    4. **Voice on top:** \`CV.voice.say\` / \`CV.voice.script\` duck the music automatically. Keep voice
       at full level; music under voice ≈ 0.3–0.45; ambience ≈ 0.3–0.5; effects 0.4–0.9.
       Duck manually for a big moment: \`CV.audio.duck('music', 0.4, 1.2)\`.
    5. **Dynamics:** start quieter, build with the story (raise \`music.intensity\` toward the climax),
       leave 0.5–1 s of near-silence before the biggest hit, end on a resolved chord or a tail.

    **Phone check:** effects must read on small speakers — avoid sub-bass-only hits; layer an
    'impact' with a 'boom'. Never stack more than three effects in the same 100 ms.
  `,
});

const pacingByLength = recipe({
  name: 'pacingByLength',
  title: 'Pacing for 15, 30 and 60 second pieces (hook, beats, payoff)',
  description: 'Beat sheets for the three common lengths: where the hook, the build, the peak and the call to action go, how many shots and words fit, and how to cut on the music.',
  whenToUse: 'Planning any timed piece — ads, reels, trailers, explainers, intros — before writing the timeline or voice script.',
  tags: ['pacing', 'timing', 'structure', 'beats', 'editing', 'social', 'ads'],
  content: md`
    # Pacing by length

    Rules for every length: hook in the first second (motion + the promise in ≤ 5 words); one idea
    per beat; text stays ≥ 0.3 s per word + 0.5 s; cut on bars (\`music.barTime(n)\`); end on a held
    frame or end card ≥ 1.5 s. Voice-over runs at ~2.5 words/s.

    **15 s (≈ 35 spoken words, 5–7 shots)**
    - 0–1.5 s hook · 1.5–11 s three quick beats (≈ 3 s each) · 11–15 s payoff + CTA.
    - Music at 120–128 bpm: 8 bars. Cut every 2 bars, a hit on the payoff.

    **30 s (≈ 70 words, 8–12 shots)**
    - 0–2 s hook · 2–8 s setup (the problem / the world) · 8–22 s three to four beats that build ·
      22–27 s peak (the reveal, the best shot) · 27–30 s CTA / logo.
    - Tempo 90–110 bpm: 12–14 bars. Slower shots early, faster before the peak, a beat of
      near-silence right before it.

    **60 s (≈ 140 words, 15–25 shots)**
    - 0–3 s hook · 3–12 s setup · 12–40 s three acts of ≈ 9 s, each ending on a mini-payoff ·
      40–52 s climax · 52–60 s resolution + CTA.
    - Change something every 2–4 s (shot, angle, text, motion) to hold attention; repeat a visual
      motif at the start and the end.

    **Vertical social:** subtitles always (most watch muted), essential content above the bottom
    18%, first frame must work as the thumbnail. **Trailers:** fewer, longer shots, rising tempo,
    title at the end. **Explainers:** let the narration pace the visuals (see \`narratedExplainer\`).
  `,
});

const gameFeel = recipe({
  name: 'gameFeel',
  title: 'Game feel: screen shake, hit-stop, particles, squash and sound on every action',
  description: 'The "juice" checklist that makes a game feel good: responsive controls, camera shake and flashes on impacts, a few frames of hit-stop, particle bursts, popups, squash and stretch, and a sound for every action — with code using the game kit.',
  whenToUse: 'Every game: platformers, shooters, runners, puzzles — after the core loop works, before calling it done.',
  tags: ['game', 'juice', 'game-feel', 'shake', 'hit-stop', 'particles', 'feedback'],
  content: md`
    # Game feel

    1. **Controls first:** use \`CV.controllers.platformer(player, { coyote: 0.1, buffer: 0.12, variableJump: true })\`
       or \`topdown\`; acceleration ≈ 0.1 s to full speed, quick stops.
       Touch: \`CV.game.create({ touchControls: 'auto' })\` and big buttons.
    2. **Impacts:** on every hit or stomp
       \`\`\`js
       game.camera.shake(10, 0.2);          // small for hits, 18–25 for explosions
       CV.fx.flash('#ffffff', 0.08);        // only on big hits
       other.flash('#ffffff', 0.1);         // entity hit flash
       burst.x = other.x; burst.y = other.y; burst.burst(24);  // one emitter, reused
       CV.audio.sfx('hit', { variation: 0.2 });
       CV.hud.popup('+50', other.x, other.y - 40);
       \`\`\`
       Create emitters once (\`CV.particles('explosion', { autoStart: false })\`) and \`burst()\` them —
       emitters are not destroyed automatically.
    3. **Hit-stop:** freeze the two bodies for 50–90 ms on strong hits: save \`vx/vy\`, set them to 0,
       restore with \`CV.after(0.07, …)\`. It makes hits feel heavy.
    4. **Squash & stretch:** scale 1.2×0.8 on landing, 0.85×1.15 on jump, easing back over 0.15 s.
    5. **Readability:** enemies telegraph attacks (0.3 s wind-up flash), invulnerability blink
       after damage, clear silhouettes against the background, HUD at the top.
    6. **Sound for everything:** jump, land, coin, hurt, powerup, explosion, UI blip; music that
       speeds up or intensifies (\`music.intensity\`) as the game gets harder.
    7. **Flow:** a title screen with the goal in one line, the first 10 s teach by doing, a
       difficulty ramp, instant restart. Save the best score with \`CV.save.set('best', score)\`.

    The built-in kits (\`platformerPlayer\`, \`topDownShooterKit\`, \`endlessRunnerKit\`) already do most
    of this — extend them instead of starting from zero.
  `,
});

const lighting3d = recipe({
  name: 'lighting3d',
  title: '3D lighting setups: studio, golden hour, night neon, moody and product',
  description: 'Proven CV.three lighting setups and when to use each: light presets, backgrounds, materials that read well, bloom and exposure, plus how to add a custom key/rim light through world.THREE.',
  whenToUse: 'Any 3D scene — product shots, characters, landscapes, cities — when choosing lights, materials and post effects.',
  tags: ['3d', 'lighting', 'three', 'materials', 'bloom', 'product', 'studio'],
  content: md`
    # 3D lighting setups

    Start from a preset: \`CV.three.world({ lights: 'studio' | 'sunset' | 'golden' | 'noon' | 'overcast' | 'night' | 'neon' | 'moody' | 'space' | 'underwater', shadows: true, toneMapping: 'aces' })\`.
    Change later with \`world.lights(preset)\`.

    - **Product / hero object — 'studio':** dark seamless backdrop (omit \`background\` for the studio
      gradient), \`world.ground()\` for a fading floor and contact shadows, materials 'metal' /
      'plastic' / 'glass' / 'chrome', \`post: ['bloom']\` with \`bloom: { strength: 0.3, threshold: 0.85 }\`.
      Turntable + slow push-in (see \`productTurntable3D\`). Keep bright backgrounds bloom-free.
    - **Landscape — 'golden' or 'sunset':** \`world.sky({ preset: 'sunset' })\`, low sun for long
      shadows, warm key + cool shadows; add \`world.clouds()\` and slow \`flyThrough\`
      (see \`flyThrough3D\`). \`world.dayNight({ cycle, start })\` for living light.
    - **Night city — 'night' or 'neon':** \`world.city({ night: true, neon: true })\`, emissive / 'neon'
      materials for signs and windows, \`post: ['bloom']\` strength 0.6–1, a little fog.
    - **Moody drama — 'moody':** one strong key from the side, deep shadows, fog
      (\`fog: { density: 0.02 }\`), rim light to separate the subject.
    - **Characters — 'studio' or 'golden':** a soft key at 45°, fill on the other side, rim from
      behind; 'toon' materials + \`post: ['outline']\` for a cartoon look (\`style: 'cartoon'\`).

    **Custom light** (escape hatch):
    \`\`\`js
    const THREE = world.THREE;
    const rim = new THREE.DirectionalLight('#9fc4ff', 2.5);
    rim.position.set(-4, 3, -5);
    world.add(rim);
    \`\`\`

    **Checklist:** one dominant light direction; the subject is the brightest, most contrasted
    thing; shadows on; exposure 0.9–1.2; bloom only on emissive or very bright parts; a stage-level
    grade (\`CV.lib.cinematicLook\` or \`CV.style.apply\`) unifies the 3D render with 2D titles.
  `,
});

export const RECIPE_SEEDS: SeedShortcut[] = [photorealLook, cartoonLook, animeLook, pixelArtLook, layeredSoundDesign, pacingByLength, gameFeel, lighting3d];
