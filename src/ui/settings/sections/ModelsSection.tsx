/** Models & agents: model (Auto or a listed model), effort, team size, premium and refusal fallback. */
import { ChevronRight, Cpu, RefreshCw, TriangleAlert, Users } from 'lucide-preact';
import { clampEffort, effortChoices } from '../../../claude';
import { actions } from '../../../app/actions';
import { activeModels, connectionState, models, modelsState, online, settings } from '../../../app/state';
import type { EffortLevel, ModelInfo } from '../../../types';
import { Badge, Button, Chip, ChipRow, cx, formatRelative, openSheet, Slider } from '../../kit';
import { attempt, tick } from '../../shell/guard';
import { agentsExplanation, EFFORT_HINTS } from '../catalog';
import { findModel, formatContext, formatPrice, groupModels, isPremium } from '../model-groups';
import { Group, Note, Panel, Row, ToggleRow } from '../parts';
import { saveSettings, useDraftValue } from '../save';

const AUTO_SUMMARY = 'Haiku for quick helpers, Sonnet for most builds, Opus for big productions.';

/** Prices matter only when paying per token (API key mode). */
const showPrices = () => settings.value.connection.mode === 'api';

function metaFor(m: ModelInfo, withPrice: boolean): string {
  return [formatContext(m.maxInputTokens), withPrice ? formatPrice(m.pricing) : null].filter(Boolean).join(' · ');
}

export function ModelsSection() {
  return (
    <Group id="models" icon={Cpu} title="Models & agents" lead="Auto picks the right model, effort and team for each job. Override anything here.">
      <Panel>
        <ModelRow />
        <SourceRow />
      </Panel>
      <Panel>
        <EffortRow />
      </Panel>
      <Panel>
        <AgentsRows />
      </Panel>
      <Panel>
        <PremiumRows />
      </Panel>
    </Group>
  );
}

// ───────────── model ─────────────

function ModelRow() {
  const chosen = settings.value.run.model;
  const model = chosen === 'auto' ? undefined : findModel(models.value, chosen);
  const missing = chosen !== 'auto' && (!model || model.lifecycle === 'retired');
  const title = chosen === 'auto' ? 'Auto: best for each task' : (model?.displayName ?? chosen);
  const sub = chosen === 'auto' ? AUTO_SUMMARY : missing ? "This model isn't available any more, so builds use Auto." : metaFor(model!, showPrices());

  return (
    <div class="st-row st-row--stack">
      <span class="st-row__label" id="st-model-label">
        Model
      </span>
      <button type="button" class="st-picker" aria-labelledby="st-model-label st-model-value" onClick={() => void pickModel()}>
        <span class="st-picker__text" id="st-model-value">
          <span class="st-picker__title">
            {title}
            {model?.lifecycle === 'deprecated' && <Badge tone="warn">Retiring soon</Badge>}
            {missing && <Badge tone="danger">Unavailable</Badge>}
          </span>
          <span class="st-picker__sub">{sub}</span>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

async function pickModel(): Promise<void> {
  const current = settings.peek().run.model;
  const picked = await openSheet<string | null>((close) => <ModelPicker current={current} onPick={close} />, { title: 'Model', dismissValue: null });
  if (picked && picked !== current) {
    tick('light');
    saveSettings({ run: { model: picked } });
  }
}

function ModelPicker({ current, onPick }: { current: string; onPick: (id: string) => void }) {
  const groups = groupModels(activeModels.value);
  const withPrice = showPrices();
  return (
    <div class="st-models" role="radiogroup" aria-label="Model">
      <ModelOption id="auto" title="Auto: best for each task" sub={AUTO_SUMMARY} selected={current === 'auto'} onPick={onPick} recommended />
      {groups.map((g) => (
        <div class="st-models__group" role="group" aria-labelledby={`st-family-${g.family}`} key={g.family}>
          <div class="st-models__family">
            <strong id={`st-family-${g.family}`}>{g.label}</strong>
            {g.blurb && <span>{g.blurb}</span>}
          </div>
          {g.models.map((m) => (
            <ModelOption
              key={m.id}
              id={m.id}
              title={m.displayName}
              sub={metaFor(m, withPrice) || m.id}
              selected={current === m.id}
              onPick={onPick}
              newest={m.id === g.newestId}
              deprecated={m.lifecycle === 'deprecated'}
              premium={isPremium(m)}
            />
          ))}
        </div>
      ))}
      {groups.length === 0 && <p class="st-models__empty">No models listed yet. Connect Claude and tap Refresh.</p>}
    </div>
  );
}

function ModelOption({
  id,
  title,
  sub,
  selected,
  onPick,
  newest,
  deprecated,
  premium,
  recommended,
}: {
  id: string;
  title: string;
  sub: string;
  selected: boolean;
  onPick: (id: string) => void;
  newest?: boolean;
  deprecated?: boolean;
  premium?: boolean;
  recommended?: boolean;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} class={cx('st-model', selected && 'st-model--selected')} onClick={() => onPick(id)}>
      <span class="st-model__radio" aria-hidden="true" />
      <span class="st-model__text">
        <span class="st-model__title">
          {title}
          {recommended && <Badge tone="accent">Recommended</Badge>}
          {newest && <Badge tone="teal">Newest</Badge>}
          {premium && <Badge tone="warn">Premium</Badge>}
          {deprecated && <Badge>Retiring</Badge>}
        </span>
        <span class="st-model__sub">{sub}</span>
      </span>
    </button>
  );
}

function SourceRow() {
  const ms = modelsState.value;
  const conn = connectionState.value;
  const s = settings.value;
  const canRefresh = !!s.connection.apiKey && online.value && conn.status !== 'missing';
  const loading = ms.status === 'loading';
  let text: string;
  if (ms.source === 'api') text = ms.fetchedAt ? `Live list from Anthropic · updated ${formatRelative(ms.fetchedAt)}` : 'Live list from Anthropic';
  else if (s.connection.mode === 'claude-app') text = "Auto always gets Claude's newest models. The ones to pick by hand come from a built-in list.";
  else if (!s.connection.apiKey) text = 'Built-in list · add an API key to see every model on your account';
  else text = 'Built-in list';

  return (
    <>
      <Row label={<span class="st-source">{text}</span>}>
        {s.connection.mode === 'api' && (
          <Button
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            loading={loading}
            disabled={!canRefresh}
            onClick={() => void attempt(() => actions.refreshModels(true), "Couldn't refresh the model list")}
          >
            Refresh
          </Button>
        )}
      </Row>
      {ms.status === 'error' && ms.error && (
        <div class="st-row st-row--status">
          <Note icon={TriangleAlert} tone="warn">
            {ms.error}
          </Note>
        </div>
      )}
    </>
  );
}

// ───────────── effort ─────────────

function EffortRow() {
  const run = settings.value.run;
  const model = run.model === 'auto' ? undefined : findModel(models.value, run.model);
  const levels = effortChoices(models.value, run.model);
  const unsupported = !!model && model.efforts.length === 0;
  const effective = run.effort !== 'auto' && model ? clampEffort(model, run.effort) : undefined;
  const hint = EFFORT_HINTS[run.effort]?.hint ?? '';
  const set = (effort: 'auto' | EffortLevel) => {
    if (effort === run.effort) return;
    tick('light');
    saveSettings({ run: { effort } });
  };

  return (
    <>
      <Row label="Effort" hint={unsupported ? `${model!.displayName} doesn't use effort levels.` : hint} stack>
        <ChipRow wrap label="Effort">
          <Chip selected={run.effort === 'auto'} onClick={() => set('auto')} disabled={unsupported}>
            {EFFORT_HINTS.auto.label}
          </Chip>
          {levels.map((level) => (
            <Chip key={level} selected={run.effort === level} onClick={() => set(level)}>
              {EFFORT_HINTS[level]?.label ?? level}
            </Chip>
          ))}
        </ChipRow>
      </Row>
      {model && run.effort !== 'auto' && effective !== run.effort && !unsupported && (
        <div class="st-row st-row--status">
          <Note icon={TriangleAlert} tone="warn">
            {model.displayName} doesn't offer {EFFORT_HINTS[run.effort].label}; it will use {effective ? EFFORT_HINTS[effective].label : 'its default'}.
          </Note>
        </div>
      )}
    </>
  );
}

// ───────────── agents ─────────────

const DEFAULT_MANUAL_AGENTS = 3;

function AgentsRows() {
  const agents = settings.value.run.agents;
  const auto = agents === 'auto';
  const [count, setCount] = useDraftValue<number>(auto ? DEFAULT_MANUAL_AGENTS : agents, (n) => saveSettings({ run: { agents: n } }));
  return (
    <>
      <ToggleRow
        label="Team size: automatic"
        description="Claude decides how many agents a project needs."
        checked={auto}
        onChange={(on) => saveSettings({ run: { agents: on ? 'auto' : count } })}
      />
      {!auto && (
        <div class="st-row st-row--stack">
          <Slider label="Agents" value={count} min={1} max={8} onChange={setCount} format={(n) => (n === 1 ? '1 agent' : `${n} agents`)} />
        </div>
      )}
      <div class="st-row st-row--status">
        <Note icon={Users}>{agentsExplanation(auto ? 'auto' : count)}</Note>
      </div>
    </>
  );
}

// ───────────── premium & fallback ─────────────

function PremiumRows() {
  const run = settings.value.run;
  const premium = activeModels.value.filter(isPremium);
  const priced = premium.find((m) => m.pricing);
  const price = priced && showPrices() ? formatPrice(priced.pricing) : null;
  return (
    <>
      <ToggleRow
        label="Allow premium models"
        description="Lets Auto use Fable or Mythos-class models for the hardest productions."
        checked={run.allowPremium}
        onChange={(v) => saveSettings({ run: { allowPremium: v } })}
      />
      {run.allowPremium && (
        <div class="st-row st-row--status">
          <Note icon={TriangleAlert} tone="warn">
            Premium models cost several times more per token{price ? ` (${priced!.displayName}: ${price})` : ''}. A big build can use millions of tokens.
          </Note>
        </div>
      )}
      <ToggleRow
        label="Refusal fallback"
        description="If a model declines a request, retry it on a fallback model where supported."
        checked={run.refusalFallback}
        onChange={(v) => saveSettings({ run: { refusalFallback: v } })}
      />
    </>
  );
}
