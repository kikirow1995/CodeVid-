/**
 * CV.voice — spoken lines. With a generated speech asset the line plays on the voice bus (and
 * exports); without one the device's speech synthesis speaks it in interactive previews only.
 * Either way the line gets deterministic timing, captions, music ducking and a lip-sync level.
 *
 * Lines without an explicit `at` queue after the previous line (+gap). A line's timing is
 * resolved once its own duration is known (asset decoded, or estimated for device speech), so
 * scripts of asset lines chain exactly; during setup the decodes hold the start of the piece.
 */
import type { VoiceApi, VoiceLine } from '../api';
import { analyzeBuffer, frameAt } from './analysis/buffer';
import { voiceTrim } from './analysis/loudness';
import { estimateSpeechDuration, speechEnvelope } from './analysis/speech';
import type { AudioEngine, FrameClient } from './engine';
import { effectiveEnd, sourcePos, type BufferRec, type Rec, type SpeechRec } from './records';
import { clamp, num } from './util';

type SayOpts = Parameters<VoiceApi['say']>[1];

const DEFAULT_GAP = 0.25;
const QUEUE_GAP = 0.2;
/** Fade of a line that is cut off (s). */
const CUT_FADE = 0.12;
/** Music gain under a line (−12 dB): speech stays clear on a phone's speaker. */
const MUSIC_UNDER_VOICE = 0.25;

class Line implements VoiceLine {
  readonly done: Promise<void>;
  private resolveDone!: () => void;
  /** Clock start once resolved. */
  startT = NaN;
  rec: Rec | null = null;
  stopped = false;
  spoken = false;
  finished = false;
  buffer: AudioBuffer | null = null;
  decodeSettled: boolean;

  constructor(
    readonly text: string,
    readonly opts: { asset?: string; voice: string; rate: number; pitch: number; volume: number; captions: boolean; speaker?: string; until: number },
    /** Explicit start (clock seconds) or NaN to follow `prev`. */
    readonly at: number,
    readonly prev: Line | null,
    readonly gap: number,
    readonly setup: boolean,
  ) {
    this.done = new Promise<void>((r) => (this.resolveDone = r));
    this.decodeSettled = !opts.asset;
  }

  get start(): number {
    if (Number.isFinite(this.startT)) return this.startT;
    if (Number.isFinite(this.at)) return this.at;
    return this.prev ? this.prev.start + this.prev.duration + this.gap : 0;
  }

  get duration(): number {
    const whole = this.buffer ? this.buffer.duration : estimateSpeechDuration(this.text, this.opts.asset ? 1 : this.opts.rate);
    return Math.max(0, Math.min(whole, this.opts.until - this.start));
  }

  /** Duration is final (asset decoded or failed, or device speech). */
  get timed(): boolean {
    return this.decodeSettled;
  }

  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.resolveDone();
  }

  stop(): void {
    this.stopped = true;
    this.onStop?.(this);
    this.finish();
  }

  onStop: ((l: Line) => void) | null = null;
}

export function createVoiceApi(engine: AudioEngine): VoiceApi {
  const { core, k } = engine;
  const warn = engine.warn;
  const lines: Line[] = [];
  let last: Line | null = null;
  let speakingLine: Line | null = null;
  const deviceSpeech = k.mode === 'interactive' && typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

  const cancelSpeech = (): void => {
    if (!deviceSpeech) return;
    try {
      speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    speakingLine = null;
  };
  engine.speechStopper = () => {
    cancelSpeech();
    for (const l of lines) if (!l.finished && (!l.rec || l.rec.kind === 'speech')) l.stop();
  };

  const stopLine = (l: Line): void => {
    if (l.rec) core.stop(l.rec, 0.08);
    if (speakingLine === l) cancelSpeech();
  };

  /** Turn lines whose timing is now known into records, captions and ducks. */
  const resolve = (): void => {
    for (const l of lines) {
      if (l.rec || l.stopped || !l.timed) continue;
      if (!Number.isFinite(l.at) && l.prev && !l.prev.rec && !l.prev.stopped && !l.prev.finished) break;
      const start = Number.isFinite(l.at) ? l.at : Math.max(l.start, core.now());
      l.startT = start;
      const dur = l.duration;
      const setup = core.setupPhase;
      const base = {
        id: core.id(),
        bus: 'voice' as const,
        start,
        from: Math.max(start, core.now()),
        setup,
        vol: l.opts.volume,
        volPts: [],
        fadeIn: 0,
        stopT: Infinity,
        stopFade: 0,
        long: true,
      };
      if (l.buffer) {
        const rec: BufferRec = {
          ...base, kind: 'buffer', source: l.opts.asset ?? '', buffer: l.buffer, failed: false, offset: 0, length: Infinity,
          loop: false, rate: 1, ratePts: [], pan: 0, fadeOut: 0, trim: voiceTrim(l.buffer), speaker: l.opts.speaker,
        };
        l.rec = core.add(rec);
      } else {
        const rec: SpeechRec = {
          ...base, kind: 'speech', text: l.text, dur, voice: l.opts.voice, rate: l.opts.rate, pitch: l.opts.pitch, speaker: l.opts.speaker,
        };
        l.rec = core.add(rec);
      }
      if (l.opts.until < Infinity) core.scheduleStop(l.rec, l.opts.until, CUT_FADE);
      if (l.opts.captions && dur > 0) {
        const cap = k.services.captions ?? (k.cv as { captions?: { add(text: string, s: number, e: number): void } }).captions;
        try {
          cap?.add(l.text, start, start + dur);
        } catch (err) {
          warn('captions', `captions.add failed (${String(err)})`);
        }
      }
      // Device speech is not in exports: its ducks are marked so the export mix skips them.
      const speech = !l.buffer;
      core.addDuck({ bus: 'music', start: start - 0.15, end: start + dur, amount: MUSIC_UNDER_VOICE, attack: 0.2, release: 0.7, setup, speech });
      core.addDuck({ bus: 'ambience', start: start - 0.15, end: start + dur, amount: 0.7, attack: 0.2, release: 0.7, setup, speech });
    }
  };

  const say = (text: string, opts: SayOpts = {}, gap = QUEUE_GAP, chain = true): VoiceLine => {
    const o = (opts ?? {}) as NonNullable<SayOpts> & Record<string, unknown>;
    const str = typeof text === 'string' ? text.trim() : text == null ? '' : String(text).trim();
    const now = core.now();
    let at = NaN;
    if (o.at !== undefined) {
      at = num(o.at, NaN);
      if (!Number.isFinite(at)) warn('say-at', 'voice.say: "at" must be seconds on the clock — queuing instead');
      else at = Math.max(0, at);
    }
    const asset = typeof o.asset === 'string' && o.asset.trim() ? o.asset.trim() : undefined;
    // Queue after the previous line unless an explicit time is given (or the queue is idle).
    const prev = chain && !Number.isFinite(at) && last && !last.finished && !last.stopped && last.start + last.duration > now - 0.01 ? last : null;
    const line = new Line(
      str,
      {
        asset,
        voice: typeof o.voice === 'string' ? o.voice : '',
        rate: clamp(num(o.rate, 1), 0.3, 3),
        pitch: clamp(num(o.pitch, 1), 0, 2),
        volume: clamp(num(o.volume, 1), 0, 4),
        captions: o.captions !== false,
        speaker: typeof o.speaker === 'string' ? o.speaker : undefined,
        until: num(o.until, Infinity),
      },
      Number.isFinite(at) ? at : prev ? NaN : now,
      prev,
      gap,
      core.setupPhase,
    );
    line.onStop = stopLine;
    if (!str) {
      warn('say-empty', 'voice.say: empty text — skipped');
      line.finish();
      return line;
    }
    if (engine.liveMode) engine.ctx();
    lines.push(line);
    last = line;
    if (asset) {
      const ready = engine.assets.get(asset);
      if (ready) {
        line.buffer = ready;
        line.decodeSettled = true;
      } else {
        const p = engine.assets.load(asset).then((buf) => {
          line.buffer = buf;
          line.decodeSettled = true;
          if (!buf) warn('say-asset:' + asset, `voice asset "${asset}" unavailable — using device speech timing (not exported)`);
          resolve();
        });
        if (core.setupPhase) k.hold(p, 'voice:' + asset);
      }
    } else {
      // Once per piece, in every mode: the author needs to know before exporting.
      warn('say-device', 'voice.say without an asset uses device speech, which is preview-only and not in exports — generate a voice asset for the final video');
    }
    resolve();
    return line;
  };

  const script = (items: Parameters<VoiceApi['script']>[0]): VoiceLine[] => {
    if (!Array.isArray(items)) {
      warn('script', 'voice.script(lines) expects an array of { text, asset?, at?, speaker?, gap? }');
      return [];
    }
    const out: VoiceLine[] = [];
    items.forEach((it, i) => {
      if (!it || typeof it !== 'object') {
        warn('script-item', 'voice.script: every line must be an object with text');
        return;
      }
      const gap = clamp(num(it.gap, DEFAULT_GAP), 0, 30);
      out.push(say(it.text, { asset: it.asset, voice: it.voice, at: it.at, speaker: it.speaker }, i === 0 ? QUEUE_GAP : gap));
    });
    return out;
  };

  const voices = (): string[] => {
    if (!deviceSpeech) return [];
    try {
      return speechSynthesis.getVoices().map((v) => v.name);
    } catch {
      return [];
    }
  };

  /** Lip-sync level of one line at clock time t (0–1). */
  const lineLevel = (l: Line, t: number): number => {
    const r = l.rec;
    if (!r || l.stopped || t < r.from || t >= effectiveEnd(r)) return 0;
    if (r.kind === 'buffer' && r.buffer) {
      const bp = analyzeBuffer(r.buffer);
      const pos = sourcePos(r, t);
      // Short window average: steadier mouths without lag.
      const v = (frameAt(bp.rms, bp.hop, pos) + frameAt(bp.rms, bp.hop, pos - 0.02) + frameAt(bp.rms, bp.hop, pos - 0.04)) / 3;
      return Math.min(1, Math.pow(v / Math.max(0.02, bp.peak), 0.7) * 1.1);
    }
    if (r.kind === 'speech') {
      const lt = t - r.start;
      return (speechEnvelope(r.text, lt, r.dur) + speechEnvelope(r.text, lt - 0.03, r.dur)) / 2;
    }
    return 0;
  };

  const level = (speaker?: string): number => {
    const t = core.now();
    let v = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (!l.rec || l.finished) continue;
      if (speaker !== undefined && l.opts.speaker !== speaker) continue;
      v = Math.max(v, lineLevel(l, t));
    }
    return v;
  };

  const pickVoice = (name: string): SpeechSynthesisVoice | null => {
    if (!name) return null;
    try {
      const all = speechSynthesis.getVoices();
      const lower = name.toLowerCase();
      return all.find((v) => v.name === name) ?? all.find((v) => v.name.toLowerCase().includes(lower)) ?? all.find((v) => v.lang.toLowerCase().startsWith(lower)) ?? null;
    } catch {
      return null;
    }
  };

  const speak = (l: Line): void => {
    const r = l.rec as SpeechRec;
    try {
      const u = new SpeechSynthesisUtterance(l.text);
      u.rate = r.rate;
      u.pitch = r.pitch;
      u.volume = clamp(r.vol * (engine.muted ? 0 : engine.volume), 0, 1);
      const v = pickVoice(r.voice);
      if (v) u.voice = v;
      speakingLine = l;
      speechSynthesis.speak(u);
    } catch (err) {
      warn('tts', `device speech failed (${String(err)})`);
    }
  };

  const client: FrameClient = {
    frame(t: number) {
      resolve();
      const c = k.clock;
      for (const l of lines) {
        if (l.finished) continue;
        const r = l.rec;
        if (!r) continue;
        if (t >= effectiveEnd(r)) {
          if (speakingLine === l && t >= r.stopT) cancelSpeech();
          l.finish();
          continue;
        }
        if (r.kind === 'speech' && deviceSpeech && !l.spoken && t >= r.start && c.playing && !c.fastForwarding && !core.setupPhase) {
          l.spoken = true;
          // Joining late (seek/resume) would desync: only speak lines caught near their start.
          if (t - r.start < 0.5) speak(l);
        }
      }
      if (speakingLine && (!c.playing || c.fastForwarding)) cancelSpeech();
      // Forget long-finished runtime lines.
      if (lines.length > 200) {
        for (let i = lines.length - 1; i >= 0; i--) if (lines[i].finished && !lines[i].setup && lines[i] !== last) lines.splice(i, 1);
      }
    },
    reset() {
      cancelSpeech();
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        if (l.setup) {
          // Setup lines replay after a loop restart (their records were kept).
          l.spoken = false;
          l.finished = false;
          continue;
        }
        l.finish();
        lines.splice(i, 1);
      }
      last = null;
    },
  };
  engine.addClient(client);
  k.services.voiceLevel = (speaker?: string) => level(speaker);

  return {
    say: (text, opts) => say(text, opts),
    script,
    voices,
    level,
    get speaking(): boolean {
      const t = core.now();
      for (const l of lines) if (l.rec && !l.finished && t >= l.rec.from && t < effectiveEnd(l.rec)) return true;
      return false;
    },
  };
}
