# CodeVid Studio — Architecture

CodeVid Studio is a phone-first PWA ("Add to Home Screen") where Claude builds videos, motion
graphics, scenes, movies, games and 3D environments from a prompt. It has two halves:

1. **The app** (`src/`) — Preact + signals UI, the Claude connection, the multi-agent
   orchestrator, project storage, media providers (realistic images/video/voices/music), the
   self-improving shortcut library, preview hosting and export.
2. **The runtime "CV"** (`runtime/`) — the creative framework every generated project runs on,
   inside a sandboxed preview iframe. It gives the AI the "missing framework": stage & timing,
   kinetic typography, particles, FX & looks, procedural audio/music/voices, a game kit, a 3D
   kit, a declarative movie composer with characters, and frame-exact video export.

## Runtime (`runtime/`)

| Path | What | Built into |
|---|---|---|
| `runtime/src/api.ts` | **Public API contract** (`window.CV`). Source of truth for code, docs and AI prompts. | — |
| `runtime/src/kernel.ts` | **Internal contract** between runtime modules: `Kernel`, frame pipeline, draw `ORDER`, services, export bundle types. | — |
| `runtime/src/bridge-protocol.ts` | **Host ↔ frame messages** and boot options (shared with the app). | — |
| `runtime/src/index.ts` | Entry: `createKernel(boot)` → installers → `finalize()` | codevid.js |
| `runtime/src/core/` | Kernel implementation: time virtualization, clock, frame driver, stage, loop/phases, timers, timeline/tween/ease, math/rng/noise/color, assets/load, errors/console bridge, capture, headless runner, debug, `CV.lib` | codevid.js |
| `runtime/src/gfx/` | Immediate drawing (`CV.draw`), fonts, kinetic text, display list (layers, groups, shapes, sprites), particles, 2D camera, scenes, captions | codevid.js |
| `runtime/src/fx/` | WebGL post-processing chain, flashes/fades, 20 transitions, 18 visual styles (`CV.style`) | codevid.js |
| `runtime/src/audio/` | Web Audio engine, buses, procedural SFX/ambience/music, voice lines + lip-sync level, offline render for export | codevid.js |
| `runtime/src/game/` | Game kit: entities & physics, input + touch controls, controllers, tilemaps + generators, AI behaviours, HUD, procedural sprites, save | codevid.js |
| `runtime/src/movie/` | Declarative movie composer (`CV.movie`) and 2D characters (`CV.character`) | codevid.js |
| `runtime/src/recorder/` | `CV.recorder` + record-mode flow (real-time MediaRecorder, frame-stepped smooth export) | codevid.js |
| `runtime/src/three/` | 3D kit (`CV.three.world()`), bundles three.js, sets `window.THREE` | codevid-3d.js |
| `runtime/src/export/` | Mediabunny encoder (`window.__CV_EXPORT__`): MP4, WebM or MOV via WebCodecs (`probe.ts` picks what this browser can write), real-time recordings → MP4 | codevid-export.js |
| `runtime/docs/*.md` | Dense per-module references fed to the generating model | — |
| `runtime/examples/*.js` | Example projects (also used as tests) | — |
| `runtime/dev/harness.mjs` | Runs a project through the real preview path in headless Chromium | — |
| `public/preview.html` | The sandboxed frame's bootstrap page (own CSP, network-restricted) | static |

Build: `node runtime/build.mjs` (minified) / `--dev` (readable) / `--watch`, outputs to
`public/runtime/` (git-ignored; `npm run build` runs it first). Options `--outdir=` and
`--modules=` let one module be built in isolation (other installers stubbed).

Test a project: `node runtime/dev/harness.mjs runtime/examples/x.js --mode=headless` (captured
frames + JSON report), `--mode=interactive`, `--mode=record --method=smooth`.

### Runtime conventions
- **Design units**: every 2D API draws in a fixed logical canvas (1920×1080 for 16:9, etc.);
  scaling to screen/export size is the stage's job.
- **Time** comes from `CV.clock` (seconds). Never use `Date.now`/`performance.now`/`setTimeout`
  for animation logic inside the runtime — use clock time, `k.real.*` only for runtime plumbing.
  Projects get virtualized `requestAnimationFrame`/`performance.now`/`Date.now`, so even
  hand-written loops pause, fast-forward and export frame-exactly.
- **Determinism**: randomness comes from seeded RNGs (`CV.random`, `CV.rng(seed)`); the same
  seed and clock time give the same frame. Headless checks and smooth exports depend on this.
- **Robustness**: generated code is imperfect. Validate inputs, warn once (`k.log('warn', …)`),
  fall back to a sensible default; never throw from per-frame code.
- **Beautiful defaults**: every option has a default that looks professional.
- **Seeking**: forward = fast-forward in virtual time; backward/restart = the host reloads the
  frame with `boot.startAt` (fresh document, deterministic replay).
- **Exports**: anything drawn on the stage (2D + composited WebGL + captions + HUD) and anything
  played through `CV.audio` (including generated voice assets) is captured. Device speech
  synthesis and DOM overlays (touch controls) are preview-only.

### Frame pipeline
See the header of `runtime/src/kernel.ts` (update → clear/draw layers → user rAF callbacks →
post-processing → overlays → frame-end hooks) and `ORDER` for draw orders.

## App (`src/`)

### Contracts (read these first)
| File | What |
|---|---|
| `src/types.ts` | Domain types: settings, models, projects, files, assets, shortcuts, runs, media requests. |
| `src/services.ts` | Service interfaces between modules: `ClaudeConnection`, `PreviewService`, `ProviderService`, `ShortcutService`, `Storage`, `ProjectGateway`, `Orchestrator`, `AppServices`. |
| `src/app/state.ts` | Global Preact signals (route, settings, models, projects, runs, toasts, export jobs…). Only actions and the composition root write them. |
| `src/app/actions-types.ts` | `AppActions` — everything the UI can do. UI calls `actions.x()`, never services directly — two exceptions: the Studio preview player mounts through `getServices().preview`, and the Shortcuts library screen reads/edits through `getServices().shortcuts` (+ `subscribe`). |
| `src/app/defaults.ts` | Default settings + `mergeDeep`/`normalizeSettings`. |
| `runtime/src/bridge-protocol.ts` | Preview frame ↔ host messages, boot options, headless reports (shared with the runtime). |

### Modules
| Path | Exports (public surface = `index.ts`) |
|---|---|
| `src/claude/` | `createConnection(settings, env)`, `KNOWN_MODELS`, `pickModelForTier`, `latestModel`, `clampEffort`, `estimateCostUsd`, `detectClaudeApp`, `ClaudeError`, `isClaudeError`, `DEFAULT_MODEL_ID`. `ConnectionEnv.getModels?: () => readonly ModelInfo[]` (optional): the app passes its live model list, so the API connection uses live capabilities (effort levels, adaptive thinking, max output) for models newer than the built-in catalogue. Inside Claude, Auto asks for a model family instead of a version, so it always gets the newest. |
| `src/agents/` | `createOrchestrator(deps)` (+ router, prompts, tools, inline protocol, QA, librarian internals). `lint.ts` checks every script before it runs: syntax, names shared between files, and (`api-check.ts`) calls and options that `runtime/src/api.ts` doesn't declare, with the right name in the message. A test holds every example, guide snippet and built-in shortcut to that file, which keeps it truthful. |
| `src/preview/` | `createPreviewService(deps)`, `toPreviewProject`, `seedFromId`, `missingIndexRefs(files)` (local scripts/stylesheets index.html loads that don't exist yet: the studio waits for them mid-run) |
| `src/providers/` + `proxy/` | `createProviderService(getSettings)`, `PROVIDERS`; `proxy/worker.js` optional CORS relay |
| `src/shortcuts/` | `createShortcutService(deps)` (+ BM25 index, seeds, validation) |
| `src/storage/`, `src/app/actions.ts`, `src/app/container.ts`, `src/app/pwa.ts`, `scripts/`, `public/manifest.webmanifest`, `public/icons/` | `createStorage()`, `actions`, `createServices`/`getServices`, service worker plugin, icons |
| `src/app/account/` | Artifact build only: `openAccountStorage()` wraps `createStorage()` and keeps it in step with the user's Claude account ([below](#saving-to-the-claude-account-srcappaccount)). |
| `src/main.tsx`, `src/app.tsx`, `src/ui/shell/`, `src/ui/onboarding/`, `src/ui/projects/`, `src/ui/settings/` | `App`, screens |
| `src/ui/studio/`, `src/ui/shortcuts/` | `StudioScreen({projectId})`, `ShortcutsScreen()` |
| `src/ui/kit/` | Design-system components (below). Additive changes only. |

### Data flow
```
UI (signals) ──actions──▶ src/app/actions.ts ──▶ services (container.ts)
                                   │                 ├─ storage (IndexedDB)
                                   │                 ├─ connection (src/claude) ◀── settings.connection
                                   │                 ├─ orchestrator (src/agents) ──▶ ProjectGateway, preview, shortcuts, providers
                                   │                 ├─ preview (src/preview) ──▶ public/preview.html in a sandboxed iframe
                                   │                 ├─ providers (src/providers) ──▶ OpenAI / ElevenLabs / Gemini / fal
                                   │                 └─ shortcuts (src/shortcuts)
                                   └──▶ writes signals (state.ts); RunState snapshots stream into `runs`
```
A run: `actions.startRun` → `orchestrator.start(request, {onUpdate})` → router decides models/effort/agent count
(or uses the user's choices) → builder or director+workers+integrator write files through `ProjectGateway`
→ QA runs the project headlessly (`preview.runHeadless`), reviews screenshots, fixes → librarian saves shortcuts
→ snapshot + thumbnail. Every `RunState` change is pushed to `runs[runId]` for the activity feed.

### Routes
Hash routes: `#/projects`, `#/studio/<id>[/chat|code|assets|history]`, `#/shortcuts[/<id>]`, `#/onboarding`,
`#/settings[/<section>]` with sections `connection`, `models`, `providers`, `learning`, `quality`, `interface`,
`defaults`, `storage`, `about` (each scrolls to its group; the jump bar keeps the address in step).

### Two connection modes
Each place has one: inside Claude it is always the Claude account, everywhere else always an API key
(`withEnvironmentDefaults` in `src/app/actions-settings.ts`).
* **API key** (PWA): `@anthropic-ai/sdk` in the browser with the user's key (stored on device only), live
  Models API (new models appear automatically), adaptive thinking, effort, prompt caching, tools, refusal fallback.
* **Claude account** (artifact build, `npm run build:artifact`): the artifact runtime's `sample` capability — runs on the
  viewer's own Claude plan, no key. Text only, a handful of tool rounds, effort low/medium/high, so agents write files
  with the inline file protocol (`src/agents/inline-protocol.ts`). Saving files uses the `downloads` capability (no
  `.mov`), and the user's work is kept in their Claude account (next section).
  What the runtime allows: `docs/refs/claude-artifact-runtime.md`.

### Saving to the Claude account (`src/app/account/`)
Inside Claude, browser storage is a convenience that can disappear. So the app keeps working on local storage, and
`AccountSync` (`sync.ts`) keeps that in step with the user's private area of the artifact's database
(`data/users/<id>/codevid/…`), in the background and in both directions. `storage.ts` hooks it in, the installed app
doesn't contain it (`__ARTIFACT_BUILD__`), and API keys are never written (settings are saved by named fields).

* **Records** (`records.ts`): a project or an upload is a small *head* document plus its data in parts, because a
  document holds 256 KB. The database has no transactions and a write can land late or twice, so each window writes
  parts to two sets of its own in turn and then switches the head over. A reader always finds one whole copy.
* **Lineage** (`lineage.ts`): a head says how many saves of each device went into it. That, not a clock, tells whether
  a copy is newer, older (an old write that landed late: this device saves again), or made apart. Copies made apart
  are merged (`project-merge.ts`, `mergeCopies`): exactly while the app has the common copy in memory, otherwise by the
  time of each file, keeping whatever only one side has. A deletion counts unless the other side changed the project
  without having seen it.
* **Library**: settings and each shortcut are one document, and the newest wins. Built-in shortcuts are left out until
  they are used or edited, and travel with what the seeding needs to know of them.
* **Uploads**: up to 4 MB each and 45 MB in all, fetched when they are first needed. Larger ones stay on the device; the
  Assets tab says so on the others.
* **Outages**: a save that fails is tried again after 3 s, then after longer waits, up to a minute. While changes wait, a
  small read every few seconds (`look`) finds out when the account is back, and then everything goes out at once.
* **Reset app** starts a new *epoch* in the account. Every device that comes back with an older one clears itself.
* What a device has seen of the account is kept locally under `account:*`, so both sides can change while the app is
  closed or offline. A second person in the same browser gets a database of their own.

`accountStatus` (state.ts) drives what the user is told. The tests (`sync.test.ts`) run two or more devices against a
stand-in database (`fake-db.ts`) that delays and fails calls, loses answers and lets old writes land late.

### App conventions
* **Phone first**: 360–430 px wide is the main target; 44 px touch targets; safe-area insets; bottom tab bar;
  sheets instead of modals; no hover-only affordances; `font-size ≥ 16px` on inputs (iOS zoom).
* **No `innerHTML`** with model or user text anywhere in the app. Markdown goes through `ui/kit` `Markdown`.
* **Secrets**: API keys live in `settings` (IndexedDB) only; never logged, never put into preview documents,
  exports, project files, shortcut content or error reports; sent only to their own provider host (or the user's relay).
* **CSP**: the app page allows `script-src 'self'` only — no `eval`/`new Function` (syntax checks use `acorn`).
  Generated code only ever runs inside the sandboxed preview frame.
* **Errors**: actions toast human-readable messages (with the fix, e.g. "Add credits in the Claude Console");
  services return structured errors (`ClaudeError`, provider error codes).
* **Styling**: tokens in `src/styles/tokens.css`; components use kit classes (`k-…`) or module CSS files
  imported by the component (`ScreenName.css`), class prefix per module (`sh-` shell, `ob-` onboarding,
  `pj-` projects, `st-` settings, `sd-` studio, `sc-` shortcuts). No CSS-in-JS libraries.
* **Icons**: `lucide-preact` only.

### UI kit (`src/ui/kit`)
`Button` (variant primary/secondary/ghost/danger, size sm/md/lg, icon, iconEnd, loading, block), `IconButton`
(icon, label required), `Chip`/`ChipRow`, `Segmented`, `Toggle`, `Slider`, `Field`, `TextInput` (value/onValue),
`TextArea` (auto-grow), `Select`, `Badge` (tones), `Spinner`, `ProgressBar` (0–1 or indeterminate), `Skeleton`,
`Sheet` (bottom sheet / centered dialog on wide screens), `KitHost` + `openSheet`/`confirmDialog`/`promptDialog`/
`closeAllSheets` (both dialogs take `danger` for a destructive confirm button), `Card`, `Section`, `List`/`ListItem`,
`EmptyState`, `TopBar`, `Tabs`, `Markdown`, `CodeBlock`, formatters `formatBytes`/`formatDuration`/`formatRelative`/
`formatCost`/`formatTokens`/`pluralize`. `TextInput`/`TextArea` pass other attributes through to the element; Preact's
types spell some of them in lowercase (`enterkeyhint`, `inputmode`), so use those forms.

### Generated project format (agents ⇄ preview ⇄ shortcuts must agree)
A project is a flat-ish set of text files (`ProjectFile`, POSIX paths, no `..`, no leading `/`) plus binary
assets (`AssetMeta` + blobs in storage). The preview (`src/preview`) assembles one HTML document from them:

1. **Head**: viewport/base style → `<script>` runtime `codevid.js` → `codevid-3d.js` when any project file
   mentions `CV.three` or `THREE` (or the project kind is `environment`) → `codevid-export.js` in record mode →
   CV.lib code shortcuts referenced by the project (`CV.lib.name` / `CV.lib['name']`), each as
   `<script>try{CV.lib.define("name",(CODE))}catch(e){console.error("[CV.lib name]",e)}</script>` →
   project CSS.
2. **`index.html`** (optional, recommended): if it has a `<body>`, its inner HTML is used (and `<style>` /
   `<link>` / CDN `<script>` elements in its `<head>` are kept); otherwise the whole file is treated as body
   markup. `<script src="x.js">` / `<link rel="stylesheet" href="x.css">` that reference project files are
   replaced **in place** by the inlined file. External scripts work only from cdn.jsdelivr.net,
   cdnjs.cloudflare.com and unpkg.com (the preview CSP blocks everything else; there is no other network).
   Classic `<script defer>` tags (and `async` project files) move to the end of `<body>`, in document order;
   CDN ones lose `defer` there and load in order with them.
3. **Unreferenced files**: `.css` files are inlined in the head (alphabetical); `.js` files are appended at the
   end of the body in alphabetical order with `main.js` last — or, when index.html has an in-place
   `<script src="main.js">`, just before it, so `main.js` still runs last. Each inlined script ends with
   `//# sourceURL=<path>` so errors point at the right file and line.
4. JS files are **classic scripts sharing one global scope** (no `import`/`export`; top-level `const`/`let`
   names must be unique across files — wrap modules in an IIFE or attach to a namespace object). `window.CV`
   exists before any project script runs. `.json`, `.txt`, `.glsl` and `.svg` files are handed to the piece like
   assets (`CV.load.json('levels.json')`, `CV.draw.image('logo.svg')`); `.md` files are notes and stay in the app.
5. **Assets** are delivered to the frame in `boot.assets` and accessed by name: `CV.asset('hero.png')` (blob URL),
   `CV.load.*`, `CV.audio.play('music.mp3')`, `CV.draw.image('hero.png', …)`, `{type:'image', asset:'hero.png'}` in
   movie specs, `CV.voice.say(text, {asset:'line-1.mp3'})`.
6. All animation must use CV time (handlers' `t`/`dt`, `CV.clock`); randomness from `CV.random`/`CV.rng`.
   `setTimeout` ignores pause and loops in the live preview — use `CV.after`/`CV.every`. Then pausing, seeking,
   headless QA and frame-exact video export all work.
7. **Standalone export** (`exportHtml`): one self-contained HTML file (runtime, CV.lib code, project files and
   every ready asset as base64). With no parent window the runtime posts no bridge messages and shows its own
   "Tap for sound" pill when audio is locked.

### Testing
`npm run typecheck`, `npm test` (vitest + happy-dom), `npm run build`. Browser suites use Playwright's
Chromium from `/opt/node-tools/node_modules` (or `PLAYWRIGHT_MODULE_DIR`): `npm run test:e2e` drives the
whole production build at 390×844 with api.anthropic.com mocked by real SSE streams (`tests/e2e/lib/`):
onboarding → create → run (router, builder tool loop, headless QA, vision review, librarian) → code, preview,
history, export, shortcuts → a follow-up change (edit_file, second version, live preview reload) → settings
persistence, offline reload (the player explains it needs a connection, then recovers by itself); it fails on
console errors or on the API key reaching any other host. Screenshots land in `--shots` (390×844 @2x).
`npm run test:e2e:app` (storage + PWA) and `npm run test:e2e:preview` (preview host + real runtime) are the module
suites; `node tests/shortcuts/validate-seeds.mjs` runs every built-in code shortcut and template.
