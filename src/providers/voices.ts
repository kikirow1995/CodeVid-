import type { VoiceInfo } from '../services';

/** A voice plus matching hints. Lists are ordered best-first: ties go to the earlier voice. */
export interface VoiceProfile extends VoiceInfo {
  age?: string;
  traits?: string[];
}

const v = (
  id: string,
  name: string,
  gender: string,
  description: string,
  extra: { accent?: string; age?: string; traits?: string[] } = {},
): VoiceProfile => ({ id, name, gender, description, ...extra });

// OpenAI /v1/audio/speech voices (openai@7.79.0 SpeechCreateParams.voice). Descriptions are our own summaries.
export const OPENAI_VOICES: VoiceProfile[] = [
  v('marin', 'Marin', 'female', 'Natural, polished and most lifelike (recommended)', { accent: 'american', traits: ['narration', 'friendly'] }),
  v('cedar', 'Cedar', 'male', 'Natural, warm and most lifelike (recommended)', { accent: 'american', traits: ['narration', 'warm'] }),
  v('coral', 'Coral', 'female', 'Warm, friendly and conversational', { accent: 'american' }),
  v('onyx', 'Onyx', 'male', 'Deep, authoritative narrator', { accent: 'american', traits: ['narration', 'deep'] }),
  v('nova', 'Nova', 'female', 'Bright, energetic and youthful', { accent: 'american', age: 'young' }),
  v('sage', 'Sage', 'female', 'Calm, thoughtful and clear', { accent: 'american' }),
  v('ash', 'Ash', 'male', 'Clear, confident and direct', { accent: 'american' }),
  v('ballad', 'Ballad', 'male', 'Warm, expressive, softly British', { accent: 'british' }),
  v('fable', 'Fable', 'male', 'Expressive British storyteller', { accent: 'british', traits: ['narration', 'character'] }),
  v('echo', 'Echo', 'male', 'Calm, resonant and even', { accent: 'american' }),
  v('verse', 'Verse', 'male', 'Versatile and expressive, good for characters', { accent: 'american', traits: ['character'] }),
  v('shimmer', 'Shimmer', 'female', 'Soft, gentle and soothing', { accent: 'american' }),
  v('alloy', 'Alloy', 'neutral', 'Neutral, balanced and clear', { accent: 'american' }),
];

// Gemini TTS prebuilt voices (names verified against fal's google/gemini-3.8-flash-tts enum, 30 voices);
// one-word characters follow Google's speech-generation docs.
const g = (name: string, gender: string, character: string, traits: string[] = []) =>
  v(name, name, gender, character, { traits });
export const GEMINI_VOICES: VoiceProfile[] = [
  g('Kore', 'female', 'Firm', ['authoritative']),
  g('Charon', 'male', 'Informative', ['narration', 'news']),
  g('Puck', 'male', 'Upbeat', ['energetic']),
  g('Zephyr', 'female', 'Bright', ['energetic']),
  g('Sulafat', 'female', 'Warm', ['warm']),
  g('Algenib', 'male', 'Gravelly', ['raspy', 'deep']),
  g('Gacrux', 'female', 'Mature', ['old']),
  g('Sadaltager', 'male', 'Knowledgeable', ['narration']),
  g('Achird', 'male', 'Friendly', ['friendly']),
  g('Vindemiatrix', 'female', 'Gentle', ['calm']),
  g('Fenrir', 'male', 'Excitable', ['energetic']),
  g('Leda', 'female', 'Youthful', ['young']),
  g('Orus', 'male', 'Firm', ['authoritative']),
  g('Aoede', 'female', 'Breezy', ['friendly']),
  g('Callirrhoe', 'female', 'Easy-going', ['friendly']),
  g('Autonoe', 'female', 'Bright', ['energetic']),
  g('Enceladus', 'male', 'Breathy', ['calm']),
  g('Iapetus', 'male', 'Clear', ['news']),
  g('Umbriel', 'male', 'Easy-going', ['friendly']),
  g('Algieba', 'male', 'Smooth', ['smooth']),
  g('Despina', 'female', 'Smooth', ['smooth']),
  g('Erinome', 'female', 'Clear', ['news']),
  g('Rasalgethi', 'male', 'Informative', ['news']),
  g('Laomedeia', 'female', 'Upbeat', ['energetic']),
  g('Achernar', 'female', 'Soft', ['calm']),
  g('Alnilam', 'male', 'Firm', ['authoritative']),
  g('Schedar', 'male', 'Even', ['calm']),
  g('Pulcherrima', 'female', 'Forward', ['energetic']),
  g('Zubenelgenubi', 'male', 'Casual', ['friendly']),
  g('Sadachbia', 'male', 'Lively', ['energetic']),
];

// ElevenLabs premade ("Default") voices. IDs for Rachel, George and Alice appear in @elevenlabs/elevenlabs-js
// 2.85.0; the rest are the long-standing premade IDs. fal's ElevenLabs endpoint takes these names. Direct calls
// use the account's own list (GET /v2/voices); this list is only a stand-in while ElevenLabs still serves it.
export const ELEVENLABS_VOICES: VoiceProfile[] = [
  v('JBFqnCBsd6RMkjVDRZzb', 'George', 'male', 'Warm, captivating British storyteller', { accent: 'british', age: 'middle-aged', traits: ['narration', 'warm'] }),
  v('21m00Tcm4TlvDq8ikWAM', 'Rachel', 'female', 'Calm, clear American narrator', { accent: 'american', age: 'young', traits: ['narration', 'calm'] }),
  v('nPczCjzI2devNBz1zQrb', 'Brian', 'male', 'Deep, resonant American narrator', { accent: 'american', age: 'middle-aged', traits: ['narration', 'deep'] }),
  v('Xb7hH8MSUJpSbSDYk0k2', 'Alice', 'female', 'Clear, engaging British educator', { accent: 'british', age: 'middle-aged', traits: ['news'] }),
  v('XrExE9yKIg1WjnnlVkGX', 'Matilda', 'female', 'Knowledgeable, professional and warm', { accent: 'american', age: 'middle-aged', traits: ['narration', 'warm'] }),
  v('onwK4e9ZLuTAKqWW03F9', 'Daniel', 'male', 'Steady, authoritative British broadcaster', { accent: 'british', age: 'middle-aged', traits: ['news', 'authoritative'] }),
  v('EXAVITQu4vr4xnSDxMaL', 'Sarah', 'female', 'Mature, reassuring and confident', { accent: 'american', age: 'young', traits: ['news', 'calm'] }),
  v('pqHfZKP75CvOlQylNhV4', 'Bill', 'male', 'Wise, mature and trustworthy', { accent: 'american', age: 'old', traits: ['narration', 'deep'] }),
  v('TX3LPaxmHKxFdv7VOQHJ', 'Liam', 'male', 'Energetic, articulate young narrator', { accent: 'american', age: 'young', traits: ['narration', 'energetic'] }),
  v('pFZP5JQG7iQjIQuC4Bku', 'Lily', 'female', 'Velvety, warm British actress', { accent: 'british', age: 'middle-aged', traits: ['narration', 'smooth'] }),
  v('cgSgspJ2msm6clMCkdW9', 'Jessica', 'female', 'Playful, bright and warm', { accent: 'american', age: 'young', traits: ['energetic', 'friendly'] }),
  v('cjVigY5qzO86Huf0OWal', 'Eric', 'male', 'Smooth, trustworthy and friendly', { accent: 'american', age: 'middle-aged', traits: ['smooth', 'friendly'] }),
  v('iP95p4xoKVk53GoZ742B', 'Chris', 'male', 'Charming, down-to-earth and casual', { accent: 'american', age: 'middle-aged', traits: ['friendly'] }),
  v('IKne3meq5aSn9XLyUdCD', 'Charlie', 'male', 'Deep, confident and energetic', { accent: 'australian', age: 'young', traits: ['deep', 'energetic'] }),
  v('N2lVS1w4EtoT3dr4eOWO', 'Callum', 'male', 'Husky trickster, great for characters', { accent: 'transatlantic', age: 'middle-aged', traits: ['raspy', 'character'] }),
  v('CwhRBWXzGAHq8TQ4Fs17', 'Roger', 'male', 'Laid-back, casual and resonant', { accent: 'american', age: 'middle-aged', traits: ['friendly'] }),
  v('FGY2WhTYpPnrIDTdsKH5', 'Laura', 'female', 'Enthusiastic and quirky', { accent: 'american', age: 'young', traits: ['energetic', 'character'] }),
  v('9BWtsMINqrJLrRacOk9x', 'Aria', 'female', 'Expressive, husky and textured', { accent: 'american', age: 'middle-aged', traits: ['raspy'] }),
  v('bIHbv24MWmeRgasZH58o', 'Will', 'male', 'Relaxed, optimistic and friendly', { accent: 'american', age: 'young', traits: ['friendly'] }),
  v('SAz9YHcvj6GT2YYXdXww', 'River', 'neutral', 'Relaxed, neutral and informative', { accent: 'american', age: 'middle-aged', traits: ['calm'] }),
  v('XB0fDUnXU5powFXDhCwa', 'Charlotte', 'female', 'Seductive, Swedish-accented, for characters', { accent: 'swedish', age: 'young', traits: ['character'] }),
  v('pNInz6obpgDQGcFmaJgB', 'Adam', 'male', 'Deep, dominant and firm', { accent: 'american', age: 'middle-aged', traits: ['deep', 'authoritative'] }),
];

/**
 * ElevenLabs' help center: Default voices "will expire on December 31, 2026, and they will no longer be
 * accessible after this date", and accounts created since March 2026 never had them.
 */
export const ELEVENLABS_DEFAULT_VOICES_END = Date.UTC(2027, 0, 1);

/** Built-in stand-ins for the account's ElevenLabs voices: the Default voices until they end, then none. */
export function elevenLabsFallbackVoices(now: number = Date.now()): VoiceProfile[] {
  return now < ELEVENLABS_DEFAULT_VOICES_END ? ELEVENLABS_VOICES : [];
}

/** True for the ids of ElevenLabs' Default voices (the built-in list above). */
export function isElevenLabsDefaultVoice(id: string): boolean {
  return ELEVENLABS_VOICES.some((voice) => voice.id === id);
}

// fal-ai/kokoro/american-english voice enum (@fal-ai/client 1.11.0 endpoint types).
export const KOKORO_VOICES: VoiceProfile[] = [
  v('af_heart', 'Heart', 'female', 'Warm, natural (best Kokoro voice)', { accent: 'american', traits: ['warm', 'narration'] }),
  v('am_michael', 'Michael', 'male', 'Clear, natural narrator', { accent: 'american', traits: ['narration'] }),
  v('af_bella', 'Bella', 'female', 'Bright and expressive', { accent: 'american', traits: ['energetic'] }),
  v('am_fenrir', 'Fenrir', 'male', 'Deep and firm', { accent: 'american', traits: ['deep'] }),
  v('af_nicole', 'Nicole', 'female', 'Soft, whispery', { accent: 'american', traits: ['calm'] }),
  v('am_puck', 'Puck', 'male', 'Upbeat and playful', { accent: 'american', traits: ['energetic', 'character'] }),
  v('af_aoede', 'Aoede', 'female', 'Breezy and friendly', { accent: 'american', traits: ['friendly'] }),
  v('am_onyx', 'Onyx', 'male', 'Deep and steady', { accent: 'american', traits: ['deep'] }),
  v('af_kore', 'Kore', 'female', 'Firm and clear', { accent: 'american' }),
  v('am_echo', 'Echo', 'male', 'Calm and even', { accent: 'american', traits: ['calm'] }),
  v('af_sarah', 'Sarah', 'female', 'Clear and professional', { accent: 'american', traits: ['news'] }),
  v('am_adam', 'Adam', 'male', 'Neutral, plain', { accent: 'american' }),
  v('af_nova', 'Nova', 'female', 'Bright and youthful', { accent: 'american', age: 'young' }),
  v('am_eric', 'Eric', 'male', 'Friendly and casual', { accent: 'american', traits: ['friendly'] }),
  v('af_jessica', 'Jessica', 'female', 'Casual and friendly', { accent: 'american', traits: ['friendly'] }),
  v('am_liam', 'Liam', 'male', 'Young and energetic', { accent: 'american', age: 'young' }),
  v('af_river', 'River', 'female', 'Relaxed', { accent: 'american', traits: ['calm'] }),
  v('af_sky', 'Sky', 'female', 'Light and airy', { accent: 'american', age: 'young' }),
  v('af_alloy', 'Alloy', 'female', 'Neutral and balanced', { accent: 'american' }),
  v('am_santa', 'Santa', 'male', 'Jolly, older character voice', { accent: 'american', age: 'old', traits: ['character', 'warm'] }),
];

// ─────────────────────────── matching descriptive names ───────────────────────────

const TRAIT_PATTERNS: [RegExp, string][] = [
  [/\b(man|men|male|guy|boy|gentleman|masculine|he|him|father|dad|grandpa|grandfather|king|husband|baritone|bass)\b/, 'male'],
  [/\b(woman|women|female|girl|lady|feminine|she|her|mother|mom|mum|grandma|grandmother|queen|wife|soprano)\b/, 'female'],
  [/\b(neutral|androgynous|non[- ]?binary|gender[- ]?neutral)\b/, 'neutral'],
  [/\b(child|kid|teen|teenage|young|youthful|boy|girl|youth|youngster)\b/, 'young'],
  [/\b(old|older|elderly|aged|senior|grandpa|grandma|grandfather|grandmother|wise|mature|santa)\b/, 'old'],
  [/\b(middle[- _]?aged|adult)\b/, 'middle-aged'],
  [/\b(deep|low|bass|baritone|booming|resonant|rich|dominant)\b/, 'deep'],
  [/\b(warm|cozy|kind|caring|comforting|reassuring|trustworthy)\b/, 'warm'],
  [/\b(bright|cheerful|upbeat|happy|energetic|excited|excitable|lively|enthusiastic|bubbly|peppy|optimistic|playful)\b/, 'energetic'],
  [/\b(calm|soothing|relaxed|gentle|soft|quiet|whisper|whispering|whispery|breathy|meditative|asmr|even|steady)\b/, 'calm'],
  [/\b(narrator|narration|narrating|storyteller|storytelling|audiobook|documentary|voice[- ]?over|voiceover|knowledgeable)\b/, 'narration'],
  [/\b(news|newsreader|anchor|reporter|broadcaster|announcer|informative|professional|corporate|educator|clear|articulate)\b/, 'news'],
  [/\b(authoritative|commanding|confident|strong|firm|serious|powerful|epic|trailer|intense)\b/, 'authoritative'],
  [/\b(friendly|casual|conversational|natural|chatty|relatable|easy[- ]?going|laid[- ]?back|breezy|down[- ]to[- ]earth)\b/, 'friendly'],
  [/\b(gravelly|raspy|rough|husky|gritty|textured)\b/, 'raspy'],
  [/\b(smooth|silky|velvety|polished)\b/, 'smooth'],
  [/\b(character|characters|cartoon|animated|villain|hero|quirky|funny|comedic|trickster|seductive)\b/, 'character'],
  [/\b(british|english|uk|london|posh)\b/, 'british'],
  [/\b(american|usa)\b/, 'american'],
  [/\b(australian|aussie)\b/, 'australian'],
  [/\b(irish)\b/, 'irish'],
  [/\b(scottish)\b/, 'scottish'],
  [/\b(indian)\b/, 'indian'],
  [/\b(swedish)\b/, 'swedish'],
  [/\b(transatlantic)\b/, 'transatlantic'],
];

/** Gender dominates, then accent, then voice character; age is the softest hint ("girl" ≈ female + young). */
const WEIGHTS: Record<string, number> = {
  male: 4,
  female: 4,
  neutral: 3,
  young: 1.5,
  old: 1.5,
  'middle-aged': 1,
  british: 3,
  american: 2,
  australian: 3,
  irish: 3,
  scottish: 3,
  indian: 3,
  swedish: 3,
  transatlantic: 2,
};

export function traitsOf(text: string): Set<string> {
  const lower = text.toLowerCase().replace(/[_]/g, ' ');
  const traits = new Set<string>();
  for (const [re, trait] of TRAIT_PATTERNS) if (re.test(lower)) traits.add(trait);
  return traits;
}

function profileTraits(voice: VoiceProfile): Set<string> {
  const traits = traitsOf([voice.description, voice.accent, voice.age, ...(voice.traits ?? [])].filter(Boolean).join(' '));
  const gender = voice.gender?.toLowerCase();
  if (gender === 'male' || gender === 'female' || gender === 'neutral') {
    traits.delete('male');
    traits.delete('female');
    traits.add(gender);
  }
  return traits;
}

/**
 * Resolves a voice id, a voice name or a description ("deep male narrator", "warm British woman")
 * to the best voice in the list. Returns the fallback when nothing matches.
 */
export function matchVoice(query: string | undefined, voices: readonly VoiceProfile[], fallbackId?: string): VoiceProfile | undefined {
  const fallback = voices.find((x) => x.id === fallbackId) ?? voices[0];
  const q = query?.trim();
  if (!q) return fallback;
  const exact = voices.find((x) => x.id === q) ?? voices.find((x) => x.id.toLowerCase() === q.toLowerCase());
  if (exact) return exact;
  const lower = q.toLowerCase();
  const byName = voices.find((x) => x.name.toLowerCase() === lower);
  if (byName) return byName;

  const wanted = traitsOf(q);
  let best: VoiceProfile | undefined;
  let bestScore = 0;
  for (const voice of voices) {
    const name = voice.name.toLowerCase();
    let score = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower) ? 10 : 0;
    const has = profileTraits(voice);
    for (const trait of wanted) {
      if (has.has(trait)) score += WEIGHTS[trait] ?? 2;
      else if ((trait === 'male' || trait === 'female') && (has.has('male') || has.has('female'))) score -= 6;
      else if ((trait === 'young' && has.has('old')) || (trait === 'old' && has.has('young'))) score -= 2;
    }
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best ?? fallback;
}

/** ElevenLabs voice ids are 20 alphanumerics; such ids pass through even when not in the list. */
export function looksLikeElevenLabsId(value: string | undefined): boolean {
  return !!value && /^[A-Za-z0-9]{20}$/.test(value.trim());
}

export function toVoiceInfo(profile: VoiceProfile): VoiceInfo {
  const { age: _age, traits: _traits, ...info } = profile;
  return info;
}
