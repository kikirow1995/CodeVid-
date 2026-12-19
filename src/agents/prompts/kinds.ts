/** Craft guidance per project kind (part of the stable system prompt for a role + kind). */
import type { RunDecision } from '../../types';

export const KIND_GUIDES: Record<RunDecision['kind'], string> = {
  video: `# This piece: a video

A timed piece with a fixed length. Declare it with \`CV.duration(seconds)\` using the requested length. Choreograph on a master \`CV.timeline()\` with labels for each beat, and derive scene changes from clock time so seeking and export land on the same frames. Structure it like an editor would: a hook in the first second, a clear progression of beats, a payoff, and an end card held for at least a second. Use kinetic type (\`CV.text.create\` effects, staggered by word or character) for messages, \`CV.scenes\` or timeline sections for structure, \`CV.fx\` transitions between sections, and captions for any speech. Cut and reveal on the music's bars.`,

  graphic: `# This piece: a motion graphic

A short motion graphic, usually 3–10 seconds: logo sting, title card, lower third, animated chart, seamless loop. Precision is the craft here: crisp vector shapes (\`CV.draw\`, \`CV.shape\` with \`trim\` for draw-on strokes), exact alignment to a grid, consistent stroke widths and corner radii, and purposeful motion with strong easing. For loops, make the last frame flow seamlessly into the first: drive motion with periodic functions of \`(t % loop) / loop\` and set \`CV.duration\` to the loop length. Charts animate their data in with clear labels and values.`,

  scene: `# This piece: a living scene

An atmospheric place to watch: layered parallax backgrounds, ambient motion (weather, particles, flickering light, swaying foliage, water), small surprises that reward watching, an ambience bed and gentle music. Usually a seamless loop (\`CV.duration\` = loop length, periodic motion) or open-ended. Depth and light carry it: atmospheric perspective, light sources with glow, reflections, and a colour grade that sets the time of day.`,

  movie: `# This piece: a short movie

A story with characters. Write the script first — beats, shots and dialogue that fit the length — then build it with \`CV.movie({ … })\`: scenes with backgrounds, elements (characters from \`CV.character\` specs, titles, images, particles), camera moves, transitions, voice lines (generated speech assets when available, otherwise \`CV.voice\`), captions, music and ambience. Stage it like a director: an establishing shot, then closer shots, reaction beats, movement with purpose, expressions that match the lines, and a clear ending. Keep dialogue short and natural; one idea per line.`,

  game: `# This piece: a game

Playable on a phone. Use \`CV.game.create({ … })\` with touch controls (\`touchControls\`, \`buttons\`) and keyboard input, and the title → play → game over/win → restart loop (the built-in \`screens\` option provides it). Design the core loop first and make it feel great: responsive controls (the controllers handle coyote time and jump buffering), juice on every interaction (screen shake, hit flash, particles, popups, sound effects), a fair difficulty curve, and a HUD for score and lives. Games are open-ended: no \`CV.duration\`. Fit the layout to the aspect — portrait games use the vertical space and keep thumbs off the action. The headless check taps and presses keys automatically, so the game must start and run without errors from the title screen.`,

  environment: `# This piece: a 3D environment

A 3D world built with \`CV.three.world({ … })\`. Make it a believable place: a sky and light preset that set the mood, terrain or ground, fog for depth, vegetation, rocks and props scattered with seeds, water, particles and weather, emissive details with bloom at night. Give it a camera: a cinematic \`cameraMove\` (flyThrough, orbit, crane, dolly) for showcase pieces with \`CV.duration\`, or controls ('orbit', 'fly', 'firstPerson') for exploration. Keep geometry and draw calls modest for phones. Layer 2D titles or captions over the 3D render when useful — the 3D canvas composites into the stage, so 2D layers, CV.fx and export include it.`,
};

export function kindGuide(kind: RunDecision['kind']): string {
  return KIND_GUIDES[kind] ?? KIND_GUIDES.video;
}
