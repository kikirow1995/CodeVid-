/**
 * Movie sound: voice lines (with captions and lip sync), scene sound effects, music and
 * ambience beds. Everything is scheduled once, up front, at absolute clock times — so the audio
 * module logs it as part of the piece (exports, loops and fast-forward stay in sync). Only the
 * end of an ambience bed is reactive (the audio API has no scheduled stop for beds).
 * Without CV.audio / CV.voice the movie stays silent but still gets captions and lip sync.
 */
import type { AmbienceName, AudioApi, CaptionsApi, MusicOptions, Sound, StyleDef, VoiceApi, VoiceLine } from '../../api';
import type { Kernel } from '../../kernel';
import { estimateSpeech } from '../character/speech';
import type { Warn } from '../util/validate';
import type { CharacterElement } from './elements/character';
import { audioDuration } from './media';
import type { SceneRuntime } from './scene';
import type { NMovie, NVoice } from './spec';

const SFX_NAMES = new Set([
  'whoosh', 'swoosh', 'swish', 'impact', 'hit', 'punch', 'explosion', 'boom', 'laser', 'zap', 'coin', 'pickup', 'powerup',
  'jump', 'land', 'step', 'click', 'pop', 'bubble', 'blip', 'select', 'error', 'success', 'fail', 'riser', 'drop', 'thunder',
  'glass', 'bell', 'chime', 'magic', 'sparkle', 'heartbeat', 'alarm', 'engine', 'door', 'typing', 'camera', 'notification',
  'sword', 'shield', 'hurt', 'death', 'levelup', 'countdown', 'drumroll', 'cymbal', 'splash', 'wind-gust', 'tick', 'gong',
]);

const AMB_FADE = 1.2;

interface AmbRun {
  name: AmbienceName;
  start: number;
  end: number;
  sound: Sound | null;
  stopped: boolean;
}

function audioOf(k: Kernel): AudioApi | undefined {
  return (k.cv as { audio?: AudioApi }).audio;
}

function voiceOf(k: Kernel): VoiceApi | undefined {
  return (k.cv as { voice?: VoiceApi }).voice;
}

export function captionsOf(k: Kernel): CaptionsApi | undefined {
  return k.services.captions ?? (k.cv as { captions?: CaptionsApi }).captions;
}

/**
 * Spoken length of a line: exact from the audio file header for generated speech, else the
 * same estimate the voice module uses. `undefined` = asset whose length needs a decode.
 */
export function knownDuration(k: Kernel, line: NVoice): number | undefined {
  if (line.asset) {
    const rec = k.assets.get(line.asset);
    if (rec) {
      const d = audioDuration(rec.buffer);
      if (d !== undefined && d > 0) return d;
      return undefined;
    }
  }
  return estimateSpeech(line.text, line.rate ?? 1);
}

export class MovieSound {
  private readonly lines: VoiceLine[] = [];
  private music: { stop(fade?: number): void } | null = null;
  private runs: AmbRun[] = [];

  constructor(
    private readonly k: Kernel,
    private readonly warn: Warn,
    private readonly report: (err: unknown) => void,
  ) {}

  /** Schedule everything for the laid-out movie (call once). `t0` = movie start on the clock. */
  schedule(m: NMovie, scenes: SceneRuntime[], total: number, t0: number, style: StyleDef | undefined): void {
    const k = this.k;
    const audio = audioOf(k);
    const voice = voiceOf(k);
    const caps = captionsOf(k);
    if (m.captionStyle && caps) {
      try {
        caps.style(m.captionStyle);
      } catch (err) {
        this.report(err);
      }
    }
    let needsVoice = false;
    // Voice lines.
    for (const sc of scenes) {
      const n = sc.n;
      for (const line of n.voice) {
        // A line whose scene is over before it starts is not heard; one that runs over is cut off.
        if (line.start >= n.duration) continue;
        const until = line.start + line.duration > n.duration + 0.05 ? n.end : undefined;
        const at = n.start + line.start;
        let speakerEl: CharacterElement | null = null;
        if (line.speaker) {
          const el = sc.byId.get(line.speaker);
          if (el && el.type === 'character') speakerEl = el as CharacterElement;
          else this.warn(`speaker-${n.id}-${line.speaker}`, `CV.movie: voice speaker "${line.speaker}" in scene "${n.id}" is not a character element id there — no lip sync.`);
        }
        let start = at;
        let dur = until === undefined ? line.duration : until - at;
        if (voice) {
          try {
            const vl = voice.say(line.text, {
              asset: line.asset,
              voice: line.voice,
              rate: line.rate,
              at,
              until,
              speaker: speakerEl ? speakerEl.char.speakerId : line.speaker,
              captions: m.captions,
            });
            this.lines.push(vl);
            if (Number.isFinite(vl.start)) start = vl.start;
            if (vl.duration > 0 && Number.isFinite(vl.duration)) dur = vl.duration;
          } catch (err) {
            this.report(err);
          }
        } else {
          needsVoice = true;
          if (m.captions && caps) {
            try {
              caps.add(line.text, at, at + dur);
            } catch (err) {
              this.report(err);
            }
          }
        }
        speakerEl?.char.addLine(line.text, start, dur, line.bubble);
      }
    }
    if (needsVoice) this.warn('movie-no-voice', 'CV.movie: voice lines need the audio module (CV.voice) — showing captions only.');
    // Scene sound effects.
    for (const sc of scenes) {
      for (const s of sc.n.sfx) this.sfx(audio, s.name, sc.n.start + s.at, s.volume);
    }
    // Music for the whole movie.
    if (m.music) {
      if (!audio) this.warn('movie-no-audio', 'CV.movie: music and ambience need the audio module (CV.audio) — the movie is silent.');
      else if (m.music.kind === 'procedural') {
        const sm = style?.music;
        const opts: MusicOptions = { ...m.music.opts };
        if (opts.mood === undefined && opts.genre === undefined && sm) {
          opts.mood = sm.mood;
          opts.genre = sm.genre;
          if (opts.bpm === undefined && sm.bpm) opts.bpm = sm.bpm;
        }
        if (opts.duration === undefined) opts.duration = total;
        if (opts.at === undefined && t0 > 0) opts.at = t0;
        try {
          this.music = audio.music(opts);
        } catch (err) {
          this.report(err);
        }
      } else {
        try {
          this.music = audio.play(m.music.asset, { at: t0, volume: m.music.volume, loop: m.music.loop, fadeIn: 0.4, fadeOut: 2, duration: total, bus: 'music' });
        } catch (err) {
          this.report(err);
        }
      }
    }
    // Ambience beds: one per run of consecutive scenes sharing a bed.
    this.runs = [];
    let cur: AmbRun | null = null;
    for (let i = 0; i < scenes.length; i++) {
      const n = scenes[i].n;
      const name = n.ambience === undefined ? m.ambience : n.ambience ?? undefined;
      const lead = n.tIn && i > 0 ? n.tIn.duration / 2 : 0;
      if (cur && cur.name === name) {
        cur.end = n.end;
        continue;
      }
      if (name) {
        cur = { name, start: Math.max(t0, n.start - lead), end: n.end, sound: null, stopped: false };
        this.runs.push(cur);
      } else cur = null;
    }
    if (this.runs.length && !audio) this.warn('movie-no-audio', 'CV.movie: music and ambience need the audio module (CV.audio) — the movie is silent.');
    if (audio) {
      for (const r of this.runs) {
        try {
          r.sound = audio.ambience(r.name, { at: r.start, fadeIn: r.start <= t0 + 0.01 ? 1.5 : AMB_FADE });
        } catch (err) {
          this.report(err);
        }
      }
    }
  }

  private sfx(audio: AudioApi | undefined, name: string, at: number, volume: number): void {
    if (!audio) {
      this.warn('movie-no-sfx', 'CV.movie: sound effects need the audio module (CV.audio) — skipped.');
      return;
    }
    try {
      const known = SFX_NAMES.has(name.toLowerCase());
      if (!known && this.k.assets.has(name)) audio.play(name, { at, volume, bus: 'sfx' });
      else audio.sfx(name as Parameters<AudioApi['sfx']>[0], { at, volume });
    } catch (err) {
      this.report(err);
    }
  }

  /** Per frame: end ambience beds whose run is over (also while fast-forwarding — audio only logs then). */
  update(t: number, total: number, t0: number): void {
    for (const r of this.runs) {
      if (r.stopped || !r.sound) continue;
      // The last run plays to the end of the movie (the piece ends there anyway).
      if (r.end >= t0 + total - 0.01) continue;
      if (t >= r.end - AMB_FADE * 0.5) {
        r.stopped = true;
        try {
          r.sound.stop(AMB_FADE);
        } catch (err) {
          this.report(err);
        }
      }
    }
  }

  /** The clock went back (loop/seek): beds restart with the audio module's replay. */
  rewind(): void {
    for (const r of this.runs) r.stopped = false;
  }

  stop(): void {
    for (const l of this.lines) {
      try {
        l.stop();
      } catch {
        /* already over */
      }
    }
    this.lines.length = 0;
    try {
      this.music?.stop(0.4);
    } catch {
      /* ignore */
    }
    this.music = null;
    for (const r of this.runs) {
      try {
        r.sound?.stop(0.4);
      } catch {
        /* ignore */
      }
    }
    this.runs = [];
  }
}
