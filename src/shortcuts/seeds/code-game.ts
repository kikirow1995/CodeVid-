/**
 * Built-in code shortcuts for games: reusable kits on top of CV.game (entities by tag,
 * controllers, AI, HUD). Each kit (re)builds its entities on game 'restart', so it composes
 * with a project's own setup() and the kit's title/game-over screens.
 */
import { js, type SeedShortcut } from './types';

const platformerPlayer: SeedShortcut = {
  seedVersion: 1,
  name: 'platformerPlayer',
  kind: 'code',
  title: 'Platformer player (tight controls + pickup/stomp/hazard rules)',
  description: 'Adds a player with a polished platformer controller (coyote time, jump buffer, variable height, optional double/wall jump) and the standard rules by tag: coins/gems score with popups and sound, landing on an enemy stomps it with a bounce and shake, spikes/hazards hurt, hearts heal, goal/flag wins. Rebuilds itself on restart.',
  whenToUse: 'Any side-view platformer or jump-and-run level: create the game and level, then call this once to get a fun, juicy player. Tag your entities coin, gem, enemy, spike, heart, goal.',
  tags: ['game', 'platformer', 'player', 'controller', 'jump', 'game-feel', 'side-scroller'],
  params: js`
    game: an existing CV.game (default: creates one with title screens and 3 lives)
    title, subtitle, lives: title-screen text and lives when it creates the game (default 'Jump Quest', 3)
    x, y: spawn position (default 200, 600)
    sprite: SpriteKind for CV.sprites.make ('hero', 'knight', 'robot', 'cat', …), an asset name, or null for the default look (default 'hero')
    w, h: body size (default 56 × 76); health (default 1)
    speed (default 560), jump (default 1150), doubleJump, wallJump (default false)
    coinValue (default 10), stompValue (default 50), winText (default 'Level clear!')
    returns { game, player (current entity), stats { coins, stomps }, onSpawn(fn), destroy() }
  `,
  content: js`
    function platformerPlayer(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var game = opts.game || CV.game.create({ screens: { title: opts.title || 'Jump Quest', subtitle: opts.subtitle || 'Run · jump · stomp · collect' }, lives: Math.max(1, Math.round(num(opts.lives, 3))) });
      function art(v, fallback) {
        if (v === null) return undefined;
        var s = v === undefined ? fallback : v;
        if (typeof s !== 'string') return s;
        if (CV.assets.has(s)) return s;
        try { return CV.sprites.make(s, opts.color ? { color: opts.color } : undefined); } catch (err) { return undefined; }
      }
      var sprite = art(opts.sprite, 'hero');
      var coinValue = num(opts.coinValue, 10), stompValue = num(opts.stompValue, 50);
      var stats = { coins: 0, stomps: 0 };
      var hooks = [];
      var player = null;
      var lastHit = {};

      function handle(other, info, kind) {
        if (!other || other.destroyed || !player || player.destroyed) return;
        var now = CV.clock.time;
        if (lastHit[other.id] !== undefined && now - lastHit[other.id] < 0.05) return;
        lastHit[other.id] = now;
        var tag = String(other.tag || '').toLowerCase();
        if (tag === 'coin' || tag === 'gem' || tag === 'star') {
          var value = tag === 'coin' ? coinValue : coinValue * 5;
          other.destroy();
          stats.coins++;
          game.score += value;
          CV.hud.popup('+' + value, other.x, other.y - 30, { color: '#ffd23f' });
          if (CV.audio) CV.audio.sfx(tag === 'coin' ? 'coin' : 'pickup', { volume: 0.45, pitch: 1 + (stats.coins % 5) * 0.04 });
        } else if (tag === 'enemy') {
          var fromAbove = info && info.side === 'bottom' && (kind === 'collide' || player.vy > -60);
          if (fromAbove) {
            other.damage(1, player);
            player.vy = -num(opts.jump, 1150) * 0.7;
            stats.stomps++;
            game.score += stompValue;
            CV.hud.popup('+' + stompValue, other.x, other.y - 40, { color: '#ffffff' });
            game.camera.shake(6, 0.12);
            if (CV.audio) CV.audio.sfx('punch', { volume: 0.4 });
          } else {
            player.damage(1, other);
          }
        } else if (tag === 'spike' || tag === 'hazard' || tag === 'lava') {
          player.damage(1, other);
        } else if (tag === 'heart') {
          other.destroy();
          player.health += 1;
          CV.hud.popup('+1 ♥', other.x, other.y - 30, { color: '#ff4d6d' });
          if (CV.audio) CV.audio.sfx('powerup', { volume: 0.45 });
        } else if (tag === 'goal' || tag === 'flag' || tag === 'exit') {
          game.win(opts.winText || 'Level clear!');
        }
      }

      function spawn() {
        lastHit = {};
        player = game.add({ tag: 'player', x: num(opts.x, 200), y: num(opts.y, 600), w: num(opts.w, 56), h: num(opts.h, 76), health: Math.max(1, Math.round(num(opts.health, 1))), sprite: sprite });
        CV.controllers.platformer(player, {
          speed: num(opts.speed, 560), jump: num(opts.jump, 1150), coyote: 0.1, buffer: 0.12, variableJump: true,
          doubleJump: !!opts.doubleJump, wallJump: !!opts.wallJump
        });
        player.on('overlap', function (o, info) { handle(o, info, 'overlap'); });
        player.on('collide', function (o, info) { handle(o, info, 'collide'); });
        for (var i = 0; i < hooks.length; i++) hooks[i](player);
      }
      spawn();
      game.on('restart', spawn);
      return {
        game: game,
        get player() { return player; },
        stats: stats,
        onSpawn: function (fn) { if (typeof fn === 'function') { hooks.push(fn); if (player) fn(player); } },
        destroy: function () { if (player) player.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ background: '#8fd3ff' });
    var game = CV.game.create({ screens: { title: 'Sky Steps', subtitle: 'Coins · slimes · reach the flag' }, lives: 3 });
    var map = CV.tilemap.create({ tileSize: 80, data: CV.tilemap.generate.platformer(90, 14, { seed: 7, difficulty: 0.4 }) });
    game.useTilemap(map);
    var at = function (c) { return map.toWorld(c.col, c.row); };
    var art = { coin: CV.sprites.make('coin'), slime: CV.sprites.make('slime'), flag: CV.sprites.make('flag') };
    CV.onDraw(function () { CV.draw.sky(['#5bb8f5', '#d6f1ff']); }, -1500);
    var start = at(map.find(3)[0]);
    CV.lib.platformerPlayer({ game: game, x: start.x, y: start.y, sprite: 'hero', doubleJump: true });
    function level() {
      map.find(5).forEach(function (c) { var p = at(c); game.add({ tag: 'coin', x: p.x, y: p.y, r: 26, sensor: true, static: true, sprite: art.coin }); });
      map.find(6).forEach(function (c) { var p = at(c); var e = game.add({ tag: 'enemy', x: p.x, y: p.y, w: 68, h: 54, solid: false, sprite: art.slime }); CV.ai.walker(e, { speed: 120 }); });
      var g = at(map.find(4)[0]);
      game.add({ tag: 'goal', x: g.x, y: g.y - 40, w: 64, h: 160, sensor: true, static: true, sprite: art.flag });
    }
    level();
    game.on('restart', level);
  `,
};

const topDownShooterKit: SeedShortcut = {
  seedVersion: 1,
  name: 'topDownShooterKit',
  kind: 'code',
  title: 'Top-down arena shooter kit (waves, auto-aim, juice)',
  description: 'A complete arena shooter core: a player with top-down movement that aims at the nearest enemy (or the mouse) and fires (auto-fire on by default for touch), enemies that spawn in growing waves from the edges and chase, bullets, explosions, screen shake, score popups, wave banner and HUD. Restart-safe.',
  whenToUse: 'Arcade shooters, survival "bullet heaven" games, twin-stick prototypes, space or zombie arenas, quick playable game demos for phones.',
  tags: ['game', 'shooter', 'top-down', 'arcade', 'waves', 'enemies', 'twin-stick'],
  params: js`
    game: existing CV.game (default: creates one with screens, 3 lives and a fire button)
    title, subtitle, lives: title-screen text and lives when it creates the game (default 'Neon Arena', 3)
    playerSprite / enemySprite / bulletSprite: SpriteKind, asset name or null (defaults 'robot', 'slime', 'bullet')
    accent: player/bullet color (default '#7df9ff'); enemyColor (default '#ff5d73')
    speed: player speed (default 620); health: player hit points (default 5)
    fireRate: shots per second (default 6); autoFire: true (default true)
    waveSize: enemies in wave 1 (default 4, +2 per wave); enemySpeed: base chase speed (default 170)
    background: true — draw a glowing arena floor (default true)
    returns { game, player, state { wave, kills }, onSetup(fn), destroy() }
  `,
  content: js`
    function topDownShooterKit(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var game = opts.game || CV.game.create({ screens: { title: opts.title || 'Neon Arena', subtitle: opts.subtitle || 'Move · shoot · survive every wave' }, lives: Math.max(1, Math.round(num(opts.lives, 3))), buttons: ['fire'] });
      var accent = opts.accent || '#7df9ff', enemyColor = opts.enemyColor || '#ff5d73';
      function art(v, fallback, o) {
        if (v === null) return undefined;
        var s = v === undefined ? fallback : v;
        if (typeof s !== 'string') return s;
        if (CV.assets.has(s)) return s;
        try { return CV.sprites.make(s, o); } catch (err) { return undefined; }
      }
      var sprites = { player: art(opts.playerSprite, 'robot', { color: accent }), enemy: art(opts.enemySprite, 'slime', { color: enemyColor }), bolt: art(opts.bulletSprite, 'bullet', { color: accent }) };
      var fireRate = Math.max(1, num(opts.fireRate, 6));
      var autoFire = opts.autoFire !== false;
      var waveSize = Math.max(1, Math.round(num(opts.waveSize, 4)));
      var enemySpeed = num(opts.enemySpeed, 170);
      var state = { wave: 0, kills: 0 };
      var hooks = [];
      var player = null;
      var rng = CV.rng('topDownShooterKit');
      var boom = CV.particles('explosion', { autoStart: false, layer: 'world', z: 50 });
      if (opts.background !== false) {
        CV.onDraw(function (ctx, t) {
          var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
          CV.draw.rect(0, 0, W, H, { fill: CV.draw.radialGradient(W / 2, H / 2, 0, Math.max(W, H) * 0.7, ['#1a1f3a', '#080a14']) });
          ctx.save();
          ctx.strokeStyle = CV.color.alpha(accent, 0.08);
          ctx.lineWidth = 2 * u;
          ctx.beginPath();
          for (var x = 0; x <= W; x += 120 * u) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
          for (var y = 0; y <= H; y += 120 * u) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
          ctx.stroke();
          ctx.restore();
          CV.draw.rect(8 * u, 8 * u, W - 16 * u, H - 16 * u, { stroke: CV.color.alpha(accent, 0.35 + 0.1 * Math.sin(t * 2)), lineWidth: 4 * u, glow: { color: accent, blur: 20 * u } });
        }, -1500);
      }
      function norm(x, y) { var l = Math.sqrt(x * x + y * y) || 1; return { x: x / l, y: y / l }; }

      function shoot(from, aim) {
        var b = game.add({ tag: 'bullet', x: from.x + aim.x * 60, y: from.y + aim.y * 60, r: 14, sensor: true, gravityScale: 0, vx: aim.x * 1500, vy: aim.y * 1500, color: accent, sprite: sprites.bolt });
        b.on('overlap', function (o) {
          if (!o || o.tag !== 'enemy' || o.destroyed || b.destroyed) return;
          o.damage(1, b);
          b.destroy();
        });
        if (CV.audio) CV.audio.sfx('laser', { volume: 0.16, pitch: 1 + rng.float(-0.05, 0.05) });
      }

      function watch(ent) {
        ent.on('destroy', function (o, info) {
          if (!info || info.reason !== 'health') return;
          state.kills++;
          game.score += 10 * state.wave;
          CV.hud.popup('+' + 10 * state.wave, ent.x, ent.y - 40, { color: accent });
          boom.x = ent.x;
          boom.y = ent.y;
          boom.burst(18);
          game.camera.shake(7, 0.15);
          if (CV.audio) CV.audio.sfx('explosion', { volume: 0.3 });
        });
      }

      function spawnWave() {
        state.wave++;
        var st = CV.current, W = st.width, H = st.height;
        var n = waveSize + (state.wave - 1) * 2;
        CV.hud.message('WAVE ' + state.wave, 1.2, { color: accent, size: 110 });
        if (CV.audio) CV.audio.sfx('alarm', { volume: 0.25 });
        for (var i = 0; i < n; i++) {
          var side = i % 4, f = rng.float(0.1, 0.9);
          var x = side === 0 ? W * f : side === 1 ? W - 90 : side === 2 ? W * f : 90;
          var y = side === 0 ? 90 : side === 1 ? H * f : side === 2 ? H - 90 : H * f;
          var e = game.add({ tag: 'enemy', x: x, y: y, w: 76, h: 64, health: 1 + Math.floor(state.wave / 3), color: enemyColor, sprite: sprites.enemy });
          CV.ai.chase(e, player, { speed: enemySpeed + state.wave * 18 + rng.float(-20, 30), range: 5000 });
          watch(e);
        }
      }

      function setup() {
        var st = CV.current, W = st.width, H = st.height, T = 60;
        state.wave = 0;
        state.kills = 0;
        [[W / 2, -T / 2, W + T * 2, T], [W / 2, H + T / 2, W + T * 2, T], [-T / 2, H / 2, T, H], [W + T / 2, H / 2, T, H]].forEach(function (w) {
          game.add({ tag: 'wall', x: w[0], y: w[1], w: w[2], h: w[3], static: true, draw: function () {} });
        });
        player = game.add({ tag: 'player', x: W / 2, y: H / 2, w: 84, h: 92, health: Math.max(1, Math.round(num(opts.health, 5))), color: accent, sprite: sprites.player });
        CV.controllers.topdown(player, { speed: num(opts.speed, 620), faceMovement: false });
        var aim = { x: 1, y: 0 }, cool = 0, breather = 0.8;
        game.onUpdate(function (dt) {
          if (!player || player.destroyed) return;
          var foes = game.find('enemy'), target = null, best = Infinity;
          for (var i = 0; i < foes.length; i++) {
            var dx = foes[i].x - player.x, dy = foes[i].y - player.y, d = dx * dx + dy * dy;
            if (d < best) { best = d; target = foes[i]; }
          }
          var ptr = CV.input.pointer;
          if (ptr.down && !CV.input.touch) aim = norm(ptr.worldX - player.x, ptr.worldY - player.y);
          else if (target) aim = norm(target.x - player.x, target.y - player.y);
          cool -= dt;
          if ((CV.input.action('fire') || (autoFire && target)) && cool <= 0) { cool = 1 / fireRate; shoot(player, aim); }
          var shots = game.find('bullet');
          for (var s = 0; s < shots.length; s++) {
            var b = shots[s];
            if (b.x < -80 || b.y < -80 || b.x > W + 80 || b.y > H + 80) b.destroy();
          }
          if (!foes.length) { breather -= dt; if (breather <= 0) { spawnWave(); breather = 1.4; } }
          CV.hud.text('wave', 'WAVE ' + Math.max(1, state.wave), { anchor: 'tr', size: 38, color: accent });
        });
        player.on('overlap', function (o) { if (o && o.tag === 'enemy') player.damage(1, o); });
        player.on('collide', function (o) { if (o && o.tag === 'enemy') player.damage(1, o); });
        for (var h = 0; h < hooks.length; h++) hooks[h](player, state);
      }
      setup();
      game.on('restart', setup);
      return {
        game: game,
        get player() { return player; },
        state: state,
        onSetup: function (fn) { if (typeof fn === 'function') { hooks.push(fn); if (player) fn(player, state); } },
        destroy: function () { if (player) player.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9', background: '#080a14' });
    var kit = CV.lib.topDownShooterKit({ title: 'Neon Arena', accent: '#7df9ff', enemyColor: '#ff5d73' });
    kit.onSetup(function (player) { CV.hud.text('hint', 'Move with WASD / stick — firing is automatic', { anchor: 'bottom', size: 30 }); });
  `,
};

const endlessRunnerKit: SeedShortcut = {
  seedVersion: 1,
  name: 'endlessRunnerKit',
  kind: 'code',
  title: 'Endless runner kit (auto-run, gaps, obstacles, coins, parallax)',
  description: 'A complete one-button endless runner: the runner speeds up over time, procedural ground with gaps, crates to jump and flyers to slide under, coin arcs, distance HUD with a saved best, and a themed parallax backdrop (sunset, day, night, desert). Restart-safe.',
  whenToUse: 'Hyper-casual phone games, "tap to jump" mini games, playable ads, game-jam prototypes, a runner level inside a bigger story.',
  tags: ['game', 'runner', 'endless', 'one-button', 'hyper-casual', 'procedural', 'mobile'],
  params: js`
    game: existing CV.game (default: creates one with title screens)
    title, subtitle: title-screen text when it creates the game (default 'Dash Dog')
    theme: 'sunset' | 'day' | 'night' | 'desert' (default 'sunset')
    runner / obstacle / flyer / coin: SpriteKind, asset name or null (defaults 'dog', 'crate', 'bat', 'coin')
    speed: start speed (default 720); accelerate: speed gain per second (default 9)
    floor: ground top in design units (default 82% of the stage height)
    seed: level seed (default 5)
    returns { game, player, distance(), best(), destroy() }
  `,
  content: js`
    function endlessRunnerKit(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      var game = opts.game || CV.game.create({ screens: { title: opts.title || 'Dash Dog', subtitle: opts.subtitle || 'Tap to jump · swipe down to slide' } });
      function art(v, fallback) {
        if (v === null) return undefined;
        var s = v === undefined ? fallback : v;
        if (typeof s !== 'string') return s;
        if (CV.assets.has(s)) return s;
        try { return CV.sprites.make(s); } catch (err) { return undefined; }
      }
      var sprites = { runner: art(opts.runner, 'dog'), obstacle: art(opts.obstacle, 'crate'), flyer: art(opts.flyer, 'bat'), coin: art(opts.coin, 'coin') };
      var THEMES = {
        sunset: { sky: ['#ff9e7a', '#ffd9a8'], sun: '#fff3c4', hills: ['#e0887a', '#b9636b'], dirt: '#8a5a3b', grass: '#6fcf5c', grassDark: '#4fae45' },
        day: { sky: ['#5bb8f5', '#d6f1ff'], sun: '#fffbe0', hills: ['#a5dca0', '#74c27a'], dirt: '#7a5236', grass: '#5ccf5c', grassDark: '#3fa845' },
        night: { sky: ['#0b1433', '#2a3a6b'], sun: '#f1efe4', hills: ['#22305a', '#162043'], dirt: '#3a2d3f', grass: '#3f7f6a', grassDark: '#2f6655' },
        desert: { sky: ['#f6b26b', '#fde3a7'], sun: '#fff7da', hills: ['#e3a35f', '#c97f45'], dirt: '#b7773f', grass: '#e9c27a', grassDark: '#d2a659' }
      };
      var TH = THEMES[opts.theme] || THEMES.sunset;
      var speed = num(opts.speed, 720), accelerate = num(opts.accelerate, 9);
      var player = null;
      var startX = 300;
      CV.onDraw(function (ctx) {
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var FLOOR = num(opts.floor, H * 0.82);
        CV.draw.sky(TH.sky);
        CV.draw.circle(W * 0.75, H * 0.3, 130 * u, { fill: TH.sun, glow: { color: TH.sun, blur: 60 * u } });
        var cam = CV.camera.x;
        for (var k = 0; k < 2; k++) {
          var par = k === 0 ? 0.1 : 0.25, h = (k === 0 ? 330 : 230) * u, w = (k === 0 ? 520 : 360) * u;
          ctx.fillStyle = TH.hills[k];
          ctx.beginPath();
          ctx.moveTo(0, H);
          for (var x = -w; x < W + w; x += w / 2) {
            var i = Math.floor((x + cam * par) / (w / 2));
            var px = x - ((cam * par) % (w / 2));
            var r = Math.sin(i * 12.9898 + k * 7.1) * 43758.5453;
            ctx.lineTo(px, FLOOR - h * (0.55 + 0.45 * (r - Math.floor(r))));
          }
          ctx.lineTo(W, H);
          ctx.closePath();
          ctx.fill();
        }
      }, -1500);
      function drawGround(ctx, e) {
        ctx.fillStyle = TH.dirt;
        ctx.fillRect(-e.w / 2, -e.h / 2, e.w, e.h);
        ctx.fillStyle = TH.grass;
        ctx.fillRect(-e.w / 2, -e.h / 2, e.w, 26);
        ctx.fillStyle = TH.grassDark;
        ctx.fillRect(-e.w / 2, -e.h / 2 + 26, e.w, 8);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        for (var x = -e.w / 2 + 40; x < e.w / 2; x += 120) ctx.fillRect(x, -e.h / 2 + 60, 46, 14);
      }
      function setup() {
        var st = CV.current, H = st.height;
        var FLOOR = num(opts.floor, H * 0.82);
        player = game.add({ tag: 'player', x: startX, y: FLOOR - 50, w: 104, h: 84, sprite: sprites.runner });
        CV.controllers.runner(player, { speed: speed, accelerate: accelerate });
        var rng = CV.rng('endlessRunnerKit:' + (opts.seed == null ? 5 : opts.seed));
        var nextX = -400;
        function build(upTo) {
          while (nextX < upTo) {
            var len = rng.int(9, 16) * 100;
            game.add({ tag: 'ground', x: nextX + len / 2, y: FLOOR + 100, w: len, h: 200, static: true, draw: drawGround });
            for (var x = nextX + 700; x < nextX + len - 400; x += rng.int(6, 9) * 100) {
              if (nextX < 600) break;
              if (rng.chance(0.55)) game.add({ tag: 'crate', x: x, y: FLOOR - 45, w: 90, h: 90, static: true, sprite: sprites.obstacle });
              else game.add({ tag: 'flyer', x: x, y: FLOOR - 112, w: 90, h: 60, static: true, sensor: true, sprite: sprites.flyer });
              for (var c = 0; c < 3; c++) game.add({ tag: 'coin', x: x - 100 + c * 100, y: FLOOR - 270 - Math.sin((c / 2) * Math.PI) * 60, r: 26, sensor: true, static: true, sprite: sprites.coin });
            }
            nextX += len + (nextX > 600 && rng.chance(0.45) ? rng.int(2, 3) * 100 : 0);
          }
        }
        build(4000);
        game.onUpdate(function () {
          if (!player || player.destroyed) return;
          build(player.x + 3000);
          var m = Math.max(0, Math.floor((player.x - startX) / 100));
          if (m > CV.save.get('runnerBest', 0)) CV.save.set('runnerBest', m);
          CV.hud.text('distance', m + ' m', { anchor: 'top', size: 46 });
          CV.hud.text('best', 'BEST ' + CV.save.get('runnerBest', 0) + ' m', { anchor: 'tr', size: 28 });
        });
        player.on('overlap', function (other) {
          if (!other || other.destroyed) return;
          if (other.tag === 'coin') {
            other.destroy();
            game.score += 1;
            if (CV.audio) CV.audio.sfx('coin', { volume: 0.4 });
          } else if (other.tag === 'flyer') {
            player.destroy();
          }
        });
        player.on('collide', function (other, info) {
          if (other && other.tag === 'crate' && (!info || info.side !== 'bottom')) player.destroy();
        });
      }
      setup();
      game.on('restart', setup);
      return {
        game: game,
        get player() { return player; },
        distance: function () { return player ? Math.max(0, Math.floor((player.x - startX) / 100)) : 0; },
        best: function () { return CV.save.get('runnerBest', 0); },
        destroy: function () { if (player) player.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.lib.endlessRunnerKit({ theme: 'sunset', title: 'Dash Dog', speed: 760 });
  `,
};

const dialogueBox: SeedShortcut = {
  seedVersion: 1,
  name: 'dialogueBox',
  kind: 'code',
  title: 'Dialogue box (typewriter text, speaker names, portraits, blips)',
  description: 'RPG / visual-novel dialogue: a box slides up, the speaker name plate and portrait appear, text types out with soft voice blips, then the next line follows. Timed automatically for videos, or advanced by tap/Space/Enter in games (first tap completes the line). Three looks: rpg, vn and comic.',
  whenToUse: 'Story games, cutscenes, tutorials and NPC conversations, visual novels, explainer characters talking, comic-style story reels.',
  tags: ['dialogue', 'text', 'rpg', 'visual-novel', 'typewriter', 'story', 'game', 'ui'],
  params: js`
    lines: [{ speaker?, text, color?, portrait? (SpriteKind, asset name or color) }] (default sample)
    mode: 'auto' (timed) | 'tap' (wait for input) (default 'auto')
    at: seconds — start in auto mode (default 0.3); cps: characters per second (default 34)
    hold: extra seconds a finished line stays in auto mode (default 1.1 + 0.025 per character)
    style: 'rpg' | 'vn' | 'comic' (default 'rpg'); accent: name plate color (default '#ffcf5a')
    sound: true — typing blips (default true)
    returns { node, endTime, index(t), next(), onEnd(fn), destroy() }
  `,
  content: js`
    function dialogueBox(opts) {
      opts = opts || {};
      function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
      function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
      var lines = (Array.isArray(opts.lines) && opts.lines.length ? opts.lines : [
        { speaker: 'Mira', text: 'You came back! I was starting to think the storm got you.', portrait: 'wizard' },
        { speaker: 'Theo', text: 'Almost did. But I found the old lighthouse key.', portrait: 'knight', color: '#7df9ff' }
      ]).map(function (l) { return { speaker: l && l.speaker ? String(l.speaker) : '', text: String(l && l.text != null ? l.text : ''), color: l && l.color, portrait: l && l.portrait }; });
      var mode = opts.mode === 'tap' ? 'tap' : 'auto';
      var cps = Math.max(4, num(opts.cps, 34));
      var accent = opts.accent || '#ffcf5a';
      var STYLES = {
        rpg: { box: 'rgba(12,16,38,0.92)', border: '#e8ecff', ink: '#ffffff', font: "'Press Start 2P', 'VT323', monospace", size: 30, radius: 10, plate: accent, plateInk: '#1a1426' },
        vn: { box: 'rgba(20,18,30,0.72)', border: 'rgba(255,255,255,0.25)', ink: '#ffffff', font: "'Nunito', 'Inter', system-ui, sans-serif", size: 40, radius: 28, plate: accent, plateInk: '#1a1426' },
        comic: { box: '#ffffff', border: '#111111', ink: '#111111', font: "'Comic Neue', 'Bangers', 'Comic Sans MS', cursive", size: 42, radius: 34, plate: accent, plateInk: '#111111' }
      };
      var S = STYLES[opts.style] || STYLES.rpg;
      var at = num(opts.at, 0.3);
      var timing = [], tt = at;
      for (var i = 0; i < lines.length; i++) {
        var typeDur = lines[i].text.length / cps;
        var hold = opts.hold != null ? num(opts.hold, 1.2) : 1.1 + lines[i].text.length * 0.025;
        timing.push({ start: tt, typed: tt + 0.35 + typeDur, end: tt + 0.35 + typeDur + hold });
        tt += 0.35 + typeDur + hold;
      }
      var endTime = tt;
      var ended = [], endFired = false;
      var portraits = {};
      function portraitOf(p) {
        if (!p || typeof p !== 'string' || p.charAt(0) === '#') return null;
        if (portraits[p] !== undefined) return portraits[p];
        var v = null;
        if (CV.assets.has(p)) v = { asset: p };
        else { try { v = { sheet: CV.sprites.make(p) }; } catch (err) { v = null; } }
        portraits[p] = v;
        return v;
      }
      if (mode === 'auto' && opts.sound !== false && CV.audio) {
        try {
          var count = 0;
          for (var li = 0; li < lines.length && count < 400; li++) {
            for (var c = 0; c < lines[li].text.length && count < 400; c += 3) {
              if (lines[li].text.charAt(c) === ' ') continue;
              CV.audio.sfx('blip', { at: timing[li].start + 0.35 + c / cps, volume: 0.12, pitch: lines[li].color ? 1.2 : 0.95 });
              count++;
            }
          }
        } catch (err) { /* audio optional */ }
      }
      // tap mode state
      var cur = 0, lineStart = null, forced = false;
      var outCubic = CV.ease.get('outCubic'), outBack = CV.ease.get('outBack');
      function advance() {
        var now = CV.clock.time;
        if (lineStart === null) { lineStart = now; return; }
        var typedAt = lineStart + 0.35 + lines[cur].text.length / cps;
        if (now < typedAt && !forced) { forced = true; return; }
        if (cur < lines.length - 1) { cur++; lineStart = now; forced = false; }
        else if (!endFired) { endFired = true; cur = lines.length; ended.forEach(function (fn) { fn(); }); }
      }
      function current(t) {
        if (mode === 'auto') {
          for (var k = 0; k < timing.length; k++) if (t >= timing[k].start && t < timing[k].end) return { i: k, local: t - timing[k].start, closing: k === timing.length - 1 ? clamp01((t - (timing[k].end - 0.3)) / 0.3) : 0 };
          if (t >= endTime && !endFired) { endFired = true; ended.forEach(function (fn) { fn(); }); }
          return null;
        }
        if (lineStart === null || cur >= lines.length) return null;
        var local = t - lineStart;
        if (forced) local = Math.max(local, 0.35 + lines[cur].text.length / cps);
        return { i: cur, local: local, closing: 0 };
      }
      function update() {
        if (mode !== 'tap') return;
        if (lineStart === null) { lineStart = CV.clock.time; return; }
        var tapped = (CV.input && (CV.input.tap || CV.input.actionPressed('action') || CV.input.pressed('Space') || CV.input.pressed('Enter')));
        if (tapped) {
          advance();
          if (opts.sound !== false && CV.audio) CV.audio.sfx('select', { volume: 0.2 });
        }
      }
      var blipAt = -1;

      function draw(ctx, t) {
        var c = current(t);
        if (!c) return;
        var st = CV.current, W = st.width, H = st.height, u = Math.min(W, H) / 1080;
        var L = lines[c.i];
        var appear = c.i === 0 ? outBack(clamp01(c.local / 0.35)) : 1;
        var close = c.closing;
        var portrait = portraitOf(L.portrait);
        var margin = W * 0.05, boxH = (W > H ? 250 : 330) * u, boxW = W - margin * 2;
        var bx = margin, by = H - boxH - margin * 0.8 + (1 - appear) * 120 * u + close * 120 * u;
        ctx.save();
        ctx.globalAlpha *= clamp01(appear) * (1 - close);
        CV.draw.roundRect(bx, by, boxW, boxH, S.radius * u, { fill: S.box, stroke: S.border, lineWidth: (opts.style === 'comic' ? 6 : 4) * u, shadow: { color: 'rgba(0,0,0,0.35)', blur: 30 * u, y: 10 * u } });
        if (opts.style === 'comic') CV.draw.polygon([{ x: bx + 120 * u, y: by }, { x: bx + 170 * u, y: by - 50 * u }, { x: bx + 200 * u, y: by }], { fill: S.box, stroke: S.border, lineWidth: 6 * u });
        var pad = 36 * u, textX = bx + pad;
        if (portrait || (L.portrait && String(L.portrait).charAt(0) === '#')) {
          var ps = boxH - pad * 1.4, px = bx + pad * 0.7, py = by + pad * 0.7;
          CV.draw.roundRect(px, py, ps, ps, 16 * u, { fill: L.portrait && String(L.portrait).charAt(0) === '#' ? L.portrait : 'rgba(255,255,255,0.08)', stroke: L.color || S.plate, lineWidth: 4 * u });
          if (portrait && portrait.asset) CV.draw.image(portrait.asset, px + ps / 2, py + ps / 2, ps * 0.9, ps * 0.9, { fit: 'contain', anchor: 'center' });
          else if (portrait && portrait.sheet && portrait.sheet.canvas) {
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            var sh = portrait.sheet, sc = Math.min((ps * 0.8) / sh.frameWidth, (ps * 0.8) / sh.frameHeight);
            var bob = Math.sin(t * 6) * 3 * u * (c.local < 0.35 + L.text.length / cps ? 1 : 0);
            ctx.drawImage(sh.canvas, 0, 0, sh.frameWidth, sh.frameHeight, px + ps / 2 - sh.frameWidth * sc / 2, py + ps / 2 - sh.frameHeight * sc / 2 + bob, sh.frameWidth * sc, sh.frameHeight * sc);
            ctx.restore();
          }
          textX = px + ps + pad * 0.8;
        }
        if (L.speaker) {
          var ns = { font: S.font, size: S.size * 0.8 * u, weight: 800, color: S.plateInk, baseline: 'middle' };
          var nw = CV.text.measure(L.speaker, ns).width + 40 * u;
          CV.draw.roundRect(textX - 8 * u, by - 34 * u, nw, 64 * u, 14 * u, { fill: L.color || S.plate, stroke: S.border, lineWidth: 3 * u });
          CV.draw.text(L.speaker, textX + 12 * u, by - 2 * u, ns);
        }
        var shown = Math.max(0, Math.floor((c.local - 0.35) * cps));
        var text = L.text.slice(0, shown);
        CV.draw.text(text, textX, by + pad + (L.speaker ? 18 * u : 0), { font: S.font, size: S.size * u, weight: opts.style === 'rpg' ? 400 : 600, color: S.ink, baseline: 'top', maxWidth: bx + boxW - pad - textX, lineHeight: opts.style === 'rpg' ? 1.7 : 1.35 });
        var done = shown >= L.text.length;
        if (done && (mode === 'tap' || c.i < lines.length - 1)) {
          var bounce = Math.abs(Math.sin(t * 5)) * 8 * u;
          CV.draw.ngon(bx + boxW - pad, by + boxH - pad - bounce, 12 * u, 3, Math.PI / 2, { fill: S.ink });
        }
        if (mode === 'tap' && !done && opts.sound !== false && CV.audio && shown % 3 === 0 && shown !== blipAt) { blipAt = shown; CV.audio.sfx('blip', { volume: 0.12 }); }
        ctx.restore();
      }
      var node = CV.node(draw, { layer: 'ui', z: 80, update: update });
      return {
        node: node,
        endTime: endTime,
        index: function (t) { var c = current(t == null ? CV.clock.time : t); return c ? c.i : -1; },
        next: advance,
        onEnd: function (fn) { if (typeof fn === 'function') ended.push(fn); },
        destroy: function () { node.destroy(); }
      };
    }
  `,
  example: js`
    CV.stage({ aspect: '16:9' });
    CV.duration(10);
    CV.lib.parallaxLandscape({ preset: 'dawn', speed: 20, birds: false });
    var talk = CV.lib.dialogueBox({
      style: 'rpg',
      lines: [
        { speaker: 'Mira', text: 'The bridge is out. We will have to cross the ridge before nightfall.', portrait: 'wizard' },
        { speaker: 'Theo', text: 'Then we leave now. Grab the lantern!', portrait: 'knight', color: '#7df9ff' }
      ]
    });
    talk.onEnd(function () { CV.debug.log('dialogue finished'); });
  `,
};

export const GAME_SEEDS: SeedShortcut[] = [platformerPlayer, topDownShooterKit, endlessRunnerKit, dialogueBox];
