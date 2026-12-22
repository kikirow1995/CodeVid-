/**
 * AudioEngine: wires the core (event log), the live engine (when the mode plays sound), the
 * asset cache, the analyser estimator and the unlock UI, and reacts to kernel clock events.
 *
 * Modes: interactive and realtime recording play live; headless and smooth recording are
 * model-only (never make a sound, but keep every record for timing, estimates and export).
 */
import type { BusName } from '../api';
import type { Kernel } from '../kernel';
import { Estimator } from './analysis/estimate';
import { AssetCache } from './assets';
import { onClock } from './automation';
import { AudioCore } from './core';
import { gain } from './dsp';
import { LiveEngine } from './live';
import { renderOffline } from './offline';
import { Unlocker } from './unlock';
import { BUSES, clamp, createWarnOnce, num, type WarnFn } from './util';

type AudioContextCtor = new (opts?: AudioContextOptions) => AudioContext;

/** Per-frame callbacks registered by handles (music beat/bar events, voice). */
export interface FrameClient {
  frame(t: number, dt: number): void;
  /** Clock restarted (loop) or jumped back. */
  reset?(): void;
}

export class AudioEngine {
  readonly core: AudioCore;
  readonly assets: AssetCache;
  readonly estimator: Estimator;
  readonly warn: WarnFn;
  /**
   * Live sound in this mode (interactive, or realtime recording). A smooth export that falls back
   * to real time switches it on when the recorder asks for the mix (see stream()).
   */
  private live_ = false;
  live: LiveEngine | null = null;
  private context: AudioContext | null = null;
  private contextFailed = false;
  private exposed: { master: GainNode; buses: Record<BusName, GainNode> } | null = null;
  private dummyStream: MediaStream | null = null;
  private vol: number;
  private mute: boolean;
  private readonly unlocker: Unlocker;
  /** Set by the voice module: cancels device speech (stopAll). */
  speechStopper: (() => void) | null = null;
  private readonly clients = new Set<FrameClient>();
  private lastT = 0;

  constructor(readonly k: Kernel) {
    this.warn = createWarnOnce((level, ...args) => k.log(level, ...args), 'audio');
    this.core = new AudioCore(k, this.warn);
    this.assets = new AssetCache(k, () => this.decodeContext(), this.warn);
    this.estimator = new Estimator(this.core);
    const mode = k.mode;
    this.live_ = mode === 'interactive' || (mode === 'record' && k.boot.record?.method === 'realtime');
    this.vol = clamp(num(k.boot.volume, 1), 0, 1);
    this.mute = !!k.boot.muted;
    this.unlocker = new Unlocker(k, () => (this.liveMode ? this.context : null));
  }

  get liveMode(): boolean {
    return this.live_;
  }

  /** Resume the context (call from a user gesture). Resolves at once in model-only modes. */
  unlock(): Promise<void> {
    if (!this.liveMode) return Promise.resolve();
    if (!this.ctx()) return Promise.resolve();
    return this.unlocker.attempt();
  }

  stopSpeech(): void {
    try {
      this.speechStopper?.();
    } catch {
      /* best effort */
    }
  }

  // ───────────── context ─────────────

  /** THE AudioContext (created on first use). Null when Web Audio is unavailable. */
  ctx(): AudioContext | null {
    if (this.context || this.contextFailed) return this.context;
    const w = globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) {
      this.contextFailed = true;
      this.warn('no-webaudio', 'Web Audio is not available in this browser — the piece runs silently');
      return null;
    }
    try {
      this.context = new Ctor({ latencyHint: 'interactive' });
    } catch (err) {
      this.contextFailed = true;
      this.warn('ctx-failed', `could not create an AudioContext (${String(err)}) — the piece runs silently`);
      return null;
    }
    if (this.liveMode) this.startLive(this.context);
    else {
      // A silent context stands still. Let its time be the master clock, so that code which times
      // things on it does the same as in the preview.
      Object.defineProperty(this.context, 'currentTime', { configurable: true, get: () => this.core.now() });
    }
    return this.context;
  }

  private startLive(c: AudioContext): void {
    // iOS 17+: play through the ringer switch like video does.
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      /* optional */
    }
    this.live = new LiveEngine(this.k, this.core, c, { volume: this.vol, muted: this.mute });
    this.core.listener = this.live;
    // Listen for the first gesture right away so a tap before any sound already unlocks.
    if (c.state !== 'running') this.unlocker.listen();
  }

  /**
   * Record mode planned a smooth export (silent, rendered offline) but the recorder fell back to
   * real time and asked for the live mix: start sounding. The live engine picks up from the
   * clock's current time on its next frame (long sounds resume mid-way).
   */
  private goLive(): void {
    if (this.live || this.k.mode !== 'record') return;
    this.live_ = true;
    const c = this.ctx();
    if (c && !this.live) {
      delete (c as { currentTime?: number }).currentTime;
      this.startLive(c);
    }
    if (this.live) this.k.log('debug', '[audio] real-time recording: live sound on');
  }

  /** Context used for decoding: the real one when possible. */
  private decodeContext(): BaseAudioContext {
    const c = this.ctx();
    if (c) return c;
    return new OfflineAudioContext(2, 1, 48000);
  }

  /** Exposed master/bus nodes: the live mix graph, or unconnected stand-ins in model-only modes. */
  nodes(): { master: GainNode; buses: Record<BusName, GainNode> } | null {
    if (this.exposed) return this.exposed;
    const c = this.ctx();
    if (!c) return null;
    if (this.live) this.exposed = { master: this.live.graph.master, buses: this.live.graph.buses };
    else {
      const standIn = (): GainNode => {
        const g = gain(c, 1);
        onClock(g.gain, c, () => this.core.now());
        return g;
      };
      const buses = {} as Record<BusName, GainNode>;
      for (const b of BUSES) buses[b] = standIn();
      this.exposed = { master: standIn(), buses };
    }
    return this.exposed;
  }

  stream(): MediaStream {
    // Only a real-time recording reads the mix; in record mode that means the export fell back to real time.
    if (!this.live && this.k.mode === 'record') this.goLive();
    if (this.live) return this.live.stream();
    if (!this.dummyStream) {
      const c = this.ctx();
      try {
        this.dummyStream = c ? c.createMediaStreamDestination().stream : new MediaStream();
      } catch {
        this.dummyStream = new MediaStream();
      }
    }
    return this.dummyStream;
  }

  get unlocked(): boolean {
    if (!this.liveMode) return true;
    const c = this.context;
    return !!c && c.state === 'running';
  }

  // ───────────── listening controls ─────────────

  get volume(): number {
    return this.vol;
  }

  set volume(v: number) {
    const x = clamp(num(v, this.vol), 0, 1);
    if (x === this.vol) return;
    this.vol = x;
    this.live?.setListening(this.vol, this.mute);
  }

  get muted(): boolean {
    return this.mute;
  }

  set muted(m: boolean) {
    const x = !!m;
    if (x === this.mute) return;
    this.mute = x;
    this.live?.setListening(this.vol, this.mute);
  }

  // ───────────── frame & events ─────────────

  addClient(c: FrameClient): () => void {
    this.clients.add(c);
    return () => this.clients.delete(c);
  }

  /** Update phase, every frame (including fast-forward and frame-stepped export). */
  frame(t: number, dt: number): void {
    // Records made before the first frame belong to the project's setup (kept across loops).
    this.core.setupPhase = false;
    if (t < this.lastT - 1e-6) for (const c of this.clients) c.reset?.();
    this.lastT = t;
    const ex = this.exposed;
    if (ex) {
      for (const b of BUSES) this.core.sampleGain(b, ex.buses[b].gain.value, t);
      this.core.sampleGain('master', ex.master.gain.value, t);
      // Stand-ins handed out before a late switch to live sound: carry their values over.
      const g = this.live?.graph;
      if (g && g.master !== ex.master) {
        for (const b of BUSES) if (g.buses[b].gain.value !== ex.buses[b].gain.value) g.buses[b].gain.value = ex.buses[b].gain.value;
        if (g.master.gain.value !== ex.master.gain.value) g.master.gain.value = ex.master.gain.value;
      }
    }
    if (this.live) {
      this.live.frame();
      if (!this.core.setupPhase) this.unlocker.update(this.core.log.length > 0);
    }
    this.estimator.update(t, dt);
    this.core.update(t);
    for (const c of this.clients) {
      try {
        c.frame(t, dt);
      } catch (err) {
        this.k.reportError(err, 'runtime');
      }
    }
  }

  onClock(event: 'restart' | 'seek' | 'play' | 'pause' | 'end' | 'ffstart' | 'ffend' | 'started'): void {
    switch (event) {
      case 'started':
        this.core.setupPhase = false;
        break;
      case 'restart':
        this.core.restart();
        for (const c of this.clients) c.reset?.();
        this.live?.jumped();
        break;
      case 'seek':
        this.live?.jumped();
        break;
      case 'play':
        this.live?.wake();
        this.live?.jumped();
        break;
      case 'pause':
      case 'end':
        this.live?.deactivate(event === 'end' ? 0.4 : 0.04);
        break;
      case 'ffstart':
        this.live?.deactivate(0.05);
        break;
      case 'ffend':
        this.live?.jumped();
        break;
    }
  }

  // ───────────── export ─────────────

  async renderOffline(duration: number, sampleRate = 48000, onProgress?: (p: number) => void): Promise<AudioBuffer> {
    const d = num(duration, NaN);
    const dur = Number.isFinite(d) && d > 0 ? d : (this.k.clock.duration ?? this.core.now());
    await this.assets.settled();
    return renderOffline(this.core, Math.max(0.05, dur), num(sampleRate, 48000), { onProgress });
  }
}
