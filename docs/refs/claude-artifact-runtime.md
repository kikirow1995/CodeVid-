# Claude artifact runtime — what CodeVid's "Claude account" mode can use (runtime contract 0.2.111)

The same app build can be published as a Claude artifact (`npm run build:artifact`). Inside a Claude
viewer, `window.claude` exists before page scripts run and carries ONLY `use(name)`.
`await claude.use(name)` resolves the capability namespace or `null` (not served/granted/failed —
indistinguishable; can take 60+ s when no viewer answers; never resolves within the script's first
run). Outside a Claude viewer `window.claude` is undefined. Namespaces are frozen: never assign to them.

The page must DECLARE capabilities (done at publish time): `{ sample: { images: true }, downloads: true, db: {}, user: {} }`.

## sample — ask Claude on the viewer's own Claude account
```ts
const sample = await claude.use("sample");          // null → hide Claude features (show "open in Claude")
const { text, truncated, modelTierApplied, modelApplied } = await sample(input, options?);
const value = await sample.json(input, options?);   // tolerant JSON parse of the reply
const limits = await sample.limits();               // { maxPromptBytes: 262144, images?: {maxCount,maxInputBytes,mediaTypes}, tools?: {maxCount}, modelTiers? }
```
- `input`: a string, or `[{role:'user'|'assistant', content: string}]` starting AND ending with a user
  turn; consecutive same-role turns merge. NO system role: standing instructions go in a leading user
  turn. Max 256 KiB of text total (`prompt_too_large`). Memoryless: each call sees only `input`.
- options (plain object): `onText({text, delta})` (text = WHOLE answer so far — assign, never +=;
  nothing fires while thinking — show "Thinking…" until first call), `signal` (new AbortController
  per call), `tools: [{name, description (≤1KB), inputSchema? (≤4KB JSON schema), execute(input, {signal})}]`
  (results: string or plain data ≤ 32 KB; THROW to report an error to Claude; several calls in a
  round run concurrently; only "a handful of rounds", the last is forced to be an answer; tools calls
  are never cached: omit `cache`), `images: Blob[]` (needs declaration + limits().images), `modelTier:
  'quick'|'default'|'complex'|'inherit'` (quick = weakest, only for tags/sorting; 'inherit' only if
  limits().modelTiers includes it), `model: 'claude-…'` (only when the user picked a model; falls back
  to modelTier silently; `modelApplied` tells if it answered), `effort: 'low'|'medium'|'high'`,
  `cache: false` for anything that must be fresh (chat, regenerate; default caches 5 min).
- Timing: default/complex tiers think silently first: first text after 5–60 s (up to ~2 min); each round
  capped ~5 min; a 3-round tools call ≈ 30–90 s. Concurrency: about 2 calls at once per viewer, a few
  more queue, a flood → `rate_limited`.
- First call asks the viewer for consent (call on a click). Errors: rejected `{code, message, text?}`
  (never a sync throw; branch on code; NEVER retry in a loop):
  `cancelled` (your abort) · page bugs: `invalid_request`, `prompt_too_large`, `transform_error`,
  `queue_overflow` · hide feature: `not_granted`, `sampling_disabled`, `not_declared`,
  `capability_disabled`, `capability_removed`, `images_unavailable` (images only), `tools_unavailable`
  (tools only) · tell viewer, let them retry: `rate_limited` (`reason:'usage_limit'`), `session_expired`,
  `image_rejected`, `refused` (partial withdrawn — clear it), `empty_completion`, `invalid_json`,
  `upstream_error` (only transient one; unknown codes = upstream_error). `e.text` = partial you may keep.
  Exception, seen in the viewer at phone size: closing the consent question (✕) also comes back as
  `upstream_error`, with a message that says so (`src/claude/app-runtime.ts` tells it apart).
- No token usage is reported; no effort beyond low/medium/high; no system prompt; no prompt caching
  control; tool rounds are few — so CodeVid uses an INLINE FILE PROTOCOL in the answer text instead of
  file-writing tools in this mode.

## downloads — the only way to save a file from an artifact
```ts
const downloads = await claude.use("downloads");    // null → hide save buttons
await downloads.save({ filename: 'clip.mp4', data: blob });  // → {status:'saved'|'delivered'}
```
Allowed extensions include gif png jpg jpeg webp mp4 webm txt json md html svg zip mp3 m4a (mov is
refused for self-encoded files). Call from a click handler. Errors: `declined` (never auto-retry),
`rate_limited`, `too_large`, `rejected_extension`, `bad_request`, `host_unavailable`, `unavailable`, …

## db and user — where the user's work is kept
```ts
const db = await claude.use("db");                  // null → signed out, or not available: work stays on the device
const user = await claude.use("user");
const id = await user.id();                         // 'u_…' or null; stable for this artifact
const doc = db.doc(`data/users/${id}/codevid`);     // even number of segments: a document
await doc.set({ … }); const snap = await doc.get(); // snap.exists, snap.data() (frozen)
const stop = doc.collection("projects").onSnapshot((snap) => snap.docs, (error) => …);
```
- `data/users/<id>/…` can be read and written by that person only, not even by the artifact's owner. Everything
  else is shared between the artifact's viewers.
- A document holds at most 262,144 bytes; a database 100 MB and 25,000 documents, for all viewers together. Ids:
  letters, digits and `_ - . ~ : @ +`, up to 200 bytes. At most 64 subscriptions.
- No transactions: the last writer of a document wins, and a write can land late or twice (a phone that wakes up
  sends it again). Snapshots carry `metadata.fromCache` and `metadata.hasPendingWrites`: only one with both false
  says what the account holds.
- Errors `{code, message}`: `unavailable` and `resource_exhausted` (try again later), `quota_exceeded` (full),
  `invalid_argument` (malformed, too large, or this person may not write), and `revoked`, `not_granted`,
  `capability_disabled`, `capability_removed` (over for this page).
- The data belongs to the artifact: republishing keeps it, deleting the artifact deletes it.

How CodeVid uses it: `docs/ARCHITECTURE.md`, "Saving to the Claude account".

## Artifact page constraints (from the platform guide)
- CSP blocks fetch/XHR/WebSocket to other hosts (no provider APIs, no api.anthropic.com) — Claude
  access is only via `sample`. Scripts only inline or from cdnjs/jsdelivr/unpkg; the page's own files
  are fine (`<script src>`/`<link>`/`<iframe src>` of files published with the artifact).
- No service workers, no Web Share API, no microphone, no direct downloads (use `downloads`), no
  popups/new windows. IndexedDB/localStorage may be unavailable, partitioned or cleared: always fall back to
  in-memory state, and keep what must last in `db`.
- `<title>` must be followed by `<meta name="claude:search" content="…">`: two to four plain sentences, under 600
  characters.
- The page is framed by the Claude app; keep layouts responsive (phones) and avoid relying on
  fullscreen APIs.
