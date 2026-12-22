/**
 * Built-in starter projects for games and 3D (kind 'template'): a platformer, a top-down arcade
 * shooter and a 3D landscape fly-through. Complete projects in the generated-project format with
 * the adjustable parts as named constants, built on the built-in code shortcuts.
 */
import { js, md, type SeedShortcut } from './types';

const INDEX = (title: string, scripts: string[]) =>
  `<!doctype html>\n<html>\n  <head>\n    <title>${title}</title>\n  </head>\n  <body>\n${scripts.map((s) => `    <script src="${s}"></script>`).join('\n')}\n  </body>\n</html>\n`;

// ───────────────────────────── platformer ─────────────────────────────

const platformerGame: SeedShortcut = {
  seedVersion: 1,
  name: 'platformerGame',
  kind: 'template',
  title: 'Platformer game (generated level, coins, enemies, flag)',
  description: 'A complete side-scrolling platformer: title and game-over screens, a generated level (same seed = same level), a juicy hero (coyote time, jump buffer, double jump), coins, stompable slimes, spikes, a heart, a goal flag, 3 lives, a parallax backdrop in three themes, chiptune music and sound effects, touch controls on phones.',
  whenToUse: 'Any jump-and-run or platform game, side-scrolling levels, kids\' games, playable greetings, game prototypes.',
  tags: ['game', 'platformer', 'jump', 'level', 'coins', 'playable', 'starter'],
  content: md`
    # Platformer game

    - **main.js** — TITLE/SUBTITLE, THEME ('meadow' | 'sunset' | 'night'), HERO sprite kind,
      LEVEL (seed, length, difficulty), DOUBLE_JUMP and music.
    - **level.js** — builds the level from \`CV.tilemap.generate.platformer\` (1 ground, 2 platform,
      3 start, 4 goal, 5 coin, 6 enemy) and places coins, slimes, spikes and a heart. It runs again
      on every restart, so the level resets with the player.
    - **backdrop.js** — sky, sun or moon, two parallax hill layers and drifting clouds per theme.
    - The player and its rules come from the built-in **platformerPlayer** shortcut (tags: coin,
      gem, enemy, spike, heart, goal).

    Hand-built levels: replace the generated grid with rows of characters and a legend in
    CV.tilemap.create({ data: [...], legend: {...} }). Tune difficulty with enemy count and spacing.
  `,
  files: {
    'index.html': INDEX('Platformer', ['backdrop.js', 'level.js', 'main.js']),
    'backdrop.js': js`
      // backdrop.js — parallax sky and hills that follow the camera.
      (() => {
        const App = (window.App ??= {});
        const THEMES = {
          meadow: { sky: ['#4fb3f6', '#c9efff'], sun: '#fff3b0', hills: ['#a8dca2', '#6fbf73'], cloud: 1 },
          sunset: { sky: ['#ff8a5c', '#ffd29a'], sun: '#fff1c1', hills: ['#c7756b', '#8f4f5f'], cloud: 0.8 },
          night: { sky: ['#0d1440', '#2c3a78'], sun: '#f4f1d0', hills: ['#2a3466', '#1b2248'], cloud: 0.35 },
        };

        App.backdrop = (themeName) => {
          const th = THEMES[themeName] || THEMES.meadow;
          const cloud = CV.sprites.make('cloud');
          CV.onDraw((ctx, t) => {
            const S = CV.current, cam = CV.camera.x;
            CV.draw.sky(th.sky);
            CV.draw.circle(S.width * 0.78, S.height * 0.2, 70, { fill: th.sun, glow: { color: th.sun, blur: 60 } });
            th.hills.forEach((color, k) => {
              const speed = k === 0 ? 0.12 : 0.3, r = k === 0 ? 280 : 200, lift = k === 0 ? 330 : 220;
              const span = r * 2.6;
              ctx.fillStyle = color;
              for (let i = -1; i < S.width / span + 2; i++) {
                const x = i * span - ((cam * speed) % span);
                ctx.beginPath();
                ctx.ellipse(x, S.height - lift + r * 0.6, r * 1.4, r, 0, Math.PI, 0);
                ctx.fill();
              }
              ctx.fillRect(0, S.height - lift + r * 0.6, S.width, lift);
            });
            for (let i = 0; i < 4; i++) {
              const x = ((i * 640 - cam * 0.06 + t * 14) % 2400) - 220;
              ctx.globalAlpha = th.cloud;
              ctx.drawImage(cloud.canvas, 0, 0, cloud.frameWidth, cloud.frameHeight, x, 80 + (i % 2) * 110, 240, 120);
              ctx.globalAlpha = 1;
            }
          }, -1500);
        };
      })();
    `,
    'level.js': js`
      // level.js — the generated level and everything placed in it.
      (() => {
        const App = (window.App ??= {});

        App.buildLevel = (game, cfg) => {
          const map = CV.tilemap.create({ tileSize: 80, data: CV.tilemap.generate.platformer(cfg.length, 14, { seed: cfg.seed, difficulty: cfg.difficulty }) });
          game.useTilemap(map);
          const at = (cell) => map.toWorld(cell.col, cell.row);
          const art = { coin: CV.sprites.make('coin'), slime: CV.sprites.make('slime'), flag: CV.sprites.make('flag'), heart: CV.sprites.make('heart'), spike: CV.sprites.make('spike') };
          const rng = CV.rng('level-' + cfg.seed);

          const populate = () => {
            for (const cell of map.find(5)) {
              const p = at(cell);
              game.add({ tag: 'coin', x: p.x, y: p.y, r: 26, sensor: true, static: true, sprite: art.coin });
            }
            for (const cell of map.find(6)) {
              const p = at(cell);
              // Some enemy spots become spikes instead, for variety.
              if (rng.chance(0.25)) game.add({ tag: 'spike', x: p.x, y: p.y + 14, w: 70, h: 40, sensor: true, static: true, sprite: art.spike });
              else CV.ai.walker(game.add({ tag: 'enemy', x: p.x, y: p.y, w: 68, h: 54, solid: false, sprite: art.slime }), { speed: 120, turnAtLedges: true });
            }
            const coins = map.find(5);
            if (coins.length > 4) {
              const p = at(coins[Math.floor(coins.length / 2)]);
              game.add({ tag: 'heart', x: p.x, y: p.y - 90, r: 26, sensor: true, static: true, sprite: art.heart });
            }
            // Generated levels always have a start (3) and a goal (4); hand-built maps might not.
            const goal = map.find(4)[0];
            if (goal) {
              const p = at(goal);
              game.add({ tag: 'goal', x: p.x, y: p.y - 40, w: 64, h: 160, sensor: true, static: true, sprite: art.flag });
            }
          };
          populate();
          game.on('restart', populate);
          return { map, start: at(map.find(3)[0] || { col: 2, row: 1 }) };
        };
      })();
    `,
    'main.js': js`
      // Platformer — edit the title, theme, hero and level here.
      (() => {
        const App = (window.App ??= {});
        const TITLE = 'Coin Hills';
        const SUBTITLE = 'Collect coins · stomp slimes · reach the flag';
        const THEME = 'meadow';            // meadow | sunset | night
        const HERO = 'hero';               // a CV.sprites kind: hero, knight, robot, cat, dog, …
        const LEVEL = { seed: 11, length: 110, difficulty: 0.45 };
        const DOUBLE_JUMP = true;
        const MUSIC = { mood: 'playful', genre: 'chiptune', bpm: 140, volume: 0.45 };

        CV.stage({ aspect: '16:9', background: '#7cc9f5' });
        const game = CV.game.create({ screens: { title: TITLE, subtitle: SUBTITLE }, lives: 3 });

        CV.start(() => {
          App.backdrop(THEME);
          const level = App.buildLevel(game, LEVEL);
          CV.lib.platformerPlayer({ game, x: level.start.x, y: level.start.y, sprite: HERO, doubleJump: DOUBLE_JUMP, winText: 'Level clear!' });
          CV.audio.music(MUSIC);
          CV.hud.text('hint', 'Arrows / A D to run · Space to jump', { anchor: 'bottom', size: 28 });
          CV.after(6, () => CV.hud.remove('hint'));
        });
      })();
    `,
  },
};

// ───────────────────────────── top-down arcade ─────────────────────────────

const topDownArcade: SeedShortcut = {
  seedVersion: 1,
  name: 'topDownArcade',
  kind: 'template',
  title: 'Top-down arcade shooter (waves, power-ups, neon arena)',
  description: 'A complete top-down arena shooter: title and game-over screens, twin-stick style movement with auto-aim and auto-fire (works with one thumb), enemies in growing waves, cover pillars, heart pickups between waves, explosions, screen shake, score and wave HUD, synthwave music and a neon look with bloom.',
  whenToUse: 'Arcade shooters, survival or wave games, twin-stick games, space or robot battles, quick high-score games for phones.',
  tags: ['game', 'shooter', 'top-down', 'arcade', 'waves', 'twin-stick', 'neon', 'starter'],
  content: md`
    # Top-down arcade shooter

    - **main.js** — TITLE, colors (ACCENT, ENEMY_COLOR), sprites, WAVE_SIZE, ENEMY_SPEED, HEALTH and
      music. The core (movement, aiming, bullets, waves, explosions, HUD) is the built-in
      **topDownShooterKit** shortcut.
    - **arena.js** — cover pillars (static blocks) and heart pickups that appear when a new wave
      starts; extend it with more pickup types (speed, rapid fire) the same way.

    Balance: wave size and enemy speed set the difficulty curve; keep the first wave easy and give
    a breather between waves. Keep the HUD at the top on phones (thumbs cover the bottom corners).
  `,
  files: {
    'index.html': INDEX('Arcade', ['arena.js', 'main.js']),
    'arena.js': js`
      // arena.js — cover pillars and heart pickups.
      (() => {
        const App = (window.App ??= {});

        // Pillars in a loose ring around the centre (fractions of the stage).
        const PILLARS = [[0.27, 0.3], [0.73, 0.3], [0.27, 0.7], [0.73, 0.7], [0.5, 0.18], [0.5, 0.82]];

        App.arena = (kit, opts) => {
          const game = kit.game;
          // Runs on every (re)start: the game discards entities and behaviours on restart.
          kit.onSetup((player) => {
            const S = CV.current;
            let lastWave = kit.state.wave;
            for (const [fx, fy] of PILLARS) {
              game.add({
                tag: 'block', x: S.width * fx, y: S.height * fy, w: 90, h: 90, static: true,
                draw: (ctx, e) => {
                  CV.draw.roundRect(-e.w / 2, -e.h / 2, e.w, e.h, 16, { fill: '#141a33', stroke: opts.accent, lineWidth: 4, glow: { color: opts.accent, blur: 18 } });
                },
              });
            }
            player.on('overlap', (other) => {
              if (!other || other.tag !== 'heart' || other.destroyed) return;
              other.destroy();
              player.health = Math.min(opts.health, player.health + 1);
              CV.hud.popup('+1 HP', other.x, other.y - 30, { color: '#ff7aa8' });
              CV.audio.sfx('powerup', { volume: 0.5 });
            });
            // A heart appears whenever a new wave (after the first) starts.
            game.onUpdate(() => {
              if (kit.state.wave === lastWave) return;
              lastWave = kit.state.wave;
              if (lastWave < 2) return;
              const rng = CV.rng('heart-' + lastWave);
              game.add({ tag: 'heart', x: S.width * rng.float(0.2, 0.8), y: S.height * rng.float(0.25, 0.75), r: 26, sensor: true, static: true, sprite: CV.sprites.make('heart') });
            });
          });
        };
      })();
    `,
    'main.js': js`
      // Top-down arcade — edit the title, colors and difficulty here.
      (() => {
        const App = (window.App ??= {});
        const TITLE = 'Neon Arena';
        const SUBTITLE = 'Move to dodge · firing is automatic';
        const ACCENT = '#7df9ff';
        const ENEMY_COLOR = '#ff5d73';
        const PLAYER = 'robot', ENEMY = 'slime';  // CV.sprites kinds (or asset names)
        const WAVE_SIZE = 4, ENEMY_SPEED = 170, HEALTH = 5;
        const MUSIC = { mood: 'action', genre: 'synthwave', bpm: 128, volume: 0.45 };

        CV.stage({ aspect: '16:9', background: '#080a14' });

        CV.start(() => {
          if (CV.fx.supported) CV.fx.use([{ name: 'bloom', strength: 0.6 }, { name: 'vignette', amount: 0.35 }]);
          const kit = CV.lib.topDownShooterKit({
            title: TITLE, subtitle: SUBTITLE, accent: ACCENT, enemyColor: ENEMY_COLOR,
            playerSprite: PLAYER, enemySprite: ENEMY, waveSize: WAVE_SIZE, enemySpeed: ENEMY_SPEED, health: HEALTH,
          });
          App.arena(kit, { accent: ACCENT, health: HEALTH });
          CV.audio.music(MUSIC);
        });
      })();
    `,
  },
};

// ───────────────────────────── 3D fly-through ─────────────────────────────

const flyThrough3D: SeedShortcut = {
  seedVersion: 1,
  name: 'flyThrough3D',
  kind: 'template',
  title: '3D environment fly-through (terrain, forest, water, sky)',
  description: 'A cinematic 3D landscape fly-through: seeded terrain in a chosen biome with water, trees, rocks, grass and clouds, a sky preset with a slow time-of-day drift, a smooth camera flight along a path, a warm film grade with letterbox, titles and a location lower third, and an ambient score with wind and birds. Falls back to a 2D parallax landscape if 3D is unavailable.',
  whenToUse: 'Travel or nature intros, fantasy world reveals, establishing shots, relaxing loops, game world trailers, music visualizers with landscapes.',
  tags: ['3d', 'landscape', 'fly-through', 'drone', 'nature', 'terrain', 'cinematic', 'starter'],
  content: md`
    # 3D fly-through

    - **main.js** — TITLE, SUBTITLE, PLACE (lower third), BIOME, SKY, SEED, DURATION, music.
    - **world.js** — builds the world for the biome: terrain + water, vegetation that suits it
      (pines and oaks, cacti, palms, alien plants…), rocks, grass and clouds.
    - **flight.js** — the camera path (points are loose: the flight keeps above the ground) and the
      2D fallback.

    Make it yours: pick a biome and sky, change SEED until the terrain looks right, then shape the
    path so it reveals something (a lake, a valley, a peak) in the second half. Keep camera
    speed slow and constant; titles go in the sky area, not over the focal point.
  `,
  files: {
    'index.html': INDEX('Fly-through', ['world.js', 'flight.js', 'main.js']),
    'world.js': js`
      // world.js — the 3D world for a biome.
      (() => {
        const App = (window.App ??= {});
        const FLORA = {
          grassland: [['pine', 120], ['oak', 45], ['birch', 30]],
          snow: [['pine', 160]],
          desert: [['cactus', 70]],
          canyon: [['cactus', 40]],
          islands: [['palm', 90]],
          alien: [['alien', 120]],
          volcanic: [],
        };

        App.buildWorld = (cfg) => {
          const world = CV.three.world({
            camera: { fov: 55, position: cfg.path[0], lookAt: [0, 6, 0] },
            shadows: true, toneMapping: 'aces', post: ['bloom'], bloom: { strength: 0.25, threshold: 0.9 },
          });
          world.sky({ preset: cfg.sky, clouds: true });
          const land = world.terrain({ biome: cfg.biome, size: 240, height: 30, seed: cfg.seed, water: cfg.biome !== 'desert' && cfg.biome !== 'canyon' });
          (FLORA[cfg.biome] || FLORA.grassland).forEach(([kind, count], i) => world.trees({ count, kind, seed: cfg.seed + i + 1, on: land }));
          world.rocks({ count: cfg.biome === 'volcanic' || cfg.biome === 'canyon' ? 120 : 50, seed: cfg.seed + 9, on: land });
          if (cfg.biome === 'grassland' || cfg.biome === 'islands') world.grass({ count: 8000, area: 70, on: land });
          world.clouds({ count: 14, height: 62 });
          // A slow drift of the sun (a tenth of a day over the piece) keeps light and shadows alive.
          if (cfg.dayDrift) world.dayNight({ cycle: cfg.duration * 10, start: cfg.dayStart });
          return world;
        };
      })();
    `,
    'flight.js': js`
      // flight.js — the camera path and the 2D fallback.
      (() => {
        const App = (window.App ??= {});
        // [x, height, z] points; the flight smooths them and stays above the terrain.
        App.PATH = [
          [96, 34, 88],
          [52, 24, 52],
          [16, 16, 30],
          [-22, 14, 10],
          [-52, 20, -26],
          [-70, 30, -70],
        ];

        App.fly = (world, duration) => world.cameraMove.flyThrough(App.PATH, { duration, ease: 'inOutSine' });

        // Without WebGL/3D the piece still works as a 2D parallax landscape.
        App.fallback = (sky) => CV.lib.parallaxLandscape({ preset: sky === 'night' ? 'night' : sky === 'dawn' ? 'dawn' : sky === 'day' ? 'day' : 'sunset', speed: 50 });
      })();
    `,
    'main.js': js`
      // 3D fly-through — edit the place, the biome and the timing here.
      (() => {
        const App = (window.App ??= {});
        const TITLE = 'The Valley';
        const SUBTITLE = 'One flight over a hidden world';
        const PLACE = { name: 'Emerald Valley', role: '46.2° N · 7.4° E' };
        const BIOME = 'grassland';  // grassland | snow | desert | canyon | islands | alien | volcanic
        const SKY = 'sunset';       // day | sunset | dawn | night | overcast | storm | space
        const SEED = 7;
        const DURATION = 18;
        const MUSIC = { mood: 'dreamy', genre: 'ambient', bpm: 70, volume: 0.5 };

        CV.stage({ aspect: '16:9' });
        CV.duration(DURATION);

        CV.start(() => {
          if (CV.three) {
            const world = App.buildWorld({ biome: BIOME, sky: SKY, seed: SEED, path: App.PATH, duration: DURATION, dayDrift: SKY === 'day' || SKY === 'sunset' || SKY === 'dawn', dayStart: SKY === 'sunset' ? 0.66 : SKY === 'dawn' ? 0.27 : 0.4 });
            App.fly(world, DURATION);
          } else {
            App.fallback(SKY);
          }
          CV.lib.cinematicLook({ preset: 'warm', ratio: 2.39, barsAt: 0.2, grain: 0.035, bloom: 0.2 });
          CV.lib.titleCard({ text: TITLE, subtitle: SUBTITLE, preset: 'elegant', at: 1, out: 6 });
          CV.lib.lowerThird({ name: PLACE.name, role: PLACE.role, style: 'glass', at: DURATION - 6.5, out: DURATION - 1.5 });
          CV.audio.music(Object.assign({ duration: DURATION }, MUSIC));
          CV.audio.ambience('wind', { fadeIn: 2, volume: 0.4 });
          if (BIOME === 'grassland' || BIOME === 'islands') CV.audio.ambience('birds', { fadeIn: 3, volume: 0.3 });
        });
      })();
    `,
  },
};

export const INTERACTIVE_TEMPLATES: SeedShortcut[] = [platformerGame, topDownArcade, flyThrough3D];
