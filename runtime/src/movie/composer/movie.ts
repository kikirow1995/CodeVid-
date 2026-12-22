/**
 * CV.movie runtime: normalises the spec, lays out the timeline (voice-driven durations,
 * transitions centred on scene boundaries), schedules all sound up front and renders the
 * scenes itself every frame — one scene directly, or two scenes into stage buffers composited
 * by the transition painter during an overlap. Rendering depends only on clock time, so
 * seeking, fast-forward and frame-exact export all show the same picture.
 */
import type { FxApi, FxPassSpec, LoadApi, Movie, Off, StyleApi, StyleDef } from '../../api';
import { captionBox, captionTop } from '../../gfx/caption-box';
import { ORDER, UPDATE_ORDER, type Kernel, type StageInternal } from '../../kernel';
import { makeCharacterNode } from '../character';
import { hashInt, hashString } from '../util/rng';
import type { Warn } from '../util/validate';
import { MovieSound, knownDuration } from './audio';
import { CharacterElement } from './elements/character';
import { VideoElement } from './elements/media';
import { SceneRuntime, type SceneEnv } from './scene';
import { normalizeMovie, type NMovie, type NVoice } from './spec';
import { makeTheme, type Theme } from './theme';
import { frameScenes, layoutMovie, sceneWindow, type FrameScenes } from './timeline';
import { drawTransition } from './transitions';
import { VideoClip } from './video';

/** Above 3D composites, below the gfx world layer and CV.onDraw. */
export const MOVIE_DRAW_ORDER = ORDER.world - 50;
/** Before display-list nodes update. */
export const MOVIE_UPDATE_ORDER = UPDATE_ORDER.nodes - 5;

interface Buf {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

interface ClipUse {
  clip: VideoClip;
  scene: number;
  /** null = scene background (plays from when the scene appears). */
  el: VideoElement | null;
}

function newFrame(): FrameScenes {
  return { to: -1, from: -2, p: 0, nominal: -1 };
}

export class MovieRuntime implements Movie {
  private readonly m: NMovie;
  private readonly th: Theme;
  private readonly styleDef: StyleDef | undefined;
  private readonly seed: number;
  /** Movie start on the clock (0 unless the movie is created while the piece runs). */
  private readonly t0: number;
  private total = 0;
  private runtimes: SceneRuntime[] = [];
  private readonly info: { id: string; start: number; end: number }[] = [];
  private readonly voiceDur = new Map<string, number>();
  private finalized = false;
  private dead = false;
  private readonly fsDraw = newFrame();
  private readonly fsUpd = newFrame();
  private readonly fsQuery = newFrame();
  private bufA: Buf | null = null;
  private bufB: Buf | null = null;
  private bufW = 0;
  private bufH = 0;
  private transitionFailed = false;
  private lastT = -Infinity;
  private nominal = -1;
  private readonly listeners = new Set<(index: number, id: string) => void>();
  private readonly offs: Off[] = [];
  private readonly clips: ClipUse[] = [];
  private readonly sound: MovieSound;
  private baseFx: FxPassSpec[] | null = null;
  private sceneFx = false;
  private readonly report: (err: unknown) => void;

  constructor(
    private readonly k: Kernel,
    spec: unknown,
    private readonly warn: Warn,
  ) {
    this.report = (err) => k.reportError(err, 'runtime');
    this.m = normalizeMovie(spec, warn);
    // Stage first, then the style: a post-processing chain installed before the stage exists is
    // not connected to the display until the stage is next configured, so re-configure once
    // (no-op otherwise) to also cover a style the piece applied before calling CV.movie.
    const stage = k.stage();
    k.stage({});
    this.styleDef = this.applyStyle();
    const chain = k.uses.fx || [];
    this.th = makeTheme(this.styleDef, stage.width, stage.height, chain.includes('letterbox'), this.makeRoomForCaptions(stage));
    this.seed = hashInt((k.boot?.seed ?? 1) * 31 + hashString(this.m.title || 'movie'));
    this.t0 = k.clock.time > 0.001 ? k.clock.time : 0;
    this.sound = new MovieSound(k, warn, this.report);
    k.uses.movie = true;
    this.offs.push(k.on('draw', this.onDraw, MOVIE_DRAW_ORDER));
    this.offs.push(k.on('update', this.onUpdate, MOVIE_UPDATE_ORDER));
    this.offs.push(k.onEvent('restart', () => this.rewind()));
    const pending = this.decodeVoice();
    this.layout();
    if (pending) {
      // Generated speech whose length could not be read from the file header: decode first,
      // then lay out again (holds the start of the piece meanwhile).
      k.hold(
        pending.then(() => {
          if (this.dead) return;
          this.layout();
          this.finalize();
        }),
        'movie voice timing',
      );
    } else this.finalize();
  }

  // ── setup ──────────────────────────────────────────────────────────────────

  /**
   * Landscape: captions share the bottom of the frame with the characters, so put them low and have
   * the characters stand above them. Returns the height from which the captions take over.
   */
  private makeRoomForCaptions({ width: W, height: H }: { width: number; height: number }): number {
    const m = this.m;
    const talking = m.scenes.some((s) => s.voice.length > 0 && s.elements.some((e) => e.type === 'character'));
    if (!m.captions || !talking || H > W) return H;
    const style = { margin: Math.round(H * 0.04), ...m.captionStyle };
    const box = captionBox(style, W, H);
    if (box.position !== 'bottom') return H;
    m.captionStyle = style;
    return captionTop(box, H);
  }

  private applyStyle(): StyleDef | undefined {
    const k = this.k;
    const id = this.m.style;
    if (id !== undefined) {
      const style = (k.cv as { style?: StyleApi }).style;
      if (style && typeof style.apply === 'function') {
        try {
          return style.apply(id);
        } catch (err) {
          this.report(err);
        }
      } else this.warn('movie-style', `CV.movie: style "${String(id)}" needs the fx/style module — using the default look.`);
    }
    try {
      return k.services.styles?.current();
    } catch {
      return undefined;
    }
  }

  /** Start decoding speech assets whose length is not in their header; resolves when all settle. */
  private decodeVoice(): Promise<void> | null {
    const k = this.k;
    const need = new Set<string>();
    for (const sc of this.m.scenes) for (const line of sc.voice) if (line.asset && knownDuration(k, line) === undefined) need.add(line.asset);
    if (!need.size) return null;
    const load = (k.cv as { load?: LoadApi }).load;
    if (!load || typeof load.audio !== 'function') return null;
    const jobs: Promise<void>[] = [];
    for (const asset of need) {
      jobs.push(
        load.audio(asset).then(
          (buf) => {
            if (buf && buf.duration > 0) this.voiceDur.set(asset, buf.duration);
          },
          () => undefined,
        ),
      );
    }
    return Promise.all(jobs).then(() => undefined);
  }

  private durationOf = (line: NVoice): number => {
    if (line.asset) {
      const d = this.voiceDur.get(line.asset);
      if (d !== undefined) return d;
    }
    const d = knownDuration(this.k, line);
    // Unknown container and no decoder: a rough estimate from the text.
    return d ?? Math.max(1, line.text.split(/\s+/).length / 2.6);
  };

  private layout(): void {
    this.total = layoutMovie(this.m, this.durationOf, this.warn, this.th);
    this.info.length = 0;
    for (const sc of this.m.scenes) {
      sc.start += this.t0;
      sc.end += this.t0;
      this.info.push({ id: sc.id, start: sc.start, end: sc.end });
    }
  }

  private finalize(): void {
    if (this.dead || this.finalized) return;
    this.finalized = true;
    const k = this.k;
    const env: SceneEnv = {
      k,
      th: this.th,
      warn: this.warn,
      report: this.report,
      seed: this.seed,
      hasStyle: !!this.styleDef,
      background: this.m.background,
      captions: this.m.captions,
      clip: (asset, loop, volume) => {
        const clip = new VideoClip(k, asset, loop, volume, this.warn);
        clip.load();
        return clip;
      },
      makeCharacter: (spec) => makeCharacterNode(k, spec, this.warn),
    };
    this.runtimes = [];
    for (const n of this.m.scenes) {
      try {
        this.runtimes.push(new SceneRuntime(n, env));
      } catch (err) {
        this.report(err);
      }
    }
    if (this.runtimes.length !== this.m.scenes.length) {
      // A scene failed to build: keep timing consistent by dropping it from the timeline.
      const ok = new Set(this.runtimes.map((r) => r.n));
      this.m.scenes = this.m.scenes.filter((s) => ok.has(s));
    }
    this.runtimes.forEach((rt, i) => {
      if (rt.bg.clip) this.clips.push({ clip: rt.bg.clip, scene: i, el: null });
      for (const el of rt.elements) if (el instanceof VideoElement && el.clip) this.clips.push({ clip: el.clip, scene: i, el });
    });
    if (this.clips.length) this.offs.push(k.driver.addBarrier((t) => this.seekVideos(t)));
    this.sound.schedule(this.m, this.runtimes, this.total, this.t0, this.styleDef);
    const duration = (k.cv as { duration?: (s: number) => void }).duration;
    try {
      if (typeof duration === 'function') duration(this.t0 + this.total);
      else k.clock.setDuration(this.t0 + this.total);
    } catch (err) {
      this.report(err);
    }
  }

  // ── per frame ──────────────────────────────────────────────────────────────

  private readonly onUpdate = (_ctx: CanvasRenderingContext2D, t: number, dt: number): void => {
    if (!this.finalized || this.dead || !this.runtimes.length) return;
    if (t < this.lastT - 1e-4) this.rewind();
    this.lastT = t;
    const fs = frameScenes(this.m.scenes, t, this.fsUpd);
    const started = t >= this.t0 - 1e-6;
    const rts = this.runtimes;
    for (let i = 0; i < rts.length; i++) {
      const rt = rts[i];
      if (started && (i === fs.to || i === fs.from)) {
        rt.live = true;
        rt.update(dt, t);
      } else if (rt.live) rt.release();
    }
    const nom = started ? fs.nominal : -1;
    if (nom !== this.nominal) {
      this.nominal = nom;
      if (nom >= 0) this.enterScene(nom);
    }
    this.sound.update(t, this.total, this.t0);
    if (!this.k.clock.virtual && !this.k.clock.fastForwarding) this.syncVideosLive(t);
  };

  private readonly onDraw = (ctx: CanvasRenderingContext2D, t: number): void => {
    if (!this.finalized || this.dead || !this.runtimes.length || t < this.t0 - 1e-6) return;
    const fs = frameScenes(this.m.scenes, t, this.fsDraw);
    if (fs.to < 0) return;
    if (fs.from === -2 || fs.p >= 1) {
      this.runtimes[fs.to].render(ctx, t);
      return;
    }
    const stage = this.k.currentStage;
    if (!stage) {
      this.runtimes[fs.to].render(ctx, t);
      return;
    }
    this.renderTransition(ctx, t, fs, stage);
  };

  private renderTransition(ctx: CanvasRenderingContext2D, t: number, fs: FrameScenes, stage: StageInternal): void {
    const bw = stage.bufferWidth;
    const bh = stage.bufferHeight;
    if (!this.bufA || !this.bufB || this.bufW !== bw || this.bufH !== bh) {
      this.bufA = stage.createBuffer();
      this.bufB = stage.createBuffer();
      this.bufW = bw;
      this.bufH = bh;
    }
    this.paintBuffer(this.bufA, fs.from, t, stage, bw, bh);
    this.paintBuffer(this.bufB, fs.to, t, stage, bw, bh);
    const name = this.m.scenes[fs.to].tIn?.type ?? 'crossfade';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let done = false;
    const svc = this.k.services.transition;
    if (svc && !this.transitionFailed) {
      try {
        svc(ctx, name, fs.p, this.bufA.canvas, this.bufB.canvas, bw, bh);
        done = true;
      } catch (err) {
        // Fall back to the built-in painter for the rest of the run.
        this.transitionFailed = true;
        this.report(err);
      }
    }
    if (!done) drawTransition(ctx, name, fs.p, this.bufA.canvas, this.bufB.canvas, bw, bh);
    ctx.restore();
  }

  /** Render scene `idx` (or black for -1) into a transition buffer. */
  private paintBuffer(buf: Buf, idx: number, t: number, stage: StageInternal, bw: number, bh: number): void {
    const c = buf.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, bw, bh);
    if (idx < 0) {
      c.fillStyle = '#000000';
      c.fillRect(0, 0, bw, bh);
      return;
    }
    const rt = this.runtimes[idx];
    // A transparent scene shows what is under the movie (3D world, background drawings).
    if (rt.transparent) c.drawImage(stage.canvas, 0, 0, bw, bh);
    stage.applyBaseTransform(c);
    c.save();
    rt.render(c, t);
    c.restore();
  }

  private enterScene(i: number): void {
    const rt = this.runtimes[i];
    if (!rt) return;
    const n = rt.n;
    if (n.onEnter && !rt.entered) {
      rt.entered = true;
      try {
        n.onEnter();
      } catch (err) {
        this.report(err);
      }
    }
    this.applySceneFx(n.fx);
    for (const fn of this.listeners) {
      try {
        fn(i, n.id);
      } catch (err) {
        this.report(err);
      }
    }
  }

  private applySceneFx(want: FxPassSpec[] | undefined): void {
    if (want === undefined && !this.sceneFx) return;
    const fx = (this.k.cv as { fx?: FxApi }).fx;
    if (!fx || typeof fx.use !== 'function') {
      if (want !== undefined) this.warn('movie-fx', 'CV.movie: scene fx need the fx module (CV.fx) — skipped.');
      return;
    }
    try {
      if (want !== undefined) {
        // Remember the chain the piece had before the first scene-specific one.
        if (this.baseFx === null) this.baseFx = (this.k.uses.fx || []).slice() as FxPassSpec[];
        fx.use(want.length ? want : null);
        this.sceneFx = true;
      } else {
        fx.use(this.baseFx && this.baseFx.length ? this.baseFx : null);
        this.sceneFx = false;
      }
    } catch (err) {
      this.report(err);
    }
  }

  /** Clock went backwards (loop restart / seek): forget run state so everything replays. */
  private rewind(): void {
    for (const rt of this.runtimes) {
      if (rt.live) rt.release();
      rt.reset();
    }
    this.nominal = -1;
    this.lastT = -Infinity;
    this.sound.rewind();
  }

  // ── video ──────────────────────────────────────────────────────────────────

  /** Clip time and visibility at clock time t (u < 0 = not on screen). */
  private clipTime(c: ClipUse, t: number): number {
    const sc = this.m.scenes[c.scene];
    if (!sc) return -1;
    const w = sceneWindow(this.m.scenes, c.scene);
    if (t < w.start || t >= w.end) return -1;
    if (!c.el) return t - w.start;
    const st = t - sc.start;
    return c.el.visibleAt(st) ? c.el.clipTime(st) : -1;
  }

  private syncVideosLive(t: number): void {
    const playing = this.k.clock.playing;
    for (const c of this.clips) {
      const u = this.clipTime(c, t);
      try {
        c.clip.syncLive(Math.max(0, u), u >= 0, playing);
      } catch (err) {
        this.report(err);
      }
    }
  }

  /** Driver barrier (virtual time): seek visible clips exactly before the frame renders. */
  private seekVideos(t: number): Promise<void> | void {
    if (this.dead || !this.k.clock.virtual) return;
    let waits: Promise<void>[] | null = null;
    for (const c of this.clips) {
      const u = this.clipTime(c, t);
      if (u < 0) continue;
      const p = c.clip.seekExact(u);
      if (p) (waits ??= []).push(p);
    }
    if (waits) return Promise.all(waits).then(() => undefined);
  }

  // ── Movie API ──────────────────────────────────────────────────────────────

  get duration(): number {
    return this.total;
  }

  get scenes(): { id: string; start: number; end: number }[] {
    return this.info;
  }

  get sceneIndex(): number {
    return frameScenes(this.m.scenes, this.k.clock.time, this.fsQuery).nominal;
  }

  on(event: 'scene', fn: (index: number, id: string) => void): Off {
    if (event !== 'scene' || typeof fn !== 'function') {
      this.warn(`movie-on-${String(event)}`, `CV.movie: movie.on("${String(event)}", fn) — only "scene" events exist.`);
      return () => undefined;
    }
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** The live object behind an element id (character, text/shape/particle node), if any. */
  get(id: string): ReturnType<Movie['get']> {
    for (const rt of this.runtimes) {
      const el = rt.byId.get(id);
      if (el) return el instanceof CharacterElement ? el.char : (el.node ?? undefined);
    }
    return undefined;
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    for (const off of this.offs) {
      try {
        off();
      } catch {
        /* ignore */
      }
    }
    this.offs.length = 0;
    for (const rt of this.runtimes) rt.destroy();
    this.runtimes = [];
    for (const c of this.clips) c.clip.destroy();
    this.clips.length = 0;
    this.sound.stop();
    if (this.sceneFx) this.applySceneFx(undefined);
    this.listeners.clear();
    this.bufA = this.bufB = null;
  }
}
