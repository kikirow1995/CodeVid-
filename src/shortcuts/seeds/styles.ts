/**
 * Built-in style shortcuts (kind 'style'): one per StyleId. Each holds the runtime style
 * (palette, type, motion, texture, music, 3D hints — mirrored from the CV.style presets) plus art
 * direction for the agents: composition notes, prompt suffixes for generated images and video,
 * and do/don't lists. Applying the look in code is always `CV.style.apply('<id>')`.
 *
 * Generated once from runtime/src/fx/styles/defs.ts and hand-written direction; edit freely.
 */
import type { SeedShortcut } from './types';

export const STYLE_SEEDS: SeedShortcut[] = [
  {
    "seedVersion": 1,
    "name": "styleModern",
    "kind": "style",
    "title": "Modern style — palette, type, motion and texture",
    "description": "The Modern look as a complete art direction (applied with CV.style.apply('auto')): clean contemporary motion design: generous negative space, one focal element per beat, strict hierarchy (off-white ink on deep charcoal, one blue accent, coral/yellow sparingly).",
    "whenToUse": "The default look for brand, product, social and corporate pieces when no style was asked for.",
    "tags": [
      "style",
      "modern",
      "clean",
      "motion-design",
      "brand",
      "corporate"
    ],
    "content": "{\n  \"id\": \"auto\",\n  \"name\": \"Modern\",\n  \"apply\": \"CV.style.apply('auto')\",\n  \"palette\": [\n    \"#0f1115\",\n    \"#f5f5f2\",\n    \"#5b8cff\",\n    \"#ff6b5b\",\n    \"#ffd166\",\n    \"#2ec4b6\"\n  ],\n  \"background\": \"#0f1115\",\n  \"ink\": \"#f5f5f2\",\n  \"accent\": \"#5b8cff\",\n  \"type\": {\n    \"display\": \"'Inter Tight', 'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"body\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Inter:400,500,700\",\n      \"Inter Tight:600,800\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outCubic\",\n    \"feel\": \"smooth\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.2\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.025\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"uplifting\",\n    \"genre\": \"electronic\",\n    \"bpm\": 112\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.2,\n    \"materials\": \"plastic\"\n  },\n  \"composition\": \"Clean contemporary motion design: generous negative space, one focal element per beat, strict hierarchy (off-white ink on deep charcoal, one blue accent, coral/yellow sparingly). Big bold sans headlines with tight tracking, short lines on a clear grid. Confident quick-in/slow-out motion (outCubic) staggered 40–80 ms; crossfades and slides between beats.\",\n  \"imagePrompt\": \"clean modern editorial photography, soft diffused studio light, neutral background, crisp detail, contemporary design\",\n  \"videoPrompt\": \"smooth gimbal move, soft studio light, clean modern look\",\n  \"do\": [\n    \"One focal element per beat on a clear grid\",\n    \"Big bold sans headlines with tight tracking\",\n    \"Stagger related elements 40–80 ms\"\n  ],\n  \"dont\": [\n    \"More than one strong accent per frame\",\n    \"Heavy textures or ornate fonts\",\n    \"Centered paragraphs of body text\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "stylePhotoreal",
    "kind": "style",
    "title": "Photoreal style — palette, type, motion and texture",
    "description": "The Photoreal look as a complete art direction (applied with CV.style.apply('photoreal')): treat it like a camera: realistic light, natural earthy palette, shallow depth of field, slow motivated moves (dolly, push-in, gentle Ken Burns on stills).",
    "whenToUse": "Real-world subjects: travel, food, nature, real estate, documentaries, product photography, anything that should look filmed.",
    "tags": [
      "style",
      "photoreal",
      "realistic",
      "documentary",
      "photo",
      "natural"
    ],
    "content": "{\n  \"id\": \"photoreal\",\n  \"name\": \"Photoreal\",\n  \"apply\": \"CV.style.apply('photoreal')\",\n  \"palette\": [\n    \"#1b1d21\",\n    \"#e9e4da\",\n    \"#c8a27a\",\n    \"#6f8fa6\",\n    \"#3e5c47\",\n    \"#b5543a\"\n  ],\n  \"background\": \"#101214\",\n  \"ink\": \"#f2efe8\",\n  \"accent\": \"#d9a066\",\n  \"type\": {\n    \"display\": \"'Montserrat', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"body\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Montserrat:500,700\",\n      \"Inter:400,500\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutCubic\",\n    \"feel\": \"slow\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"contrast\": 1.06,\n        \"saturation\": 1.02,\n        \"temperature\": 0.04\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.18,\n        \"threshold\": 0.82\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.22\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.03\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"calm\",\n    \"genre\": \"ambient\",\n    \"bpm\": 80\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.15,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Treat it like a camera: realistic light, natural earthy palette, shallow depth of field, slow motivated moves (dolly, push-in, gentle Ken Burns on stills). Prefer real image/video assets; avoid cartoon shapes and saturated flat fills. Keep text minimal and documentary-style (small lower thirds, clean sans, sentence case).\",\n  \"imagePrompt\": \"photorealistic, shot on a full-frame camera with a 35mm lens, natural light, shallow depth of field, realistic textures, subtle film grain, high dynamic range\",\n  \"videoPrompt\": \"photorealistic footage, handheld or slow dolly, natural motivated light, shallow depth of field\",\n  \"do\": [\n    \"Use generated or uploaded photos and video as the main material\",\n    \"Slow push-ins and gentle Ken Burns moves\",\n    \"Small documentary lower thirds in sentence case\"\n  ],\n  \"dont\": [\n    \"Cartoon shapes and flat saturated fills\",\n    \"Bouncy or elastic easing\",\n    \"Big decorative titles over faces\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleCinematic",
    "kind": "style",
    "title": "Cinematic style — palette, type, motion and texture",
    "description": "The Cinematic look as a complete art direction (applied with CV.style.apply('cinematic')): compose for 2.39:1 — letterbox bars cover ~12% top and bottom on 16:9, so keep titles and subjects in the central band.",
    "whenToUse": "Trailers, short films, dramatic intros, emotional brand films, anything that should feel like cinema.",
    "tags": [
      "style",
      "cinematic",
      "film",
      "trailer",
      "dramatic",
      "letterbox",
      "teal-orange"
    ],
    "content": "{\n  \"id\": \"cinematic\",\n  \"name\": \"Cinematic\",\n  \"apply\": \"CV.style.apply('cinematic')\",\n  \"palette\": [\n    \"#0b0f14\",\n    \"#14323d\",\n    \"#1f6f78\",\n    \"#e8a15c\",\n    \"#f4d6a6\",\n    \"#c2502e\"\n  ],\n  \"background\": \"#07090c\",\n  \"ink\": \"#f3ead8\",\n  \"accent\": \"#e8a15c\",\n  \"type\": {\n    \"display\": \"'Cinzel', 'Trajan Pro', Georgia, 'Times New Roman', serif\",\n    \"body\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Cinzel:500,700\",\n      \"Inter:300,400,600\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutCubic\",\n    \"feel\": \"slow\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"contrast\": 1.12,\n        \"saturation\": 0.92,\n        \"temperature\": 0.05,\n        \"lift\": 0.015,\n        \"shadows\": \"#1d6f7a\",\n        \"highlights\": \"#ffb06b\",\n        \"toning\": 0.6\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.3,\n        \"threshold\": 0.75,\n        \"radius\": 1.2\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.35,\n        \"softness\": 0.6\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.045\n      },\n      {\n        \"name\": \"letterbox\",\n        \"ratio\": 2.39\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"epic\",\n    \"genre\": \"cinematic\",\n    \"bpm\": 90\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.35,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Compose for 2.39:1 — letterbox bars cover ~12% top and bottom on 16:9, so keep titles and subjects in the central band. Slow push-ins, long holds, fades through black; sparse wide-tracked serif titles (letterSpacing 8–20). Teal shadows / amber highlights: light subjects warm against cool, dark backgrounds — sell drama with contrast and darkness, not saturation.\",\n  \"imagePrompt\": \"cinematic film still, anamorphic widescreen, teal and orange color grade, volumetric light, dramatic rim light, shallow depth of field, 35mm film grain\",\n  \"videoPrompt\": \"cinematic shot, slow dolly-in, anamorphic lens, volumetric light, moody contrast\",\n  \"do\": [\n    \"Keep subjects and titles in the central band (bars cover ~12%)\",\n    \"Long holds, slow push-ins, fades through black\",\n    \"Wide-tracked serif titles (letterSpacing 8–20)\"\n  ],\n  \"dont\": [\n    \"Busy on-screen text or UI\",\n    \"Bright saturated backgrounds\",\n    \"Fast cuts without musical rhythm\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleCartoon",
    "kind": "style",
    "title": "Cartoon style — palette, type, motion and texture",
    "description": "The Cartoon look as a complete art direction (applied with CV.style.apply('cartoon')): bold flat shapes with thick dark outlines (≈6 units, ink color), saturated primaries on warm cream or sky blue.",
    "whenToUse": "Kids content, playful explainers, mascots, funny shorts, upbeat social posts.",
    "tags": [
      "style",
      "cartoon",
      "playful",
      "kids",
      "outline",
      "bouncy"
    ],
    "content": "{\n  \"id\": \"cartoon\",\n  \"name\": \"Cartoon\",\n  \"apply\": \"CV.style.apply('cartoon')\",\n  \"palette\": [\n    \"#ffd23f\",\n    \"#ff5e5b\",\n    \"#00cecb\",\n    \"#8fe388\",\n    \"#3d5a80\",\n    \"#2b2d42\"\n  ],\n  \"background\": \"#fff4d6\",\n  \"ink\": \"#2b2d42\",\n  \"accent\": \"#ff5e5b\",\n  \"type\": {\n    \"display\": \"'Lilita One', 'Fredoka', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"body\": \"'Nunito', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Lilita One\",\n      \"Nunito:400,700,900\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outBack\",\n    \"feel\": \"bouncy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"saturation\": 1.12,\n        \"contrast\": 1.04\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.12\n      }\n    ],\n    \"outline\": 6\n  },\n  \"music\": {\n    \"mood\": \"playful\",\n    \"genre\": \"orchestral\",\n    \"bpm\": 128\n  },\n  \"render3d\": {\n    \"toon\": true,\n    \"outline\": true,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"toon\"\n  },\n  \"composition\": \"Bold flat shapes with thick dark outlines (≈6 units, ink color), saturated primaries on warm cream or sky blue. Squash-and-stretch with overshoot (outBack/outElastic), anticipation before moves, quick snaps and held poses; everything idles with a little bounce. Chunky rounded type with an ink stroke and drop shadow.\",\n  \"imagePrompt\": \"2D cartoon illustration, bold clean dark outlines, flat vibrant colors, simple rounded shapes, friendly expressive characters, saturday-morning animation style\",\n  \"videoPrompt\": \"2D cartoon animation, bouncy squash and stretch, bright flat colors, thick outlines\",\n  \"do\": [\n    \"Thick dark outlines (≈6 units) and saturated primaries\",\n    \"Squash and stretch with overshoot (outBack)\",\n    \"Everything idles with a little bounce\"\n  ],\n  \"dont\": [\n    \"Realistic textures or photos\",\n    \"Muted, desaturated palettes\",\n    \"Slow linear moves\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleAnime",
    "kind": "style",
    "title": "Anime style — palette, type, motion and texture",
    "description": "The Anime look as a complete art direction (applied with CV.style.apply('anime')): cel-shaded look: flat fills with one or two shadow tones, clean thin dark lines (≈3 units), huge luminous skies (gradients + soft bloom), drifting petals and sparkles.",
    "whenToUse": "Anime-inspired stories, emotional moments, action scenes, fan-style edits, vibrant skies and characters.",
    "tags": [
      "style",
      "anime",
      "cel-shaded",
      "manga",
      "sky",
      "dramatic"
    ],
    "content": "{\n  \"id\": \"anime\",\n  \"name\": \"Anime\",\n  \"apply\": \"CV.style.apply('anime')\",\n  \"palette\": [\n    \"#ff7eb6\",\n    \"#7aa2ff\",\n    \"#ffd27f\",\n    \"#4b3f72\",\n    \"#f7f4ff\",\n    \"#2a2440\"\n  ],\n  \"background\": \"#1a1f3a\",\n  \"ink\": \"#fdf8ff\",\n  \"accent\": \"#ff7eb6\",\n  \"type\": {\n    \"display\": \"'M PLUS Rounded 1c', 'Zen Maru Gothic', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"body\": \"'Noto Sans', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"M PLUS Rounded 1c:700,800\",\n      \"Noto Sans:400,700\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outQuart\",\n    \"feel\": \"snappy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"saturation\": 1.12,\n        \"contrast\": 1.05,\n        \"shadows\": \"#3a4a9a\",\n        \"highlights\": \"#ffd6ea\",\n        \"toning\": 0.4\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.45,\n        \"threshold\": 0.72,\n        \"radius\": 1.3\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.16\n      }\n    ],\n    \"outline\": 3\n  },\n  \"music\": {\n    \"mood\": \"uplifting\",\n    \"genre\": \"orchestral\",\n    \"bpm\": 120\n  },\n  \"render3d\": {\n    \"toon\": true,\n    \"outline\": true,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.4,\n    \"materials\": \"toon\"\n  },\n  \"composition\": \"Cel-shaded look: flat fills with one or two shadow tones, clean thin dark lines (≈3 units), huge luminous skies (gradients + soft bloom), drifting petals and sparkles. Dynamic camera: quick zooms, speed lines, snap holds on emotional beats. Rounded bold type with a colored stroke; pastel highlights over saturated midtones.\",\n  \"imagePrompt\": \"modern anime film key visual, cel shading, crisp clean line art, luminous sky gradients, dramatic lighting, detailed painted background\",\n  \"videoPrompt\": \"anime-style animation, cel shading, dynamic camera, speed lines, luminous sky\",\n  \"do\": [\n    \"Huge luminous gradient skies with soft bloom\",\n    \"Speed lines and snap holds on emotional beats\",\n    \"Petals, sparkles and light particles drifting\"\n  ],\n  \"dont\": [\n    \"Photographic textures\",\n    \"Thick cartoon outlines\",\n    \"Flat lighting without highlights\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "style3dAnimated",
    "kind": "style",
    "title": "3D Animated style — palette, type, motion and texture",
    "description": "The 3D Animated look as a complete art direction (applied with CV.style.apply('3d-animated')): feature-animation polish: soft rounded forms, warm key light with cool fill, rich but never neon saturation, gentle glow on highlights.",
    "whenToUse": "Family-friendly 3D stories, character pieces, product mascots, toy-like worlds.",
    "tags": [
      "style",
      "3d",
      "animated",
      "pixar-like",
      "characters",
      "family"
    ],
    "content": "{\n  \"id\": \"3d-animated\",\n  \"name\": \"3D Animated\",\n  \"apply\": \"CV.style.apply('3d-animated')\",\n  \"palette\": [\n    \"#ffb347\",\n    \"#4fc3f7\",\n    \"#81c784\",\n    \"#f06292\",\n    \"#fff3e0\",\n    \"#37474f\"\n  ],\n  \"background\": \"#20324a\",\n  \"ink\": \"#fff8ef\",\n  \"accent\": \"#ffb347\",\n  \"type\": {\n    \"display\": \"'Baloo 2', 'Fredoka', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"body\": \"'Nunito', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Baloo 2:600,800\",\n      \"Nunito:400,700\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outBack\",\n    \"feel\": \"bouncy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"temperature\": 0.08,\n        \"saturation\": 1.1,\n        \"contrast\": 1.05\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.3,\n        \"threshold\": 0.78\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.18\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"playful\",\n    \"genre\": \"orchestral\",\n    \"bpm\": 110\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.3,\n    \"materials\": \"plastic\"\n  },\n  \"composition\": \"Feature-animation polish: soft rounded forms, warm key light with cool fill, rich but never neon saturation, gentle glow on highlights. Appealing staging with clear silhouettes; motion in arcs with overshoot and follow-through; cameras glide (dolly, crane, orbit). Friendly rounded display type in sentence case.\",\n  \"imagePrompt\": \"3D animated feature film still, stylized appealing characters, soft global illumination, subsurface scattering, warm key light and cool fill, rich colors\",\n  \"videoPrompt\": \"3D animated feature style, gliding camera, soft global illumination, appealing stylized characters\",\n  \"do\": [\n    \"Clear silhouettes and appealing staging\",\n    \"Motion in arcs with overshoot and follow-through\",\n    \"Gliding cameras: dolly, crane, orbit\"\n  ],\n  \"dont\": [\n    \"Neon saturation\",\n    \"Harsh black shadows\",\n    \"Stiff linear motion\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleClaymation",
    "kind": "style",
    "title": "Claymation style — palette, type, motion and texture",
    "description": "The Claymation look as a complete art direction (applied with CV.style.apply('claymation')): handmade stop-motion: chunky rounded shapes with soft contact shadows and fingerprint-like texture, warm practical light, miniature-set focus.",
    "whenToUse": "Handmade, quirky, cozy stories; stop-motion looks; crafts; playful ads.",
    "tags": [
      "style",
      "claymation",
      "stop-motion",
      "handmade",
      "clay",
      "cozy"
    ],
    "content": "{\n  \"id\": \"claymation\",\n  \"name\": \"Claymation\",\n  \"apply\": \"CV.style.apply('claymation')\",\n  \"palette\": [\n    \"#e76f51\",\n    \"#f4a261\",\n    \"#e9c46a\",\n    \"#2a9d8f\",\n    \"#8ab17d\",\n    \"#3d2c29\"\n  ],\n  \"background\": \"#efe3d0\",\n  \"ink\": \"#3d2c29\",\n  \"accent\": \"#e76f51\",\n  \"type\": {\n    \"display\": \"'Chewy', 'Baloo 2', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"body\": \"'Nunito', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Chewy\",\n      \"Nunito:400,700\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutQuad\",\n    \"feel\": \"jittery\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"temperature\": 0.1,\n        \"saturation\": 0.95,\n        \"contrast\": 1.05,\n        \"lift\": 0.02\n      },\n      {\n        \"name\": \"tiltShift\",\n        \"focus\": 0.55,\n        \"band\": 0.2,\n        \"blur\": 5\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.28\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.035,\n        \"fps\": 12\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"playful\",\n    \"genre\": \"jazz\",\n    \"bpm\": 100\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"clay\"\n  },\n  \"composition\": \"Handmade stop-motion: chunky rounded shapes with soft contact shadows and fingerprint-like texture, warm practical light, miniature-set focus. Animate on twos (12 fps feel — quantize time or use CV.ease.steps) with tiny per-frame jitter; squash on contact. Friendly lowercase type that looks cut from card or sculpted.\",\n  \"imagePrompt\": \"claymation stop-motion still, handmade plasticine characters with fingerprints and texture, miniature set, warm practical lighting, tilt-shift depth of field\",\n  \"videoPrompt\": \"stop-motion claymation, animated on twos, miniature set, warm practical light\",\n  \"do\": [\n    \"Animate on twos (12 fps feel) with tiny jitter\",\n    \"Chunky rounded shapes with soft contact shadows\",\n    \"Squash on contact\"\n  ],\n  \"dont\": [\n    \"Perfectly smooth 60 fps motion\",\n    \"Glossy or neon materials\",\n    \"Sharp vector precision\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "stylePixelArt",
    "kind": "style",
    "title": "Pixel Art style — palette, type, motion and texture",
    "description": "The Pixel Art look as a complete art direction (applied with CV.style.apply('pixel-art')): low-res game aesthetic: the FX turn every 6 design units into one pixel, so draw big simple shapes aligned to multiples of 6, from the limited palette, without soft shadows or gradients (dithering shades for you).",
    "whenToUse": "Retro games, chiptune pieces, 8/16-bit nostalgia, game trailers and pixel animations.",
    "tags": [
      "style",
      "pixel-art",
      "retro",
      "8-bit",
      "16-bit",
      "game",
      "chiptune"
    ],
    "content": "{\n  \"id\": \"pixel-art\",\n  \"name\": \"Pixel Art\",\n  \"apply\": \"CV.style.apply('pixel-art')\",\n  \"palette\": [\n    \"#1d2b53\",\n    \"#7e2553\",\n    \"#008751\",\n    \"#ab5236\",\n    \"#ff004d\",\n    \"#ffa300\",\n    \"#29adff\"\n  ],\n  \"background\": \"#1d2b53\",\n  \"ink\": \"#fff1e8\",\n  \"accent\": \"#ff004d\",\n  \"type\": {\n    \"display\": \"'Press Start 2P', 'Silkscreen', 'Courier New', Courier, monospace\",\n    \"body\": \"'VT323', 'Courier New', Courier, monospace\",\n    \"googleFonts\": [\n      \"Press Start 2P\",\n      \"VT323\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outQuad\",\n    \"feel\": \"snappy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"pixelate\",\n        \"size\": 6\n      },\n      {\n        \"name\": \"dither\",\n        \"levels\": 7,\n        \"scale\": 6\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"playful\",\n    \"genre\": \"chiptune\",\n    \"bpm\": 140\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": true,\n    \"pixelate\": 4,\n    \"bloom\": 0,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Low-res game aesthetic: the FX turn every 6 design units into one pixel, so draw big simple shapes aligned to multiples of 6, from the limited palette, without soft shadows or gradients (dithering shades for you). Snappy stepped motion, blinking text, pixel font sizes in multiples of 8 (24, 32, 48). Set CV.stage({ smoothing: false }) for crisp sprites.\",\n  \"imagePrompt\": \"pixel art, 16-bit era, limited palette, crisp hard pixels, no anti-aliasing, retro game sprite style\",\n  \"videoPrompt\": \"pixel art animation, limited palette, stepped motion, retro game look\",\n  \"do\": [\n    \"CV.stage({ smoothing: false }) and shapes aligned to multiples of 6\",\n    \"Limited palette, dithering instead of gradients\",\n    \"Pixel font sizes in multiples of 8\"\n  ],\n  \"dont\": [\n    \"Soft shadows, blur or gradients\",\n    \"Sub-pixel smooth motion\",\n    \"Thin hairlines\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleLowPoly",
    "kind": "style",
    "title": "Low Poly style — palette, type, motion and texture",
    "description": "The Low Poly look as a complete art direction (applied with CV.style.apply('low-poly')): faceted geometry: triangles and polygons with flat per-face shading (vary lightness ±8% per facet from a light direction), no outlines, textures or soft gradients.",
    "whenToUse": "Geometric explainers, tech and data stories, calm 3D landscapes, puzzle-game looks.",
    "tags": [
      "style",
      "low-poly",
      "geometric",
      "faceted",
      "3d",
      "flat-shaded"
    ],
    "content": "{\n  \"id\": \"low-poly\",\n  \"name\": \"Low Poly\",\n  \"apply\": \"CV.style.apply('low-poly')\",\n  \"palette\": [\n    \"#264653\",\n    \"#2a9d8f\",\n    \"#e9c46a\",\n    \"#f4a261\",\n    \"#e76f51\",\n    \"#f1faee\"\n  ],\n  \"background\": \"#1b2d3a\",\n  \"ink\": \"#f1faee\",\n  \"accent\": \"#e9c46a\",\n  \"type\": {\n    \"display\": \"'Montserrat', 'Futura', 'Century Gothic', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"body\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Montserrat:600,800\",\n      \"Inter:400,500\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutCubic\",\n    \"feel\": \"smooth\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"contrast\": 1.06,\n        \"saturation\": 1.05\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.22\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"calm\",\n    \"genre\": \"electronic\",\n    \"bpm\": 100\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": true,\n    \"pixelate\": 0,\n    \"bloom\": 0.1,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Faceted geometry: triangles and polygons with flat per-face shading (vary lightness ±8% per facet from a light direction), no outlines, textures or soft gradients. Geometric sans type in clean layouts. Smooth eased camera drifts and slow rotations; elements assemble from shards or unfold facet by facet.\",\n  \"imagePrompt\": \"low poly 3D render, flat shaded triangular facets, soft pastel gradient sky, minimal geometric shapes, isometric view\",\n  \"videoPrompt\": \"low poly 3D animation, flat shaded facets, slow camera drift\",\n  \"do\": [\n    \"Flat per-face shading (±8% lightness per facet)\",\n    \"Assemble elements from shards\",\n    \"Smooth eased camera drifts\"\n  ],\n  \"dont\": [\n    \"Textures and soft gradients on objects\",\n    \"Outlines\",\n    \"Organic hand-drawn shapes\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleWatercolor",
    "kind": "style",
    "title": "Watercolor style — palette, type, motion and texture",
    "description": "The Watercolor look as a complete art direction (applied with CV.style.apply('watercolor')): soft washes on textured paper: light backgrounds, layered translucent organic shapes (alpha 0.5–0.8) that overlap and bleed, sparse ink linework, lots of white space.",
    "whenToUse": "Poetic, gentle, nostalgic or nature stories; weddings; quotes; children's tales.",
    "tags": [
      "style",
      "watercolor",
      "painted",
      "soft",
      "pastel",
      "artistic"
    ],
    "content": "{\n  \"id\": \"watercolor\",\n  \"name\": \"Watercolor\",\n  \"apply\": \"CV.style.apply('watercolor')\",\n  \"palette\": [\n    \"#f2efe6\",\n    \"#e07a5f\",\n    \"#3d405b\",\n    \"#81b29a\",\n    \"#f2cc8f\",\n    \"#7fa7c9\"\n  ],\n  \"background\": \"#f4efe4\",\n  \"ink\": \"#3d405b\",\n  \"accent\": \"#e07a5f\",\n  \"type\": {\n    \"display\": \"'Caveat', 'Patrick Hand', 'Segoe Print', 'Bradley Hand', cursive\",\n    \"body\": \"'Lora', Georgia, 'Times New Roman', serif\",\n    \"googleFonts\": [\n      \"Caveat:500,700\",\n      \"Lora:400,600\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutSine\",\n    \"feel\": \"slow\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"watercolor\",\n        \"bleed\": 0.55,\n        \"paper\": 0.6,\n        \"edges\": 0.55\n      },\n      {\n        \"name\": \"grade\",\n        \"saturation\": 0.94,\n        \"contrast\": 0.97,\n        \"lift\": 0.015\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"calm\",\n    \"genre\": \"piano\",\n    \"bpm\": 72\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Soft washes on textured paper: light backgrounds, layered translucent organic shapes (alpha 0.5–0.8) that overlap and bleed, sparse ink linework, lots of white space. Gentle slow fades and drifts (inOutSine), dissolves instead of hard cuts. Handwritten display type with a classic serif for body.\",\n  \"imagePrompt\": \"watercolor painting, soft translucent washes, visible paper texture, bleeding edges, hand-painted, gentle pastel palette, lots of white space\",\n  \"videoPrompt\": \"watercolor animation, soft washes blooming on paper, gentle slow drift\",\n  \"do\": [\n    \"Layered translucent organic shapes (alpha 0.5–0.8)\",\n    \"Dissolves and slow drifts (inOutSine)\",\n    \"Handwritten display type with a classic serif\"\n  ],\n  \"dont\": [\n    \"Hard cuts and snappy motion\",\n    \"Pure black or neon colors\",\n    \"Dense layouts\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleComic",
    "kind": "style",
    "title": "Comic style — palette, type, motion and texture",
    "description": "The Comic look as a complete art direction (applied with CV.style.apply('comic')): comic-book pages: panels with thick black borders and white gutters, flat primary fills, thick ink outlines, speech bubbles and caption boxes, onomatopoeia (POW!, WHAM!) in Bangers with a black stroke and offset shadow.",
    "whenToUse": "Action, superheroes, funny reveals, energetic promos, onomatopoeia and panel layouts.",
    "tags": [
      "style",
      "comic",
      "halftone",
      "superhero",
      "panels",
      "pop-art"
    ],
    "content": "{\n  \"id\": \"comic\",\n  \"name\": \"Comic\",\n  \"apply\": \"CV.style.apply('comic')\",\n  \"palette\": [\n    \"#ffde21\",\n    \"#e63946\",\n    \"#1d70d6\",\n    \"#ff8fab\",\n    \"#fffdf5\",\n    \"#111111\"\n  ],\n  \"background\": \"#fffdf5\",\n  \"ink\": \"#111111\",\n  \"accent\": \"#e63946\",\n  \"type\": {\n    \"display\": \"'Bangers', Impact, 'Arial Black', sans-serif\",\n    \"body\": \"'Comic Neue', 'Comic Sans MS', 'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Bangers\",\n      \"Comic Neue:400,700\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outBack\",\n    \"feel\": \"snappy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"saturation\": 1.15,\n        \"contrast\": 1.06\n      },\n      {\n        \"name\": \"posterize\",\n        \"levels\": 6\n      },\n      {\n        \"name\": \"halftone\",\n        \"size\": 6,\n        \"cmyk\": 0,\n        \"mix\": 0.22\n      },\n      {\n        \"name\": \"outline\",\n        \"thickness\": 1.8,\n        \"threshold\": 0.3,\n        \"order\": 21.5\n      }\n    ],\n    \"outline\": 5\n  },\n  \"music\": {\n    \"mood\": \"action\",\n    \"genre\": \"rock\",\n    \"bpm\": 132\n  },\n  \"render3d\": {\n    \"toon\": true,\n    \"outline\": true,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"toon\"\n  },\n  \"composition\": \"Comic-book pages: panels with thick black borders and white gutters, flat primary fills, thick ink outlines, speech bubbles and caption boxes, onomatopoeia (POW!, WHAM!) in Bangers with a black stroke and offset shadow. Diagonal dynamic compositions, speed lines, impact frames (fx.flash + camera shake). Snappy pops (outBack), hard cuts and wipes.\",\n  \"imagePrompt\": \"comic book panel, bold black ink outlines, halftone dot shading, dramatic dynamic angle, vivid CMYK colors, speech bubbles\",\n  \"videoPrompt\": \"comic book animation, panel transitions, halftone shading, impact frames\",\n  \"do\": [\n    \"Panels with thick borders and white gutters\",\n    \"Onomatopoeia (POW!) with stroke and offset shadow\",\n    \"Impact frames: CV.fx.flash + camera shake\"\n  ],\n  \"dont\": [\n    \"Soft gradients and realistic light\",\n    \"Slow fades\",\n    \"Thin delicate type\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleNoir",
    "kind": "style",
    "title": "Film Noir style — palette, type, motion and texture",
    "description": "The Film Noir look as a complete art direction (applied with CV.style.apply('noir')): 1940s film noir: hard single-source light, deep shadows (venetian-blind stripes, silhouettes, rain, smoke, wet streets).",
    "whenToUse": "Mysteries, detective stories, moody monologues, black-and-white drama.",
    "tags": [
      "style",
      "noir",
      "black-and-white",
      "mystery",
      "detective",
      "1940s"
    ],
    "content": "{\n  \"id\": \"noir\",\n  \"name\": \"Film Noir\",\n  \"apply\": \"CV.style.apply('noir')\",\n  \"palette\": [\n    \"#0a0a0a\",\n    \"#1f1f1f\",\n    \"#5c5c5c\",\n    \"#a3a3a3\",\n    \"#e8e6e1\",\n    \"#b8202f\"\n  ],\n  \"background\": \"#0a0a0a\",\n  \"ink\": \"#e8e6e1\",\n  \"accent\": \"#b8202f\",\n  \"type\": {\n    \"display\": \"'Playfair Display', 'Bodoni 72', Didot, Georgia, 'Times New Roman', serif\",\n    \"body\": \"'Special Elite', 'Courier New', Courier, monospace\",\n    \"googleFonts\": [\n      \"Playfair Display:400,700,900\",\n      \"Special Elite\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutSine\",\n    \"feel\": \"slow\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"noir\",\n        \"contrast\": 1.45,\n        \"grain\": 0.18\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.5,\n        \"softness\": 0.55\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.05\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"mysterious\",\n    \"genre\": \"jazz\",\n    \"bpm\": 76\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.15,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"1940s film noir: hard single-source light, deep shadows (venetian-blind stripes, silhouettes, rain, smoke, wet streets). The look renders in black & white, so design with values, not hues — even the red accent becomes gray. Slow deliberate camera moves and fades through black; elegant high-contrast serif titles and typewriter captions.\",\n  \"imagePrompt\": \"film noir, black and white, high-contrast chiaroscuro, venetian blind shadows, rain-slicked street, cigarette smoke, 1940s\",\n  \"videoPrompt\": \"film noir shot, black and white, hard single-source light, slow deliberate camera move\",\n  \"do\": [\n    \"Design with values, not hues (it renders in B&W)\",\n    \"Hard single-source light, silhouettes, rain, smoke\",\n    \"Typewriter captions and high-contrast serif titles\"\n  ],\n  \"dont\": [\n    \"Relying on color to separate elements\",\n    \"Bright even lighting\",\n    \"Bouncy motion\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleCyberpunk",
    "kind": "style",
    "title": "Cyberpunk style — palette, type, motion and texture",
    "description": "The Cyberpunk look as a complete art direction (applied with CV.style.apply('cyberpunk')): neon-noir megacity at night: near-black purple backgrounds, emissive pink/cyan lines, signs and HUD panels (bright colors bloom — keep them on dark), rain, wet reflections, holograms and glitches.",
    "whenToUse": "Sci-fi, tech launches, gaming, night cities, hacker and future themes.",
    "tags": [
      "style",
      "cyberpunk",
      "neon",
      "sci-fi",
      "night",
      "glitch",
      "hud"
    ],
    "content": "{\n  \"id\": \"cyberpunk\",\n  \"name\": \"Cyberpunk\",\n  \"apply\": \"CV.style.apply('cyberpunk')\",\n  \"palette\": [\n    \"#0d0221\",\n    \"#ff2a6d\",\n    \"#05d9e8\",\n    \"#d1f7ff\",\n    \"#7700ff\",\n    \"#f9f871\"\n  ],\n  \"background\": \"#0d0221\",\n  \"ink\": \"#d1f7ff\",\n  \"accent\": \"#ff2a6d\",\n  \"type\": {\n    \"display\": \"'Orbitron', 'Rajdhani', 'Eurostile', 'Arial Black', sans-serif\",\n    \"body\": \"'Rajdhani', 'Share Tech Mono', 'Courier New', Courier, monospace\",\n    \"googleFonts\": [\n      \"Orbitron:500,700,900\",\n      \"Rajdhani:400,600\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outExpo\",\n    \"feel\": \"snappy\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"contrast\": 1.12,\n        \"saturation\": 1.2,\n        \"shadows\": \"#3b0a8a\",\n        \"highlights\": \"#00e5ff\",\n        \"toning\": 0.45\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.85,\n        \"threshold\": 0.6,\n        \"radius\": 1.3\n      },\n      {\n        \"name\": \"chromatic\",\n        \"amount\": 0.35\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.3\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.03\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"tense\",\n    \"genre\": \"synthwave\",\n    \"bpm\": 118\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.9,\n    \"materials\": \"neon\"\n  },\n  \"composition\": \"Neon-noir megacity at night: near-black purple backgrounds, emissive pink/cyan lines, signs and HUD panels (bright colors bloom — keep them on dark), rain, wet reflections, holograms and glitches. Wide uppercase tech type (Orbitron) with glow, small HUD labels in Rajdhani. Snappy expo eases, quick glitch cuts, slow parallax drifts.\",\n  \"imagePrompt\": \"cyberpunk megacity at night, neon magenta and cyan signs, rain reflections on wet streets, holograms, volumetric fog, futuristic\",\n  \"videoPrompt\": \"cyberpunk night city, neon reflections, rain, slow drone push through holograms\",\n  \"do\": [\n    \"Emissive pink/cyan on near-black so bloom pops\",\n    \"HUD panels, glitch cuts, rain and reflections\",\n    \"Wide uppercase tech type with glow\"\n  ],\n  \"dont\": [\n    \"Light backgrounds\",\n    \"Warm earthy palettes\",\n    \"Soft serif type\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleRetroVhs",
    "kind": "style",
    "title": "Retro VHS style — palette, type, motion and texture",
    "description": "The Retro VHS look as a complete art direction (applied with CV.style.apply('retro-vhs')): home video from 1987: warm faded colors, soft picture, camcorder on-screen text in VT323 ('PLAY ▶', 'REC ●', a date stamp) in a corner, sunset gradients and chrome titles.",
    "whenToUse": "80s/90s nostalgia, home-video looks, synthwave pieces, found-footage and retro ads.",
    "tags": [
      "style",
      "vhs",
      "retro",
      "80s",
      "synthwave",
      "camcorder",
      "nostalgia"
    ],
    "content": "{\n  \"id\": \"retro-vhs\",\n  \"name\": \"Retro VHS\",\n  \"apply\": \"CV.style.apply('retro-vhs')\",\n  \"palette\": [\n    \"#1a1033\",\n    \"#ff4f8b\",\n    \"#ffb347\",\n    \"#3cd3ad\",\n    \"#f8f0e3\",\n    \"#6c5ce7\"\n  ],\n  \"background\": \"#120c24\",\n  \"ink\": \"#f8f0e3\",\n  \"accent\": \"#ff4f8b\",\n  \"type\": {\n    \"display\": \"'Righteous', 'Arial Black', sans-serif\",\n    \"body\": \"'VT323', 'Courier New', Courier, monospace\",\n    \"googleFonts\": [\n      \"Righteous\",\n      \"VT323\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outQuad\",\n    \"feel\": \"jittery\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"vhs\"\n      },\n      {\n        \"name\": \"chromatic\",\n        \"amount\": 0.25\n      },\n      {\n        \"name\": \"scanlines\",\n        \"intensity\": 0.18\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.05\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"dreamy\",\n    \"genre\": \"synthwave\",\n    \"bpm\": 96\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.4,\n    \"materials\": \"plastic\"\n  },\n  \"composition\": \"Home video from 1987: warm faded colors, soft picture, camcorder on-screen text in VT323 ('PLAY ▶', 'REC ●', a date stamp) in a corner, sunset gradients and chrome titles. Wobble and tracking noise are the charm — keep key text large and high-contrast so it survives the softness. Jump cuts and glitch transitions over polished moves.\",\n  \"imagePrompt\": \"1980s VHS camcorder footage, scanlines, chromatic aberration, washed-out warm colors, soft picture, date stamp overlay\",\n  \"videoPrompt\": \"VHS home video, tracking noise, camcorder zoom, warm faded colors\",\n  \"do\": [\n    \"Camcorder text in a corner (PLAY ▶, REC ●, date)\",\n    \"Large high-contrast key text that survives the softness\",\n    \"Jump cuts and glitch transitions\"\n  ],\n  \"dont\": [\n    \"Tiny thin text\",\n    \"Pristine sharp details\",\n    \"Slick modern UI\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleMinimal",
    "kind": "style",
    "title": "Minimal style — palette, type, motion and texture",
    "description": "The Minimal look as a complete art direction (applied with CV.style.apply('minimal')): swiss minimalism: white space, a precise grid, one idea per frame, black type with a single red accent used sparingly.",
    "whenToUse": "Typography-led pieces, premium brands, architecture, quotes, clean explainers and data.",
    "tags": [
      "style",
      "minimal",
      "swiss",
      "typography",
      "clean",
      "white-space"
    ],
    "content": "{\n  \"id\": \"minimal\",\n  \"name\": \"Minimal\",\n  \"apply\": \"CV.style.apply('minimal')\",\n  \"palette\": [\n    \"#fafaf8\",\n    \"#111111\",\n    \"#e5e5e3\",\n    \"#8a8a8a\",\n    \"#ff3b30\"\n  ],\n  \"background\": \"#fafaf8\",\n  \"ink\": \"#111111\",\n  \"accent\": \"#ff3b30\",\n  \"type\": {\n    \"display\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"body\": \"'Inter', 'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif\",\n    \"googleFonts\": [\n      \"Inter:300,400,600,800\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"outQuart\",\n    \"feel\": \"smooth\"\n  },\n  \"texture\": {\n    \"fx\": [],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"calm\",\n    \"genre\": \"piano\",\n    \"bpm\": 84\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": true,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Swiss minimalism: white space, a precise grid, one idea per frame, black type with a single red accent used sparingly. No textures, gradients, glows or FX. Restrained exact motion — slides and fades with outQuart that land on the grid; let typography carry it through weight and size contrast (800 vs 300).\",\n  \"imagePrompt\": \"minimalist composition, generous negative space, soft neutral background, single subject, clean even studio light\",\n  \"videoPrompt\": \"minimal composition, static or slow precise move, neutral palette\",\n  \"do\": [\n    \"Precise grid and lots of white space\",\n    \"Weight and size contrast (800 vs 300) carries hierarchy\",\n    \"Restrained slides and fades (outQuart)\"\n  ],\n  \"dont\": [\n    \"Textures, gradients, glows or FX\",\n    \"More than one accent color\",\n    \"Decorative motion\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleVaporwave",
    "kind": "style",
    "title": "Vaporwave style — palette, type, motion and texture",
    "description": "The Vaporwave look as a complete art direction (applied with CV.style.apply('vaporwave')): 90s internet dream: pastel pink/cyan gradients, perspective neon grids to a striped sunset, marble statues, palms, Windows-95 style windows, full-width 'ＡＥＳＴＨＥＴＩＣ' text and katakana.",
    "whenToUse": "Dreamy retro-internet aesthetics, lofi loops, music visuals, ironic or nostalgic edits.",
    "tags": [
      "style",
      "vaporwave",
      "aesthetic",
      "90s",
      "pastel",
      "retro-grid"
    ],
    "content": "{\n  \"id\": \"vaporwave\",\n  \"name\": \"Vaporwave\",\n  \"apply\": \"CV.style.apply('vaporwave')\",\n  \"palette\": [\n    \"#ff71ce\",\n    \"#01cdfe\",\n    \"#05ffa1\",\n    \"#b967ff\",\n    \"#fffb96\",\n    \"#2d1b4e\"\n  ],\n  \"background\": \"#2d1b4e\",\n  \"ink\": \"#fffbff\",\n  \"accent\": \"#ff71ce\",\n  \"type\": {\n    \"display\": \"'Audiowide', 'Arial Black', sans-serif\",\n    \"body\": \"'Space Mono', 'Courier New', Courier, monospace\",\n    \"googleFonts\": [\n      \"Audiowide\",\n      \"Space Mono:400,700\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutSine\",\n    \"feel\": \"slow\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"saturation\": 1.15,\n        \"lift\": 0.03,\n        \"shadows\": \"#5b2a86\",\n        \"highlights\": \"#ff9de2\",\n        \"toning\": 0.5\n      },\n      {\n        \"name\": \"bloom\",\n        \"strength\": 0.4,\n        \"threshold\": 0.7\n      },\n      {\n        \"name\": \"chromatic\",\n        \"amount\": 0.2\n      },\n      {\n        \"name\": \"scanlines\",\n        \"intensity\": 0.12\n      },\n      {\n        \"name\": \"grain\",\n        \"amount\": 0.035\n      }\n    ],\n    \"outline\": 0\n  },\n  \"music\": {\n    \"mood\": \"dreamy\",\n    \"genre\": \"synthwave\",\n    \"bpm\": 84\n  },\n  \"render3d\": {\n    \"toon\": false,\n    \"outline\": false,\n    \"flat\": true,\n    \"pixelate\": 0,\n    \"bloom\": 0.5,\n    \"materials\": \"neon\"\n  },\n  \"composition\": \"90s internet dream: pastel pink/cyan gradients, perspective neon grids to a striped sunset, marble statues, palms, Windows-95 style windows, full-width 'ＡＥＳＴＨＥＴＩＣ' text and katakana. Slow floating loops and drifts (inOutSine), nothing urgent; crossfades and VHS-ish glitches.\",\n  \"imagePrompt\": \"vaporwave aesthetic, pastel pink and teal gradient, retro perspective neon grid, marble statue, palm trees, striped sunset, 90s computer graphics\",\n  \"videoPrompt\": \"vaporwave loop, slow floating camera over a neon grid toward a striped sunset\",\n  \"do\": [\n    \"Perspective neon grid to a striped sunset\",\n    \"Slow floating loops (inOutSine)\",\n    \"Full-width text and Windows-95 style windows\"\n  ],\n  \"dont\": [\n    \"Urgent fast motion\",\n    \"Dark gritty palettes\",\n    \"Photographic realism\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleStorybook",
    "kind": "style",
    "title": "Storybook style — palette, type, motion and texture",
    "description": "The Storybook look as a complete art direction (applied with CV.style.apply('storybook')): a picture book come alive: warm parchment, soft gouache-like shapes with gentle brown ink lines (≈2 units), characters center stage with breathing room.",
    "whenToUse": "Bedtime stories, fairy tales, children's books, gentle narrated tales.",
    "tags": [
      "style",
      "storybook",
      "fairy-tale",
      "children",
      "illustration",
      "gouache"
    ],
    "content": "{\n  \"id\": \"storybook\",\n  \"name\": \"Storybook\",\n  \"apply\": \"CV.style.apply('storybook')\",\n  \"palette\": [\n    \"#f6e7c8\",\n    \"#d9822b\",\n    \"#4f772d\",\n    \"#355070\",\n    \"#b56576\",\n    \"#5b3a29\"\n  ],\n  \"background\": \"#f6ecd6\",\n  \"ink\": \"#4a3426\",\n  \"accent\": \"#d9822b\",\n  \"type\": {\n    \"display\": \"'IM Fell English', 'Cormorant Garamond', Georgia, 'Times New Roman', serif\",\n    \"body\": \"'Lora', Georgia, 'Times New Roman', serif\",\n    \"googleFonts\": [\n      \"IM Fell English:400,400i\",\n      \"Lora:400,600\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutSine\",\n    \"feel\": \"smooth\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"grade\",\n        \"temperature\": 0.12,\n        \"contrast\": 0.95,\n        \"saturation\": 0.95,\n        \"lift\": 0.03\n      },\n      {\n        \"name\": \"watercolor\",\n        \"bleed\": 0.25,\n        \"paper\": 0.45,\n        \"edges\": 0.3,\n        \"mix\": 0.65\n      },\n      {\n        \"name\": \"vignette\",\n        \"amount\": 0.32,\n        \"color\": \"#3b2412\"\n      }\n    ],\n    \"outline\": 2\n  },\n  \"music\": {\n    \"mood\": \"dreamy\",\n    \"genre\": \"orchestral\",\n    \"bpm\": 84\n  },\n  \"render3d\": {\n    \"toon\": true,\n    \"outline\": false,\n    \"flat\": false,\n    \"pixelate\": 0,\n    \"bloom\": 0.15,\n    \"materials\": \"clay\"\n  },\n  \"composition\": \"A picture book come alive: warm parchment, soft gouache-like shapes with gentle brown ink lines (≈2 units), characters center stage with breathing room. Pages turn with crossfades or wipes; the camera drifts slowly like a narrator's gaze. Old-style serif titles (italics for 'Once upon a time…'), warm brown ink instead of black.\",\n  \"imagePrompt\": \"children's storybook illustration, soft gouache texture, warm golden light, whimsical rounded shapes, cozy atmosphere, warm parchment tones\",\n  \"videoPrompt\": \"storybook illustration coming alive, gentle page-turn transitions, slow drifting camera\",\n  \"do\": [\n    \"Warm parchment backgrounds and brown ink lines (≈2 units)\",\n    \"Crossfade or wipe page turns\",\n    \"Old-style serif titles; italics for 'Once upon a time…'\"\n  ],\n  \"dont\": [\n    \"Pure black ink\",\n    \"Hard neon colors\",\n    \"Fast cuts\"\n  ]\n}"
  },
  {
    "seedVersion": 1,
    "name": "styleSketch",
    "kind": "style",
    "title": "Sketch style — palette, type, motion and texture",
    "description": "The Sketch look as a complete art direction (applied with CV.style.apply('sketch')): hand-drawn on paper: strokes rather than fills — animate shapes' trim 0→1 so lines get drawn on, light hatching for shade, mostly graphite with one colored-pencil accent.",
    "whenToUse": "Whiteboard explainers, notes and ideas, hand-drawn tutorials, storyboards.",
    "tags": [
      "style",
      "sketch",
      "hand-drawn",
      "whiteboard",
      "pencil",
      "doodle"
    ],
    "content": "{\n  \"id\": \"sketch\",\n  \"name\": \"Sketch\",\n  \"apply\": \"CV.style.apply('sketch')\",\n  \"palette\": [\n    \"#f7f5f0\",\n    \"#2b2b2b\",\n    \"#6b6b6b\",\n    \"#a8a8a8\",\n    \"#3a6ea5\",\n    \"#d1495b\"\n  ],\n  \"background\": \"#f7f5f0\",\n  \"ink\": \"#2b2b2b\",\n  \"accent\": \"#3a6ea5\",\n  \"type\": {\n    \"display\": \"'Permanent Marker', 'Marker Felt', cursive\",\n    \"body\": \"'Architects Daughter', 'Patrick Hand', 'Segoe Print', cursive\",\n    \"googleFonts\": [\n      \"Permanent Marker\",\n      \"Architects Daughter\"\n    ]\n  },\n  \"motion\": {\n    \"ease\": \"inOutQuad\",\n    \"feel\": \"jittery\"\n  },\n  \"texture\": {\n    \"fx\": [\n      {\n        \"name\": \"outline\",\n        \"thickness\": 1.2,\n        \"color\": \"#2b2b2b\",\n        \"threshold\": 0.18\n      },\n      {\n        \"name\": \"grade\",\n        \"saturation\": 0.3,\n        \"contrast\": 0.92,\n        \"lift\": 0.06\n      },\n      {\n        \"name\": \"watercolor\",\n        \"bleed\": 0.05,\n        \"paper\": 0.8,\n        \"edges\": 0.1,\n        \"mix\": 0.7\n      }\n    ],\n    \"outline\": 3\n  },\n  \"music\": {\n    \"mood\": \"calm\",\n    \"genre\": \"lofi\",\n    \"bpm\": 86\n  },\n  \"render3d\": {\n    \"toon\": true,\n    \"outline\": true,\n    \"flat\": true,\n    \"pixelate\": 0,\n    \"bloom\": 0,\n    \"materials\": \"matte\"\n  },\n  \"composition\": \"Hand-drawn on paper: strokes rather than fills — animate shapes' trim 0→1 so lines get drawn on, light hatching for shade, mostly graphite with one colored-pencil accent. Lines 'boil' (tiny jitter at 8–12 fps). Marker/handwritten type, whiteboard-explainer pacing with draw-on reveals and simple wipes.\",\n  \"imagePrompt\": \"pencil sketch on paper, hand-drawn lines, cross-hatching, visible paper texture, monochrome graphite with one colored-pencil accent\",\n  \"videoPrompt\": \"hand-drawn sketch animation, lines drawing on, slight line boil\",\n  \"do\": [\n    \"Draw lines on (trim 0→1) instead of fading fills\",\n    \"Light hatching for shade, one colored accent\",\n    \"Tiny line 'boil' at 8–12 fps\"\n  ],\n  \"dont\": [\n    \"Solid flat fills everywhere\",\n    \"Glossy materials or glows\",\n    \"Perfectly smooth vector motion\"\n  ]\n}"
  }
];
