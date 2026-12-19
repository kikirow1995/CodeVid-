/** One media provider: what it adds, its key (save/test/remove), and in Settings its model choices. */
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { ExternalLink, KeyRound } from 'lucide-preact';
import { actions } from '../../app/actions';
import { settings } from '../../app/state';
import type { MediaCapability, ProviderId, ProviderInfo } from '../../types';
import { Badge, Button, Chip, ChipRow, Select } from '../kit';
import { attempt } from '../shell/guard';
import { SecretField, type KeyStatus } from './SecretField';
import { CAPABILITY_LABEL, PROVIDER_COPY, shortModelLabel, withArticle } from './providers-catalog';

/** Last test result per provider this session (shared by onboarding and settings). */
export const providerResults = signal<Partial<Record<ProviderId, { ok: boolean; message: string }>>>({});

function remember(id: ProviderId, r: { ok: boolean; message: string } | undefined) {
  if (r) providerResults.value = { ...providerResults.value, [id]: r };
  else {
    const next = { ...providerResults.value };
    delete next[id];
    providerResults.value = next;
  }
}

export async function saveProviderKey(id: ProviderId, key: string | undefined) {
  const r = await attempt(() => actions.setProviderKey(id, key), "Couldn't save the key");
  remember(id, key ? r : undefined);
  return r;
}

export function providerBadge(id: ProviderId): { tone: 'success' | 'danger' | 'teal' | 'neutral'; label: string } {
  const key = settings.value.providers.keys[id];
  const result = providerResults.value[id];
  if (!key) return { tone: 'neutral', label: 'Not set' };
  if (result) return result.ok ? { tone: 'success', label: 'Connected' } : { tone: 'danger', label: 'Check key' };
  return { tone: 'teal', label: 'Key saved' };
}

export function ProviderMark({ id }: { id: ProviderId }) {
  const copy = PROVIDER_COPY[id];
  return (
    <span class="st-provider__mark" style={{ '--tint': copy?.tint ?? 'var(--muted)' }} aria-hidden="true">
      {copy?.mark ?? id.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function ProviderCard({ info, detailed = false }: { info: ProviderInfo; detailed?: boolean }) {
  const key = settings.value.providers.keys[info.id];
  const copy = PROVIDER_COPY[info.id];
  const [open, setOpen] = useState(!!key);
  const badge = providerBadge(info.id);
  const result = providerResults.value[info.id];
  const status: KeyStatus | undefined = result ? { tone: result.ok ? 'ok' : 'error', text: result.message } : undefined;

  return (
    <section class="st-provider" aria-labelledby={`st-provider-${info.id}`}>
      <header class="st-provider__head">
        <ProviderMark id={info.id} />
        <div class="st-provider__titles">
          <h3 id={`st-provider-${info.id}`}>{info.name}</h3>
          <p>{copy?.tagline ?? info.notes ?? ''}</p>
        </div>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </header>
      <ChipRow wrap label={`${info.name} can make`}>
        {info.capabilities.map((cap) => {
          const c = CAPABILITY_LABEL[cap];
          return (
            <Chip key={cap} icon={c.icon}>
              {c.label}
            </Chip>
          );
        })}
      </ChipRow>
      {open || key ? (
        <SecretField
          id={`st-key-${info.id}`}
          label={`${info.name} API key`}
          value={key}
          placeholder={copy?.keyPlaceholder ?? 'Paste your key'}
          noun={`your ${info.name} key`}
          warn={(k) => (copy?.keyPattern && !copy.keyPattern.test(k) ? `This doesn't look like a ${info.name} key. Check you copied the whole key.` : null)}
          status={status}
          onSave={(k) => saveProviderKey(info.id, k)}
          onTest={key ? () => saveProviderKey(info.id, key) : undefined}
          onRemove={() => saveProviderKey(info.id, undefined)}
        />
      ) : (
        <Button size="sm" icon={KeyRound} onClick={() => setOpen(true)} class="st-provider__add">
          Add key
        </Button>
      )}
      <div class="st-provider__foot">
        <a class="st-link" href={info.keyUrl} target="_blank" rel="noopener noreferrer">
          Get {withArticle(info.name)} key <ExternalLink size={14} aria-hidden="true" />
        </a>
        {info.needsProxy && <span class="st-note">Needs the CORS relay below</span>}
      </div>
      {detailed && key && <ProviderModels info={info} />}
      {detailed && info.notes && (
        <details class="st-provider__more">
          <summary>About {info.name}: strengths and prices</summary>
          <p>{info.notes}</p>
        </details>
      )}
    </section>
  );
}

function ProviderModels({ info }: { info: ProviderInfo }) {
  const chosen = settings.value.providers.models;
  const caps = info.capabilities.filter((cap) => (info.models[cap]?.length ?? 0) > 0);
  if (caps.length === 0) return null;
  const set = (cap: MediaCapability, model: string) =>
    void attempt(() => actions.updateSettings({ providers: { models: { [`${info.id}:${cap}`]: model } } }), "Couldn't save the model");
  return (
    <div class="st-provider__models">
      {caps.map((cap) => {
        const list = info.models[cap] ?? [];
        const def = info.defaultModels[cap];
        const found = list.find((m) => m.id === def)?.label;
        const defLabel = found ? shortModelLabel(found) : def;
        const id = `st-model-${info.id}-${cap}`;
        return (
          <div class="st-row st-row--select" key={cap}>
            <label class="st-row__label" for={id}>
              {CAPABILITY_LABEL[cap].label} model
            </label>
            <Select
              id={id}
              value={chosen[`${info.id}:${cap}`] ?? ''}
              options={[{ value: '', label: defLabel ? `Default (${defLabel})` : 'Default' }, ...list.map((m) => ({ value: m.id, label: m.label }))]}
              onChange={(v) => set(cap, v)}
            />
          </div>
        );
      })}
    </div>
  );
}
