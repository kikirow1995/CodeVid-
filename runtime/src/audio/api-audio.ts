/**
 * CV.audio — the public audio API. Validates (AI-written) input, warns once per distinct
 * problem, turns every call into event-log records and returns handles.
 */
import type {
  AmbienceName, AudioApi, BusName, MusicGenre, MusicMood, MusicOptions, MusicTrack, PlayOptions, SfxName, Sound,
} from '../api';
import { AMBIENCE, AMBIENCE_NAMES } from './ambience/defs';
import type { AudioEngine } from './engine';
import { MusicTrackHandle, SoundHandle, silentSound } from './handles';
import { Composer } from './music/compose';
import { GENRES, MOODS, SECTION_NAMES, type SectionName } from './music/genres';
import { buildPlan, chooseKey, defaultBpm, keyName, parseKey, resolveMoodGenre, type Plan } from './music/plan';
import type { Key } from './music/theory';
import {
  effectiveEnd, stepAt, type AmbienceRec, type BufferRec, type MusicRec, type SfxRec, type ToneRec,
} from './records';
import { Prng, hash32, hashString } from './rng';
import { SFX, resolveSfx, sfxDuration, sfxParams } from './sfx';
import { BUSES, clamp, isBus, num, resolveName } from './util';

const AMBIENCE_ALIASES: Record<string, AmbienceName> = {
  rainfall: 'rain', drizzle: 'rain', thunderstorm: 'storm', thunder: 'storm', tempest: 'storm', breeze: 'wind',
  windy: 'wind', waves: 'ocean', sea: 'ocean', beach: 'ocean', surf: 'ocean', shore: 'ocean', jungle: 'forest',
  woods: 'forest', nature: 'forest', crickets: 'night', evening: 'night', insects: 'night', traffic: 'city',
  street: 'city', urban: 'city', fireplace: 'fire', campfire: 'fire', bonfire: 'fire', drone: 'space',
  cosmos: 'space', 'sci-fi': 'space', scifi: 'space', cavern: 'cave', dungeon: 'cave', ocean_floor: 'underwater',
  people: 'crowd', chatter: 'crowd', stadium: 'crowd', audience: 'crowd', coffee: 'cafe', 'coffee-shop': 'cafe',
  restaurant: 'cafe', bar: 'cafe', stream: 'river', creek: 'river', brook: 'river', waterfall: 'river',
  birdsong: 'birds', morning: 'birds', room: 'room-tone', roomtone: 'room-tone', office: 'room-tone',
  silence: 'room-tone', indoor: 'room-tone',
};

const MOOD_ALIASES: Record<string, MusicMood> = {
  energetic: 'action', intense: 'action', exciting: 'action', cheerful: 'happy', joyful: 'happy', fun: 'playful',
  funny: 'playful', quirky: 'playful', melancholic: 'sad', melancholy: 'sad', emotional: 'sad', relaxed: 'calm',
  relaxing: 'calm', chill: 'calm', peaceful: 'calm', suspense: 'tense', suspenseful: 'tense', scary: 'spooky',
  horror: 'spooky', creepy: 'spooky', love: 'romantic', triumphant: 'heroic', inspiring: 'uplifting',
  inspirational: 'uplifting', hopeful: 'uplifting', motivational: 'uplifting', mystery: 'mysterious',
  dreamlike: 'dreamy', ethereal: 'dreamy', ominous: 'dark', sinister: 'dark', grand: 'epic',
};

const GENRE_ALIASES: Record<string, MusicGenre> = {
  film: 'cinematic', score: 'cinematic', movie: 'cinematic', classical: 'orchestral', symphonic: 'orchestral',
  edm: 'electronic', techno: 'house', dance: 'house', 'lo-fi': 'lofi', chillhop: 'lofi', '8bit': 'chiptune',
  '8-bit': 'chiptune', retro: 'synthwave', retrowave: 'synthwave', outrun: 'synthwave', '80s': 'synthwave',
  'hip-hop': 'hiphop', rap: 'hiphop', trap: 'hiphop', metal: 'rock', 'pop-rock': 'rock', ambience: 'ambient',
  soul: 'funk', disco: 'funk', swing: 'jazz', blues: 'jazz', epic: 'trailer', solo: 'piano',
};

const SFX_SPAM_GAP = 0.035;
const SFX_MAX_CONCURRENT = 8;

/** Guess a bus from an asset name when the project did not say. */
function busFromName(name: string): BusName {
  const n = name.toLowerCase();
  if (/music|bgm|theme|song|soundtrack|score|track|loop|melody/.test(n)) return 'music';
  if (/voice|vo[_-]|narrat|speech|dialog|line[_-]?\d|tts/.test(n)) return 'voice';
  if (/amb|atmos|room|background|bed/.test(n)) return 'ambience';
  return 'sfx';
}

export function createAudioApi(engine: AudioEngine): AudioApi {
  const { core, k } = engine;
  const warn = engine.warn;
  const recentSfx = new Map<string, SfxRec[]>();
  const counters = new Map<string, number>();
  const count = (key: string): number => {
    const n = counters.get(key) ?? 0;
    counters.set(key, n + 1);
    return n;
  };
  const seed = (): number => num(k.boot.seed, 1) | 0;
  /** Make sure the live engine exists before records are logged (live modes). */
  const touch = (): void => {
    if (engine.liveMode) engine.ctx();
  };
  const startTime = (at: unknown, what: string): number => {
    const now = core.now();
    if (at === undefined || at === null) return now;
    const t = num(at, NaN);
    if (!Number.isFinite(t)) {
      warn('at:' + what, `${what}: "at" must be seconds on the clock — playing now`);
      return now;
    }
    return Math.max(0, t);
  };
  const base = (start: number, bus: BusName, vol: number) => ({
    id: core.id(),
    bus,
    start,
    from: Math.max(start, core.now()),
    setup: core.setupPhase,
    vol,
    volPts: [],
    fadeIn: 0,
    stopT: Infinity,
    stopFade: 0,
  });

  // ───────────── sfx ─────────────

  function sfx(name: SfxName, opts: Parameters<AudioApi['sfx']>[1] = {}): void {
    const o = (opts ?? {}) as Record<string, unknown>;
    const res = resolveSfx(name);
    if (!res) {
      warn('sfx:' + String(name), `sfx("${String(name)}") is not a known effect — skipped. Known: ${Object.keys(SFX).join(', ')}`);
      return;
    }
    if (!res.exact) warn('sfx-alias:' + String(name), `sfx("${String(name)}") → "${res.name}"`);
    touch();
    const now = core.now();
    let start = startTime(o.at, 'sfx');
    if (start < now - 0.05) {
      warn('sfx-past', 'sfx: "at" is in the past — playing now');
      start = now;
    }
    // Spam protection (deterministic: based on clock times only).
    const recent = recentSfx.get(res.name) ?? [];
    let concurrent = 0;
    let dup = 0;
    for (const r of recent) {
      if (Math.abs(r.start - start) < SFX_SPAM_GAP && r.stopT === Infinity) return;
      if (start >= r.start && start < r.start + r.dur) concurrent++;
      if (Math.round(r.start * 1000) === Math.round(start * 1000)) dup++;
    }
    if (concurrent >= SFX_MAX_CONCURRENT) return;
    const def = SFX[res.name];
    const p = sfxParams(res.name, hash32(seed(), hashString(res.name), Math.round(start * 1000), dup), {
      volume: clamp(num(o.volume, 1), 0, 4),
      pitch: clamp(num(o.pitch, 1), 0.25, 4),
      pan: clamp(num(o.pan, 0), -1, 1),
      variation: clamp(num(o.variation, def.variation), 0, 1),
      length: clamp(num(o.duration, 0), 0, 30),
    });
    const dur = sfxDuration(p);
    const rec: SfxRec = { ...base(start, isBus(o.bus) ? o.bus : 'sfx', 1), kind: 'sfx', long: dur >= 1, p, dur };
    recent.push(rec);
    if (recent.length > 12) recent.splice(0, recent.length - 12);
    recentSfx.set(res.name, recent);
    core.add(rec);
  }

  // ───────────── tone ─────────────

  const WAVES: readonly OscillatorType[] = ['sine', 'square', 'sawtooth', 'triangle'];

  function tone(freq: number, duration: number, opts: Parameters<AudioApi['tone']>[2] = {}): void {
    const o = (opts ?? {}) as Record<string, unknown>;
    const f = num(freq, NaN);
    if (!Number.isFinite(f) || f <= 0) {
      warn('tone-freq', 'tone(freq, duration): freq must be a positive number of Hz — skipped');
      return;
    }
    touch();
    const d = clamp(num(duration, 0.3), 0.01, 30);
    let wave: OscillatorType = 'sine';
    if (o.type !== undefined) {
      if (WAVES.includes(o.type as OscillatorType)) wave = o.type as OscillatorType;
      else warn('tone-type', `tone: type must be one of ${WAVES.join(', ')} — using sine`);
    }
    const now = core.now();
    let start = startTime(o.at, 'tone');
    if (start < now - 0.05) start = now;
    const rec: ToneRec = {
      ...base(start, isBus(o.bus) ? o.bus : 'sfx', clamp(num(o.volume, 1), 0, 4)),
      kind: 'tone',
      long: d >= 1,
      freq: clamp(f, 16, 20000),
      dur: d,
      wave,
      attack: clamp(num(o.attack, 0.01), 0.001, d),
      release: clamp(num(o.release, Math.min(0.1, d / 2)), 0.003, d),
    };
    core.add(rec);
  }

  // ───────────── play (assets / buffers) ─────────────

  function play(source: string | AudioBuffer, opts: PlayOptions = {}): Sound {
    const o = (opts ?? {}) as PlayOptions & Record<string, unknown>;
    const isBuffer = typeof AudioBuffer !== 'undefined' && source instanceof AudioBuffer;
    if (!isBuffer && (typeof source !== 'string' || !source.trim())) {
      warn('play-src', 'play(source): source must be an audio asset name or an AudioBuffer — skipped');
      return silentSound();
    }
    touch();
    const name = isBuffer ? '' : (source as string).trim();
    const start = startTime(o.at, 'play');
    let bus: BusName = isBuffer ? 'sfx' : busFromName(name);
    if (o.bus !== undefined) {
      if (isBus(o.bus)) bus = o.bus;
      else warn('play-bus', `play: bus must be one of ${BUSES.join(', ')} — using "${bus}"`);
    }
    const rec: BufferRec = {
      ...base(start, bus, clamp(num(o.volume, 1), 0, 4)),
      kind: 'buffer',
      long: true,
      source: name,
      buffer: isBuffer ? (source as AudioBuffer) : engine.assets.get(name) ?? null,
      failed: false,
      offset: Math.max(0, num(o.offset, 0)),
      length: o.duration !== undefined && num(o.duration, 0) > 0 ? num(o.duration, 0) : Infinity,
      loop: !!o.loop,
      rate: clamp(num(o.rate, 1), 0.0625, 8),
      ratePts: [],
      pan: clamp(num(o.pan, 0), -1, 1),
      fadeOut: clamp(num(o.fadeOut, 0), 0, 60),
      trim: 1,
    };
    rec.fadeIn = clamp(num(o.fadeIn, 0), 0, 60);
    core.add(rec);
    if (!rec.buffer && name) {
      const p = engine.assets.load(name).then((buf) => {
        rec.buffer = buf;
        rec.failed = !buf;
        core.decoded(rec);
      });
      if (core.setupPhase) k.hold(p, 'audio:' + name);
    }
    return new SoundHandle(engine, rec, 0.05);
  }

  // ───────────── ambience ─────────────

  function ambience(name: AmbienceName, opts: Parameters<AudioApi['ambience']>[1] = {}): Sound {
    const o = (opts ?? {}) as Record<string, unknown>;
    const res = resolveName<AmbienceName>(name, AMBIENCE_NAMES, AMBIENCE_ALIASES);
    if (!res || !AMBIENCE[res.name]) {
      warn('amb:' + String(name), `ambience("${String(name)}") is not a known bed — skipped. Known: ${AMBIENCE_NAMES.join(', ')}`);
      return silentSound();
    }
    if (!res.exact) warn('amb-alias:' + String(name), `ambience("${String(name)}") → "${res.name}"`);
    touch();
    const start = startTime(o.at, 'ambience');
    const fadeIn = clamp(num(o.fadeIn, 1.5), 0, 60);
    // The same bed again replaces the old one (crossfade).
    for (const r of core.log) {
      if (r.kind === 'ambience' && r.name === res.name && effectiveEnd(r) > start && r.from <= start) {
        core.scheduleStop(r, start, Math.max(0.3, fadeIn));
      }
    }
    const rec: AmbienceRec = {
      ...base(start, 'ambience', clamp(num(o.volume, 1), 0, 4)),
      kind: 'ambience',
      long: true,
      name: res.name,
      seed: hash32(seed(), hashString(res.name), count('amb:' + res.name)),
    };
    rec.fadeIn = fadeIn;
    core.add(rec);
    // `duration`: a scheduled stop (logged like everything else, so seeks and exports hear it).
    const dur = num(o.duration, 0);
    if (dur > 0) core.scheduleStop(rec, start + dur, clamp(num(o.fadeOut, 1.5), 0, 60));
    return new SoundHandle(engine, rec, 1);
  }

  // ───────────── music ─────────────

  function music(opts: MusicOptions = {}): MusicTrack {
    const o = (opts ?? {}) as MusicOptions & Record<string, unknown>;
    touch();
    let mood: MusicMood | undefined;
    let genre: MusicGenre | undefined;
    if (o.mood !== undefined) {
      const r = resolveName<MusicMood>(o.mood, MOODS, MOOD_ALIASES);
      if (r) {
        mood = r.name;
        if (!r.exact) warn('mood:' + String(o.mood), `music mood "${String(o.mood)}" → "${r.name}"`);
      } else warn('mood:' + String(o.mood), `music mood "${String(o.mood)}" unknown — choose from ${MOODS.join(', ')}`);
    }
    if (o.genre !== undefined) {
      const r = resolveName<MusicGenre>(o.genre, GENRES, GENRE_ALIASES);
      if (r) {
        genre = r.name;
        if (!r.exact) warn('genre:' + String(o.genre), `music genre "${String(o.genre)}" → "${r.name}"`);
      } else warn('genre:' + String(o.genre), `music genre "${String(o.genre)}" unknown — choose from ${GENRES.join(', ')}`);
    }
    let key: Key | null = null;
    if (o.key !== undefined) {
      key = parseKey(o.key);
      if (!key) warn('key:' + String(o.key), `music key "${String(o.key)}" not understood (use e.g. "C", "Am", "F#m") — choosing one`);
    }
    let structure: SectionName[] | null = null;
    if (Array.isArray(o.structure)) {
      const valid = o.structure.filter((s): s is SectionName => (SECTION_NAMES as readonly string[]).includes(String(s)));
      if (valid.length !== o.structure.length) warn('structure', `music structure: sections must be ${SECTION_NAMES.join(', ')} (unknown ones skipped)`);
      structure = valid.length ? valid : null;
    }
    const bars = o.barsPerSection !== undefined ? Math.round(clamp(num(o.barsPerSection, 4), 1, 64)) : null;
    const bpmOpt = o.bpm !== undefined ? num(o.bpm, NaN) : NaN;
    if (o.bpm !== undefined && !Number.isFinite(bpmOpt)) warn('bpm', 'music bpm must be a number — choosing one');
    const durOpt = o.duration !== undefined ? num(o.duration, NaN) : NaN;
    const start = startTime(o.at, 'music');
    const pieceSeed = o.seed !== undefined ? num(o.seed, 1) | 0 : hash32(seed(), 0x6d75, count('music'));
    const intensity = clamp(num(o.intensity, 0.6), 0, 1);

    // A new piece replaces the current one with a crossfade.
    let crossfade = 0;
    for (const r of core.log) {
      if (r.kind === 'music' && r.from <= start + 0.001 && effectiveEnd(r) > start) {
        crossfade = 1;
        core.scheduleStop(r, start, 1.2);
      }
    }

    // Tempo and key are settled the first time anything asks for them…
    let character: { mood: MusicMood; genre: MusicGenre; bpm: number; key: Key } | null = null;
    const settle = () => {
      if (character) return character;
      const style = k.services.styles?.current()?.music;
      const mg = resolveMoodGenre(mood ?? (style?.mood as MusicMood | undefined), genre ?? (style?.genre as MusicGenre | undefined));
      const rng = new Prng(hash32(pieceSeed, 0xb9));
      const bpm = Number.isFinite(bpmOpt)
        ? clamp(bpmOpt, 40, 220)
        : style?.bpm && !mood && !genre ? clamp(num(style.bpm, 110), 40, 220) : defaultBpm(mg.mood, mg.genre, rng);
      return (character = { ...mg, bpm, key: key ?? chooseKey(mg.mood, rng) });
    };
    // …but the form depends on the length, and pieces often set CV.duration() after starting the
    // music (and after reading its tempo): follow it until the piece has begun.
    const length = (): number | undefined => {
      if (Number.isFinite(durOpt) && durOpt > 0) return durOpt;
      const total = k.clock.duration;
      return total !== undefined && total > start + 1 ? total - start : undefined;
    };
    let plan: Plan | null = null;
    let begun = false;
    let composer: Composer | null = null;
    const rec: MusicRec = {
      ...base(start, 'music', clamp(num(o.volume, 1), 0, 4)),
      kind: 'music',
      long: true,
      intensity,
      intPts: [],
      plan: () => {
        const duration = length();
        if (plan && begun) {
          if (plan.endless && duration !== undefined) warn('music-length', 'CV.duration() was set after the music had started, so the music has no ending — call CV.duration() at the top of the piece');
          return plan;
        }
        begun = !core.setupPhase;
        if (plan?.req.duration !== duration || !plan) {
          plan = buildPlan({ ...settle(), seed: pieceSeed, start, duration, structure, barsPerSection: bars });
        }
        return plan;
      },
      composer: () => {
        const p = rec.plan();
        if (composer?.plan !== p) composer = new Composer(p, (t) => stepAt(rec.intensity, rec.intPts, t));
        return composer;
      },
    };
    rec.fadeIn = crossfade ? 1 : 0.02;
    core.add(rec);
    return new MusicTrackHandle(engine, rec);
  }

  // ───────────── mix ─────────────

  function duck(bus: BusName, amount?: number, duration?: number): void {
    if (!isBus(bus)) {
      warn('duck-bus', `duck(bus): bus must be one of ${BUSES.join(', ')} — skipped`);
      return;
    }
    const t = core.now();
    const d = clamp(num(duration, 1), 0.05, 600);
    core.addDuck({ bus, start: t, end: t + d, amount: clamp(num(amount, 0.3), 0, 1), attack: 0.08, release: 0.4, setup: core.setupPhase });
  }

  function stopAll(fade?: number): void {
    const f = clamp(num(fade, 0.3), 0, 30);
    const now = core.now();
    for (const r of core.log) {
      if (effectiveEnd(r) <= now) continue;
      core.stop(r, r.from > now ? 0 : f);
    }
    engine.stopSpeech();
  }

  const analyser = {
    level: (bus?: BusName) => {
      if (bus !== undefined && !isBus(bus)) {
        warn('level-bus', `analyser.level(bus): bus must be one of ${BUSES.join(', ')}`);
        return engine.estimator.level();
      }
      return engine.estimator.level(bus);
    },
    bands: (n: number) => engine.estimator.bands(num(n, 8)),
    beat: () => engine.estimator.beat(),
  };

  const api = {
    get ctx(): AudioContext {
      return engine.ctx() as AudioContext;
    },
    get master(): GainNode {
      return engine.nodes()?.master as GainNode;
    },
    get buses(): Record<BusName, GainNode> {
      return engine.nodes()?.buses as Record<BusName, GainNode>;
    },
    get unlocked(): boolean {
      return engine.unlocked;
    },
    unlock: (): Promise<void> => engine.unlock(),
    get volume(): number {
      return engine.volume;
    },
    set volume(v: number) {
      engine.volume = v;
    },
    get muted(): boolean {
      return engine.muted;
    },
    set muted(m: boolean) {
      engine.muted = m;
    },
    play,
    sfx,
    ambience,
    music,
    tone,
    duck,
    stopAll,
    analyser,
    get stream(): MediaStream {
      return engine.stream();
    },
    renderOffline: (duration: number, sampleRate?: number, onProgress?: (p: number) => void) => engine.renderOffline(duration, sampleRate, onProgress),
  };
  return api as AudioApi;
}

/** Name of a key for docs/tests. */
export { keyName };
