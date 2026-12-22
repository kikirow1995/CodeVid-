/** Generate an image, video, voice line, sound effect or music track with the configured media providers. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';
import { AudioLines, Clapperboard, Image as ImageIcon, KeyRound, Lock, Mic, Music2, WandSparkles } from 'lucide-preact';
import type { MediaCapability, ProviderId } from '../../../types';
import type { ProviderService, VoiceInfo } from '../../../services';
import { getServices } from '../../../app/container';
import { actions } from '../../../app/actions';
import { inClaudeApp } from '../../../app/state';
import { Button, Field, Select, Slider, Spinner, TextArea, TextInput, closeAllSheets, cx, formatDuration, useDiscardGuard } from '../../kit';
import { CAPABILITY_DURATION, CAPABILITY_LABELS, suggestAssetName, validateAssetName } from '../lib/asset-utils';
import { errorMessage } from '../lib/safe';
import './assets.css';

export interface GenerateRequest {
  capability: MediaCapability;
  name: string;
  prompt: string;
  text?: string;
  voice?: string;
  durationSec?: number;
}

const CAPS: { id: MediaCapability; icon: LucideIcon }[] = [
  { id: 'image', icon: ImageIcon },
  { id: 'video', icon: Clapperboard },
  { id: 'speech', icon: Mic },
  { id: 'sound', icon: AudioLines },
  { id: 'music', icon: Music2 },
];

const PLACEHOLDERS: Record<MediaCapability, string> = {
  image: 'A rain-soaked neon street at night, cinematic, reflections on the asphalt',
  video: 'Slow dolly shot through a misty pine forest at sunrise',
  speech: 'Warm, excited, a little breathless',
  sound: 'A heavy wooden door creaks open in a stone hall',
  music: 'Upbeat synthwave with punchy drums, 110 bpm',
};

function providersOrNull(): ProviderService | null {
  try {
    return getServices().providers;
  } catch {
    return null;
  }
}

interface Props {
  existingNames: string[];
  initial?: Partial<GenerateRequest>;
  onDone(req: GenerateRequest | null): void;
}

export function GenerateMediaSheet({ existingNames, initial, onDone }: Props) {
  const svc = useMemo(providersOrNull, []);
  const available = useMemo(() => {
    const out: Partial<Record<MediaCapability, boolean>> = {};
    for (const c of CAPS) out[c.id] = !!svc?.isAvailable(c.id);
    return out;
  }, [svc]);
  const firstAvailable = CAPS.find((c) => available[c.id])?.id;
  const [cap, setCap] = useState<MediaCapability>(initial?.capability ?? firstAvailable ?? 'image');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const [voice, setVoice] = useState(initial?.voice ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [nameTouched, setNameTouched] = useState(!!initial?.name);
  const range = CAPABILITY_DURATION[cap];
  const [duration, setDuration] = useState<number>(initial?.durationSec ?? range?.[2] ?? 6);
  const [error, setError] = useState<string | null>(null);

  const pick = svc?.pick(cap) ?? null;
  const providerName = pick ? svc?.providers.find((p) => p.id === pick.provider)?.name ?? pick.provider : undefined;
  const isAvailable = !!available[cap];
  const anyAvailable = CAPS.some((c) => available[c.id]);

  useEffect(() => {
    const r = CAPABILITY_DURATION[cap];
    if (r) setDuration((d) => Math.min(r[1], Math.max(r[0], d)));
  }, [cap]);

  // Back / backdrop / drag would throw a typed prompt away: ask first.
  const typed = (v: string, was = '') => v.trim() !== '' && v.trim() !== was.trim();
  useDiscardGuard(typed(prompt, initial?.prompt) || typed(text, initial?.text) || (nameTouched && typed(name, initial?.name)), 'Your prompt will be lost.');

  // Keep the suggested name in step with the prompt until the user edits it.
  const suggested = suggestAssetName(cap === 'speech' ? text || prompt : prompt, cap, existingNames);
  const effectiveName = nameTouched ? name : suggested;

  const submit = (e?: Event) => {
    e?.preventDefault();
    if (!isAvailable) return;
    if (cap === 'speech' ? !text.trim() : !prompt.trim()) {
      setError(cap === 'speech' ? 'Enter the words to speak' : 'Describe what to generate');
      return;
    }
    const nameError = validateAssetName(effectiveName, existingNames);
    if (nameError) {
      setError(nameError);
      return;
    }
    onDone({
      capability: cap,
      name: effectiveName.trim(),
      prompt: prompt.trim(),
      text: cap === 'speech' ? text.trim() : undefined,
      voice: cap === 'speech' && voice.trim() ? voice.trim() : undefined,
      durationSec: range ? duration : undefined,
    });
  };

  // Settings is another screen, which closes every sheet anyway: close them first and navigate once
  // their history entries are gone (navigating while this sheet's entry is being popped would be undone).
  const openSettings = async () => {
    await closeAllSheets();
    actions.navigate({ name: 'settings', section: 'providers' });
  };

  return (
    <form class="sd-gen" onSubmit={submit}>
      <div class="sd-gen__caps" role="radiogroup" aria-label="What to generate">
        {CAPS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={cap === c.id}
            class={cx('sd-gen__cap', !available[c.id] && 'sd-gen__cap--off')}
            onClick={() => {
              setCap(c.id);
              setError(null);
            }}
          >
            <c.icon size={20} aria-hidden="true" />
            <span>{CAPABILITY_LABELS[c.id] === 'Sound effect' ? 'Sound' : CAPABILITY_LABELS[c.id]}</span>
            {!available[c.id] && <Lock size={11} class="sd-gen__lock" aria-label="Needs a provider key" />}
          </button>
        ))}
      </div>

      {!isAvailable && inClaudeApp.value ? (
        <div class="sd-gen__locked">
          <KeyRound size={22} aria-hidden="true" />
          <p class="sd-gen__locked-title">Not available inside Claude</p>
          <p class="sd-muted">Here CodeVid can only reach Claude. Open it in your browser to generate media with your own provider keys.</p>
        </div>
      ) : !isAvailable ? (
        <div class="sd-gen__locked">
          <KeyRound size={22} aria-hidden="true" />
          <p class="sd-gen__locked-title">{anyAvailable ? `${CAPABILITY_LABELS[cap]} needs another provider` : 'Add a media provider to generate'}</p>
          <p class="sd-muted">{providerHint(cap, svc)}</p>
          <Button variant="primary" onClick={openSettings}>
            Settings → Media providers
          </Button>
          <p class="sd-gen__note">Keys stay on this device and are sent only to that provider.</p>
        </div>
      ) : (
        <>
          {cap === 'speech' && (
            <>
              <Field label="Words to speak" htmlFor="sd-gen-text">
                <TextArea id="sd-gen-text" value={text} onValue={(v) => (setText(v), setError(null))} minRows={3} placeholder="Welcome to the city that never sleeps." />
              </Field>
              <VoicePicker provider={pick?.provider} svc={svc} value={voice} onChange={setVoice} />
            </>
          )}
          <Field label={cap === 'speech' ? 'Delivery (optional)' : 'Prompt'} htmlFor="sd-gen-prompt">
            <TextArea id="sd-gen-prompt" value={prompt} onValue={(v) => (setPrompt(v), setError(null))} minRows={cap === 'speech' ? 1 : 3} placeholder={PLACEHOLDERS[cap]} />
          </Field>
          {range && <Slider label="Length" value={duration} min={range[0]} max={range[1]} step={1} onChange={setDuration} format={(v) => formatDuration(v)} />}
          <Field label="Asset name" htmlFor="sd-gen-name" help={`Use it in code as CV.asset('${effectiveName}')`}>
            <TextInput
              id="sd-gen-name"
              value={effectiveName}
              onValue={(v) => {
                setName(v);
                setNameTouched(true);
                setError(null);
              }}
              autoComplete="off"
              spellcheck={false}
              autocapitalize="off"
            />
          </Field>
          {error && (
            <p class="k-field__error" role="alert">
              {error}
            </p>
          )}
          <div class="sd-gen__foot">
            {providerName && (
              <span class="sd-gen__via">
                via {providerName}
                {pick?.model ? ` · ${pick.model}` : ''}
              </span>
            )}
            <Button type="submit" variant="primary" icon={WandSparkles}>
              Generate
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

function providerHint(cap: MediaCapability, svc: ProviderService | null): string {
  const names = svc?.providers.filter((p) => p.capabilities.includes(cap)).map((p) => p.name) ?? [];
  if (!names.length) return 'Add a provider key in Settings to generate realistic media.';
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
  const article = /^[aeiou]/i.test(list) ? 'an' : 'a';
  const noun = cap === 'speech' ? 'voice lines' : cap === 'music' ? 'music' : `${CAPABILITY_LABELS[cap].toLowerCase()}s`;
  return `Add ${article} ${list} key in Settings to generate ${noun}.`;
}

function VoicePicker({ provider, svc, value, onChange }: { provider: ProviderId | undefined; svc: ProviderService | null; value: string; onChange(v: string): void }) {
  const [voices, setVoices] = useState<VoiceInfo[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!svc || !provider) return;
    let alive = true;
    setVoices(null);
    setFailed(null);
    svc.listVoices(provider).then(
      (list) => alive && setVoices(list),
      (e) => alive && setFailed(errorMessage(e, 'Couldn’t load voices')),
    );
    return () => {
      alive = false;
    };
  }, [svc, provider]);

  if (failed || (voices && !voices.length)) {
    return (
      <Field label="Voice" htmlFor="sd-gen-voice" help={failed ? `${failed}. Describe the voice instead.` : 'Describe the voice, e.g. “deep male narrator”.'}>
        <TextInput id="sd-gen-voice" value={value} onValue={onChange} placeholder="Deep male narrator" />
      </Field>
    );
  }
  if (!voices) {
    return (
      <div class="sd-gen__voices-loading">
        <Spinner size={14} label="Loading voices" /> Loading voices…
      </div>
    );
  }
  const options = [{ value: '', label: 'Default voice' }, ...voices.map((v) => ({ value: v.id, label: [v.name, v.gender, v.accent].filter(Boolean).join(' · ') }))];
  const selected = voices.find((v) => v.id === value);
  return (
    <Field label="Voice" htmlFor="sd-gen-voice" help={selected?.description}>
      <Select id="sd-gen-voice" value={value} options={options} onChange={onChange} />
    </Field>
  );
}
