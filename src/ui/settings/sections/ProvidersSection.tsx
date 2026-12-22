/** Media providers: keys + tests + models per provider, preferred provider per capability, CORS relay. */
import { Wand2 } from 'lucide-preact';
import { actions } from '../../../app/actions';
import { inClaudeApp, settings } from '../../../app/state';
import type { MediaCapability, ProviderId } from '../../../types';
import { Select } from '../../kit';
import { attempt } from '../../shell/guard';
import { EndpointField, Group, Note, Panel, Row } from '../parts';
import { ProviderCard } from '../ProviderCard';
import { SharedOriginNote } from '../SharedOriginNote';
import { CAPABILITIES, CAPABILITY_LABEL, providerCatalog, providersFor } from '../providers-catalog';
import { saveSettings } from '../save';

export function ProvidersSection() {
  const catalog = providerCatalog();
  const s = settings.value.providers;
  const configured = catalog.filter((p) => !!s.keys[p.id]);

  if (inClaudeApp.value) {
    return (
      <Group id="providers" icon={Wand2} title="Media providers" lead="Photoreal images and video, lifelike voices and music from other AI services.">
        <Note icon={Wand2}>
          Inside Claude, CodeVid can only reach Claude, so it draws, animates and composes everything itself. To add your own OpenAI, ElevenLabs, Google or
          fal.ai keys, open CodeVid in your browser.
        </Note>
      </Group>
    );
  }

  return (
    <Group
      id="providers"
      icon={Wand2}
      title="Media providers"
      lead="Optional. Add a key so agents can generate realistic images, video, voices and music. Each key stays on this device and is sent only to its provider."
    >
      <SharedOriginNote />
      <div class="st-providers">
        {catalog.map((info) => (
          <ProviderCard key={info.id} info={info} detailed />
        ))}
      </div>

      <Panel>
        <div class="st-row st-row--stack">
          <span class="st-row__label">Preferred provider</span>
          <span class="st-row__hint">
            {configured.length > 0
              ? 'Who makes each kind of media when several providers can. Auto picks the strongest one you have a key for.'
              : 'Add a key above, then choose who makes each kind of media.'}
          </span>
        </div>
        {configured.length > 0 &&
          CAPABILITIES.map((cap) => {
            const able = providersFor(cap, catalog);
            if (able.length === 0) return null;
            const ready = able.filter((p) => !!s.keys[p.id]);
            const value = s.preferred[cap] ?? 'auto';
            const id = `st-pref-${cap}`;
            const Icon = CAPABILITY_LABEL[cap].icon;
            return (
              <Row
                key={cap}
                htmlFor={id}
                label={
                  <span class="st-cap">
                    <Icon size={16} aria-hidden="true" />
                    {CAPABILITY_LABEL[cap].label}
                  </span>
                }
                hint={ready.length === 0 ? 'Needs a provider key' : undefined}
              >
                <Select<ProviderId | 'auto'>
                  id={id}
                  value={value}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    ...able.map((p) => ({ value: p.id, label: s.keys[p.id] ? p.name : `${p.name} (no key)` })),
                  ]}
                  onChange={(v) => setPreferred(cap, v)}
                />
              </Row>
            );
          })}
      </Panel>

      <Panel>
        <div class="st-row st-row--stack">
          <EndpointField
            id="st-cors-relay"
            label="CORS relay URL (optional)"
            value={s.corsProxyUrl}
            placeholder="https://my-relay.workers.dev"
            help={
              <>
                Some providers block requests made directly from a web page. Deploy the small relay described in <code>proxy/README.md</code> (a free Cloudflare
                Worker) and paste its address here. Your provider keys pass through it, so only use a relay you deployed yourself.
              </>
            }
            onSave={(url) => attempt(() => actions.updateSettings({ providers: { corsProxyUrl: url } }), "Couldn't save the relay address")}
          />
        </div>
        {catalog.some((p) => p.needsProxy && s.keys[p.id]) && !s.corsProxyUrl && (
          <div class="st-row st-row--status">
            <Note tone="warn">A provider you added needs the relay to work from a browser.</Note>
          </div>
        )}
      </Panel>
    </Group>
  );
}

function setPreferred(cap: MediaCapability, provider: ProviderId | 'auto') {
  saveSettings({ providers: { preferred: { [cap]: provider } } });
}
