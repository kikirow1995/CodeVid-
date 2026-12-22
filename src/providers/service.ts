import type { MediaContext, MediaOutput, ProviderService, VoiceInfo } from '../services';
import type {
  ImageRequest,
  MediaCapability,
  MediaRequestBase,
  MusicRequest,
  ProviderId,
  ProviderSettings,
  Settings,
  SoundRequest,
  SpeechRequest,
  VideoRequest,
} from '../types';
import { fixExtension } from './bytes';
import { AUTO_ORDER, PROVIDERS, TIMEOUTS, providerInfo, supports } from './catalog';
import { elevenlabsClient, voiceListUnavailable } from './clients/elevenlabs';
import { falClient } from './clients/fal';
import { geminiClient } from './clients/gemini';
import { openaiClient } from './clients/openai';
import { DEFAULT_TIMING, type ClientEnv, type ProviderClient, type Timing } from './clients/types';
import { PROVIDER_NAMES, ProviderError, cleanDetail, isProviderError, makeError, noProviderError } from './errors';
import { abortError, startJob, type FetchLike, type HttpClient } from './http';
import { elevenLabsFallbackVoices, toVoiceInfo, type VoiceProfile } from './voices';

export const CLIENTS: Record<ProviderId, ProviderClient> = {
  openai: openaiClient,
  elevenlabs: elevenlabsClient,
  gemini: geminiClient,
  fal: falClient,
};

export interface ProviderServiceOptions {
  /** fetch implementation (tests). Defaults to the global fetch at call time. */
  fetch?: FetchLike;
  /** Overrides the __ARTIFACT_BUILD__ flag (tests). */
  artifactBuild?: boolean;
  timing?: Partial<Timing>;
  /** Overall deadlines per capability (defaults: catalog TIMEOUTS). */
  timeouts?: Partial<Record<MediaCapability, number>>;
}

const VOICE_CACHE_MS = 10 * 60_000;
const ARTIFACT_MESSAGE =
  "Media generation isn't available in the Claude artifact version — it can only reach Claude. Open CodeVid Studio as an installed app to use your own provider keys.";

function isArtifactBuild(): boolean {
  return typeof __ARTIFACT_BUILD__ !== 'undefined' && __ARTIFACT_BUILD__ === true;
}

function isKnownProvider(id: unknown): id is ProviderId {
  return typeof id === 'string' && PROVIDERS.some((p) => p.id === id);
}

/** Anything thrown inside a generation becomes a ProviderError with a safe message. */
function normalizeError(error: unknown, provider: ProviderId, signal: AbortSignal | undefined, secrets: string[]): ProviderError {
  if (isProviderError(error)) return error;
  if (signal?.aborted) return abortError(signal, provider);
  const detail = error instanceof Error ? error.message : typeof error === 'string' ? error : undefined;
  return makeError('unknown', provider, { detail: cleanDetail(detail, secrets), cause: error });
}

export function createProviderService(getSettings: () => Settings, options: ProviderServiceOptions = {}): ProviderService {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const artifact = options.artifactBuild ?? isArtifactBuild();
  const timing: Timing = { ...DEFAULT_TIMING, ...options.timing };
  const voiceCache = new Map<string, { at: number; voices: VoiceProfile[] }>();

  const providerSettings = (): Partial<ProviderSettings> => getSettings().providers ?? {};
  const keyFor = (id: ProviderId): string | undefined => providerSettings().keys?.[id]?.trim() || undefined;
  const modelFor = (id: ProviderId, cap: MediaCapability): string =>
    providerSettings().models?.[`${id}:${cap}`]?.trim() || providerInfo(id).defaultModels[cap] || '';
  const httpFor = (id: ProviderId, key: string | undefined): HttpClient => ({
    provider: id,
    secrets: key ? [key] : [],
    relay: providerSettings().corsProxyUrl,
    fetch: fetchImpl,
  });
  const usable = (id: ProviderId, cap: MediaCapability) => supports(id, cap) && keyFor(id) !== undefined;

  function pick(cap: MediaCapability, preferred?: ProviderId): { provider: ProviderId; model: string } | null {
    const setting = providerSettings().preferred?.[cap];
    const candidates: unknown[] = [preferred, setting === 'auto' ? undefined : setting, ...AUTO_ORDER[cap]];
    for (const id of candidates) {
      if (isKnownProvider(id) && usable(id, cap)) return { provider: id, model: modelFor(id, cap) };
    }
    return null;
  }

  /** Honours request.provider/model where usable, else falls back to pick(). */
  function resolve(cap: MediaCapability, req: MediaRequestBase): { provider: ProviderId; model: string } | null {
    const requestedModel = req.model?.trim();
    const requestedProvider = isKnownProvider(req.provider) ? req.provider : undefined;
    if (requestedModel) {
      const knownOwner = PROVIDERS.find((p) => p.models[cap]?.some((m) => m.id === requestedModel))?.id;
      const owner = requestedProvider ?? knownOwner;
      if (owner && (!knownOwner || knownOwner === owner) && usable(owner, cap)) return { provider: owner, model: requestedModel };
    }
    return pick(cap, requestedProvider);
  }

  async function voicesFor(provider: ProviderId, key: string | undefined, model: string, signal?: AbortSignal): Promise<VoiceProfile[]> {
    const client = CLIENTS[provider];
    if (provider !== 'elevenlabs' || !key) return client.listVoices(httpFor(provider, key), key, model, signal);
    const cached = voiceCache.get(key);
    if (cached && Date.now() - cached.at < VOICE_CACHE_MS) return cached.voices;
    try {
      const voices = await client.listVoices(httpFor(provider, key), key, model, signal);
      voiceCache.set(key, { at: Date.now(), voices });
      return voices;
    } catch (error) {
      if (signal?.aborted) throw abortError(signal, provider);
      // Keys without "Voices: Read" and failed requests (a blip, one slow answer, a gateway 504) get the
      // built-in voices while ElevenLabs still serves them (until 31 Dec 2026); after that there's no guess.
      const fallback = elevenLabsFallbackVoices();
      if (!fallback.length) throw voiceListUnavailable(error);
      // A missing scope won't fix itself within the cache window: don't ask again on every line of dialogue.
      if (isProviderError(error) && error.code === 'auth') voiceCache.set(key, { at: Date.now(), voices: fallback });
      return fallback;
    }
  }

  async function run(
    cap: MediaCapability,
    req: MediaRequestBase,
    ctx: MediaContext,
    call: (client: ProviderClient, env: ClientEnv) => Promise<MediaOutput> | undefined,
  ): Promise<MediaOutput> {
    if (artifact) throw new ProviderError('no_provider', ARTIFACT_MESSAGE);
    const choice = resolve(cap, req);
    if (!choice) {
      throw noProviderError(
        cap,
        PROVIDERS.filter((p) => supports(p.id, cap)).map((p) => p.id),
      );
    }
    const { provider, model } = choice;
    const key = keyFor(provider) ?? '';
    const timeoutMs = options.timeouts?.[cap] ?? TIMEOUTS[cap];
    const job = startJob(ctx.signal, timeoutMs, provider);
    const warnings: string[] = [];
    const progress = (fraction: number | undefined, message: string) => {
      try {
        ctx.onProgress?.(fraction === undefined || !Number.isFinite(fraction) ? undefined : Math.min(1, Math.max(0, fraction)), message);
      } catch {
        // A failing progress callback must never break the generation.
      }
    };
    const env: ClientEnv = {
      http: httpFor(provider, key),
      key,
      model,
      signal: job.signal,
      timeoutMs,
      ctx,
      timing,
      progress,
      warnings,
      voices: () => voicesFor(provider, key, model, job.signal),
    };
    try {
      progress(undefined, `Starting ${PROVIDER_NAMES[provider]}…`);
      const pending = call(CLIENTS[provider], env);
      if (!pending) throw noProviderError(cap, [], `${PROVIDER_NAMES[provider]} can't make this kind of media.`);
      const output = await pending;
      output.meta = { ...output.meta, fileName: fixExtension(req.name, output.mime), ...(warnings.length ? { warnings } : {}) };
      progress(1, 'Done');
      return output;
    } catch (error) {
      throw normalizeError(error, provider, job.signal, key ? [key] : []);
    } finally {
      job.dispose();
    }
  }

  return {
    providers: PROVIDERS,
    configured() {
      return PROVIDERS.filter((p) => keyFor(p.id) !== undefined).map((p) => p.id);
    },
    isAvailable(cap) {
      return !artifact && pick(cap) !== null;
    },
    pick,
    generateImage(req: ImageRequest, ctx: MediaContext) {
      return run('image', req, ctx, (client, env) => client.image?.(req, env));
    },
    generateVideo(req: VideoRequest, ctx: MediaContext) {
      return run('video', req, ctx, (client, env) => client.video?.(req, env));
    },
    generateSpeech(req: SpeechRequest, ctx: MediaContext) {
      return run('speech', req, ctx, (client, env) => client.speech?.(req, env));
    },
    generateSound(req: SoundRequest, ctx: MediaContext) {
      return run('sound', req, ctx, (client, env) => client.sound?.(req, env));
    },
    generateMusic(req: MusicRequest, ctx: MediaContext) {
      return run('music', req, ctx, (client, env) => client.music?.(req, env));
    },
    async listVoices(provider: ProviderId): Promise<VoiceInfo[]> {
      if (!isKnownProvider(provider)) return [];
      const key = artifact ? undefined : keyFor(provider);
      try {
        return (await voicesFor(provider, key, modelFor(provider, 'speech'))).map(toVoiceInfo);
      } catch {
        return provider === 'elevenlabs' ? elevenLabsFallbackVoices().map(toVoiceInfo) : [];
      }
    },
    async testKey(provider: ProviderId, key: string) {
      const trimmed = key?.trim();
      if (!isKnownProvider(provider)) return { ok: false, message: 'Unknown provider.' };
      if (!trimmed) return { ok: false, message: 'Paste a key first.' };
      if (artifact) {
        return { ok: false, message: "Keys can't be checked in the Claude artifact version — it can only reach Claude. Use the installed app for media providers." };
      }
      const job = startJob(undefined, 30_000, provider);
      try {
        return await CLIENTS[provider].testKey(httpFor(provider, trimmed), trimmed, job.signal);
      } catch (error) {
        const err = normalizeError(error, provider, job.signal, [trimmed]);
        if (err.code === 'auth') {
          const reason = err.message.replace(/\s*Check your .* key in Settings\.$/, '');
          return { ok: false, message: `${reason} Copy a fresh key from ${providerInfo(provider).keyUrl}` };
        }
        if (err.code === 'quota') return { ok: true, message: `The key is valid, but: ${err.message}` };
        return { ok: false, message: err.message };
      } finally {
        job.dispose();
      }
    },
  };
}
