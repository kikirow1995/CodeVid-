/**
 * CodeVid Runtime ("CV") — public API contract.
 *
 * The runtime is the creative framework that generated projects run on inside the
 * sandboxed preview iframe. It is exposed as the global `window.CV`.
 *
 *   codevid.js     → core + fx/style + audio/voice + game kit + movie/characters   (always loaded)
 *   codevid-3d.js  → three.js + the 3D kit, attaches CV.three and window.THREE      (loaded when a project uses 3D)
 *   codevid-export.js → mediabunny-based frame-exact MP4 export                    (loaded on demand by the recorder)
 *
 * THIS FILE IS THE SOURCE OF TRUTH. Implementations must match these names and
 * signatures exactly; generated projects, built-in shortcuts and the AI prompt
 * reference are all written against it. Additive extensions are fine (document
 * them in runtime/docs/<module>.md); renames/removals are not.
 *
 * Coordinate system: every 2D drawing API works in DESIGN UNITS — a fixed logical
 * canvas (default 1920×1080 for 16:9, 1080×1920 for 9:16, 1080×1080 for 1:1,
 * 1080×1350 for 4:5, 2520×1080 for 21:9). Origin top-left, +y down, angles in
 * radians unless a field says degrees. The runtime scales to the device and to
 * the export resolution transparently.
 *
 * Time: everything animates from the runtime clock (`CV.clock`), in seconds. In
 * headless/record modes the clock is virtual and frame-stepped, and the runtime
 * also virtualizes requestAnimationFrame / performance.now / Date.now so even
 * hand-written animation loops are deterministic and exportable.
 */

// ═══════════════════════════════ Basics ═══════════════════════════════

export interface Vec2 {
  x: number;
  y: number;
}
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
/** Any CSS color string ('#ff0', 'rgb()', 'hsl()', named colors). */
export type Color = string;

export type EaseName =
  | 'linear'
  | 'inQuad' | 'outQuad' | 'inOutQuad'
  | 'inCubic' | 'outCubic' | 'inOutCubic'
  | 'inQuart' | 'outQuart' | 'inOutQuart'
  | 'inQuint' | 'outQuint' | 'inOutQuint'
  | 'inSine' | 'outSine' | 'inOutSine'
  | 'inExpo' | 'outExpo' | 'inOutExpo'
  | 'inCirc' | 'outCirc' | 'inOutCirc'
  | 'inBack' | 'outBack' | 'inOutBack'
  | 'inElastic' | 'outElastic' | 'inOutElastic'
  | 'inBounce' | 'outBounce' | 'inOutBounce';
export type EaseFn = (t: number) => number;
export type Ease = EaseName | EaseFn;

export type AspectName = '16:9' | '9:16' | '1:1' | '4:5' | '21:9';

export type StyleId =
  | 'auto' | 'photoreal' | 'cinematic' | 'cartoon' | 'anime' | '3d-animated' | 'claymation'
  | 'pixel-art' | 'low-poly' | 'watercolor' | 'comic' | 'noir' | 'cyberpunk' | 'retro-vhs'
  | 'minimal' | 'vaporwave' | 'storybook' | 'sketch';

/** Returned by every subscription; call to unsubscribe. */
export type Off = () => void;

// ═══════════════════════════════ Stage ═══════════════════════════════

export interface StageOptions {
  /** Default: the project's aspect from boot options, else '16:9'. A number is width/height. */
  aspect?: AspectName | number;
  /** Design size override (design units). Default derived from aspect (see header). */
  width?: number;
  height?: number;
  /** Clear color for each frame. Default '#000'. */
  background?: Color;
  /** Clear the canvas before each frame's draw phase. Default true. */
  autoClear?: boolean;
  /** Max device pixel ratio for the preview buffer. Default 2. Export resolution is independent. */
  maxPixelRatio?: number;
  /** How the stage fits the viewport. Default 'contain' (letterboxed). */
  fit?: 'contain' | 'cover';
  /** Use image smoothing (false for crisp pixel art). Default true. */
  smoothing?: boolean;
}

export interface Stage {
  /** The main 2D canvas. */
  readonly canvas: HTMLCanvasElement;
  /** 2D context, pre-transformed so you draw in design units. Use save()/restore() around your own transforms. */
  readonly ctx: CanvasRenderingContext2D;
  /** Design size. */
  readonly width: number;
  readonly height: number;
  /** Center in design units. */
  readonly cx: number;
  readonly cy: number;
  readonly aspect: number;
  /** Current buffer scale (buffer px per design unit). */
  readonly scale: number;
  background: Color;
  autoClear: boolean;
  /** Positioned container holding all stage layers (canvases / DOM overlays). */
  readonly root: HTMLElement;
  /** Client (CSS px) coordinates → design units. */
  toStage(clientX: number, clientY: number): Vec2;
  /** Fill with `color` (default: background) ignoring camera transforms. */
  clear(color?: Color): void;
  /** Reset ctx to the base design-unit transform (use instead of ctx.setTransform). */
  resetTransform(): void;
  /**
   * Register an extra canvas (e.g. a WebGL canvas) that is composited INTO the 2D stage
   * at the given draw order each frame, so captions, 2D overlays, FX and recording include it.
   */
  composite(source: HTMLCanvasElement, opts?: { order?: number; alpha?: number }): Off;
  /** The canvas that holds the final picture (after FX). Capture and recording read this. */
  output(): HTMLCanvasElement;
  /** Force a resize/layout pass (called automatically on viewport changes). */
  resize(): void;
}

// ═══════════════════════════════ Clock & loop ═══════════════════════════════

export type Phase = 'update' | 'draw' | 'post' | 'overlay';
export type ClockEvent = 'start' | 'seek' | 'restart' | 'end' | 'resize' | 'play' | 'pause';

export interface Clock {
  /** Seconds since start (playhead). */
  readonly time: number;
  /** Seconds since the previous frame (fixed when frame-stepping). Clamped to ≤ 0.1. */
  readonly dt: number;
  readonly frame: number;
  readonly playing: boolean;
  /** Playback rate multiplier. */
  rate: number;
  /** Declared piece length in seconds (CV.duration). Undefined for open-ended pieces (games). */
  readonly duration: number | undefined;
  /** Loop back to 0 at `duration` in interactive mode. Default true when duration is set. */
  loop: boolean;
  /** True when time is virtual (headless/record). */
  readonly virtual: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  /** Jump to t. Timelines re-evaluate deterministically; stateful sims are fast-forwarded when stepping. */
  seek(t: number): void;
  restart(): void;
}

// ═══════════════════════════════ Timeline & tweens ═══════════════════════════════

export interface TweenVars {
  /** Seconds. Default 0.6. */
  duration?: number;
  /** Default 'outCubic'. */
  ease?: Ease;
  delay?: number;
  /** Extra repeats; -1 = infinite. */
  repeat?: number;
  yoyo?: boolean;
  onStart?: () => void;
  onUpdate?: (progress: number) => void;
  onComplete?: () => void;
}

/**
 * Position parameter: absolute seconds (2.5), relative to the end ('+=0.5', '-=0.2'),
 * '<' (start of previous child), '>' (end of previous child, default), a label ('drop'),
 * or label-relative ('drop+=1').
 */
export type At = number | string;

export interface Timeline {
  /** Total length in seconds (computed). */
  readonly duration: number;
  /** Local playhead in seconds. */
  readonly time: number;
  /** Tween numeric props and CSS colors (colors interpolate in OKLab). Nested paths allowed: 'position.x'. */
  to(target: object, props: Record<string, number | string>, vars?: TweenVars & { at?: At }): Timeline;
  from(target: object, props: Record<string, number | string>, vars?: TweenVars & { at?: At }): Timeline;
  fromTo(target: object, from: Record<string, number | string>, to: Record<string, number | string>, vars?: TweenVars & { at?: At }): Timeline;
  set(target: object, props: Record<string, unknown>, at?: At): Timeline;
  call(fn: () => void, at?: At): Timeline;
  add(child: Timeline | ((tl: Timeline) => void), at?: At): Timeline;
  label(name: string, at?: At): Timeline;
  /** Move the insertion cursor forward. */
  wait(seconds: number): Timeline;
  /** Stagger the same tween across many targets. */
  stagger(targets: object[], props: Record<string, number | string>, vars?: TweenVars & { at?: At; each?: number; from?: 'start' | 'end' | 'center' | 'random' }): Timeline;
  /** Evaluate at local time t (deterministic, idempotent). */
  seek(t: number): Timeline;
  play(): Timeline;
  pause(): Timeline;
  restart(): Timeline;
  /** Remove from the clock. */
  kill(): void;
  onComplete(fn: () => void): Timeline;
}

export interface TimelineOptions {
  /** Driven by CV.clock (default true). When false, call tl.seek(t) yourself. */
  autoplay?: boolean;
  /** Start time on the master clock in seconds. Default: current clock time (0 at load). */
  start?: number;
  repeat?: number;
  yoyo?: boolean;
  /** Default vars for child tweens. */
  defaults?: TweenVars;
}

export interface EaseApi {
  /** All named eases as functions. */
  readonly [name: string]: EaseFn | unknown;
  get(e: Ease | undefined): EaseFn;
  spring(stiffness?: number, damping?: number): EaseFn;
  steps(n: number): EaseFn;
  bezier(x1: number, y1: number, x2: number, y2: number): EaseFn;
}

// ═══════════════════════════════ Math / random / noise / color ═══════════════════════════════

export interface MathApi {
  readonly TAU: number;
  lerp(a: number, b: number, t: number): number;
  clamp(v: number, min?: number, max?: number): number;
  map(v: number, inMin: number, inMax: number, outMin: number, outMax: number, clamp?: boolean): number;
  norm(v: number, min: number, max: number): number;
  smoothstep(e0: number, e1: number, x: number): number;
  fract(x: number): number;
  mod(a: number, n: number): number;
  wrap(v: number, min: number, max: number): number;
  pingpong(t: number, length: number): number;
  /** Frame-rate independent smoothing toward b. */
  damp(a: number, b: number, lambda: number, dt: number): number;
  approach(v: number, target: number, step: number): number;
  dist(x1: number, y1: number, x2: number, y2: number): number;
  angle(x1: number, y1: number, x2: number, y2: number): number;
  rad(deg: number): number;
  deg(rad: number): number;
  vec2: {
    add(a: Vec2, b: Vec2): Vec2;
    sub(a: Vec2, b: Vec2): Vec2;
    scale(a: Vec2, s: number): Vec2;
    len(a: Vec2): number;
    norm(a: Vec2): Vec2;
    dot(a: Vec2, b: Vec2): number;
    rotate(a: Vec2, rad: number): Vec2;
    lerp(a: Vec2, b: Vec2, t: number): Vec2;
    fromAngle(rad: number, len?: number): Vec2;
  };
  /** Point on a Catmull-Rom spline through points at t∈[0,1]. */
  spline(points: Vec2[], t: number): Vec2;
  /** Cubic bezier point. */
  bezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2;
}

export interface Rng {
  readonly seed: number;
  /** [0,1) */
  next(): number;
  float(min?: number, max?: number): number;
  /** Inclusive. */
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: T[]): T[];
  chance(p: number): boolean;
  gaussian(mean?: number, sd?: number): number;
  sign(): 1 | -1;
  /** Random point inside a circle / rect. */
  inCircle(r: number): Vec2;
  inRect(w: number, h: number): Vec2;
}

export interface NoiseApi {
  /** Re-seed the shared noise permutation. */
  seed(n: number): void;
  simplex2(x: number, y: number): number; // [-1,1]
  simplex3(x: number, y: number, z: number): number; // [-1,1]
  fbm2(x: number, y: number, octaves?: number, lacunarity?: number, gain?: number): number;
  fbm3(x: number, y: number, z: number, octaves?: number, lacunarity?: number, gain?: number): number;
  ridged2(x: number, y: number, octaves?: number): number; // [0,1]
  /** Divergence-free flow field vector at (x,y). */
  curl2(x: number, y: number, eps?: number): Vec2;
  worley2(x: number, y: number): number; // [0,1] distance to nearest feature
}

export type PaletteName =
  | 'sunset' | 'ocean' | 'forest' | 'neon' | 'pastel' | 'mono' | 'fire' | 'ice' | 'candy'
  | 'earth' | 'retro' | 'cyberpunk' | 'vapor' | 'noir' | 'autumn' | 'spring' | 'galaxy'
  | 'desert' | 'jungle' | 'royal' | 'gameboy' | 'pico8';

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ColorApi {
  parse(c: Color): RGBA;
  css(c: RGBA): string;
  /** Mix two colors; space default 'oklab'. */
  mix(a: Color, b: Color, t: number, space?: 'rgb' | 'oklab'): string;
  lighten(c: Color, amount: number): string;
  darken(c: Color, amount: number): string;
  saturate(c: Color, amount: number): string;
  alpha(c: Color, a: number): string;
  hsl(h: number, s: number, l: number, a?: number): string;
  /** Color ramp sampler. */
  ramp(stops: Color[]): (t: number) => string;
  palette(name: PaletteName): string[];
  readonly palettes: Record<PaletteName, string[]>;
  random(rng?: Rng): string;
}

// ═══════════════════════════════ Immediate-mode 2D drawing ═══════════════════════════════

export interface ShapeStyle {
  fill?: Color | CanvasGradient | CanvasPattern;
  stroke?: Color | CanvasGradient;
  lineWidth?: number;
  alpha?: number;
  /** Soft drop shadow. */
  shadow?: { color: Color; blur: number; x?: number; y?: number };
  /** Additive glow (shadow with no offset, drawn twice). */
  glow?: { color: Color; blur: number };
  blend?: GlobalCompositeOperation;
  dash?: number[];
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
}

export interface TextStyle {
  /** Font family name (load web fonts with CV.fonts.load). Default 'Inter, system-ui, sans-serif'. */
  font?: string;
  /** Design units. Default 64. */
  size?: number;
  weight?: number | string;
  italic?: boolean;
  color?: Color | CanvasGradient;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  /** Wrap to this width (design units). */
  maxWidth?: number;
  /** Multiplier. Default 1.2. */
  lineHeight?: number;
  /** Design units. */
  letterSpacing?: number;
  uppercase?: boolean;
  stroke?: { color: Color; width: number };
  shadow?: { color: Color; blur: number; x?: number; y?: number };
  glow?: { color: Color; blur: number };
  alpha?: number;
}

export interface DrawApi {
  rect(x: number, y: number, w: number, h: number, style?: ShapeStyle): void;
  roundRect(x: number, y: number, w: number, h: number, r: number, style?: ShapeStyle): void;
  circle(x: number, y: number, r: number, style?: ShapeStyle): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation?: number, style?: ShapeStyle): void;
  line(x1: number, y1: number, x2: number, y2: number, style?: ShapeStyle): void;
  polyline(points: Vec2[], style?: ShapeStyle): void;
  polygon(points: Vec2[], style?: ShapeStyle): void;
  /** Regular polygon with `sides`. */
  ngon(x: number, y: number, r: number, sides: number, rotation?: number, style?: ShapeStyle): void;
  star(x: number, y: number, points: number, outer: number, inner: number, style?: ShapeStyle): void;
  arc(x: number, y: number, r: number, start: number, end: number, style?: ShapeStyle): void;
  /** SVG path data ("M0 0 L10 10 ..."). */
  path(d: string, style?: ShapeStyle): void;
  /** Draw (wrapped) text; returns its measured box. */
  text(str: string, x: number, y: number, style?: TextStyle): { width: number; height: number; lines: string[] };
  /** Image by asset name or any CanvasImageSource. fit default 'fill' when w/h given. */
  image(
    src: string | CanvasImageSource,
    x: number,
    y: number,
    w?: number,
    h?: number,
    opts?: { fit?: 'cover' | 'contain' | 'fill'; anchor?: 'topleft' | 'center'; alpha?: number; rotation?: number; flipX?: boolean }
  ): void;
  linearGradient(x0: number, y0: number, x1: number, y1: number, stops: Color[] | [number, Color][]): CanvasGradient;
  radialGradient(x: number, y: number, r0: number, r1: number, stops: Color[] | [number, Color][]): CanvasGradient;
  /** Full-stage vertical gradient background. */
  sky(stops: Color[]): void;
  /** Darken edges of the stage. strength 0–1. */
  vignette(strength?: number, color?: Color): void;
  /** Cheap film grain overlay (2D). amount 0–1. */
  grain(amount?: number): void;
  /** Run fn with temporary transform/alpha. */
  with(opts: { x?: number; y?: number; rotation?: number; scale?: number; scaleX?: number; scaleY?: number; alpha?: number; blend?: GlobalCompositeOperation }, fn: (ctx: CanvasRenderingContext2D) => void): void;
}

export interface FontsApi {
  /** Load Google Fonts families (e.g. ['Bebas Neue', 'Inter:400,700']). Resolves even if offline (falls back). */
  load(families: string[]): Promise<void>;
  /** Good default pairings. */
  readonly stacks: { display: string; body: string; mono: string; handwritten: string; pixel: string; serif: string };
}

// ═══════════════════════════════ Retained-mode display list ═══════════════════════════════

export type LayerName = 'background' | 'world' | 'fx' | 'ui';

/** Anything drawn by the display list. Drawn with its transform applied; (0,0) is its anchor. */
export interface Node2D {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** Uniform scale accessor (sets both). */
  scale: number;
  alpha: number;
  visible: boolean;
  /** Sort key within its layer (higher draws later). */
  z: number;
  blend?: GlobalCompositeOperation;
  /** Optional per-frame logic. */
  update?(dt: number, t: number): void;
  /** Draw in local space. */
  draw(ctx: CanvasRenderingContext2D, t: number): void;
  destroy(): void;
  readonly destroyed: boolean;
}

export interface Group extends Node2D {
  readonly children: Node2D[];
  add<T extends Node2D>(child: T): T;
  remove(child: Node2D): void;
  /** Clip children to this rect in local units (r = corner radius) — masks and reveals. null = no clip. */
  clip: { x: number; y: number; w: number; h: number; r?: number } | null;
}

export type ShapeKind = 'rect' | 'roundRect' | 'circle' | 'ellipse' | 'star' | 'ngon' | 'line' | 'polygon' | 'path';

export interface ShapeNode extends Node2D {
  kind: ShapeKind;
  /** Geometry fields by kind: w,h,r (radius / corner radius), rx,ry, points (star points / ngon sides), inner, x2,y2, vertices, d. */
  w: number;
  h: number;
  r: number;
  style: ShapeStyle;
  /** Fraction of the outline drawn (0–1) — animate for "draw-on" effects. */
  trim: number;
  /** Where the drawn part of the outline starts (0–1); animate with `trim` for travelling strokes. */
  trimStart: number;
}

/** Style (fill, stroke, lineWidth, glow…) may stand directly here or in `style`. */
export interface ShapeOptions extends Partial<Pick<Node2D, 'x' | 'y' | 'rotation' | 'scale' | 'alpha' | 'z' | 'blend'>>, ShapeStyle {
  w?: number;
  h?: number;
  r?: number;
  rx?: number;
  ry?: number;
  points?: number;
  inner?: number;
  sides?: number;
  x2?: number;
  y2?: number;
  vertices?: Vec2[];
  d?: string;
  style?: ShapeStyle;
  layer?: LayerName;
  /** Initial ShapeNode.trim / trimStart (0–1). */
  trim?: number;
  trimStart?: number;
}

export interface SpriteNode extends Node2D {
  /** Asset name or source. */
  source: string | CanvasImageSource;
  w: number;
  h: number;
  /** Anchor 0–1 (default 0.5, 0.5). */
  anchorX: number;
  anchorY: number;
  flipX: boolean;
  /** Spritesheet animation. */
  frame: number;
  play(anim: string, fps?: number, loop?: boolean): void;
  /** Stop the spritesheet animation on the current frame. */
  stop(): void;
  readonly animation: string | undefined;
  tint?: Color;
}

export interface SpriteOptions extends Partial<Pick<SpriteNode, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'scale' | 'alpha' | 'z' | 'anchorX' | 'anchorY' | 'flipX' | 'tint'>> {
  /** Spritesheet: frame size in source px and named animations (frame index lists). */
  frameWidth?: number;
  frameHeight?: number;
  animations?: Record<string, number[]>;
  layer?: LayerName;
}

// ═══════════════════════════════ Text & kinetic typography ═══════════════════════════════

export type TextEffect =
  | 'none' | 'fade' | 'pop' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight' | 'typewriter'
  | 'wave' | 'glitch' | 'blurIn' | 'scaleIn' | 'neon' | 'bounce' | 'rotateIn' | 'scramble'
  | 'highlight' | 'flicker' | 'drop' | 'elastic';

export interface KineticTextOptions extends TextStyle {
  x?: number;
  y?: number;
  /** Entrance effect. Default 'fade'. */
  effect?: TextEffect;
  /** Exit effect (played at `out`). Default: reverse of effect. */
  exit?: TextEffect;
  /** Entrance start (seconds on the master clock). Default now. */
  at?: number;
  /** Entrance duration. Default 0.8. */
  duration?: number;
  /** Time to start the exit. Undefined = stays. */
  out?: number;
  /** Per-unit delay for staggered effects. Default 0.04. */
  stagger?: number;
  /** Split unit for staggered effects. Default 'char'. */
  by?: 'char' | 'word' | 'line';
  /** Continuous idle animation after entrance. */
  idle?: 'none' | 'float' | 'pulse' | 'wave' | 'shake' | 'glow';
  layer?: LayerName;
  z?: number;
  /** Exit duration. Default max(0.3, 0.75 × duration). */
  exitDuration?: number;
  /** Marker colour of the 'highlight' effect. Default: style accent, else '#FFD23F'. */
  highlightColor?: Color;
  /** Vertical fill gradient per line (top → bottom), e.g. ['#fff', '#ffb347']. */
  gradient?: Color[];
  /** Seed for the glitch / scramble / flicker patterns. */
  seed?: number;
}

export interface KineticText extends Node2D {
  text: string;
  style: TextStyle;
  effect: TextEffect;
  /** Re-trigger entrance at time t (default now). */
  enter(at?: number, effect?: TextEffect): KineticText;
  /** Trigger exit at time t (default now). */
  exit(at?: number, effect?: TextEffect): KineticText;
  /** Seconds the entrance takes, stagger included. */
  readonly entranceDuration: number;
}

export interface TextApi {
  create(str: string, opts?: KineticTextOptions): KineticText;
  measure(str: string, style?: TextStyle): { width: number; height: number; lines: string[] };
  wrap(str: string, maxWidth: number, style?: TextStyle): string[];
  readonly effects: TextEffect[];
}

// ═══════════════════════════════ Particles (2D) ═══════════════════════════════

export type ParticlePreset =
  | 'fire' | 'smoke' | 'sparks' | 'rain' | 'snow' | 'confetti' | 'magic' | 'dust' | 'explosion'
  | 'bubbles' | 'stars' | 'fireflies' | 'leaves' | 'embers' | 'steam' | 'hearts' | 'coins'
  | 'warp' | 'petals' | 'glitter' | 'debris' | 'splash' | 'trail';

export interface ParticleOptions {
  /** Particles per second for continuous emission. */
  rate: number;
  /** One-shot count emitted on start (and by burst()). */
  burst: number;
  max: number;
  /** Lifetime range in seconds. */
  life: [number, number];
  /** Initial speed range (design units/s). */
  speed: [number, number];
  /** Emission direction in DEGREES (0 = right, 90 = down) and spread in degrees. */
  angle: number;
  spread: number;
  gravity: Vec2;
  /** Exponential velocity damping rate per second: 0.2 ≈ −18 %/s, 1 ≈ −63 %/s (values above 1 allowed). */
  drag: number;
  /** Start/end size (design units). */
  size: [number, number];
  /** Color ramp over life. */
  colors: Color[];
  /** Start/end alpha. */
  alpha: [number, number];
  shape:
    | 'circle' | 'square' | 'line' | 'star' | 'spark' | 'triangle' | 'heart' | 'image'
    | 'dot' | 'glow' | 'sparkle' | 'leaf' | 'petal' | 'coin' | 'bubble' | 'puff' | 'shard' | 'ring';
  image?: string | CanvasImageSource;
  blend: GlobalCompositeOperation;
  /** Emission area around (x,y): rect w×h or radius r. */
  area?: { w?: number; h?: number; r?: number };
  /** Curl-noise turbulence strength. */
  turbulence: number;
  /** Spin range (rad/s). */
  spin: [number, number];
  /** Wind/sway for leaves/snow. */
  sway: number;
  /** Fractions of life spent fading in / out (0–1). */
  fadeIn?: number;
  fadeOut?: number;
  /** Alpha flicker 0–1 and its speed in Hz (default 4). */
  twinkle?: number;
  twinkleSpeed?: number;
  /** ± fraction of random size variation per particle. */
  sizeVar?: number;
  /** 'life' = colors are a ramp over life (default); 'particle' = each particle picks one. */
  colorBy?: 'life' | 'particle';
  /** 0–1 tumbling flip (confetti, leaves, coins). */
  flutter?: number;
  /** Streak length = speed × stretch seconds (spark/line shapes). */
  stretch?: number;
  /** Sprite height/width (confetti rectangles < 1). */
  aspect?: number;
  /** 0–1 parallax depth: far particles are smaller, slower and fainter. */
  depth?: number;
  /** Speed growth per second (warp). */
  accel?: number;
  /** Seconds simulated at creation so ambient effects start full. */
  prewarm?: number;
  /** Scale-pop when spawning. */
  popIn?: boolean;
  /** Seconds after start() before the burst fires. */
  delay?: number;
  seed?: number;
}

export interface Emitter extends Node2D {
  options: ParticleOptions;
  readonly count: number;
  emitting: boolean;
  start(): Emitter;
  stop(): Emitter;
  burst(n?: number): Emitter;
  /** Emitter follows a moving target each frame. */
  follow(target: Vec2 | null): Emitter;
  /** Remove every live particle at once. */
  clear(): void;
}

// ═══════════════════════════════ Camera 2D ═══════════════════════════════

/** Applies to the 'world' layer (not 'ui'). */
export interface Camera2D {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
  /** Screen shake; intensity in design units. */
  shake(intensity?: number, duration?: number): void;
  /** Smoothly track a target (lerp 0–1 per frame at 60fps; default 0.1). Pass null to stop. */
  follow(target: Vec2 | null, lerp?: number, offset?: Vec2): void;
  /** Clamp camera within world bounds. */
  bounds: { x: number; y: number; w: number; h: number } | null;
  /** World ↔ screen conversions (design units). */
  toWorld(p: Vec2): Vec2;
  toScreen(p: Vec2): Vec2;
  /** Apply the camera transform to a context (world-layer nodes get it automatically). */
  apply(ctx: CanvasRenderingContext2D): void;
  reset(): void;
}

// ═══════════════════════════════ Scenes & transitions ═══════════════════════════════

export type TransitionName =
  | 'cut' | 'fade' | 'fadeWhite' | 'crossfade' | 'wipeLeft' | 'wipeRight' | 'wipeUp' | 'wipeDown'
  | 'circleIn' | 'circleOut' | 'zoomIn' | 'zoomOut' | 'slideLeft' | 'slideRight' | 'glitch'
  | 'dissolve' | 'blinds' | 'pixelate' | 'flash' | 'spin';

export interface SceneDef {
  enter?(data?: unknown): void;
  update?(dt: number, t: number): void;
  draw?(ctx: CanvasRenderingContext2D, t: number): void;
  exit?(): void;
  /** Auto-advance after this many seconds (to `next`). */
  duration?: number;
  next?: string;
  /** Transition into this scene (go() options win). */
  transition?: TransitionName | { type: TransitionName; duration?: number };
  /** Drawn under every layer while the scene is active — paint scene backdrops here, not in draw. */
  background?(ctx: CanvasRenderingContext2D, t: number): void;
}

export interface ScenesApi {
  define(name: string, scene: SceneDef): void;
  go(name: string, opts?: { transition?: TransitionName; duration?: number; data?: unknown }): void;
  readonly current: string | undefined;
  /** Seconds since the current scene was entered. */
  readonly time: number;
  /** Keep a node created inside a scene alive after the scene exits (scene nodes are destroyed on exit). */
  keep<T extends Node2D>(node: T): T;
}

// ═══════════════════════════════ Captions ═══════════════════════════════

export interface CaptionStyle extends TextStyle {
  position?: 'bottom' | 'top' | 'center';
  /** Background box behind text. Default true. */
  box?: boolean;
  boxColor?: Color;
  /** Highlight words as they are spoken (word timings estimated). */
  karaoke?: boolean;
  highlightColor?: Color;
  /** Margin from the edge (design units). */
  margin?: number;
}

export interface CaptionsApi {
  add(text: string, start: number, end: number): void;
  fromLines(lines: { text: string; start: number; end: number }[]): void;
  style(style: CaptionStyle): void;
  clear(): void;
  enabled: boolean;
  /** Currently visible caption (for custom rendering). */
  readonly current: string | undefined;
}

// ═══════════════════════════════ Assets ═══════════════════════════════

export interface AssetInfo {
  name: string;
  mime: string;
  kind: 'image' | 'video' | 'audio' | 'other';
  size: number;
}

export interface LoadApi {
  image(name: string): Promise<HTMLImageElement>;
  video(name: string, opts?: { loop?: boolean; muted?: boolean }): Promise<HTMLVideoElement>;
  /** Decoded with CV.audio.ctx. */
  audio(name: string): Promise<AudioBuffer>;
  json<T = unknown>(name: string): Promise<T>;
  text(name: string): Promise<string>;
  /** Preload many (images/videos/audio by extension). */
  all(names: string[]): Promise<void>;
}

// ═══════════════════════════════ FX & styles (fx module) ═══════════════════════════════

export type FxName =
  | 'grain' | 'vignette' | 'bloom' | 'chromatic' | 'scanlines' | 'crt' | 'vhs' | 'pixelate'
  | 'posterize' | 'cel' | 'outline' | 'grade' | 'blur' | 'glitch' | 'sepia' | 'mono' | 'noir'
  | 'duotone' | 'halftone' | 'watercolor' | 'sharpen' | 'letterbox' | 'lens' | 'dither'
  | 'kuwahara' | 'rgbShift' | 'tiltShift' | 'invert' | 'hue' | 'flash';

/** A pass name, or an object with the name plus parameter overrides (see runtime/docs/fx.md). */
export type FxPassSpec = FxName | ({ name: FxName } & Record<string, number | string | boolean>);

export interface FxApi {
  /** WebGL post-processing available on this device. */
  readonly supported: boolean;
  readonly available: FxName[];
  /** Replace the post chain for the stage output. null/[] = none. */
  use(passes: FxPassSpec[] | null): void;
  add(pass: FxPassSpec): void;
  remove(name: FxName): void;
  /**
   * Live parameter object for a pass in the chain — mutate or tween it. Values are numbers, except
   * colour strings (vignette.color, duotone.dark/light, grade.shadows/highlights, outline.color,
   * letterbox.color, flash.color) and the boolean `enabled`.
   */
  params(name: FxName): Record<string, any>;
  /** Pass names currently in the chain, in run order. */
  readonly active: FxName[];
  /** Every TransitionName (for pickers / validation). */
  readonly transitions: TransitionName[];
  /** The current chain as specs with their live parameter values — pass to use() to restore it later. */
  chain(): FxPassSpec[];
  /** Full-screen flash overlay. */
  flash(color?: Color, duration?: number): void;
  /** Fade the output to a color (and back with fadeFrom). */
  fadeTo(color?: Color, duration?: number): void;
  fadeFrom(color?: Color, duration?: number): void;
  /** Play a transition overlay (used by CV.scenes and the movie composer). */
  transition(name: TransitionName, duration?: number, onMidpoint?: () => void): Promise<void>;
}

export type MusicMood =
  | 'epic' | 'happy' | 'sad' | 'tense' | 'calm' | 'mysterious' | 'romantic' | 'heroic'
  | 'playful' | 'dark' | 'uplifting' | 'dreamy' | 'action' | 'spooky';
export type MusicGenre =
  | 'cinematic' | 'orchestral' | 'electronic' | 'synthwave' | 'lofi' | 'chiptune' | 'ambient'
  | 'rock' | 'hiphop' | 'house' | 'piano' | 'trailer' | 'funk' | 'jazz';

export interface StyleDef {
  id: StyleId;
  name: string;
  palette: Color[];
  background: Color;
  ink: Color;
  accent: Color;
  fonts: { display: string; body: string };
  /** Google font families to load for this style. */
  fontFamilies: string[];
  fx: FxPassSpec[];
  ease: EaseName;
  motion: 'snappy' | 'smooth' | 'bouncy' | 'slow' | 'jittery';
  /** Outline/stroke width hint for 2D drawing (0 = none). */
  outline: number;
  music: { mood: MusicMood; genre: MusicGenre; bpm: number };
  /** Hints for the 3D kit. */
  render3d: { toon: boolean; outline: boolean; flat: boolean; pixelate: number; bloom: number; materials: string };
  /** Guidance for the AI when composing in this style. */
  notes: string;
}

export interface StyleApi {
  /** Apply a style: sets stage background, loads fonts, sets FX chain (unless fx:false) and default ease. */
  apply(id: StyleId, opts?: { fx?: boolean; fonts?: boolean }): StyleDef;
  get(id: StyleId): StyleDef;
  list(): StyleId[];
  readonly current: StyleDef | undefined;
}

// ═══════════════════════════════ Audio (audio module) ═══════════════════════════════

export type BusName = 'music' | 'sfx' | 'voice' | 'ambience';

export type SfxName =
  | 'whoosh' | 'swoosh' | 'swish' | 'impact' | 'hit' | 'punch' | 'explosion' | 'boom' | 'laser'
  | 'zap' | 'coin' | 'pickup' | 'powerup' | 'jump' | 'land' | 'step' | 'click' | 'pop' | 'bubble'
  | 'blip' | 'select' | 'error' | 'success' | 'fail' | 'riser' | 'drop' | 'thunder' | 'glass'
  | 'bell' | 'chime' | 'magic' | 'sparkle' | 'heartbeat' | 'alarm' | 'engine' | 'door' | 'typing'
  | 'camera' | 'notification' | 'sword' | 'shield' | 'hurt' | 'death' | 'levelup' | 'countdown'
  | 'drumroll' | 'cymbal' | 'splash' | 'wind-gust' | 'tick' | 'gong';

export type AmbienceName =
  | 'rain' | 'storm' | 'wind' | 'ocean' | 'forest' | 'night' | 'city' | 'fire' | 'space'
  | 'cave' | 'underwater' | 'crowd' | 'cafe' | 'river' | 'birds' | 'room-tone';

export interface Sound {
  readonly playing: boolean;
  readonly duration: number;
  volume: number;
  rate: number;
  stop(fade?: number): void;
  readonly ended: Promise<void>;
}

export interface PlayOptions {
  /** Seconds on the master clock (default: now). */
  at?: number;
  volume?: number;
  loop?: boolean;
  rate?: number;
  /** -1 (left) … 1 (right). */
  pan?: number;
  fadeIn?: number;
  fadeOut?: number;
  /** Start offset into the source (seconds). */
  offset?: number;
  duration?: number;
  bus?: BusName;
}

export interface MusicOptions {
  mood?: MusicMood;
  genre?: MusicGenre;
  bpm?: number;
  /** e.g. 'C', 'Am', 'F#m'. Default chosen from mood. */
  key?: string;
  /** Seconds; default: clock duration or endless. Music resolves with an ending on duration. */
  duration?: number;
  at?: number;
  volume?: number;
  seed?: number;
  /** 0–1 arrangement density; tween music.intensity live. */
  intensity?: number;
  /** Section plan; each section lasts `barsPerSection` bars (default 4). */
  structure?: ('intro' | 'verse' | 'build' | 'drop' | 'chorus' | 'bridge' | 'breakdown' | 'outro')[];
  barsPerSection?: number;
}

export interface MusicTrack {
  readonly bpm: number;
  readonly key: string;
  /** Current beat index (float) on the master clock. */
  readonly beat: number;
  readonly section: string;
  intensity: number;
  volume: number;
  /** Seconds of the n-th beat/bar (for syncing visuals to music). */
  beatTime(n: number): number;
  barTime(n: number): number;
  onBeat(fn: (beat: number) => void): Off;
  onBar(fn: (bar: number) => void): Off;
  stop(fade?: number): void;
}

export interface AudioApi {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly buses: Record<BusName, GainNode>;
  readonly unlocked: boolean;
  /** Resume the AudioContext (needs a user gesture on most browsers; the runtime shows a tap-to-start overlay when needed). */
  unlock(): Promise<void>;
  /** Master volume 0–1. */
  volume: number;
  muted: boolean;
  /** Play a project audio asset (by name) or a decoded buffer. */
  play(source: string | AudioBuffer, opts?: PlayOptions): Sound;
  /** Procedural sound effect (no assets needed). */
  sfx(name: SfxName, opts?: { volume?: number; pitch?: number; pan?: number; at?: number; variation?: number; /** Stretches riser, wind-gust, typing and drumroll (s); ignored by others. */ duration?: number; /** Default 'sfx'. */ bus?: BusName }): void;
  /** Procedural looping ambience bed. `duration` ends it that many seconds after `at` (with `fadeOut`, default 1.5 s). */
  ambience(name: AmbienceName, opts?: { volume?: number; fadeIn?: number; at?: number; duration?: number; fadeOut?: number }): Sound;
  /** Procedural generative music (no assets needed). */
  music(opts?: MusicOptions): MusicTrack;
  /** Simple synth note. */
  tone(freq: number, duration: number, opts?: { type?: OscillatorType; volume?: number; attack?: number; release?: number; at?: number; bus?: BusName }): void;
  /** Temporarily lower a bus (e.g. music under voice). */
  duck(bus: BusName, amount?: number, duration?: number): void;
  stopAll(fade?: number): void;
  readonly analyser: {
    /** Overall loudness 0–1 (RMS, smoothed). */
    level(bus?: BusName): number;
    /** n frequency bands 0–1. */
    bands(n: number): number[];
    /** True on the frame of a strong onset (kicks/snares in music; hits and UI sounds on their own). */
    beat(): boolean;
  };
  /** Mixed output for recording. */
  readonly stream: MediaStream;
  /** Render every scheduled sound of this piece offline (for frame-exact export). onProgress gets 0–1. */
  renderOffline(duration: number, sampleRate?: number, onProgress?: (p: number) => void): Promise<AudioBuffer>;
}

export interface VoiceLine {
  readonly text: string;
  readonly start: number;
  readonly duration: number;
  readonly done: Promise<void>;
  stop(): void;
}

export interface VoiceApi {
  /**
   * Speak a line. Uses a generated speech asset when `asset` is given (exports with the video);
   * otherwise the device's speech synthesis (preview only — not captured in exports).
   * Adds captions when CV.captions.enabled. Ducks music automatically (exports keep the ducking
   * only for asset lines, since device speech is not in the file). Speech assets are evened out to
   * one loudness; `volume` is relative to it. `until` cuts the line off at that clock time.
   */
  say(text: string, opts?: { asset?: string; voice?: string; rate?: number; pitch?: number; at?: number; until?: number; volume?: number; captions?: boolean; speaker?: string }): VoiceLine;
  /** A scripted sequence of lines with automatic timing. */
  script(lines: { text: string; asset?: string; voice?: string; at?: number; speaker?: string; gap?: number }[]): VoiceLine[];
  /** Device voices (names). */
  voices(): string[];
  /** Current speech loudness 0–1 for lip sync (optionally for one speaker). */
  level(speaker?: string): number;
  readonly speaking: boolean;
}

// ═══════════════════════════════ Characters (2D) ═══════════════════════════════

export type CharacterAction = 'idle' | 'walk' | 'run' | 'jump' | 'wave' | 'talk' | 'dance' | 'sit' | 'cheer' | 'sad' | 'think' | 'point' | 'fall';
export type Expression = 'neutral' | 'happy' | 'sad' | 'angry' | 'surprised' | 'wink' | 'love' | 'scared' | 'sleepy';

export interface CharacterSpec {
  style?: 'cartoon' | 'chibi' | 'flat' | 'stick' | 'blob' | 'robot';
  species?: 'human' | 'cat' | 'dog' | 'bear' | 'rabbit' | 'fox' | 'robot' | 'monster' | 'alien' | 'bird';
  skin?: Color;
  hair?: { style?: 'short' | 'long' | 'bun' | 'spiky' | 'bald' | 'curly' | 'ponytail' | 'afro' | 'mohawk'; color?: Color };
  outfit?: { top?: Color; bottom?: Color; shoes?: Color; accessory?: 'none' | 'hat' | 'cap' | 'glasses' | 'scarf' | 'crown' | 'cape' | 'headphones' | 'bow' };
  eyes?: Color;
  /** Standing height in design units. Default 360. */
  height?: number;
  /** Outline color/width (style-dependent default). */
  outline?: { color: Color; width: number };
  seed?: number;
  name?: string;
}

export interface Character2D extends Node2D {
  readonly spec: CharacterSpec;
  action: CharacterAction;
  expression: Expression;
  /** 1 = facing right, -1 = left. */
  facing: 1 | -1;
  /** Mouth openness 0–1 (driven automatically while speaking). */
  mouth: number;
  /** Speak with lip sync (+ optional speech bubble). */
  say(text: string, opts?: { asset?: string; voice?: string; bubble?: boolean; at?: number }): VoiceLine;
  /** Walk/run to x (and optionally y); resolves on arrival. */
  moveTo(x: number, y?: number, opts?: { speed?: number; run?: boolean }): Promise<void>;
  lookAt(x: number, y: number): void;
}

// ═══════════════════════════════ Movie composer ═══════════════════════════════

export interface Anim {
  /** Seconds from scene start. */
  at: number;
  /** Default 0.6. */
  duration?: number;
  /** Target values: x, y, scale, rotation, alpha, any numeric/color prop of the element, a character's action, expression or facing. */
  to?: Record<string, number | string>;
  ease?: EaseName;
  /** The values may also stand directly here: { at: 2, x: '70%', action: 'jump' }. */
  [prop: string]: number | string | Record<string, number | string> | undefined;
}

/** `false` or 'none' = transparent (a 3D scene below shows). */
export type MovieBackground =
  | Color
  | false
  | { video: string; loop?: boolean; volume?: number }
  | (/** Hills and a ground band at the characters' feet; true = match the sky. */ { ground?: true | 'grass' | 'sand' | 'snow' | 'dirt' | 'stone' | 'road' | 'street' | 'moon' | 'mars' | 'lava' | Color } & (
      | { color: Color }
      | { gradient: Color[]; angle?: number }
      | { image: string; kenBurns?: false | { from?: { scale?: number; x?: number; y?: number }; to?: { scale?: number; x?: number; y?: number } } }
      | { sky: 'day' | 'sunset' | 'night' | 'space' | 'storm' | 'dawn' | 'underwater' }
      | { pattern: 'dots' | 'grid' | 'stripes' | 'noise' | 'waves'; colors?: Color[] }
    ));

/** Design units, a share of the stage like '25%', or a name: left/center/right, top/middle/bottom, floor (where characters stand). */
export type MoviePos = number | string;

/** Text style keys may stand directly on a text, title or counter element, or in its `style`. */
type MovieText = TextStyle & Pick<KineticTextOptions, 'effect' | 'by' | 'stagger' | 'idle'>;
type MovieEntrance = 'fade' | 'rise' | 'pop' | 'zoom' | 'none';

export type MovieElement = {
  id?: string; in?: number; out?: number; z?: number; layer?: LayerName; animate?: Anim[];
  x?: MoviePos; y?: MoviePos; scale?: number; rotation?: number; alpha?: number;
  /** Over the type's default (text animates with `effect` instead). */
  enter?: MovieEntrance; exit?: MovieEntrance;
} & (
  | ({ type: 'text'; text: string; style?: KineticTextOptions } & MovieText)
  | ({ type: 'title'; text: string; subtitle?: string; layout?: 'center' | 'lower' | 'upper' | 'left'; accent?: Color; style?: KineticTextOptions; subtitleStyle?: TextStyle } & MovieText)
  | { type: 'lowerThird'; name: string; role?: string; accent?: Color; panel?: Color; color?: Color }
  | { type: 'image'; asset: string; w?: number; h?: number; fit?: 'cover' | 'contain' | 'fill'; radius?: number }
  | { type: 'video'; asset: string; w?: number; h?: number; fit?: 'cover' | 'contain' | 'fill'; radius?: number; loop?: boolean; volume?: number }
  | ({ type: 'shape'; shape: ShapeKind; options?: ShapeOptions } & Omit<ShapeOptions, 'x' | 'y'>)
  | { type: 'character'; character: CharacterSpec; action?: CharacterAction; expression?: Expression; facing?: 1 | -1 | 'left' | 'right'; walkTo?: { x: MoviePos; y?: MoviePos; /** Default: when the previous leg arrives. */ at?: number; run?: boolean; /** Design units per second. */ speed?: number }[] }
  | ({ type: 'particles'; preset: ParticlePreset; options?: Partial<ParticleOptions> } & Omit<Partial<ParticleOptions>, 'alpha'>)
  | { type: 'bars'; data: ({ label: string; value: number; color?: Color } | [string, number] | number)[] | Record<string, number>; w?: number; h?: number; title?: string; /** Label or index: the others step back. */ highlight?: string | number; prefix?: string; suffix?: string; decimals?: number; /** Default: more than 7 bars or long labels. */ horizontal?: boolean; colors?: Color[]; card?: boolean }
  | ({ type: 'counter'; to: number; /** Default 0. */ from?: number; /** Default 1.8. */ duration?: number; ease?: EaseName; prefix?: string; suffix?: string; decimals?: number; separator?: string; style?: TextStyle } & MovieText)
  | { type: 'custom'; /** Drawn from the element's x/y (0, 0 by default). */ draw: (ctx: CanvasRenderingContext2D, t: number, sceneTime: number) => void }
);

export interface MovieVoice {
  text: string;
  /** Generated speech asset (exports with the video). */
  asset?: string;
  voice?: string;
  /** Seconds from scene start. Default: right after the previous line. */
  at?: number;
  /** Element id of a character to lip-sync. */
  speaker?: string;
  rate?: number;
  /** Speech bubble at the speaker. */
  bubble?: boolean;
}

export interface MovieScene {
  id?: string;
  /** Seconds. If omitted: long enough for its voice lines (+0.8s), min 3. */
  duration?: number;
  background?: MovieBackground;
  /** Transition INTO this scene. */
  transition?: TransitionName | { type: TransitionName; duration?: number };
  /** Default: a slow push-in. false = locked. */
  camera?: false | { from?: { x?: number; y?: number; zoom?: number; rotation?: number }; to?: { x?: number; y?: number; zoom?: number; rotation?: number }; ease?: EaseName; shake?: number };
  elements?: MovieElement[];
  voice?: (string | MovieVoice)[];
  /** A sound by name (at 0) or with its time; also an audio asset's name. */
  sfx?: (SfxName | string | { name: SfxName | string; at?: number; volume?: number })[];
  fx?: FxPassSpec[];
  /** 'none' silences the movie's own. */
  ambience?: AmbienceName | 'none';
  /** Custom per-frame hook (sceneTime = seconds since scene start). */
  onDraw?: (ctx: CanvasRenderingContext2D, t: number, sceneTime: number) => void;
  /** Hook for 3D scenes (requires codevid-3d.js): called once when the scene starts. */
  onEnter?: () => void;
}

export interface MovieSpec {
  title?: string;
  style?: StyleId;
  /** Background music: a mood, procedural options, or a generated/uploaded asset. true = what suits the style. */
  music?: true | MusicMood | string | MusicOptions | { asset: string; volume?: number; loop?: boolean };
  ambience?: AmbienceName;
  /** Burned-in captions from voice lines. Default true. */
  captions?: boolean | CaptionStyle;
  /** Default transition between scenes. Default { type: 'crossfade', duration: 0.6 }. */
  transition?: TransitionName | { type: TransitionName; duration?: number };
  scenes: MovieScene[];
}

export interface Movie {
  readonly duration: number;
  readonly scenes: { id: string; start: number; end: number }[];
  /** Index of the current scene. */
  readonly sceneIndex: number;
  on(event: 'scene', fn: (index: number, id: string) => void): Off;
  /** The live object behind an element id: a Character2D for a character, else its text, shape or particle node. */
  get(id: string): Character2D | Node2D | Emitter | undefined;
  /** Remove the movie, its sound and its scene effects. */
  destroy(): void;
}

// ═══════════════════════════════ Game kit (game module) ═══════════════════════════════

export interface EntityOptions {
  tag?: string;
  x?: number;
  y?: number;
  /** Size for rect bodies. */
  w?: number;
  h?: number;
  /** Radius for circle bodies. */
  r?: number;
  shape?: 'rect' | 'circle';
  vx?: number;
  vy?: number;
  /** Collides and blocks. Default true. */
  solid?: boolean;
  /** Immovable (walls, platforms). */
  static?: boolean;
  /** Overlap events only, no blocking. */
  sensor?: boolean;
  gravityScale?: number;
  friction?: number;
  bounce?: number;
  color?: Color;
  /** Sprite asset name / canvas, or a sprite generated with CV.sprites.make. */
  sprite?: string | CanvasImageSource;
  draw?: (ctx: CanvasRenderingContext2D, e: Entity) => void;
  update?: (e: Entity, dt: number) => void;
  health?: number;
  data?: Record<string, unknown>;
  z?: number;
  /** Force a sprite animation (default: picked from the motion). */
  anim?: string;
  /** Sprite draw scale relative to the body. Default 1. */
  spriteScale?: number;
  /** Seconds to live, then destroyed. */
  life?: number;
  /** Bullet behaviour (default: tag contains 'bullet'): stops at walls, overlaps everything else. */
  bullet?: boolean;
  /** Seconds of invulnerability after a hit (default 0.9 for the player or health > 1, else 0). */
  invulnerable?: number;
  /** Max falling speed (units/s). */
  maxFall?: number;
  /** Leaving the world bounds. Default 'auto'. */
  outOfBounds?: 'auto' | 'clamp' | 'destroy' | 'wrap' | 'none';
  /** Sprite facing: 1 = right, −1 = left. */
  facing?: 1 | -1;
  rotation?: number;
  alpha?: number;
  visible?: boolean;
  scale?: number;
}

export interface Entity extends Node2D {
  readonly id: number;
  tag: string;
  w: number;
  h: number;
  r: number;
  shape: 'rect' | 'circle';
  vx: number;
  vy: number;
  solid: boolean;
  static: boolean;
  sensor: boolean;
  gravityScale: number;
  friction: number;
  bounce: number;
  readonly onGround: boolean;
  readonly touching: { left: boolean; right: boolean; top: boolean; bottom: boolean };
  color: Color;
  health: number;
  data: Record<string, unknown>;
  on(event: 'collide' | 'overlap' | 'destroy' | 'damage', fn: (other: Entity | null, info?: unknown) => void): Off;
  damage(amount: number, from?: Entity): void;
  /** Brief flash (hit feedback). */
  flash(color?: Color, duration?: number): void;
  /** Health at creation (for bars). */
  maxHealth: number;
  /** Seconds of invulnerability left (0 = vulnerable). */
  readonly invulnerable: number;
  /** Sprite facing: 1 = right, −1 = left. */
  facing: 1 | -1;
  /** Springy squash/stretch, e.g. squash(-0.2, 0.25) on a jump. */
  squash(sx: number, sy: number): void;
  /** Touching another entity, or any live entity with this tag. */
  overlaps(target: Entity | string): boolean;
  distanceTo(target: Vec2): number;
}

/** Options of Game.burst(): a quick particle burst at a world point. */
export interface GameBurstOptions {
  kind?: 'pop' | 'dust' | 'spark' | 'confetti' | 'smoke' | 'ring' | 'skid';
  color?: Color | Color[];
  count?: number;
  size?: number;
  speed?: number;
  /** Degrees; default: all directions. */
  angle?: number;
  spread?: number;
  life?: number;
  gravity?: number;
}

export interface Game {
  readonly entities: Entity[];
  add(opts: EntityOptions): Entity;
  remove(e: Entity): void;
  find(tag: string): Entity[];
  first(tag: string): Entity | undefined;
  /** Gravity in design units/s² (default 2400 for platformers, 0 for top-down). */
  gravity: number;
  /** Fixed-step game logic. */
  onUpdate(fn: (dt: number) => void): Off;
  /** 'start' fires when the title screen is dismissed (first play). */
  on(event: 'over' | 'win' | 'restart' | 'pause' | 'resume' | 'score' | 'start', fn: (data?: unknown) => void): Off;
  state: Record<string, unknown>;
  score: number;
  lives: number;
  readonly paused: boolean;
  readonly isOver: boolean;
  pause(): void;
  resume(): void;
  over(message?: string): void;
  win(message?: string): void;
  restart(): void;
  /** World bounds (design units); entities are clamped/killed outside if configured. */
  bounds: { x: number; y: number; w: number; h: number };
  readonly camera: Camera2D;
  readonly tilemap: Tilemap | undefined;
  /** Attach a tilemap for collisions/drawing. */
  useTilemap(map: Tilemap): void;
  /** First live entity tagged 'player' (case-insensitive). */
  readonly player: Entity | undefined;
  /** Skip the title screen. */
  start(): void;
  /** Particle burst at a world point (pickups, hits, landings). */
  burst(x: number, y: number, opts?: GameBurstOptions): void;
}

export interface GameOptions {
  gravity?: number;
  /** Logic step in seconds. Default 1/120. */
  fixedStep?: number;
  bounds?: { x: number; y: number; w: number; h: number };
  /** On-screen controls for touch devices. 'auto' picks from the controllers used. */
  touchControls?: 'auto' | 'joystick' | 'dpad' | 'buttons' | 'none';
  /** Action buttons to show on touch (e.g. ['jump','fire']). */
  buttons?: string[];
  pixelArt?: boolean;
  /** Show title/game-over/win screens with tap-to-start. Default true. */
  screens?: boolean | { title?: string; subtitle?: string; overText?: string; winText?: string };
  lives?: number;
  /** false hides the automatic score/lives/health HUD. Default true. */
  hud?: boolean;
  /** false mutes the built-in sounds (jump, land, hurt, pop, …). Default true. */
  sfx?: boolean;
}

export interface InputApi {
  /** Held this frame (KeyboardEvent.code, e.g. 'ArrowLeft', 'KeyW', 'Space'). */
  key(code: string): boolean;
  pressed(code: string): boolean;
  released(code: string): boolean;
  /** Combined keyboard/joystick/gamepad axis −1…1. */
  axis(name: 'x' | 'y'): number;
  /** Named action mapped from keys/touch buttons/gamepad: 'jump','fire','action','up','down','left','right','pause','a','b'. */
  action(name: string): boolean;
  actionPressed(name: string): boolean;
  readonly pointer: { x: number; y: number; down: boolean; pressed: boolean; released: boolean; worldX: number; worldY: number };
  /** Swipe gesture this frame, if any. */
  readonly swipe: 'left' | 'right' | 'up' | 'down' | null;
  readonly tap: boolean;
  /** Add an on-screen joystick / buttons explicitly. */
  joystick(opts?: { side?: 'left' | 'right'; size?: number }): void;
  buttons(names: string[], opts?: { side?: 'left' | 'right' }): void;
  /** Map an action to keys. */
  bind(action: string, codes: string[]): void;
  vibrate(ms: number | number[]): void;
  readonly touch: boolean;
}

export interface PlatformerOptions {
  speed?: number;
  accel?: number;
  jump?: number;
  /** Seconds of grace after leaving a ledge. */
  coyote?: number;
  /** Seconds a jump press is remembered before landing. */
  buffer?: number;
  doubleJump?: boolean;
  wallJump?: boolean;
  /** Variable jump height when releasing early. */
  variableJump?: boolean;
  /** Steering strength in the air, 0–1. Default 0.65. */
  airControl?: number;
  /** Squash/stretch on jumps and landings. Default true. */
  squash?: boolean;
}

export interface ControllersApi {
  platformer(e: Entity, opts?: PlatformerOptions): Off;
  topdown(e: Entity, opts?: { speed?: number; accel?: number; friction?: number; faceMovement?: boolean }): Off;
  /** Auto-run with jump/slide (endless runner). */
  runner(e: Entity, opts?: { speed?: number; jump?: number; accelerate?: number; doubleJump?: boolean }): Off;
  /** One-button flight: tap/space to rise, else fall. `speed` = constant horizontal speed (default 0: the world scrolls instead). */
  flap(e: Entity, opts?: { flap?: number; maxFall?: number; speed?: number }): Off;
  /** Car-style steering. */
  car(e: Entity, opts?: { accel?: number; maxSpeed?: number; turn?: number; drift?: number }): Off;
  /** Spaceship: turn, thrust and drift. Wraps around the world edges unless wrap: false. */
  ship(e: Entity, opts?: { thrust?: number; turn?: number; drag?: number; maxSpeed?: number; wrap?: boolean }): Off;
}

export interface Tilemap {
  readonly cols: number;
  readonly rows: number;
  readonly tileSize: number;
  get(col: number, row: number): number;
  set(col: number, row: number, v: number): void;
  isSolid(col: number, row: number): boolean;
  solidAt(x: number, y: number): boolean;
  toCell(x: number, y: number): { col: number; row: number };
  toWorld(col: number, row: number): Vec2;
  /** Draw visible tiles (camera-aware). Called automatically when attached to a game. */
  draw(ctx: CanvasRenderingContext2D): void;
  /** A* over walkable cells; returns world-space waypoints. */
  path(from: Vec2, to: Vec2): Vec2[];
  /** Cells with this value (e.g. spawn points). */
  find(value: number): { col: number; row: number }[];
  /** Value at a world point. */
  at(x: number, y: number): number;
  /** Size in world units. */
  readonly width: number;
  readonly height: number;
  /** 'side' = platformer look, 'top' = top-down walls and floors. */
  readonly view: 'side' | 'top';
}

export interface TileDef {
  color?: Color;
  sprite?: string | CanvasImageSource;
  solid?: boolean;
  /** One-way platform (solid from above). */
  platform?: boolean;
  /** Draw style for procedural tiles. */
  style?: 'flat' | 'brick' | 'grass' | 'stone' | 'water' | 'lava' | 'ice' | 'wood' | 'metal' | 'dirt' | 'sand';
}

export interface TilemapApi {
  create(opts: { tileSize: number; cols?: number; rows?: number; data?: number[][] | string[]; legend?: Record<string, number>; tiles?: Record<number, TileDef>; /** Default: inferred (generator › controllers › gravity). */ view?: 'side' | 'top' }): Tilemap;
  generate: {
    /** Cellular-automata caves: 1 = wall, 0 = floor. */
    caves(cols: number, rows: number, opts?: { fill?: number; steps?: number; seed?: number }): number[][];
    /** Rooms + corridors: 1 = wall, 0 = floor, 2 = door, 3 = start, 4 = exit. */
    dungeon(cols: number, rows: number, opts?: { rooms?: number; seed?: number }): number[][];
    /** Side-view level: 1 = ground, 2 = platform, 5 = coin, 6 = enemy spawn, 3 = start, 4 = goal. */
    platformer(cols: number, rows: number, opts?: { seed?: number; difficulty?: number }): number[][];
    /** Perfect maze: 1 = wall, 0 = path. */
    maze(cols: number, rows: number, opts?: { seed?: number }): number[][];
    /** Top-down overworld: 0 water, 1 sand, 2 grass, 3 forest, 4 rock, 5 snow. */
    overworld(cols: number, rows: number, opts?: { seed?: number; scale?: number }): number[][];
  };
}

export interface AiApi {
  patrol(e: Entity, points: Vec2[], speed?: number): Off;
  chase(e: Entity, target: Entity, opts?: { speed?: number; range?: number; usePath?: boolean }): Off;
  flee(e: Entity, target: Entity, opts?: { speed?: number; range?: number }): Off;
  wander(e: Entity, opts?: { speed?: number; radius?: number }): Off;
  /** Jump back-and-forth walker that turns at ledges/walls (platformer enemy). */
  walker(e: Entity, opts?: { speed?: number; turnAtLedges?: boolean }): Off;
  /** Shoot at a target every interval. */
  shooter(e: Entity, target: Entity, opts: { every: number; speed: number; spawn: (from: Entity, dir: Vec2) => Entity; /** Only fires within this distance. Default 1400. */ range?: number }): Off;
  fsm<S extends string>(initial: S, states: Record<S, { enter?(): void; update?(dt: number): S | void; exit?(): void }>): { readonly state: S; go(s: S): void; update(dt: number): void };
}

export interface HudApi {
  text(id: string, str: string, opts?: TextStyle & { x?: number; y?: number; anchor?: 'tl' | 'tr' | 'bl' | 'br' | 'top' | 'bottom' | 'center' }): void;
  bar(id: string, value: number, max: number, opts?: { x?: number; y?: number; w?: number; h?: number; color?: Color; back?: Color; label?: string; anchor?: 'tl' | 'tr' | 'bl' | 'br' | 'top' | 'bottom' }): void;
  /** Big centered message for `duration` seconds. */
  message(text: string, duration?: number, style?: TextStyle): void;
  /** Floating popup text at a world position ("+100"). */
  popup(text: string, x: number, y: number, opts?: { color?: Color; size?: number }): void;
  remove(id: string): void;
  clear(): void;
}

export type SpriteKind =
  | 'hero' | 'knight' | 'wizard' | 'robot' | 'slime' | 'bat' | 'ghost' | 'skeleton' | 'zombie'
  | 'coin' | 'gem' | 'heart' | 'key' | 'chest' | 'potion' | 'sword' | 'star' | 'tree' | 'rock'
  | 'bush' | 'flower' | 'door' | 'crate' | 'spike' | 'flag' | 'ship' | 'ufo' | 'asteroid'
  | 'bullet' | 'missile' | 'car' | 'bird' | 'fish' | 'cloud' | 'mushroom' | 'cat' | 'dog';

export interface SpritesApi {
  /**
   * Procedurally drawn pixel-art sprite sheet. Returns a canvas with frames laid out horizontally
   * and the animation map to pass to CV.sprite(..., { frameWidth, frameHeight, animations }).
   */
  make(kind: SpriteKind, opts?: { color?: Color; accent?: Color; size?: number; seed?: number; pixel?: number }): {
    canvas: HTMLCanvasElement;
    frameWidth: number;
    frameHeight: number;
    animations: Record<string, number[]>;
    /** Frame count, per-animation fps and the opaque box of the art (px in a frame). */
    frames: number;
    fps: Record<string, number>;
    box: { x: number; y: number; w: number; h: number };
  };
}

export interface SaveApi {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export interface GameApi {
  create(opts?: GameOptions): Game;
}

// ═══════════════════════════════ 3D kit (codevid-3d.js) ═══════════════════════════════

export type LightPreset = 'studio' | 'sunset' | 'night' | 'noon' | 'overcast' | 'neon' | 'moody' | 'space' | 'underwater' | 'golden';
export type MaterialPreset =
  | 'toon' | 'clay' | 'plastic' | 'metal' | 'chrome' | 'gold' | 'glass' | 'emissive' | 'neon'
  | 'matte' | 'wood' | 'stone' | 'water' | 'hologram' | 'ice' | 'lava' | 'fabric' | 'rubber';

export interface WorldOptions {
  background?: Color;
  fog?: { color?: Color; near?: number; far?: number; density?: number };
  /** fit: 'auto' (default) keeps the horizontal field on portrait stages; 'vertical' = plain three.js. */
  camera?: { fov?: number; position?: [number, number, number]; lookAt?: [number, number, number]; near?: number; far?: number; fit?: 'auto' | 'vertical' };
  lights?: LightPreset | false;
  shadows?: boolean;
  /** Touch/mouse camera controls for interactive scenes. Default 'none'. */
  controls?: 'none' | 'orbit' | 'fly' | 'firstPerson';
  toneMapping?: 'aces' | 'agx' | 'neutral' | 'none';
  exposure?: number;
  antialias?: boolean;
  /** Applies style hints (toon, outline, pixelate, bloom) from CV.style. */
  style?: StyleId;
  /** Post passes on the 3D render (bloom etc.). Stage-level FX (CV.fx) still apply after. */
  post?: ('bloom' | 'outline' | 'pixelate' | 'dof' | 'fxaa' | 'ssao')[];
  bloom?: { strength?: number; radius?: number; threshold?: number };
  /** Stage composite order. Default −1000 (ORDER.composite: under 2D world nodes and CV.onDraw). */
  order?: number;
  /** Render scale 0.25–1 of the stage buffer. Default 1. */
  resolution?: number;
}

export interface Terrain {
  readonly mesh: unknown; // THREE.Mesh
  /** Ground height at world (x,z). */
  heightAt(x: number, z: number): number;
  readonly size: number;
  /** 0 = flat … 1 = vertical. */
  slopeAt(x: number, z: number): number;
  /** Water surface height, or null without water. */
  readonly waterLevel: number | null;
  readonly biome: string;
  readonly minHeight: number;
  readonly maxHeight: number;
}

export interface Character3D {
  readonly object: unknown; // THREE.Group
  /** duration: back to idle after N s; seat: sit on a seat of that height (m). */
  play(action: 'idle' | 'walk' | 'run' | 'wave' | 'jump' | 'dance' | 'sit' | 'talk', opts?: { speed?: number; duration?: number; seat?: number }): void;
  moveTo(target: [number, number, number], opts?: { speed?: number; run?: boolean }): Promise<void>;
  /** Head tracks a point, a THREE.Object3D or another character's eyes; null releases. */
  lookAt(target: [number, number, number] | object | null): void;
  /** Turn the body toward a point / object. */
  face(target: [number, number, number] | object): void;
  /** Stop walking where the character is now. */
  stop(): void;
  readonly action: string;
  readonly moving: boolean;
  /** Eye height in metres. */
  readonly eyeHeight: number;
  /** 0–1 mouth open for lip sync. */
  mouth: number;
  setColors(colors: { skin?: Color; top?: Color; bottom?: Color; hair?: Color }): void;
}

export interface CameraMoves {
  orbit(target: [number, number, number], opts?: { radius?: number; height?: number; speed?: number; start?: number }): Off;
  dolly(from: [number, number, number], to: [number, number, number], opts?: { duration?: number; at?: number; ease?: EaseName; lookAt?: [number, number, number] }): Promise<void>;
  /** Fly along a smooth path through points, looking ahead (or at lookAt). */
  flyThrough(points: [number, number, number][], opts?: { duration?: number; at?: number; lookAt?: [number, number, number]; ease?: EaseName; loop?: boolean }): Promise<void>;
  follow(object: unknown, opts?: { offset?: [number, number, number]; lerp?: number; lookAhead?: number }): Off;
  crane(opts: { target: [number, number, number]; fromHeight: number; toHeight: number; radius?: number; duration?: number; at?: number }): Promise<void>;
  shake(intensity?: number, duration?: number): void;
  lookAt(target: [number, number, number], duration?: number): void;
}

export interface World3D {
  readonly THREE: unknown; // typeof import('three')
  readonly scene: any;
  readonly camera: any;
  readonly renderer: any;
  readonly canvas: HTMLCanvasElement;
  add<T>(obj: T): T;
  remove(obj: unknown): void;
  /** Called every frame before render (dt, t seconds). */
  onFrame(fn: (dt: number, t: number) => void): Off;
  lights(preset: LightPreset): void;
  sky(opts?: { preset?: 'day' | 'sunset' | 'dawn' | 'night' | 'space' | 'overcast' | 'storm'; sunElevation?: number; sunAzimuth?: number; stars?: boolean; clouds?: boolean }): void;
  ground(opts?: { size?: number; color?: Color; material?: MaterialPreset; grid?: boolean }): unknown;
  terrain(opts?: { size?: number; segments?: number; height?: number; seed?: number; biome?: 'grassland' | 'desert' | 'snow' | 'alien' | 'volcanic' | 'islands' | 'canyon'; water?: boolean }): Terrain;
  water(opts?: { size?: number; level?: number; color?: Color; waves?: number }): unknown;
  /** clear: radius kept free around the origin (default 5 when area > 30). */
  trees(opts?: { count?: number; area?: number; kind?: 'pine' | 'oak' | 'palm' | 'birch' | 'cactus' | 'alien' | 'sakura'; seed?: number; on?: Terrain; clear?: number }): unknown;
  rocks(opts?: { count?: number; area?: number; seed?: number; on?: Terrain; clear?: number }): unknown;
  /** height: mean blade height (0.45 meadow, 0.2 lawn). */
  grass(opts?: { count?: number; area?: number; color?: Color; on?: Terrain; height?: number }): unknown;
  clouds(opts?: { count?: number; height?: number; area?: number }): unknown;
  stars(opts?: { count?: number; radius?: number }): unknown;
  city(opts?: { blocks?: number; seed?: number; night?: boolean; neon?: boolean }): unknown;
  material(preset: MaterialPreset, opts?: { color?: Color; emissive?: Color; emissiveIntensity?: number; roughness?: number; metalness?: number; opacity?: number }): unknown;
  /** Quick primitives with a material preset. */
  box(opts?: { size?: [number, number, number]; position?: [number, number, number]; material?: MaterialPreset; color?: Color }): any;
  sphere(opts?: { radius?: number; position?: [number, number, number]; material?: MaterialPreset; color?: Color; segments?: number }): any;
  cylinder(opts?: { radius?: number; height?: number; position?: [number, number, number]; material?: MaterialPreset; color?: Color }): any;
  plane(opts?: { size?: [number, number]; position?: [number, number, number]; rotation?: [number, number, number]; material?: MaterialPreset; color?: Color }): any;
  text3d(text: string, opts?: { size?: number; depth?: number; position?: [number, number, number]; material?: MaterialPreset; color?: Color }): any;
  /** name: speaker for lip sync (CV.voice); hairStyle 0–3; ground: stick to the terrain (default true). */
  character(spec?: { skin?: Color; top?: Color; bottom?: Color; hair?: Color; style?: 'lowpoly' | 'toon' | 'robot'; scale?: number; name?: string; hairStyle?: number; position?: [number, number, number]; ground?: boolean }): Character3D;
  particles(preset: 'snow' | 'rain' | 'fireflies' | 'sparks' | 'dust' | 'stars' | 'embers' | 'bubbles' | 'leaves', opts?: { count?: number; area?: number; color?: Color; height?: number; size?: number; speed?: number; position?: [number, number, number]; opacity?: number }): unknown;
  weather(kind: 'clear' | 'rain' | 'snow' | 'fog' | 'storm'): void;
  /** Animated day/night: cycle seconds per day, start 0–1 (0.25 = sunrise). */
  dayNight(opts?: { cycle?: number; start?: number }): void;
  readonly cameraMove: CameraMoves;
  /**
   * Load a glTF/GLB project asset (added to the scene). The group also has `clips`,
   * `play(name?, { loop, fade, speed })` and `fit(size)`.
   */
  loadModel(asset: string): Promise<any>;
  /** Pointer raycast against scene objects. */
  pick(clientX: number, clientY: number): any[];
  /** Stage composite order (default −1000 = ORDER.composite, under 2D world nodes). */
  readonly order: number;
  /** Free the renderer and stop drawing (the world cannot be used afterwards). */
  dispose(): void;
}

export interface ThreeApi {
  readonly THREE: unknown;
  world(opts?: WorldOptions): World3D;
}

// ═══════════════════════════════ Recording & bridge ═══════════════════════════════

export interface RecorderApi {
  readonly recording: boolean;
  /** Record the stage output (+ audio). Usually triggered by the app, not by project code. */
  record(opts?: { duration?: number; fps?: number; method?: 'realtime' | 'smooth'; height?: number; includeAudio?: boolean; onProgress?: (p: number) => void }): Promise<{ blob: Blob; mime: string; duration: number; width: number; height: number }>;
  stop(): void;
}

// ═══════════════════════════════ The CV global ═══════════════════════════════

export interface CVApi {
  readonly version: string;
  /** Boot mode the preview was started in. */
  readonly mode: 'interactive' | 'headless' | 'record';

  // core
  stage(opts?: StageOptions): Stage;
  /** The current stage (created lazily with defaults on first access). */
  readonly current: Stage;
  readonly clock: Clock;
  /** Declare the piece length in seconds (enables scrubbing, looping and auto-length recording). */
  duration(seconds: number): void;
  on(phase: Phase, fn: (ctx: CanvasRenderingContext2D, t: number, dt: number) => void, order?: number): Off;
  on(event: ClockEvent, fn: () => void): Off;
  onUpdate(fn: (dt: number, t: number) => void): Off;
  onDraw(fn: (ctx: CanvasRenderingContext2D, t: number, dt: number) => void, order?: number): Off;
  /** Clock-based timers (pause/seek aware). */
  after(seconds: number, fn: () => void): Off;
  every(seconds: number, fn: () => void): Off;
  /** Run async setup after fonts/assets listed are ready; errors are reported to the app. */
  start(fn: () => void | Promise<void>, preload?: string[]): void;

  timeline(opts?: TimelineOptions): Timeline;
  tween(target: object, props: Record<string, number | string>, vars?: TweenVars & { at?: number }): Timeline;
  readonly ease: EaseApi;
  readonly math: MathApi;
  rng(seed?: number | string): Rng;
  /** Shared RNG seeded from the boot seed (stable across reloads). */
  readonly random: Rng;
  readonly noise: NoiseApi;
  readonly color: ColorApi;
  readonly draw: DrawApi;
  readonly fonts: FontsApi;
  readonly text: TextApi;

  // display list
  add<T extends Node2D>(node: T, layer?: LayerName): T;
  remove(node: Node2D): void;
  group(opts?: Partial<Pick<Node2D, 'x' | 'y' | 'rotation' | 'scale' | 'alpha' | 'z'>> & { layer?: LayerName }): Group;
  shape(kind: ShapeKind, opts?: ShapeOptions): ShapeNode;
  sprite(source: string | CanvasImageSource, opts?: SpriteOptions): SpriteNode;
  /** Generic custom node from a draw (and optional update) function. */
  node(draw: (ctx: CanvasRenderingContext2D, t: number) => void, opts?: Partial<Pick<Node2D, 'x' | 'y' | 'rotation' | 'scale' | 'alpha' | 'z'>> & { layer?: LayerName; update?: (dt: number, t: number) => void }): Node2D;
  particles(preset: ParticlePreset | Partial<ParticleOptions>, opts?: Omit<Partial<ParticleOptions>, 'alpha'> & { x?: number; y?: number; layer?: LayerName; z?: number; autoStart?: boolean; /** Scales the whole effect (sizes, speeds, forces). */ scale?: number; rotation?: number; /** [start, end] = each particle's alpha over its life; a number = the emitter's opacity (fades the whole effect). */ alpha?: [number, number] | number; visible?: boolean }): Emitter;
  readonly camera: Camera2D;
  readonly scenes: ScenesApi;
  readonly captions: CaptionsApi;

  // assets
  /** Blob URL of a project asset, or undefined. */
  asset(name: string): string | undefined;
  readonly assets: { list(): AssetInfo[]; has(name: string): boolean };
  readonly load: LoadApi;

  // fx & style
  readonly fx: FxApi;
  readonly style: StyleApi;

  // audio
  readonly audio: AudioApi;
  readonly voice: VoiceApi;

  // characters & movies
  character(spec?: CharacterSpec, opts?: Partial<Pick<Node2D, 'x' | 'y' | 'scale' | 'z'>> & { layer?: LayerName }): Character2D;
  movie(spec: MovieSpec): Movie;

  // games
  readonly game: GameApi;
  readonly input: InputApi;
  readonly controllers: ControllersApi;
  readonly tilemap: TilemapApi;
  readonly ai: AiApi;
  readonly hud: HudApi;
  readonly sprites: SpritesApi;
  readonly save: SaveApi;

  // 3D (present only when codevid-3d.js is loaded)
  three?: ThreeApi;

  // export
  readonly recorder: RecorderApi;

  /** AI/user shortcut library: code shortcuts are installed here by name. */
  readonly lib: Record<string, any> & { define(name: string, value: unknown): void };

  /** Developer helpers. */
  readonly debug: { fps(show?: boolean): void; log(...args: unknown[]): void; grid(show?: boolean, step?: number): void };
}

declare global {
  interface Window {
    CV: CVApi;
  }
}
