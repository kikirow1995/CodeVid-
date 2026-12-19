# CodeVid Studio CORS relay (Cloudflare Worker)

CodeVid Studio calls media providers (OpenAI, ElevenLabs, Google Gemini, fal.ai) **directly from your
phone's browser**. If a provider ever refuses browser calls (a "CORS" error in the app), deploy this tiny
relay and paste its URL into **Settings → Providers → CORS relay URL**. The app then sends

```
https://<your-relay>/<provider-host>/<path>?<query>      e.g. https://codevid-relay.you.workers.dev/api.elevenlabs.io/v1/music
```

and the relay forwards it to `https://<provider-host>/<path>?<query>`, streaming the answer back with CORS
headers. Your API keys still live only on your device; they pass through the relay inside request headers
and are never stored or logged.

## Deploy (about 5 minutes, free plan is enough)

1. Install a current Node.js LTS and sign in to Cloudflare: `npx wrangler login`
2. In this folder, set the origins allowed to use the relay in `wrangler.toml` — the exact address the app
   is served from (scheme + host + port, no trailing slash), comma-separated:

   ```toml
   [vars]
   ALLOWED_ORIGINS = "https://your-name.github.io"
   ```

3. Deploy: `npx wrangler deploy` (later changes to `ALLOWED_ORIGINS` need another deploy, or edit the
   variable in the Cloudflare dashboard under the worker's Settings → Variables).
4. Copy the printed URL (`https://codevid-relay.<your-subdomain>.workers.dev`) into
   **Settings → Providers → CORS relay URL** and run **Test key** again.

Check it works (no key needed — a provider's "missing key" error proves the request was relayed):

```sh
curl -i -H "Origin: https://your-name.github.io" https://codevid-relay.<your-subdomain>.workers.dev/api.openai.com/v1/models
# → HTTP 401 from OpenAI with access-control-allow-origin: https://your-name.github.io
```

Local testing: `npx wrangler dev` serves the relay at `http://localhost:8787` (the app accepts `http://`
relay URLs only for localhost); add `http://localhost:5173` to `ALLOWED_ORIGINS` while developing.

## What it allows

| | |
| --- | --- |
| Hosts | `api.openai.com`, `api.elevenlabs.io`, `generativelanguage.googleapis.com`, `queue.fal.run`, `fal.run`, `*.fal.run`, `rest.fal.ai`, `fal.media`, `*.fal.media`, and `storage.googleapis.com/falserverless/…` (fal result files). Anything else → 403. |
| Origins | Only those in `ALLOWED_ORIGINS` (`*` allows any — not recommended). No `ALLOWED_ORIGINS` → every request is refused. |
| Methods | `GET`, `HEAD`, `POST`, `PUT`, `DELETE`; `OPTIONS` preflights are answered by the relay itself. |
| Request headers forwarded | `authorization`, `x-goog-api-key`, `xi-api-key`, `content-type`, `accept`, `accept-language`, `range`, `if-none-match`, `openai-organization`, `openai-project`, `x-fal-*`. Cookies, `Origin`, `Referer`, `cf-*` and `x-forwarded-*` are dropped. |
| Response headers returned | Content and caching metadata, `retry-after`, request ids and rate-limit hints. `set-cookie` and server details are dropped; responses are `Cache-Control: no-store`. |
| Bodies | Request bodies up to 100 MB (buffered — JSON and a few reference images); responses (videos, audio) are streamed. |
| Redirects | Followed by the relay (≤ 3 hops) only to allowed `https` hosts; credentials are removed when a redirect changes host; request bodies are never replayed. |

## Security notes

- **No logging.** The worker has no `console` calls and `wrangler.toml` turns Workers observability off.
  Keep it that way: don't add logging, don't enable Workers Logs/Logpush for this worker, and avoid
  `wrangler tail` on it — request metadata could include headers that carry API keys.
- **The origin check is not authentication.** Browsers enforce it, but any non-browser client can send a fake
  `Origin`. That is acceptable because the relay only reaches provider APIs with the caller's own key, but it
  means strangers who find the URL could use your Workers quota. Keep the URL to yourself, and consider a
  Cloudflare rate-limiting rule (e.g. 300 requests/minute per IP) or a custom domain behind Cloudflare Access.
- **Not an open proxy.** The host allowlist (checked again on every redirect) stops the relay from being used to
  reach arbitrary sites or internal addresses. Paths like `/api.openai.com/../evil.example` are normalised
  before the check and refused.
- **Keys stay in headers.** The app never puts keys in relay URLs or query strings, and the relay never writes
  them anywhere. Rotate a key at the provider if you think it leaked.
- **Updates.** After pulling a new version of CodeVid Studio, redeploy (`npx wrangler deploy`) so the host list
  matches what the app calls.

## Files

- `worker.js` — the Worker (plain ES module, no dependencies); `worker.d.ts` — types for the app's tests.
- `wrangler.toml` — Worker name, `ALLOWED_ORIGINS`, observability off.
- Tests: `npx vitest run src/providers/proxy-worker.test.ts` (runs the fetch handler in Node with a mocked upstream).
