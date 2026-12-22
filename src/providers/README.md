# Providers — images, video, voices, sound effects and music

Generates media for projects with the user's own provider keys, called **directly from the phone**
(keys stay in on-device settings and travel only in request headers). Everything goes through
`ProviderService` (`src/services.ts`); `PROVIDERS` carries the metadata the Settings screen shows.

```ts
import { createProviderService, PROVIDERS, isProviderError } from '../providers';

const media = createProviderService(() => settings.value);
const out = await media.generateImage({ name: 'hero.png', prompt: 'A lighthouse at dusk', aspect: '9:16', style: 'cinematic' }, {
  signal,
  onProgress: (fraction, message) => …,
  getAsset: (name) => project.assets.get(name),
});
// out.blob / out.mime / out.width / out.height / out.duration / out.meta.fileName ("hero.webp" if WebP came back)
```

`createProviderService(getSettings, options?)` — the optional second argument (`fetch`, `artifactBuild`,
`timing`, `timeouts`) exists for tests; the app passes only `getSettings`, which is read on every call.

## What each provider does

| Capability | OpenAI | ElevenLabs | Google Gemini | fal.ai |
| --- | --- | --- | --- | --- |
| image | `gpt-image-2.6-sunburst` | — | `gemini-nano-banana-3` | `google/nano-banana-2.1` (+ FLUX.2 max/pro, Seedream 5 Lite, Ideogram 3 Transparent) |
| video | — (Sora API shut down 24 Sep 2026) | — | `gemini-omni-1.2-flash` | `kling/v4/text-to-video` (+ Seedance 2.5, Gemini Omni 1.1, Hailuo H3 Max, Wan 3.0, LTX 2.5 Fast) |
| speech | `gpt-4o-mini-tts` (until 6 Jan 2027, when OpenAI shuts its Speech API models down) | `eleven_v4` | `gemini-3.8-flash-tts` | `elevenlabs/tts/eleven-v4` (+ Gemini 3.8 TTS, Kokoro) |
| sound | — | `eleven_text_to_sound_v3` | — | `elevenlabs/sound-effects/v3` (+ Mirelo SFX 2.0, MMAudio v2) |
| music | — | `music_v2_5` | `lyria-4` | `elevenlabs/music/v2.5` (+ Lyria 3.5, ACE-Step) |

Settings may override any model with `providers.models["<provider>:<capability>"]` (e.g. `"fal:video":
"bytedance/seedance-2.5/us/text-to-video"`). Curated fal models use their exact input schemas; any other fal
endpoint id gets a best-guess input with the common field names.

### Choosing a provider — `pick(cap, preferred?)`

1. `preferred` argument (a request's `provider`), then `settings.providers.preferred[cap]` (unless `'auto'`),
2. then the automatic order (`AUTO_ORDER` in `catalog.ts`): image Gemini → OpenAI → fal · video Gemini → fal ·
   speech ElevenLabs → Gemini → fal → OpenAI · sound ElevenLabs → fal · music ElevenLabs → Gemini → fal,

skipping providers without a key or without the capability (`supports()`: OpenAI speech ends on 6 Jan 2027 UTC,
after which `pick`/`isAvailable` never choose it). The model is `models["provider:cap"]` or the
provider default. A request's `model` routes to the provider that lists it (or to the request's `provider`
for custom ids); a model that belongs to another provider, or to one without a key, is ignored.

`isAvailable(cap)` is `false` in the Claude artifact build (`__ARTIFACT_BUILD__`: its CSP only reaches
Claude) and when no configured provider supports the capability.

## Request semantics

- **Aspect → size**: OpenAI custom sizes (multiples of 16, ~2.4 MP: 16:9 → 2048×1152, 9:16 → 1152×2048,
  1:1 → 1536×1536, 4:5 → 1280×1600, 21:9 → 2240×960); Gemini `aspect_ratio` + `image_size: "2K"`; fal per model
  (nearest supported ratio or exact pixel sizes). Gemini/fal video snap to the nearest supported ratio and say so
  in `meta.warnings`.
- **Style**: `ImageRequest.style` appends a style description (`STYLE_PROMPTS`) to the prompt.
- **References** (`ImageRequest.references`): loaded with `ctx.getAsset`, re-encoded to ~2K when huge (browser
  only), sent as multipart `image[]` (OpenAI edits, up to 16), inline base64 parts (Gemini, up to 14) or data
  URIs (fal `/edit` endpoints, up to 10). Missing or non-image assets are skipped with a warning. OpenAI edits
  take PNG, WebP or JPEG only, so GIF references are re-encoded to PNG (browser) or skipped with a warning.
- **Image-to-video** (`VideoRequest.image`): the start frame is required to exist (a missing one is an
  `invalid` error naming the asset). Gemini: image part + `video_config.task = "image_to_video"`; fal: the
  model's image-to-video endpoint with a data URI.
- **Transparent**: OpenAI `background: "transparent"` + PNG; Nano Banana 3 `background: "transparent"`; fal
  switches to Ideogram 3 Transparent (with a warning). Other models warn instead of failing.
- **Speech**: `SpeechRequest.prompt` is the delivery direction ("warm, excited"). It becomes OpenAI
  `instructions`, Eleven v3/v4 audio tags (`[warm] [excited] …`), a Gemini `speech_metadata` annotation (3.8
  TTS; older Gemini TTS gets a spoken prefix) or fal `style_instructions`. `speed` is clamped per provider (and
  folded into the direction where there is no speed parameter). `voice` may be an id, a name, or a description
  ("deep male narrator", "warm British woman") matched against the provider's voices (`voices.ts`); ElevenLabs
  matches against the account's own list (`GET /v2/voices`, cached 10 min) and passes raw 20-character voice ids
  through (they need no list). ElevenLabs' built-in Default voices stand in only while the list can't be read
  (no "Voices: Read", a failed request) and only until 31 Dec 2026; from then on such a line fails with the fix
  ("enable Voices: Read"). An empty account list is the real list (accounts made since March 2026 have no
  Default voices): the line fails with "add a voice to My Voices".
- **Outputs**: `MediaOutput.blob` with the sniffed MIME type; width/height/duration probed from the bytes (PNG,
  JPEG, WebP, GIF, MP4/MOV, MP3, WAV) or taken from the provider's metadata. `meta.fileName` is the request's
  name with the right extension (`.png .jpg .webp .mp4 .mp3 .wav …`); `meta.warnings` lists non-fatal notes.
  Gemini TTS raw PCM (`audio/L16;rate=24000`) is wrapped in a WAV header.

## Long jobs, progress, cancellation, timeouts

Gemini video (background interaction) and every fal job (queue API) are polled with exponential backoff
(2 s → 10 s), reporting `ctx.onProgress(fraction | undefined, message)` — queue position, percentages parsed
from fal logs, elapsed time, download progress. `ctx.signal` aborts every request and poll; the overall
deadlines are image 5 min, video 15 min, speech/sound 3 min, music 10 min. One failed status check (a blip, a
5xx/504, a 429, or a check running past its own 30 s/60 s limit) is retried, up to 5 in a row; only the job
signal (cancel, overall deadline) ends the loop at once. When the app stops following a job before it finishes,
the remote job is cancelled too (Gemini `POST /interactions/{id}/cancel`, fal `PUT …/requests/{id}/cancel`).
A finished fal job's result is fetched with up to 3 retries (transport failures, slow answers, 429/502/503/504),
as in `@fal-ai/client`. A request the provider rejected without doing work (429/503, not quota) is retried once
after `Retry-After`.

## Errors

Every failure is a `ProviderError` (`code`, `provider`, `status`, `retryAfterMs`) whose message is safe to
show and says how to fix it:

| code | when | message (example) |
| --- | --- | --- |
| `auth` | 401/403, invalid key codes | "OpenAI rejected the API key. Check your OpenAI key in Settings." |
| `quota` | 402, insufficient_quota, quota_exceeded, billing, a zero limit (`limit: 0`, Gemini free tier) | "… out of credits or over its quota. Add credits … (Settings → Billing)." |
| `rate_limited` | 429 / RESOURCE_EXHAUSTED per-minute limits | "… rate-limiting requests right now. Wait about 7 s and try again." |
| `policy` | moderation/safety codes or text, text-only refusals | "… blocked this request with its safety filters: <provider's reason>. Rephrase …" |
| `invalid` | other 4xx, bad settings (relay URL, model id), missing start image | "… couldn't process the request: <reason>" |
| `cors` | fetch failed but the host answers a no-cors probe | "Your browser blocked the direct call to … (CORS). Deploy the CORS relay …" |
| `network` | offline / host unreachable | "Couldn't reach … Check your internet connection and try again." |
| `timeout` | overall deadline, a request past its own limit, or 408/504 (retried while polling) | "… took too long (over 15 min). Try again, or choose a faster model …" |
| `cancelled` | `ctx.signal` aborted | "Cancelled." |
| `no_provider` | nothing configured / artifact build | "No provider for video is set up. Add a Google Gemini or fal.ai key in Settings → Providers." |
| `unknown` | 5xx, empty or unreadable results | "… had a problem (HTTP 500): … Try again in a moment." |

Provider text is cleaned before it reaches a message: the key itself and anything key-shaped (`sk-…`, `AIza…`,
fal `id:secret`, bearer tokens, long tokens) is replaced. Nothing in this module logs.

`testKey(provider, key)` never throws. It makes the cheapest authenticated call — OpenAI `GET /v1/models` (a
restricted key without "Models: Read" still passes, with a note), ElevenLabs `GET /v2/voices?page_size=1` (a
restricted key without "Voices: Read" still passes, with a note that voice-overs need it),
Gemini `GET /v1beta/models?pageSize=1`, fal `POST rest.fal.ai/tokens/` (a 2-minute token) — and returns
`{ ok, message }` (an out-of-credit key is `ok: true` with the billing message).

## CORS and the relay

Calls go **direct by default** (`needsProxy: false` for all four providers). With
`settings.providers.corsProxyUrl` set, every request — including fal CDN downloads — is sent to
`<relay>/<host>/<path>?<query>`, headers unchanged (see `proxy/README.md` for the Cloudflare Worker). Relay URLs
must be `https://` (or `http://localhost`) without query, fragment or credentials.

What is known about direct browser access:

- OpenAI, Google (generativelanguage) and fal publish browser SDKs that call these hosts directly, so their
  APIs answer CORS preflights. The `@google/genai` web build notes that the Gemini API's preflight rejects its
  `api-revision` header; this client only sends `x-goog-api-key`, `content-type` and `accept`. fal's CDN files are
  public and downloaded without credentials.
- ElevenLabs does not document CORS for its REST API; it is marked `needsProxy: false` with a note, and a CORS
  failure produces the "deploy the relay" message.

## Verified against (no SDK is a dependency — these were read, not installed)

| SDK | Files read | Used for |
| --- | --- | --- |
| `openai@7.79.0` | `src/resources/images.ts`, `src/resources/audio/speech.ts`, `src/resources/videos.ts`, `src/internal/uploads.ts` | Images generate/edit params (`gpt-image-2.6/2.5-sunburst/flare`, custom `WxH` sizes: multiples of 16, ≤ 3840, 1:3–3:1, 655,360–8,294,400 px; `quality`, `output_format`, `background`; `input_fidelity` omitted for GPT Image 2+), multipart arrays sent as `image[]`, speech models/voices/`instructions`/`speed` and their 6 Jan 2027 shutdown, Sora shutdown on 24 Sep 2026 |
| `@google/genai@3.12.0` | `dist/genai.d.ts`, `dist/web/index.mjs` | Interactions API (`POST /v1beta/interactions`, `GET /interactions/{id}`, `POST /interactions/{id}/cancel`), `x-goog-api-key` header, `input` content blocks, `response_format` (image `aspect_ratio`/`image_size`/`background`/`mime_type`; video `aspect_ratio`/`duration`/`resolution`; audio), `generation_config.speech_config` voices, `video_config.task`, `SpeechAnnotation`, statuses, steps/outputs normalisation; `generateVideos` (Veo `predictLongRunning`) is Vertex-only in this SDK, so Gemini API video uses Omni through Interactions |
| `@elevenlabs/elevenlabs-js@2.85.0` | `api/resources/{textToSpeech,textToSoundEffects,music,voices}/client/Client.d.ts` and request types | `POST /v1/text-to-speech/{voice_id}?output_format=`, `voice_settings.speed`, `POST /v1/sound-generation` (`duration_seconds` 0.5–30, `loop`, `prompt_influence`), `POST /v1/music` (`music_length_ms` 3,000–600,000, `force_instrumental`, `music_v2_5`), `GET /v2/voices` paging, error body `{detail:{status,message}}` |
| `@fal-ai/client@1.11.0` | `src/queue.js`, `src/utils.js`, `src/request.js`, `src/auth.js`, `src/response.js`, `src/types/endpoints.d.ts` | Queue URLs (submit to the full endpoint, status/result/cancel on `owner/alias`), `Authorization: Key …`, `?logs=1`, `PUT …/cancel`, token endpoint, and the input/output schemas of every curated model |

From web search only (not in the SDKs, so treat as best effort):

- Gemini Omni 1.2 Flash renders up to 15 s (1.1: up to 10 s); the `duration` is sent as `"8s"`-style strings.
- Gemini 3.8 TTS reads input verbatim and takes style through `speech_metadata` annotations.
- ElevenLabs' help center: Default (premade) voices expire on 31 Dec 2026 and are only available to accounts
  created before March 2026; "Infinity" voices in the Voice Library replace them. The live voice list is always
  preferred; the curated fallback IDs (Rachel, George, Alice from the SDK, the rest long-standing premade IDs)
  are date-gated (`elevenLabsFallbackVoices`).
- Prices in `PROVIDERS[].notes` are rough guides; each provider's pricing page is authoritative.

## Files

| File | Purpose |
| --- | --- |
| `index.ts` | Public surface |
| `service.ts` | `createProviderService`: pick/resolve, jobs, progress, error normalisation, voices cache, `testKey` |
| `catalog.ts` | `PROVIDERS` metadata, `AUTO_ORDER`, `TIMEOUTS` |
| `clients/{openai,elevenlabs,gemini,fal}.ts` | Thin fetch clients per provider; `clients/fal-models.ts` curated fal endpoints |
| `http.ts` | fetch wrapper: relay routing, abort/timeout scopes, error mapping, CORS vs network detection, retries |
| `poll.ts` | Backoff polling with progress, transient-error tolerance, abort and timeout |
| `errors.ts` | `ProviderError`, HTTP error classification, friendly messages, redaction |
| `bytes.ts`, `wav.ts`, `probe.ts`, `output.ts` | base64/data URLs, MIME sniffing and extensions, PCM → WAV, size/duration probing, `MediaOutput` |
| `assets.ts`, `sizes.ts`, `style.ts`, `voices.ts` | Reference images, aspect → size, style prompts and audio tags, curated voices and descriptive matching |
| `testing/mock-fetch.ts` | Test-only fetch recorder and media fixtures |

Tests (`npx vitest run src/providers`) mock `fetch` throughout — no real API is ever called — and cover request
construction per provider and capability, polling with progress/abort/timeout, decoding (base64, data URIs,
PCM → WAV headers, MP4/MP3/PNG probing), error mapping, `pick()` preferences, relay URL rewriting, and the relay
worker's fetch handler (`proxy-worker.test.ts`, node environment).
