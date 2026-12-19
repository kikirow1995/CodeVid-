# CodeVid Studio

**Make videos, motion graphics, scenes, short movies, games and 3D worlds by describing them — on your phone.**

CodeVid Studio is an installable web app (PWA) that lives on your phone's Home Screen. You describe what you
want; a team of Claude agents writes it on top of **CV**, a creative runtime built for AI authors (timelines,
kinetic type, particles, cinematic looks, procedural music and sound, voices, characters, a game kit, a 3D kit,
frame-perfect video export). You watch it being built live, play it, ask for changes, and export an MP4 or a
standalone HTML file. Every run teaches the app new **shortcuts**, so similar requests get faster and better.

> Status: early. See [Limitations](#limitations) before relying on it.

## What it does

| You asked for | How CodeVid does it |
|---|---|
| Connect to your Claude account and use any model you have access to | Use an Anthropic API key (any model your Console organization can use, listed live from the Models API), or open CodeVid inside Claude as an artifact to run on your own Claude plan with no key. |
| Choose model, effort and number of agents — or let the AI decide | Settings → Models & agents, or per run from the composer. "Auto" routes each run: a quick planner picks the kind of project, complexity, models, effort and how many agents to use, and shows why. |
| Pick up new models automatically | The model list comes from the live Models API, and "Auto" always resolves to the newest model of each family. App updates install themselves (service worker; tap **Reload** when offered). |
| Create clips, graphics, scenes, movies, game mechanics and environments | Generated projects run on the CV runtime inside a sandboxed player — 2D/3D, games with touch controls, movies with characters and dialogue, captions, transitions and FX. |
| Super-realistic or cartoon, any style, the best voices and sounds | 18 built-in visual styles plus procedural audio. Add your own keys for OpenAI, ElevenLabs, Google Gemini or fal.ai and agents will also generate photoreal images, video clips, natural voices, sound effects and music, then composite them. |
| Learn shortcuts that make future results better | After each run a librarian agent saves reusable code, templates, recipes, prompt patterns and your preferences to the Shortcuts library (optionally waiting for your approval). Agents search it before they build. |

## Install it on your phone

1. Open the app's address in your browser (see [Deploy](#deploy) to host your own copy).
2. **iPhone / iPad (Safari):** tap **Share** → **Add to Home Screen**.
   **Android (Chrome):** tap **Install app** (or ⋮ → **Add to Home screen**).
3. Open CodeVid from your Home Screen. It runs full-screen and works offline for everything except talking to Claude
   and media providers.

## Connect Claude

**API key (recommended for the installed app).**
Create a key at <https://platform.claude.com/keys/api-keys> and paste it during onboarding (or in Settings →
Connection). The key is stored only on your device and is sent only to `api.anthropic.com` (or a base URL you set).
API usage is billed per token to your Claude Console organization — it is separate from claude.ai subscriptions,
but Max, Ultra and Team plans include monthly API credits you can claim
([details](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)).

**Your Claude plan, no key.** Publish the artifact build (`npm run build:artifact`) as a Claude artifact and open it
inside Claude. CodeVid then asks Claude through the artifact runtime on the viewer's own plan. In this mode media
providers are unavailable (the artifact sandbox blocks other hosts), the tool loop is shorter, and there is no cost
estimate.

## Media providers (optional)

| Provider | Adds | Key |
|---|---|---|
| OpenAI | images, video (Sora), expressive speech | <https://platform.openai.com/api-keys> |
| ElevenLabs | voices, sound effects, music | <https://elevenlabs.io/app/settings/api-keys> |
| Google Gemini API | images, video (Veo), speech | <https://aistudio.google.com/apikey> |
| fal.ai | many image, video, audio and music models | <https://fal.ai/dashboard/keys> |

Keys stay on the device. Generation is billed by each provider. If a provider blocks direct browser requests, deploy the
small relay in [`proxy/`](proxy/README.md) and set its URL in Settings → Media providers.

## Exporting

- **Video:** MP4 (or WebM where MP4 encoding isn't available). *Smooth* renders frame by frame (perfect timing, any
  device speed); *Real-time* records playback.
- **Standalone HTML:** one file that plays anywhere, with assets embedded.
- **Project file:** `.codevid.json` with files, assets and chat, to move projects between devices.

## Deploy

The repository includes a GitHub Actions workflow that builds the app and publishes it to GitHub Pages whenever the
default branch changes:

1. Repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push to the default branch (or run the *Deploy to GitHub Pages* workflow manually).
3. Open `https://<user>.github.io/<repo>/` on your phone and install it.

Any static host works: `npm run build` and upload `dist/`.

## Development

```bash
npm install
npm run dev            # runtime + app with hot reload
npm run build          # production build in dist/
npm run build:artifact # unminified build for publishing as a Claude artifact (dist-artifact/)
npm run typecheck
npm test               # unit tests (vitest)
npm run test:e2e       # end-to-end tests in headless Chromium with a mocked Claude API
```

The creative runtime can be exercised on its own:

```bash
node runtime/build.mjs --dev
node runtime/dev/harness.mjs runtime/examples/<example>.js --mode=headless --out=/tmp/out
```

Architecture, module contracts and conventions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The runtime reference
that agents read is in `runtime/docs/`.

## Privacy and security

- Everything (projects, assets, settings, keys, shortcuts) is stored in your browser's storage on this device.
- API keys are sent only to their own provider (or your relay). They never enter generated projects, previews,
  exports or logs.
- Generated code runs in a sandboxed iframe with no network access and no access to the app.

## Limitations

- A PWA cannot sign in with a claude.ai consumer account; use an API key, or the artifact build inside Claude.
- Phones throttle background tabs: keep CodeVid open while a run is in progress (it keeps the screen awake when allowed).
- Video export speed depends on the device; long 1080p exports are best done on a laptop or a recent phone.
- Media provider APIs change often; model lists are editable in Settings.
