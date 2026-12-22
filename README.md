# CodeVid Studio

**Make videos, motion graphics, scenes, short movies, games and 3D worlds by describing them, on your phone.**

CodeVid Studio is a web app you install on your phone's Home Screen. You describe what you want; Claude agents build
it on top of **CV**, a creative framework made for AI authors: timelines, animated type, particles, cinematic looks,
procedural music and sound, voices, characters, a game kit, a 3D kit and frame-exact video export. You watch it being
built, play it, ask for changes, and export a video or a file that plays anywhere. What works well is saved as a
**shortcut**, so the next similar request starts further ahead.

> **Status:** version 1.0. It is tested in desktop Chromium with simulated Claude and media services. It has not been
> tried on a real phone, in Safari, or against the live services yet, so expect a few surprises there.

## What it does

| You want to | How CodeVid does it |
|---|---|
| Use your Claude account and any model you have access to | With an API key, every model your account can use is listed live. Or open the version that runs inside Claude on your own plan, without a key. |
| Choose the model, effort and number of agents, or let the AI decide | In Settings → Models, or per request from the composer. **Auto** looks at each request, picks all three and says why. |
| Get new models when they come out | The list is loaded from Claude, and Auto uses the newest model of each family, so a new release needs no app update. |
| Make clips, graphics, scenes, movies, game mechanics and environments | Each project runs on the CV framework in a sandboxed player: 2D and 3D, touch controls, characters with dialogue, captions, transitions and effects. |
| Realistic or cartoon, any style, the best voices and sounds | 17 built-in looks, plus music and sound effects made in the app. For photoreal images, video clips, natural voices and studio music, add a [media key](#media-keys-optional) and the agents use those services too. |
| Have it learn as it goes | After a build, useful code, templates, recipes and your preferences are saved to **Shortcuts** (with your approval first, if you prefer). Agents search them before they build. It starts with 67. |

## Install it on your phone

1. Open the app's address in your phone's browser ([Deploy](#deploy) shows how to get one).
2. **iPhone or iPad (Safari):** tap **Share**, then **Add to Home Screen**.
   **Android (Chrome):** tap **Install app**, or **⋮ → Add to Home screen**.
3. Open CodeVid from your Home Screen. It fills the screen like any other app.

**Updates:** when a new version is deployed, the app shows **New version ready**. Tap **Reload**; your work is kept.

**Without a connection** the app still opens with your projects, code, shortcuts and settings. Building needs a
connection, and so does opening the player: Chrome doesn't let its sandbox load from the app's offline copy.

## Connect Claude

A web app can't sign in with a claude.ai account directly, so there are two ways in.

**An API key (for the installed app).** Create one at <https://platform.claude.com/keys/api-keys> and paste it during
setup or in Settings → Connection. Usage is billed per token to your Claude Console organization, separately from a
claude.ai plan. Max, Ultra and Team plans include monthly API credits you can claim
([how](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)).

If a model declines a request for safety reasons, the API may retry it on another Claude model. This is on by default
(Settings → Models → **Refusal fallback**).

**Your Claude plan, no key (inside Claude).** Build the artifact version with `npm run build:artifact`, then ask Claude
to publish the `dist-artifact/` folder as an artifact that may ask Claude (with images), offer downloads, and keep data
for each person who uses it (the capabilities `sample`, `downloads`, `db` and `user`). Opened in Claude, it runs on the
plan of whoever opens it, and saves their projects, shortcuts and settings to their Claude account, so the same work is
there on every device. For an icon on your Home Screen, open the artifact's link in your phone's browser and add it from
the browser's menu. To update it, publish the new build to the same artifact: your saved work stays with it.

Compared with the installed app, it has:

- uploads of up to 4 MB each (45 MB in all) saved along with the projects, while larger ones stay on the device;
- effort low, medium or high only, shorter tool loops and no cost estimate;
- no media keys, because artifacts can't reach other services;
- Auto, which always gets Claude's newest models, while the list to pick from by hand is built in.

## Media keys (optional)

CodeVid works without these. Add keys in Settings → Media for photoreal pictures, video clips and real voices.

| Service | Adds | Key |
|---|---|---|
| ElevenLabs | the most natural voices, sound effects, music | <https://elevenlabs.io/app/settings/api-keys> |
| Google Gemini API | images, video, voices, music | <https://aistudio.google.com/apikey> |
| fal.ai | the widest choice of image, video, voice, sound and music models | <https://fal.ai/dashboard/keys> |
| OpenAI | images, and voices until 6 January 2027 | <https://platform.openai.com/api-keys> |

- Each service bills you directly.
- **Spoken lines in exported videos need a voice key** (or a recording you upload). Without one, the phone's own voice
  reads them in the preview, and browsers don't allow recording that voice.
- ElevenLabs retires its default voices on 31 December 2026. After that, choose one from your ElevenLabs account.
- If a service refuses calls from a browser, deploy the small relay in [`proxy/`](proxy/README.md) and enter its address
  in Settings → Media.

## Exporting

- **Video.** *Smooth* renders frame by frame, so it is exact on any device; *Real-time* records playback. You get an MP4
  wherever the browser can write one. With sound, some browsers can't: on iPhones before iOS 26, Smooth gives a `.mov`
  (about 11 MB of sound per minute), and a few desktop browsers give WebM. Inside Claude, use Real-time on those iPhones,
  because Claude doesn't allow `.mov` downloads.
- **Standalone HTML.** One file that plays in any browser, with everything in it.
- **Project file.** A `.codevid.json` with the files, media and chat, to back up or move a project.

## Deploy

The repository includes a workflow that tests and builds the app, then publishes it to GitHub Pages:

1. Open **Settings → Pages** in the repository and set **Source** to **GitHub Actions**.
2. Run the **Deploy to GitHub Pages** workflow from the Actions tab. From then on it runs whenever the default branch
   changes. (While Pages is off, it only tests and builds.)
3. Open `https://<you>.github.io/<repository>/` on your phone and install it.

> **If you publish other sites from the same GitHub account,** they share the address `<you>.github.io`, and browsers let
> sites at one address read each other's storage, saved keys included. Give CodeVid its own domain (Settings → Pages →
> Custom domain) or its own account. The app warns you where keys are entered.

Any static host works too: run `npm run build` and upload `dist/`.

## Privacy and security

- Projects, media, settings, keys and shortcuts are stored in the browser on your device. There is no CodeVid server.
- Inside Claude, your work is also kept in your private area of the artifact's storage, which nobody else can read, the
  artifact's owner included. It belongs to that artifact: deleting the artifact deletes it, and another copy of the app
  starts empty.
- A key is sent only to its own service (or to the relay or base address you set). Keys never go into projects,
  previews, exports or logs.
- Generated code runs in a sandboxed frame that can't reach the app, your keys, your other projects or Claude. It can
  load fonts from Google Fonts and scripts from three public hosts (jsDelivr, cdnjs, unpkg), and nothing else. Still,
  open project files only from people you trust: a browser can't block every trace, such as a lookup of a site's name.

## Good to know

- Keep CodeVid open while it builds or exports: phones pause apps in the background. It keeps the screen on when it can.
- Long 1080p exports take a while on older phones; a laptop is faster.
- Browsers can clear a site's data when a device runs out of space. Save a project file of work you care about, unless
  it is saved to your Claude account.

## Development

```bash
npm install
npm run dev              # framework + app with hot reload
npm run build            # production build in dist/
npm run build:artifact   # the version for inside Claude, in dist-artifact/
npm run typecheck
npm test                 # unit tests
npm run test:e2e         # the whole app in headless Chromium, with a simulated Claude
npm run test:e2e:preview # the player, its sandbox and the exports
```

The browser tests use Playwright: set `PLAYWRIGHT_MODULE_DIR` to a `node_modules` folder that has it.

Try a piece on the framework alone:

```bash
node runtime/build.mjs --dev
node runtime/dev/harness.mjs runtime/examples/movie-story.js --out=/tmp/out
```

How it is put together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). What the agents read about the framework:
[`runtime/docs/`](runtime/docs/README.md).
