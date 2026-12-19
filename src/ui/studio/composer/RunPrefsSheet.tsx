/** Per-run settings: kind, style, aspect, duration, model, effort, agents, premium — with "Save as default". */
import { useState } from 'preact/hooks';
import type { EffortLevel, ModelInfo } from '../../../types';
import { EFFORT_LEVELS } from '../../../types';
import { Button, Chip, ChipRow, Field, Segmented, Select, Slider, Toggle, cx, formatDuration } from '../../kit';
import { clampEffortChoice, effortsFor, type RunConfig } from '../lib/run-config';
import { effortLabel, shortModelName } from '../lib/run-format';
import { ASPECT_OPTIONS, KIND_OPTIONS, STYLE_OPTIONS, hasDuration } from './options';
import './composer.css';

export interface RunPrefsResult {
  config: RunConfig;
  /** Also store as the default for new runs/projects. */
  saveDefault: boolean;
}

interface Props {
  initial: RunConfig;
  baseline: RunConfig;
  models: readonly ModelInfo[];
  onDone(result: RunPrefsResult | null): void;
}

const AGENT_CHOICES: ('auto' | number)[] = ['auto', 1, 2, 3, 4, 5, 6, 7, 8];
const SHORT_EFFORT: Record<EffortLevel, string> = { low: 'Low', medium: 'Med', high: 'High', xhigh: 'X-High', max: 'Max' };

export function RunPrefsSheet({ initial, baseline, models, onDone }: Props) {
  const [c, setC] = useState<RunConfig>(initial);
  const set = <K extends keyof RunConfig>(k: K, v: RunConfig[K]) => setC((prev) => ({ ...prev, [k]: v }));
  const efforts = effortsFor(c.model, models, EFFORT_LEVELS);
  const changed = JSON.stringify(c) !== JSON.stringify(baseline);

  const setModel = (model: string) => {
    const next = effortsFor(model, models, EFFORT_LEVELS);
    setC((prev) => ({ ...prev, model, effort: clampEffortChoice(prev.effort, next) }));
  };

  const modelOptions = [
    { value: 'auto', label: 'Auto — picked per run' },
    ...models.map((m) => ({ value: m.id, label: `${shortModelName(m.id, models)}${m.tier === 'premium' ? ' (premium)' : ''}` })),
  ];
  if (c.model !== 'auto' && !models.some((m) => m.id === c.model)) modelOptions.push({ value: c.model, label: shortModelName(c.model) });

  return (
    <div class="sd-prefs">
      <section class="sd-prefs__section">
        <div class="sd-prefs__label-row">
          <h3 class="sd-prefs__label">What to make</h3>
          {changed && (
            <button type="button" class="sd-linkbtn" onClick={() => setC(baseline)}>
              Reset
            </button>
          )}
        </div>
        <div class="sd-kinds" role="radiogroup" aria-label="What to make">
          {KIND_OPTIONS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={c.kind === k.id} class="sd-kind" onClick={() => set('kind', k.id)}>
              <k.icon size={20} aria-hidden="true" />
              <span>{k.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section class="sd-prefs__section">
        <h3 class="sd-prefs__label">Style</h3>
        <div class="sd-styles" role="radiogroup" aria-label="Style">
          {STYLE_OPTIONS.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={c.style === s.id} class="sd-style" onClick={() => set('style', s.id)}>
              <span class={cx('sd-style__swatch', `sd-swatch--${s.id}`)} aria-hidden="true" />
              <span class="sd-style__label">{s.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section class="sd-prefs__section">
        <h3 class="sd-prefs__label">Aspect ratio</h3>
        <Segmented label="Aspect ratio" value={c.aspect} onChange={(v) => set('aspect', v)} options={ASPECT_OPTIONS.map((a) => ({ value: a.value, label: a.label }))} />
        <p class="sd-prefs__hint">{ASPECT_OPTIONS.find((a) => a.value === c.aspect)?.hint}</p>
      </section>

      {hasDuration(c.kind) && (
        <section class="sd-prefs__section">
          <Slider label="Length" value={c.durationSec} min={3} max={120} step={1} onChange={(v) => set('durationSec', v)} format={(v) => formatDuration(v)} />
        </section>
      )}

      <section class="sd-prefs__section">
        <Field label="Model" htmlFor="sd-prefs-model">
          <Select id="sd-prefs-model" value={c.model} options={modelOptions} onChange={setModel} />
        </Field>
        {efforts.length > 0 ? (
          <div class="k-field">
            <span class="k-field__label">Effort</span>
            <Segmented<'auto' | EffortLevel>
              label="Effort"
              value={c.effort}
              onChange={(v) => set('effort', v)}
              options={[{ value: 'auto', label: 'Auto' }, ...efforts.map((e) => ({ value: e, label: SHORT_EFFORT[e] ?? effortLabel(e) }))]}
            />
          </div>
        ) : (
          <p class="sd-prefs__hint">This model doesn’t take an effort setting.</p>
        )}
      </section>

      <section class="sd-prefs__section">
        <h3 class="sd-prefs__label">Agents</h3>
        <ChipRow label="Number of agents">
          {AGENT_CHOICES.map((a) => (
            <Chip key={String(a)} selected={c.agents === a} onClick={() => set('agents', a)}>
              {a === 'auto' ? 'Auto' : String(a)}
            </Chip>
          ))}
        </ChipRow>
        <p class="sd-prefs__hint">{c.agents === 'auto' ? 'Claude decides: one builder for small pieces, a director with specialists for bigger ones.' : c.agents === 1 ? 'One agent builds everything.' : `A director plans and ${c.agents - 1} specialists build in parallel.`}</p>
      </section>

      <section class="sd-prefs__section">
        <Toggle label="Allow premium models" description="Let Auto pick Fable/Mythos-class models for big jobs. Higher cost." checked={c.allowPremium} onChange={(v) => set('allowPremium', v)} />
      </section>

      <div class="sd-prefs__foot">
        <Button onClick={() => onDone({ config: c, saveDefault: true })}>Save as default</Button>
        <Button variant="primary" onClick={() => onDone({ config: c, saveDefault: false })}>
          Use for next run
        </Button>
      </div>
    </div>
  );
}
