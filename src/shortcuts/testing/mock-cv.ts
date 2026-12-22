/**
 * A strict, headless stand-in for the CV runtime (runtime/src/api.ts) used to execute built-in
 * code shortcuts and templates in vitest. It does not render; it checks that code calls the
 * API with sane arguments (finite numbers, strings where text is expected), keeps canvas
 * save/restore balanced and never throws — the real runtime check runs in a browser via
 * tests/shortcuts/validate-seeds.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Fn = (...args: any[]) => any;

export interface MockRun {
  CV: any;
  problems: string[];
  /** Advance the virtual clock, running timers, updates, draws of nodes and onDraw handlers. */
  step(seconds: number, fps?: number): void;
  readonly drawCalls: number;
  /** Live handles, to check that a controller's destroy() cleans up after itself. */
  live(): { nodes: number; updates: number; draws: number; timers: number };
  /** Restart every game the way the runtime does (see Game.restart in runtime/src/game/game.ts). */
  restartGames(): void;
}

const ASPECTS: Record<string, [number, number]> = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '21:9': [2520, 1080] };

function finite(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v);
}

function makeRng(seed: number | string = 1) {
  let s = typeof seed === 'number' ? seed >>> 0 || 1 : [...String(seed)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261) || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    seed: typeof seed === 'number' ? seed : 1,
    next,
    float: (a = 0, b = 1) => a + (b - a) * next(),
    int: (a: number, b: number) => Math.floor(a + (b - a + 1) * next()),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)],
    shuffle: <T>(items: T[]) => {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    },
    chance: (p: number) => next() < p,
    gaussian: (m = 0, sd = 1) => m + sd * Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next()),
    sign: () => (next() < 0.5 ? -1 : 1),
    inCircle: (r: number) => {
      const a = next() * Math.PI * 2;
      const d = Math.sqrt(next()) * r;
      return { x: Math.cos(a) * d, y: Math.sin(a) * d };
    },
    inRect: (w: number, h: number) => ({ x: next() * w, y: next() * h }),
  };
  return rng;
}

const EASE_NAMES = [
  'linear', 'inQuad', 'outQuad', 'inOutQuad', 'inCubic', 'outCubic', 'inOutCubic', 'inQuart', 'outQuart', 'inOutQuart', 'inQuint', 'outQuint', 'inOutQuint',
  'inSine', 'outSine', 'inOutSine', 'inExpo', 'outExpo', 'inOutExpo', 'inCirc', 'outCirc', 'inOutCirc', 'inBack', 'outBack', 'inOutBack', 'inElastic', 'outElastic',
  'inOutElastic', 'inBounce', 'outBounce', 'inOutBounce',
];

function easeFn(name: string): (t: number) => number {
  const c = (t: number) => Math.max(0, Math.min(1, t));
  const out = (f: (t: number) => number) => (t: number) => 1 - f(1 - c(t));
  const inOut = (f: (t: number) => number) => (t: number) => (c(t) < 0.5 ? f(2 * c(t)) / 2 : 1 - f(2 - 2 * c(t)) / 2);
  const base: Record<string, (t: number) => number> = {
    Quad: (t) => t * t,
    Cubic: (t) => t * t * t,
    Quart: (t) => t ** 4,
    Quint: (t) => t ** 5,
    Sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
    Expo: (t) => (t <= 0 ? 0 : 2 ** (10 * t - 10)),
    Circ: (t) => 1 - Math.sqrt(1 - t * t),
    Back: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
    Elastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3))),
    Bounce: (t) => 1 - out((x) => x * x)(1 - t),
  };
  if (name === 'linear') return (t) => c(t);
  const m = /^(in|out|inOut)(\w+)$/.exec(name);
  if (!m || !base[m[2]]) return (t) => c(t);
  const f = base[m[2]];
  if (m[1] === 'in') return (t) => f(c(t));
  if (m[1] === 'out') return out(f);
  return inOut(f);
}

function parseColor(c: unknown): { r: number; g: number; b: number; a: number } {
  if (typeof c !== 'string') return { r: 0, g: 0, b: 0, a: 1 };
  const hex = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  const rgb = /rgba?\(([^)]+)\)/i.exec(c);
  if (rgb) {
    const p = rgb[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0] || 0, g: p[1] || 0, b: p[2] || 0, a: p.length > 3 ? p[3] : 1 };
  }
  return { r: 128, g: 128, b: 128, a: 1 };
}

const css = (c: { r: number; g: number; b: number; a: number }) => `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${c.a})`;

export function createMockCV(opts: { aspect?: string; three?: boolean; assets?: string[]; mode?: 'headless' | 'interactive' } = {}): MockRun {
  const problems: string[] = [];
  const problem = (msg: string) => {
    if (problems.length < 40 && !problems.includes(msg)) problems.push(msg);
  };
  const nums = (where: string, values: unknown[]) => {
    values.forEach((v, i) => {
      if (v !== undefined && !finite(v)) problem(`${where}: argument ${i + 1} is ${String(v)} (expected a finite number)`);
    });
  };
  let drawCalls = 0;
  const [w0, h0] = ASPECTS[opts.aspect || '16:9'] || ASPECTS['16:9'];
  const assets = new Set(opts.assets || []);

  // ── canvas context ──
  let depth = 0;
  const gradient = () => ({ addColorStop(o: number, col: string) { nums('gradient.addColorStop', [o]); if (typeof col !== 'string') problem('addColorStop color must be a string'); } });
  const ctxTarget: Record<string, any> = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '10px sans-serif', textAlign: 'start',
    textBaseline: 'alphabetic', shadowBlur: 0, shadowColor: 'transparent', shadowOffsetX: 0, shadowOffsetY: 0, lineCap: 'butt', lineJoin: 'miter', filter: 'none',
    imageSmoothingEnabled: true, canvas: { width: w0, height: h0 },
    save() { depth++; },
    restore() { depth--; },
    measureText: (s: string) => ({ width: String(s).length * 10 }),
    createLinearGradient: (...a: number[]) => { nums('createLinearGradient', a); return gradient(); },
    createRadialGradient: (...a: number[]) => { nums('createRadialGradient', a); return gradient(); },
    createPattern: () => ({}),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  for (const m of ['translate', 'rotate', 'scale', 'moveTo', 'lineTo', 'rect', 'fillRect', 'strokeRect', 'clearRect', 'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'setTransform', 'transform', 'fillText', 'strokeText', 'drawImage', 'roundRect']) {
    ctxTarget[m] = (...a: any[]) => {
      drawCalls++;
      nums(`ctx.${m}`, a.filter((x) => typeof x !== 'string' && typeof x !== 'object'));
    };
  }
  for (const m of ['beginPath', 'closePath', 'fill', 'stroke', 'clip', 'setLineDash', 'putImageData', 'resetTransform']) ctxTarget[m] = () => undefined;
  const ctx = new Proxy(ctxTarget, {
    set(t, k, v) {
      if (k === 'globalAlpha' && !finite(v)) problem(`ctx.globalAlpha set to ${String(v)}`);
      t[k as string] = v;
      return true;
    },
  });
  const canvas: any = { width: w0, height: h0, getContext: () => ctx, style: {}, toDataURL: () => 'data:,' };

  // ── stage ──
  const stage: any = {
    canvas, ctx, width: w0, height: h0, cx: w0 / 2, cy: h0 / 2, aspect: w0 / h0, scale: 1, background: '#000', autoClear: true, root: {},
    toStage: (x: number, y: number) => ({ x, y }), clear() {}, resetTransform() {}, composite: () => () => undefined, output: () => canvas, resize() {},
  };
  const setAspect = (aspect: unknown, sw?: number, sh?: number) => {
    const [w, h] = (typeof aspect === 'string' && ASPECTS[aspect]) || [stage.width, stage.height];
    stage.width = finite(sw) ? sw : w;
    stage.height = finite(sh) ? sh : h;
    stage.cx = stage.width / 2;
    stage.cy = stage.height / 2;
    stage.aspect = stage.width / stage.height;
  };

  // ── loop ──
  const clock: any = {
    time: 0, dt: 1 / 30, frame: 0, playing: true, rate: 1, duration: undefined as number | undefined, loop: true, virtual: true,
    play() {}, pause() {}, toggle() {}, seek(t: number) { clock.time = t; }, restart() { clock.time = 0; },
  };
  const updates: { fn: Fn; order: number }[] = [];
  const draws: { fn: Fn; order: number }[] = [];
  type Timer = { at: number; fn: Fn; every?: number; dead?: boolean };
  const timers: Timer[] = [];
  const nodes: any[] = [];
  const off = (list: any[], item: any) => () => {
    const i = list.indexOf(item);
    if (i >= 0) list.splice(i, 1);
  };

  function makeNode(drawFn?: Fn, o: any = {}): any {
    const n: any = {
      x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, alpha: 1, visible: true, z: 0, destroyed: false, layer: 'world',
      get scale() { return n.scaleX; },
      set scale(v: number) { n.scaleX = v; n.scaleY = v; },
      draw: drawFn || (() => undefined),
      destroy() { n.destroyed = true; },
    };
    for (const k of ['x', 'y', 'rotation', 'scale', 'alpha', 'z']) if (o[k] !== undefined) n[k] = o[k];
    if (o.layer) n.layer = o.layer;
    if (typeof o.update === 'function') n.update = o.update;
    nodes.push(n);
    return n;
  }

  // ── 2D drawing ──
  const styleCheck = (where: string, style: any) => {
    if (!style || typeof style !== 'object') return;
    for (const k of ['lineWidth', 'alpha', 'size', 'letterSpacing', 'maxWidth', 'lineHeight']) if (style[k] !== undefined && !finite(style[k])) problem(`${where}: style.${k} is ${String(style[k])}`);
    if (style.glow && !finite(style.glow.blur)) problem(`${where}: glow.blur is ${String(style.glow.blur)}`);
    if (style.shadow && !finite(style.shadow.blur)) problem(`${where}: shadow.blur is ${String(style.shadow.blur)}`);
  };
  const shapeFn = (name: string, numeric: number) => (...a: any[]) => {
    drawCalls++;
    nums(`CV.draw.${name}`, a.slice(0, numeric));
    styleCheck(`CV.draw.${name}`, a[a.length - 1]);
  };
  const measure = (str: unknown, style: any = {}) => {
    if (typeof str !== 'string' && typeof str !== 'number') problem(`text: expected a string, got ${typeof str}`);
    const size = finite(style?.size) ? style.size : 64;
    const s = String(str ?? '');
    return { width: s.length * size * 0.55 + Math.max(0, s.length - 1) * (style?.letterSpacing || 0), height: size * 1.2, lines: s.split('\n') };
  };
  const draw: any = {
    rect: shapeFn('rect', 4), roundRect: shapeFn('roundRect', 5), circle: shapeFn('circle', 3), ellipse: shapeFn('ellipse', 4), line: shapeFn('line', 4),
    ngon: shapeFn('ngon', 4), star: shapeFn('star', 5), arc: shapeFn('arc', 5),
    polyline: (pts: any[], st: any) => { drawCalls++; if (!Array.isArray(pts)) problem('polyline: points must be an array'); else pts.forEach((p) => nums('polyline point', [p?.x, p?.y])); styleCheck('polyline', st); },
    polygon: (pts: any[], st: any) => { drawCalls++; if (!Array.isArray(pts)) problem('polygon: points must be an array'); else pts.forEach((p) => nums('polygon point', [p?.x, p?.y])); styleCheck('polygon', st); },
    path: (d: unknown, st: any) => { drawCalls++; if (typeof d !== 'string') problem('path: d must be a string'); styleCheck('path', st); },
    text: (str: unknown, x: number, y: number, style: any) => { drawCalls++; nums('CV.draw.text', [x, y]); styleCheck('CV.draw.text', style); return measure(str, style); },
    image: (src: unknown, ...a: any[]) => { drawCalls++; nums('CV.draw.image', a.filter((v) => typeof v === 'number' || v === undefined).slice(0, 4)); if (typeof src === 'string' && !assets.has(src)) problem(`CV.draw.image: asset "${src}" does not exist (check CV.assets.has first)`); },
    linearGradient: (...a: any[]) => { nums('linearGradient', a.slice(0, 4)); if (!Array.isArray(a[4])) problem('linearGradient: stops must be an array'); return gradient(); },
    radialGradient: (...a: any[]) => { nums('radialGradient', a.slice(0, 4)); if (!Array.isArray(a[4])) problem('radialGradient: stops must be an array'); return gradient(); },
    sky: (stops: unknown) => { drawCalls++; if (!Array.isArray(stops)) problem('sky: stops must be an array'); },
    vignette: (s?: number) => { nums('vignette', [s]); },
    grain: (a?: number) => { nums('grain', [a]); },
    with: (o: any, fn: Fn) => { nums('draw.with', [o?.x, o?.y, o?.rotation, o?.scale, o?.alpha]); const d = depth; fn(ctx); if (depth !== d) problem('draw.with callback left save/restore unbalanced'); },
  };

  const color = {
    parse: parseColor,
    css,
    mix: (a: string, b: string, t: number) => { nums('color.mix', [t]); const A = parseColor(a), B = parseColor(b); return css({ r: A.r + (B.r - A.r) * t, g: A.g + (B.g - A.g) * t, b: A.b + (B.b - A.b) * t, a: A.a + (B.a - A.a) * t }); },
    lighten: (c: string, a: number) => { nums('color.lighten', [a]); return c; },
    darken: (c: string, a: number) => { nums('color.darken', [a]); return c; },
    saturate: (c: string, a: number) => { nums('color.saturate', [a]); return c; },
    alpha: (c: string, a: number) => { nums('color.alpha', [a]); return css({ ...parseColor(c), a }); },
    hsl: (h: number, s: number, l: number, a?: number) => { nums('color.hsl', [h, s, l, a]); return `hsla(${h},${s}%,${l}%,${a ?? 1})`; },
    ramp: (stops: string[]) => { if (!Array.isArray(stops) || !stops.length) problem('color.ramp needs stops'); return (t: number) => { nums('ramp()', [t]); return stops[Math.min(stops.length - 1, Math.max(0, Math.round(t * (stops.length - 1))))]; }; },
    palette: (name: string) => ['#111111', '#ff5e5b', '#00cecb', '#ffd23f', '#3d5a80', name ? '#ffffff' : '#000000'],
    palettes: {},
    random: () => '#888888',
  };

  const noise2 = (x: number, y: number) => { nums('noise', [x, y]); return Math.sin(x * 1.7 + Math.cos(y * 1.3) * 2.1) * Math.cos(y * 0.9 - x * 0.4); };
  const noise = {
    seed() {},
    simplex2: noise2,
    simplex3: (x: number, y: number, z: number) => noise2(x + z * 0.7, y - z * 0.3),
    fbm2: (x: number, y: number) => noise2(x, y) * 0.8,
    fbm3: (x: number, y: number, z: number) => noise2(x + z, y) * 0.8,
    ridged2: (x: number, y: number) => Math.abs(noise2(x, y)),
    curl2: (x: number, y: number) => ({ x: noise2(y, x), y: -noise2(x, y) }),
    worley2: (x: number, y: number) => Math.abs(noise2(x * 2, y * 2)),
  };

  const math = {
    TAU: Math.PI * 2,
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    clamp: (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)),
    map: (v: number, a: number, b: number, c: number, d: number, cl?: boolean) => { let t = (v - a) / (b - a); if (cl) t = Math.max(0, Math.min(1, t)); return c + (d - c) * t; },
    norm: (v: number, a: number, b: number) => (v - a) / (b - a),
    smoothstep: (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); },
    fract: (x: number) => x - Math.floor(x),
    mod: (a: number, n: number) => ((a % n) + n) % n,
    wrap: (v: number, a: number, b: number) => a + ((((v - a) % (b - a)) + (b - a)) % (b - a)),
    pingpong: (t: number, l: number) => l - Math.abs((((t % (2 * l)) + 2 * l) % (2 * l)) - l),
    damp: (a: number, b: number, l: number, dt: number) => a + (b - a) * (1 - Math.exp(-l * dt)),
    approach: (v: number, t: number, s: number) => (v < t ? Math.min(t, v + s) : Math.max(t, v - s)),
    dist: (a: number, b: number, c: number, d: number) => Math.hypot(c - a, d - b),
    angle: (a: number, b: number, c: number, d: number) => Math.atan2(d - b, c - a),
    rad: (d: number) => (d * Math.PI) / 180,
    deg: (r: number) => (r * 180) / Math.PI,
    vec2: {
      add: (a: any, b: any) => ({ x: a.x + b.x, y: a.y + b.y }),
      sub: (a: any, b: any) => ({ x: a.x - b.x, y: a.y - b.y }),
      scale: (a: any, s: number) => ({ x: a.x * s, y: a.y * s }),
      len: (a: any) => Math.hypot(a.x, a.y),
      norm: (a: any) => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; },
      dot: (a: any, b: any) => a.x * b.x + a.y * b.y,
      rotate: (a: any, r: number) => ({ x: a.x * Math.cos(r) - a.y * Math.sin(r), y: a.x * Math.sin(r) + a.y * Math.cos(r) }),
      lerp: (a: any, b: any, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }),
      fromAngle: (r: number, l = 1) => ({ x: Math.cos(r) * l, y: Math.sin(r) * l }),
    },
    spline: (pts: any[], t: number) => pts[Math.min(pts.length - 1, Math.floor(t * (pts.length - 1)))] || { x: 0, y: 0 },
    bezier: (p0: any) => ({ ...p0 }),
  };

  const timeline = (): any => {
    const tl: any = { duration: 0, time: 0 };
    for (const m of ['to', 'from', 'fromTo', 'set', 'call', 'add', 'label', 'wait', 'stagger', 'seek', 'play', 'pause', 'restart', 'onComplete']) tl[m] = () => tl;
    tl.kill = () => undefined;
    return tl;
  };

  const sound = () => ({ playing: true, duration: 1, volume: 1, rate: 1, stop() {}, ended: Promise.resolve() });
  const track = () => ({ bpm: 120, key: 'C', beat: 0, section: 'intro', intensity: 0.5, volume: 1, beatTime: (n: number) => n * 0.5, barTime: (n: number) => n * 2, onBeat: () => () => undefined, onBar: () => () => undefined, stop() {} });
  const SFX = new Set(['whoosh', 'swoosh', 'swish', 'impact', 'hit', 'punch', 'explosion', 'boom', 'laser', 'zap', 'coin', 'pickup', 'powerup', 'jump', 'land', 'step', 'click', 'pop', 'bubble', 'blip', 'select', 'error', 'success', 'fail', 'riser', 'drop', 'thunder', 'glass', 'bell', 'chime', 'magic', 'sparkle', 'heartbeat', 'alarm', 'engine', 'door', 'typing', 'camera', 'notification', 'sword', 'shield', 'hurt', 'death', 'levelup', 'countdown', 'drumroll', 'cymbal', 'splash', 'wind-gust', 'tick', 'gong']);
  const AMBIENCE = new Set(['rain', 'storm', 'wind', 'ocean', 'forest', 'night', 'city', 'fire', 'space', 'cave', 'underwater', 'crowd', 'cafe', 'river', 'birds', 'room-tone']);
  const audio: any = {
    ctx: null, master: {}, buses: {}, unlocked: true, unlock: async () => undefined, volume: 1, muted: true,
    play: (src: unknown, o: any) => { if (typeof src === 'string' && !assets.has(src)) problem(`CV.audio.play: asset "${src}" does not exist`); nums('audio.play', [o?.at, o?.volume]); return sound(); },
    sfx: (name: string, o: any) => { if (!SFX.has(name)) problem(`CV.audio.sfx: unknown sound "${name}"`); nums('audio.sfx', [o?.at, o?.volume, o?.pitch]); },
    ambience: (name: string, o: any) => { if (!AMBIENCE.has(name)) problem(`CV.audio.ambience: unknown bed "${name}"`); nums('audio.ambience', [o?.at, o?.volume]); return sound(); },
    music: (o: any) => { nums('audio.music', [o?.bpm, o?.duration, o?.volume]); return track(); },
    tone: (f: number, d: number) => nums('audio.tone', [f, d]),
    duck() {}, stopAll() {},
    analyser: { level: () => 0.2, bands: (n: number) => new Array(n).fill(0.3), beat: () => false },
    stream: {}, renderOffline: async () => ({}),
  };

  // ── movie ──
  // Scene timing like the runtime (duration, else voice lines + 0.8 s, min 3 s); onEnter runs
  // once per scene, onDraw and 'custom' elements every frame of their scene.
  const ELEMENT_TYPES = new Set(['text', 'title', 'lowerThird', 'image', 'video', 'shape', 'character', 'particles', 'bars', 'counter', 'custom']);
  const movie = (spec: any) => {
    if (!spec || !Array.isArray(spec.scenes) || !spec.scenes.length) {
      problem('CV.movie needs { scenes: [...] }');
      return { duration: 0, scenes: [], sceneIndex: 0, on: () => () => undefined };
    }
    if (spec.ambience && !AMBIENCE.has(spec.ambience)) problem(`CV.movie: unknown ambience "${spec.ambience}"`);
    let total = 0;
    const scenes = spec.scenes.map((sc: any, i: number) => {
      const where = `CV.movie scene ${sc?.id || i}`;
      const ids = new Set((sc.elements || []).map((e: any) => e?.id).filter(Boolean));
      let speech = 0;
      for (const v of sc.voice || []) {
        if (typeof v?.text !== 'string' || !v.text.trim()) problem(`${where}: voice lines need text`);
        if (v?.speaker && !ids.has(v.speaker)) problem(`${where}: voice speaker "${v.speaker}" is not an element id of this scene`);
        nums(`${where} voice`, [v?.at]);
        speech = (finite(v?.at) ? v.at : speech) + String(v?.text || '').length / 14;
      }
      for (const fx of sc.sfx || []) {
        if (!SFX.has(fx?.name)) problem(`${where}: unknown sfx "${fx?.name}"`);
        nums(`${where} sfx`, [fx?.at, fx?.volume]);
      }
      if (sc.ambience && !AMBIENCE.has(sc.ambience)) problem(`${where}: unknown ambience "${sc.ambience}"`);
      for (const el of sc.elements || []) {
        if (!ELEMENT_TYPES.has(el?.type)) problem(`${where}: unknown element type "${el?.type}"`);
        nums(`${where} ${el?.type}`, [el?.x, el?.y, el?.in, el?.out, el?.scale]);
        if ((el?.type === 'image' || el?.type === 'video') && !assets.has(el.asset)) problem(`${where}: asset "${el.asset}" does not exist`);
        for (const w of el?.walkTo || []) nums(`${where} walkTo`, [w?.x, w?.y, w?.at]);
      }
      const d = finite(sc.duration) ? sc.duration : Math.max(3, speech + 0.8);
      const r = { id: sc.id || `scene-${i}`, start: total, end: total + d, spec: sc };
      total += d;
      return r;
    });
    if (clock.duration === undefined) clock.duration = total;
    let current = -1;
    draws.push({
      order: -500,
      fn: (c: any, now: number) => {
        const i = scenes.findIndex((sc: any) => now >= sc.start && now < sc.end);
        if (i < 0) return;
        const sc = scenes[i];
        const local = now - sc.start;
        drawCalls++; // scene background
        if (i !== current) {
          current = i;
          if (typeof sc.spec.onEnter === 'function') guarded(`scene ${sc.id} onEnter`, () => sc.spec.onEnter());
        }
        if (typeof sc.spec.onDraw === 'function') guarded(`scene ${sc.id} onDraw`, () => sc.spec.onDraw(c, now, local));
        for (const el of sc.spec.elements || []) {
          if (el?.type !== 'custom' || typeof el.draw !== 'function') continue;
          if (local < (el.in ?? 0) || (el.out !== undefined && local >= el.out)) continue;
          guarded(`scene ${sc.id} custom element`, () => el.draw(c, now, local));
        }
      },
    });
    return {
      duration: total,
      scenes: scenes.map((sc: any) => ({ id: sc.id, start: sc.start, end: sc.end })),
      get sceneIndex() { return Math.max(0, current); },
      on: () => () => undefined,
    };
  };

  // ── game kit ──
  let entityId = 0;
  const makeEntity = (o: any = {}): any => {
    const handlers: Record<string, Fn[]> = {};
    const e: any = makeNode(typeof o.draw === 'function' ? (c: any) => o.draw(c, e) : undefined, o);
    Object.assign(e, {
      id: ++entityId, tag: o.tag || '', w: o.w ?? (o.r ? o.r * 2 : 32), h: o.h ?? (o.r ? o.r * 2 : 32), r: o.r ?? 16, shape: o.shape || 'rect', vx: o.vx || 0, vy: o.vy || 0,
      solid: o.solid !== false, static: !!o.static, sensor: !!o.sensor, gravityScale: o.gravityScale ?? 1, friction: o.friction ?? 0, bounce: o.bounce ?? 0,
      onGround: true, touching: { left: false, right: false, top: false, bottom: true }, color: o.color || '#fff', health: o.health ?? 1, data: o.data || {},
      on(ev: string, fn: Fn) { (handlers[ev] ||= []).push(fn); return () => undefined; },
      damage(a: number) { nums('entity.damage', [a]); e.health -= a; (handlers.damage || []).forEach((f) => f(null, a)); },
      flash() {},
      _emit(ev: string, other: any) { (handlers[ev] || []).forEach((f) => f(other)); },
    });
    nums('game.add', [o.x, o.y, o.w, o.h, o.r, o.vx, o.vy]);
    if (typeof o.update === 'function') e._userUpdate = o.update;
    return e;
  };
  const camera: any = { x: 0, y: 0, zoom: 1, rotation: 0, bounds: null, shake: (i?: number, d?: number) => nums('camera.shake', [i, d]), follow() {}, toWorld: (p: any) => p, toScreen: (p: any) => p, apply() {}, reset() {} };
  const games: any[] = [];
  const game = {
    create: (o: any = {}) => {
      if (games.length) problem('CV.game.create() called again — the previous game was replaced (create one game and restart() it instead)');
      const g: any = {
        entities: [] as any[], gravity: o.gravity ?? 2400, state: {}, score: 0, lives: o.lives ?? 3, paused: false, isOver: false, camera, tilemap: undefined,
        bounds: o.bounds || { x: 0, y: 0, w: stage.width, h: stage.height }, _updates: [] as Fn[], _events: {} as Record<string, Fn[]>,
        add: (eo: any) => { const e = makeEntity(eo); g.entities.push(e); return e; },
        remove: (e: any) => { e.destroyed = true; g.entities = g.entities.filter((x: any) => x !== e); },
        find: (tag: string) => g.entities.filter((e: any) => e.tag === tag && !e.destroyed),
        first: (tag: string) => g.entities.find((e: any) => e.tag === tag && !e.destroyed),
        onUpdate: (fn: Fn) => { g._updates.push(fn); return () => undefined; },
        on: (ev: string, fn: Fn) => { (g._events[ev] ||= []).push(fn); return () => undefined; },
        pause() {}, resume() {}, over() { g.isOver = true; }, win() { g.isOver = true; }, useTilemap(m: any) { g.tilemap = m; },
        // Like the runtime: with a 'restart' listener the game is rebuilt from scratch (entities,
        // onUpdate behaviours and state are dropped, then listeners run); without one, setup
        // entities are revived as they were.
        restart() {
          g.isOver = false;
          g.score = 0;
          g.lives = o.lives ?? 3;
          const listeners = g._events.restart || [];
          if (!listeners.length) return;
          for (const e of g.entities) e.destroyed = true;
          g.entities = [];
          g._updates = [];
          g.state = {};
          for (const fn of [...listeners]) guarded('game restart handler', () => fn({ retry: false, lives: g.lives }));
        },
      };
      games.push(g);
      return g;
    },
  };
  const input: any = {
    key: () => false, pressed: () => false, released: () => false, axis: () => 0, action: () => false, actionPressed: () => false,
    pointer: { x: stage.cx, y: stage.cy, down: false, pressed: false, released: false, worldX: stage.cx, worldY: stage.cy },
    swipe: null, tap: false, joystick() {}, buttons() {}, bind() {}, vibrate() {}, touch: false,
  };
  const ctl = () => () => undefined;
  const controllers = { platformer: ctl, topdown: ctl, runner: ctl, flap: ctl, flappy: ctl, car: ctl, ship: ctl };
  const ai = { patrol: ctl, chase: ctl, flee: ctl, wander: ctl, walker: ctl, shooter: ctl, fsm: (initial: string) => ({ state: initial, go() {}, update() {} }) };
  const hud = { text: (id: string, s: unknown) => { if (typeof s !== 'string' && typeof s !== 'number') problem('hud.text: text must be a string'); }, bar: (id: string, v: number, m: number) => nums('hud.bar', [v, m]), message() {}, popup: (s: string, x: number, y: number) => nums('hud.popup', [x, y]), remove() {}, clear() {} };
  const SPRITES = new Set(['hero', 'knight', 'wizard', 'robot', 'slime', 'bat', 'ghost', 'skeleton', 'zombie', 'coin', 'gem', 'heart', 'key', 'chest', 'potion', 'sword', 'star', 'tree', 'rock', 'bush', 'flower', 'door', 'crate', 'spike', 'flag', 'ship', 'ufo', 'asteroid', 'bullet', 'missile', 'car', 'bird', 'fish', 'cloud', 'mushroom', 'cat', 'dog']);
  const sprites = { make: (kind: string) => { if (!SPRITES.has(kind)) problem(`CV.sprites.make: unknown sprite "${kind}"`); return { canvas: { width: 64, height: 16 }, frameWidth: 16, frameHeight: 16, animations: { idle: [0], walk: [0, 1], run: [0, 1], jump: [2], fall: [3] } }; } };
  // Grids follow the runtime's legends (CV.tilemap.generate.*): generated levels always contain
  // their start/goal cells, so code may rely on map.find(3)[0] like it can in the runtime.
  const grid = (cols: number, rows: number, fill: (c: number, r: number) => number) =>
    Array.from({ length: Math.max(1, Math.floor(rows)) }, (_, r) => Array.from({ length: Math.max(1, Math.floor(cols)) }, (__, c) => fill(c, r)));
  const tilemapApi = {
    create: (o: any = {}) => {
      const ts = finite(o.tileSize) && o.tileSize > 0 ? o.tileSize : 32;
      if (!finite(o.tileSize)) problem('CV.tilemap.create needs a numeric tileSize');
      const legend = o.legend || {};
      const data: number[][] = Array.isArray(o.data) && o.data.length
        ? o.data.map((row: any) => (typeof row === 'string' ? [...row].map((ch) => (ch in legend ? legend[ch] : /\d/.test(ch) ? Number(ch) : 0)) : Array.isArray(row) ? row.slice() : []))
        : grid(o.cols || 10, o.rows || 10, () => 0);
      const rows = data.length, cols = Math.max(...data.map((r) => r.length));
      const get = (c: number, r: number) => data[r]?.[c] ?? 0;
      const map = {
        cols, rows, tileSize: ts, get,
        set: (c: number, r: number, v: number) => { nums('tilemap.set', [c, r, v]); if (data[r] && c >= 0 && c < cols) data[r][c] = v; },
        isSolid: (c: number, r: number) => get(c, r) === 1 || get(c, r) === 2,
        solidAt: (x: number, y: number) => { nums('tilemap.solidAt', [x, y]); return map.isSolid(Math.floor(x / ts), Math.floor(y / ts)); },
        toCell: (x: number, y: number) => { nums('tilemap.toCell', [x, y]); return { col: Math.floor(x / ts), row: Math.floor(y / ts) }; },
        toWorld: (c: number, r: number) => { nums('tilemap.toWorld', [c, r]); return { x: c * ts + ts / 2, y: r * ts + ts / 2 }; },
        draw() { drawCalls++; },
        path: () => [],
        find: (v: number) => {
          const out: { col: number; row: number }[] = [];
          data.forEach((row, r) => row.forEach((x, c) => { if (x === v) out.push({ col: c, row: r }); }));
          return out;
        },
      };
      return map;
    },
    generate: {
      caves: (c: number, r: number) => grid(c, r, (x, y) => (x === 0 || y === 0 || x === c - 1 || y === r - 1 ? 1 : 0)),
      dungeon: (c: number, r: number) => grid(c, r, (x, y) => (x === 0 || y === 0 || x === c - 1 || y === r - 1 ? 1 : x === 2 && y === 2 ? 3 : x === c - 3 && y === r - 3 ? 4 : 0)),
      // 1 ground, 2 platform, 3 start, 4 goal, 5 coin, 6 enemy spawn.
      platformer: (c: number, r: number) =>
        grid(c, r, (x, y) => {
          if (y >= r - 2) return 1;
          if (y === r - 3 && x === 2) return 3;
          if (y === r - 3 && x === c - 3) return 4;
          if (y === r - 3 && x > 8 && x < c - 6 && x % 13 === 0) return 6;
          if (y === r - 6 && x > 4 && x < c - 6 && x % 9 < 3) return x % 9 === 1 ? 5 : 2;
          return 0;
        }),
      maze: (c: number, r: number) => grid(c, r, (x, y) => (x % 2 === 0 || y % 2 === 0 ? 1 : 0)),
      overworld: (c: number, r: number) => grid(c, r, (x, y) => (x + y) % 6),
    },
  };
  const store: Record<string, unknown> = {};

  // ── 3D ──
  const vec3 = () => {
    const v: any = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { nums('vector.set', [x, y, z]); v.x = x; v.y = y; v.z = z; return v; }, copy() { return v; }, setScalar() { return v; } };
    return v;
  };
  const obj3 = (): any => ({ position: vec3(), rotation: vec3(), scale: vec3(), material: { color: { set() {} }, emissiveIntensity: 1 }, add() {}, traverse() {}, lookAt() {}, visible: true, castShadow: false, receiveShadow: false });
  const world3d = (): any => {
    const frames: Fn[] = [];
    const w: any = {
      THREE: {}, scene: obj3(), camera: { ...obj3(), fov: 50, updateProjectionMatrix() {} }, renderer: {}, canvas: {}, order: 0, _frames: frames,
      add: (o: any) => o, remove() {}, onFrame: (fn: Fn) => { frames.push(fn); return () => undefined; }, lights() {}, sky() {}, ground: obj3, terrain: () => ({ mesh: obj3(), heightAt: () => 0, size: 100 }),
      water: obj3, trees: obj3, rocks: obj3, grass: obj3, clouds: obj3, stars: obj3, city: obj3, material: () => ({}), box: obj3, sphere: obj3, cylinder: obj3, plane: obj3, text3d: obj3,
      character: () => ({ object: obj3(), play() {}, moveTo: async () => undefined, lookAt() {}, mouth: 0, setColors() {} }),
      particles: obj3, weather() {}, dayNight() {}, loadModel: async () => obj3(), pick: () => [],
      cameraMove: { orbit: ctl, dolly: async () => undefined, flyThrough: async () => undefined, follow: ctl, crane: async () => undefined, shake() {}, lookAt() {} },
    };
    worlds.push(w);
    return w;
  };
  const worlds: any[] = [];

  const CV: any = {
    version: 'mock', mode: opts.mode || 'headless',
    stage: (o: any = {}) => { setAspect(o.aspect, o.width, o.height); if (o.background) stage.background = o.background; return stage; },
    get current() { return stage; },
    clock,
    duration: (s: number) => { nums('CV.duration', [s]); clock.duration = s; },
    on: (phase: string, fn: Fn, order = 0) => {
      if (phase === 'update') { const it = { fn: (dt: number, t: number) => fn(ctx, t, dt), order }; updates.push(it); return off(updates, it); }
      if (phase === 'draw' || phase === 'post' || phase === 'overlay') { const it = { fn, order }; draws.push(it); return off(draws, it); }
      return () => undefined;
    },
    onUpdate: (fn: Fn) => { const it = { fn, order: 0 }; updates.push(it); return off(updates, it); },
    onDraw: (fn: Fn, order = 100) => { const it = { fn, order }; draws.push(it); return off(draws, it); },
    after: (s: number, fn: Fn) => { nums('CV.after', [s]); const it: Timer = { at: clock.time + s, fn }; timers.push(it); return () => { it.dead = true; }; },
    every: (s: number, fn: Fn) => { nums('CV.every', [s]); if (!(s > 0)) problem('CV.every needs a positive interval'); const it: Timer = { at: clock.time + s, fn, every: s }; timers.push(it); return () => { it.dead = true; }; },
    start: (fn: Fn) => { const r = fn(); if (r && typeof r.catch === 'function') r.catch((e: Error) => problem(`CV.start rejected: ${e.message}`)); },
    timeline, tween: () => timeline(),
    ease: Object.assign(Object.fromEntries(EASE_NAMES.map((n) => [n, easeFn(n)])), {
      get: (e: unknown) => { if (typeof e === 'function') return e; if (typeof e !== 'string' || !EASE_NAMES.includes(e)) { if (e !== undefined) problem(`CV.ease.get: unknown ease "${String(e)}"`); return easeFn('outCubic'); } return easeFn(e); },
      spring: () => easeFn('outBack'), steps: (n: number) => (t: number) => Math.floor(t * n) / n, bezier: () => easeFn('inOutCubic'),
    }),
    math, rng: (seed?: number | string) => makeRng(seed ?? 1), random: makeRng(7), noise, color, draw,
    fonts: { load: async () => undefined, stacks: { display: 'sans-serif', body: 'sans-serif', mono: 'monospace', handwritten: 'cursive', pixel: 'monospace', serif: 'serif' } },
    text: {
      create: (s: unknown, o: any = {}) => { if (typeof s !== 'string') problem('CV.text.create: text must be a string'); const n = makeNode(undefined, o); Object.assign(n, { text: s, style: o, effect: o.effect || 'fade', enter: () => n, exit: () => n }); return n; },
      measure, wrap: (s: string, w: number) => { nums('text.wrap', [w]); return String(s).split(' '); }, effects: [],
    },
    add: (n: any) => n, remove: (n: any) => { if (n) n.destroyed = true; },
    group: (o: any = {}) => { const g = makeNode(undefined, o); g.children = []; g.add = (c: any) => { g.children.push(c); return c; }; g.remove = () => undefined; return g; },
    shape: (kind: string, o: any = {}) => { nums('CV.shape', [o.x, o.y, o.w, o.h, o.r]); const n = makeNode(undefined, o); Object.assign(n, { kind, w: o.w || 0, h: o.h || 0, r: o.r || 0, style: o.style || {}, trim: 1 }); return n; },
    sprite: (src: unknown, o: any = {}) => { if (typeof src === 'string' && !assets.has(src)) problem(`CV.sprite: asset "${src}" does not exist`); const n = makeNode(undefined, o); Object.assign(n, { source: src, w: o.w || 32, h: o.h || 32, anchorX: 0.5, anchorY: 0.5, flipX: false, frame: 0, animation: undefined, play() {} }); return n; },
    node: (fn: Fn, o: any = {}) => { if (typeof fn !== 'function') problem('CV.node needs a draw function'); return makeNode(fn, o); },
    particles: (preset: unknown, o: any = {}) => { nums('CV.particles', [o.x, o.y, o.rate, o.burst]); const n = makeNode(undefined, o); Object.assign(n, { options: { ...o }, count: 0, emitting: true, start: () => n, stop: () => n, burst: () => n, follow: () => n }); return n; },
    camera,
    scenes: { define() {}, go() {}, current: undefined, time: 0 },
    captions: { add() {}, fromLines() {}, style() {}, clear() {}, enabled: true, current: undefined },
    asset: (name: string) => (assets.has(name) ? `blob:${name}` : undefined),
    assets: { list: () => [...assets].map((name) => ({ name, mime: 'image/png', kind: 'image', size: 1 })), has: (n: string) => assets.has(n) },
    load: { image: async () => ({}), video: async () => ({}), audio: async () => ({}), json: async () => ({}), text: async () => '', all: async () => undefined },
    fx: {
      supported: true, available: [], use: (p: unknown) => { if (p !== null && !Array.isArray(p)) problem('CV.fx.use expects an array or null'); }, add() {}, remove() {},
      params: () => ({}), flash() {}, fadeTo() {}, fadeFrom() {}, transition: async () => undefined,
    },
    style: {
      apply: (id: string) => ({ id, name: id, palette: ['#111', '#eee', '#f55', '#5af', '#fd5'], background: '#111', ink: '#eee', accent: '#f55', fonts: { display: 'sans-serif', body: 'sans-serif' }, fontFamilies: [], fx: [], ease: 'outCubic', motion: 'smooth', outline: 0, music: { mood: 'calm', genre: 'ambient', bpm: 90 }, render3d: {}, notes: '' }),
      get: (id: string) => CV.style.apply(id), list: () => [], current: undefined,
    },
    audio,
    voice: {
      say: (text: unknown, o: any = {}) => { if (typeof text !== 'string') problem('CV.voice.say: text must be a string'); nums('voice.say', [o.at, o.rate]); return { text, start: o.at ?? clock.time, duration: String(text).length / 14, done: Promise.resolve(), stop() {} }; },
      script: (lines: any[]) => { if (!Array.isArray(lines)) problem('CV.voice.script needs an array'); let t = 0; return (lines || []).map((l) => { const d = String(l.text).length / 14; const r = { text: l.text, start: l.at ?? t, duration: d, done: Promise.resolve(), stop() {} }; t = r.start + d + (l.gap ?? 0.4); return r; }); },
      voices: () => [], level: () => 0.3, speaking: false,
    },
    character: (spec: any = {}, o: any = {}) => { const n = makeNode(undefined, o); Object.assign(n, { spec, action: 'idle', expression: 'neutral', facing: 1, mouth: 0, say: (t: string) => CV.voice.say(t), moveTo: async () => undefined, lookAt() {} }); return n; },
    movie,
    game, input, controllers, tilemap: tilemapApi, ai, hud, sprites, save: { get: (k: string, f: unknown) => (k in store ? store[k] : f), set: (k: string, v: unknown) => { store[k] = v; } },
    three: opts.three ? { THREE: {}, world: (o?: any) => { void o; return world3d(); } } : undefined,
    recorder: { recording: false, record: async () => ({}), stop() {} },
    lib: { define: (name: string, value: unknown) => { CV.lib[name] = value; } },
    debug: { fps() {}, log() {}, grid() {} },
  };

  const guarded = (label: string, fn: () => void) => {
    const d = depth;
    try {
      fn();
    } catch (e) {
      problem(`${label} threw: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (depth !== d) {
      problem(`${label} left ctx.save()/restore() unbalanced (${depth - d})`);
      depth = d;
    }
  };

  function frame(dt: number) {
    clock.time += dt;
    clock.dt = dt;
    clock.frame++;
    const t = clock.time;
    for (const tm of [...timers]) {
      if (tm.dead || t < tm.at) continue;
      guarded('timer', () => tm.fn());
      if (tm.every) tm.at += tm.every;
      else tm.dead = true;
    }
    for (const g of games) {
      for (const fn of g._updates) guarded('game.onUpdate', () => fn(dt));
      for (const e of g.entities) if (e._userUpdate) guarded('entity.update', () => e._userUpdate(e, dt));
    }
    for (const u of [...updates].sort((a, b) => a.order - b.order)) guarded('onUpdate', () => u.fn(dt, t));
    for (const n of [...nodes]) if (!n.destroyed && typeof n.update === 'function') guarded('node.update', () => n.update(dt, t));
    for (const w of worlds) for (const f of w._frames) guarded('world.onFrame', () => f(dt, t));
    const all = [
      ...draws.map((d) => ({ order: d.order, run: () => d.fn(ctx, t, dt) })),
      ...nodes.filter((n) => !n.destroyed && n.visible).map((n) => ({ order: n.layer === 'background' ? -2000 : n.layer === 'ui' ? 2000 : n.layer === 'fx' ? 1000 : 0, run: () => n.draw(ctx, t) })),
    ].sort((a, b) => a.order - b.order);
    for (const d of all) guarded('draw', d.run);
  }

  return {
    CV,
    problems,
    step(seconds: number, fps = 30) {
      const n = Math.round(seconds * fps);
      for (let i = 0; i < n; i++) frame(1 / fps);
    },
    get drawCalls() {
      return drawCalls;
    },
    live: () => ({
      nodes: nodes.filter((n) => !n.destroyed).length,
      updates: updates.length,
      draws: draws.length,
      timers: timers.filter((t) => !t.dead).length,
    }),
    restartGames() {
      for (const g of games) g.restart();
    },
  };
}
