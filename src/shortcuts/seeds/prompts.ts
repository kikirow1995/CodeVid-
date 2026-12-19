/**
 * Built-in prompt patterns (kind 'prompt'): reusable briefs for the media tools, written as
 * markdown with {placeholders}. Each gives the anatomy, a fill-in template and worked examples.
 */
import { md, type SeedShortcut } from './types';

const prompt = (p: Omit<SeedShortcut, 'kind' | 'seedVersion'>): SeedShortcut => ({ seedVersion: 1, kind: 'prompt', ...p });

const photorealImagePrompt = prompt({
  name: 'photorealImagePrompt',
  title: 'Photoreal image prompt anatomy (generate_image)',
  description: 'A director-of-photography template for generated stills: subject, action, setting, framing, lens, light, mood, palette, texture and room for text — plus a shared look line that keeps a set of images consistent.',
  whenToUse: 'Before every generate_image call for realistic or cinematic stills, thumbnails, backgrounds and storyboards.',
  tags: ['prompt', 'image', 'photoreal', 'generate_image', 'photography', 'consistency'],
  content: md`
    # Photoreal image prompt

    **Template** (one sentence per slot, most important first):

    {subject with 2–3 concrete details}, {action or pose}, in {setting with time of day and weather}.
    {shot size: extreme wide | wide | medium | close-up | macro}, {angle: eye level | low angle | high angle | overhead},
    {lens: 24mm wide | 35mm | 50mm | 85mm portrait | 135mm telephoto}, {depth of field: deep focus | shallow, f/1.8 bokeh}.
    {light: golden hour backlight | soft overcast | hard noon sun | neon practicals | window light}, {mood}.
    {palette: 2–3 colors}, {texture: subtle film grain | crisp digital | 35mm film stock}.
    {composition: subject on the left third, empty sky on the right for a title}.

    **Look line** — append the same line to every prompt of one piece so the set matches:
    "{time of day}, {light}, {palette}, {lens family}, {film stock}, photorealistic".

    **Example:** "An elderly fisherman with a weathered face and a yellow raincoat mends a net, on
    a wooden pier in a small harbor at dawn, light drizzle. Medium close-up, eye level, 85mm,
    shallow depth of field. Soft blue-hour light with warm lamp practicals, quiet and tender.
    Muted teal and amber palette, subtle 35mm film grain. Subject on the right third, misty water
    on the left for text."

    **Do:** name concrete materials and details; give the light a direction; say where text goes;
    keep the aspect = the project's (\`aspect\` parameter).
    **Avoid:** lists of adjectives ("beautiful, amazing, 8k"), contradictory lights, text inside
    the image (add titles in code), real people's names or brands.
  `,
});

const videoShotPrompt = prompt({
  name: 'videoShotPrompt',
  title: 'Video shot prompt with camera moves (generate_video)',
  description: 'A shot-description template for generated clips: subject and action over time, one camera move, lens, light, mood and duration, with a glossary of camera moves and image-to-video tips for continuity.',
  whenToUse: 'Before every generate_video call — hero shots, openings, climaxes, b-roll, animating a generated still.',
  tags: ['prompt', 'video', 'generate_video', 'camera', 'shot', 'cinematography'],
  content: md`
    # Video shot prompt

    **Template:**
    {shot size} of {subject}, {what happens over the clip, beginning → end}.
    Camera: {ONE move} {speed: slow | steady | fast}, {lens}. Setting: {place, time of day, weather}.
    Light: {key light + quality}. Mood: {one or two words}. Style: {photoreal | cinematic film | anime | 3D animated}.
    Duration {4–8} s. Negative prompt: {warped hands, text, logos, flicker, extra limbs}.

    **Camera moves:** slow push-in (intimacy, reveal) · pull-out (context, ending) · dolly left/right
    (parallax, following) · orbit around the subject (hero, product) · crane up/down (establishing,
    reveal of scale) · tilt up (awe) · handheld (urgency, documentary) · drone flyover (landscape) ·
    static locked-off (calm, let action play) · whip pan (energy, transition).

    **Example:** "Wide shot of a lone lighthouse on black cliffs as a storm rolls in; waves burst
    against the rocks and the beam sweeps across the rain. Camera: slow push-in, 35mm. Dusk, heavy
    rain, wind. Light: cold ambient with the warm lighthouse beam. Mood: lonely, defiant. Style:
    cinematic film, teal-orange grade. Duration 6 s."

    **Continuity:** generate the still first (\`photorealImagePrompt\`), then animate it with
    \`image: '<still>.png'\` so the clip matches the rest of the set. One clear action per clip;
    describe motion, not just the scene. Use clips for 1–2 hero moments; Ken Burns the rest.
  `,
});

const voiceDirectionPrompt = prompt({
  name: 'voiceDirectionPrompt',
  title: 'Voice direction for text-to-speech (generate_speech)',
  description: 'How to write lines and delivery notes for generated speech: one asset per line, natural spoken wording, a delivery prompt (emotion, pace, energy, character), voice choice, and punctuation tricks for timing.',
  whenToUse: 'Narration, voice-overs, character dialogue, ads and explainers — every generate_speech call.',
  tags: ['prompt', 'voice', 'tts', 'generate_speech', 'narration', 'dialogue'],
  content: md`
    # Voice direction (TTS)

    **Per line:** \`generate_speech({ name: 'vo-03.mp3', text: '{the exact words}', prompt: '{delivery}', voice: '{voice}' })\`
    then \`CV.voice.say('{the exact words}', { asset: 'vo-03.mp3' })\` (captions, ducking and lip sync).
    One asset per line keeps timing flexible; script lines in order with \`CV.voice.script([...])\`.

    **Delivery prompt template:** {emotion} and {energy: calm | warm | upbeat | urgent | hushed},
    {pace: unhurried | conversational | brisk}, {character/persona}, {who they speak to},
    {emphasis: stress the word "{word}"}.

    **Examples**
    - Explainer: "warm, curious and clear, conversational pace, a friendly teacher talking to one
      person; slight smile; stress 'sunlight'."
    - Trailer: "low, gravelly and slow, dramatic pauses, epic trailer narrator; stress 'one'."
    - Ad: "bright and upbeat, brisk but not rushed, confident host; smile on the last line."
    - Character (kid robot): "playful, slightly high pitch, fast and excited, mechanical crispness."

    **Writing for the ear:** short sentences (≤ 15 words), contractions, numbers as words where
    they're spoken ("about a thousand watts"), no parentheses or abbreviations. Commas add short
    pauses, an ellipsis a longer one, a period a full stop; put the key word at the end.
    About 2.5 words per second — size the script to the piece (\`pacingByLength\`).
  `,
});

const musicBriefPrompt = prompt({
  name: 'musicBriefPrompt',
  title: 'Music brief for generated tracks (generate_music)',
  description: 'A composer brief template: genre, mood, tempo, key instruments, structure with timestamps that match the edit, energy curve, ending, and mixing notes for voice-over — plus the CV.audio.music fallback mapping.',
  whenToUse: 'Every generate_music call, and when choosing CV.audio.music options for a piece.',
  tags: ['prompt', 'music', 'generate_music', 'score', 'soundtrack', 'brief'],
  content: md`
    # Music brief

    **Template:** {genre}, {mood}, {bpm} bpm, in {key or 'minor/major'}. Instruments: {2–4 lead
    instruments}. Structure: {intro 0:00–0:04, build 0:04–0:12, peak/drop at 0:12, outro and clean
    ending at {length}}. Energy: {low → rising → peak → resolve}. {Instrumental, sits under
    voice-over: no busy melodies in the 1–4 kHz range during speech}. Length {duration} s.

    **Examples**
    - Product ad (30 s): "Modern electronic pop, optimistic and confident, 118 bpm, major key.
      Plucky synths, punchy drums, warm bass, claps. Intro 0:00–0:03 filtered, build to a drop at
      0:08, second lift at 0:20, clean ending with a final hit at 0:29. Instrumental."
    - Trailer (20 s): "Epic hybrid trailer score, dark then heroic, 96 bpm, D minor. Low strings
      ostinato, taiko and braams, rising synth riser, choir on the title. Hits on 0:05, 0:10, 0:12.5;
      silence for half a second before the title hit at 0:13; ring-out ending."
    - Explainer (45 s): "Gentle piano and soft pads, curious and calm, 84 bpm, major key, light
      percussion after 0:10, no strong melody under the narration, soft resolve at 0:44."

    **Match the edit:** give section times that line up with your cuts; ask for a clean ending
    (not a fade) at the exact length. Play with \`CV.audio.play(name, { bus: 'music', volume: 0.7 })\`.
    **Fallback (no generator):** \`CV.audio.music({ mood, genre, bpm, duration, structure: ['intro', 'build', 'drop', 'outro'] })\`
    — moods: epic, happy, sad, tense, calm, mysterious, romantic, heroic, playful, dark, uplifting,
    dreamy, action, spooky; genres: cinematic, orchestral, electronic, synthwave, lofi, chiptune,
    ambient, rock, hiphop, house, piano, trailer, funk, jazz.
  `,
});

const sfxBriefPrompt = prompt({
  name: 'sfxBriefPrompt',
  title: 'Sound-effect brief for generated sounds (generate_sound)',
  description: 'A template for realistic generated sound effects and ambience loops: source, action, material, size, distance, acoustic space and length, with examples and when the built-in procedural CV.audio.sfx names are enough.',
  whenToUse: 'Every generate_sound call — specific spot effects (door, footsteps on gravel, engine) and ambience beds for a place.',
  tags: ['prompt', 'sfx', 'sound', 'generate_sound', 'foley', 'ambience'],
  content: md`
    # SFX brief

    **Template:** {source} {action} {how: hard | soft | quick | slow}, {material/size}, {distance:
    close-up | mid | far}, in {acoustic space: small room | stone hall | open field | street |
    cave | underwater}, {tail: dry | short reverb | long echo}. {duration} s{, seamless loop}.

    **Examples**
    - "Heavy oak door slams shut, close, in a stone hall, short reverb tail. 2 s."
    - "Footsteps of one person in boots on wet gravel, steady walking pace, mid distance, outdoors. 6 s, seamless loop."
    - "Old diesel fishing boat engine idling, low rumble with water lapping, close. 10 s, seamless loop."
    - "Crowd in a small café: murmur, cups and spoons, espresso machine hiss, no clear words. 20 s, seamless loop."

    **Use:** \`CV.audio.play('{name}', { at, volume })\`; loops for beds with \`{ loop: true, fadeIn: 1 }\`.
    **Often enough without a generator:** \`CV.audio.sfx(name, { at })\` with whoosh, swoosh, swish,
    impact, hit, punch, explosion, boom, laser, zap, coin, pickup, powerup, jump, land, step, click,
    pop, bubble, blip, select, error, success, fail, riser, drop, thunder, glass, bell, chime, magic,
    sparkle, heartbeat, alarm, engine, door, typing, camera, notification, sword, shield, hurt,
    death, levelup, countdown, drumroll, cymbal, splash, wind-gust, tick, gong — and
    \`CV.audio.ambience(name)\` beds. Generate only
    what those can't cover (a specific object, voice-like crowd, a realistic place).
  `,
});

export const PROMPT_SEEDS: SeedShortcut[] = [photorealImagePrompt, videoShotPrompt, voiceDirectionPrompt, musicBriefPrompt, sfxBriefPrompt];
