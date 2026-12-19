/**
 * A run's live activity card: step track + elapsed time, router decision, plan, per-agent rows,
 * pending media, QA, learned shortcuts, tokens/cost, Cancel/Retry. Subscribes to its own run only.
 */
import { memo } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { useComputed } from '@preact/signals';
import { Ban, Check, ChevronDown, ChevronRight, CircleCheck, CircleX, Coins, ImagePlus, ListChecks, RotateCw, Zap } from 'lucide-preact';
import type { AssetMeta, ID, RunDecision, RunPlan, RunState } from '../../../types';
import { actions } from '../../../app/actions';
import { activeModels, currentProject, runs, settings } from '../../../app/state';
import { Button, Markdown, ProgressBar, Spinner, cx, formatCost, formatTokens, pluralize } from '../../kit';
import { useShortcutTitles } from '../../shortcuts/useShortcutTitles';
import { decisionNeeds, decisionSummary, kindLabel, ROLE_LABELS } from '../lib/run-format';
import { deriveSteps, isActiveRun, runElapsedMs, statusLabel, statusTone, type RunStep } from '../lib/run-steps';
import { now, retainTicker } from '../lib/reactive';
import { formatClock } from '../lib/player-layout';
import { fireAndForget } from '../lib/safe';
import { expandedRuns, toggleRunExpanded } from '../store';
import { AgentRow } from './AgentRow';
import { QaSection } from './QaSection';
import { ROLE_ICONS } from './icons';

interface Props {
  runId: ID;
  /** The run's summary is shown as an assistant message below the card. */
  summarized: boolean;
  /** Expanded unless the user collapsed it (latest/active runs). */
  defaultOpen: boolean;
}

export function RunCard({ runId, summarized, defaultOpen }: Props) {
  const run = useComputed(() => runs.value[runId]).value;
  const expandedOverride = expandedRuns.value[runId];
  if (!run) return null;
  const active = isActiveRun(run);
  const open = active || (expandedOverride ?? defaultOpen);
  return (
    <article class={cx('sd-run', `sd-run--${run.status}`, !open && 'sd-run--collapsed')} aria-label={`Run: ${statusLabel(run.status)}`}>
      <RunHeader run={run} open={open} onToggle={active ? undefined : () => toggleRunExpanded(runId, !open)} />
      {open && <RunBody run={run} summarized={summarized} />}
    </article>
  );
}

interface HeaderProps {
  run: RunState;
  open: boolean;
  onToggle?: () => void;
}

/** Streamed text changes the run ~10×/s; the header only depends on status, timing and cost (the clock ticks itself). */
const RunHeader = memo(
  RunHeaderImpl,
  (a: HeaderProps, b: HeaderProps) =>
    a.open === b.open &&
    !a.onToggle === !b.onToggle &&
    a.run.id === b.run.id &&
    a.run.status === b.run.status &&
    a.run.startedAt === b.run.startedAt &&
    a.run.endedAt === b.run.endedAt &&
    a.run.costUsd === b.run.costUsd,
);

function RunHeaderImpl({ run, open, onToggle }: HeaderProps) {
  const active = isActiveRun(run);
  const tone = statusTone(run.status);
  const Icon = run.status === 'done' ? CircleCheck : run.status === 'error' ? CircleX : run.status === 'cancelled' ? Ban : null;
  const head = (
    <>
      <span class={cx('sd-run__status', `sd-run__status--${tone}`)}>
        {active ? <span class="sd-run__pulse" aria-hidden="true" /> : Icon ? <Icon size={16} aria-hidden="true" /> : null}
        {statusLabel(run.status)}
      </span>
      <span class="sd-run__elapsed">
        <RunClock run={run} />
      </span>
      {!active && run.costUsd !== undefined && <span class="sd-run__cost">{formatCost(run.costUsd)}</span>}
      <span class="sd-run__grow" />
    </>
  );
  return (
    <header class="sd-run__head">
      {onToggle ? (
        <button type="button" class="sd-run__toggle" onClick={onToggle} aria-expanded={open}>
          {head}
          {open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
        </button>
      ) : (
        <div class="sd-run__toggle">{head}</div>
      )}
      {active && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            actions.haptic('medium');
            actions.cancelRun(run.id);
          }}
        >
          Cancel
        </Button>
      )}
    </header>
  );
}

function RunClock({ run }: { run: RunState }) {
  const active = isActiveRun(run);
  useEffect(() => (active ? retainTicker() : undefined), [active]);
  const t = active ? now.value : run.endedAt ?? run.startedAt;
  return <>{formatClock(runElapsedMs(run, Math.max(t, run.startedAt)) / 1000)}</>;
}

function RunBody({ run, summarized }: { run: RunState; summarized: boolean }) {
  const showThinking = settings.value.ui.showThinking;
  const models = activeModels.value;
  const steps = deriveSteps(run);
  const tokens = run.usage.input + run.usage.output + run.usage.cacheRead + run.usage.cacheWrite;
  return (
    <div class="sd-run__body">
      <StepTrack steps={steps} />
      {run.decision && <Decision decision={run.decision} />}
      {run.plan && <Plan plan={run.plan} statuses={taskStatuses(run)} />}
      {run.agents.length > 0 && (
        <ul class="sd-agents" aria-label="Agents">
          {run.agents
            .filter((a) => a.role !== 'router' || a.text || a.toolCalls.length)
            .map((a) => (
              <AgentRow key={a.id} agent={a} showThinking={showThinking} models={models} />
            ))}
        </ul>
      )}
      {(run.pendingMedia > 0 || isActiveRun(run)) && <PendingMedia projectId={run.projectId} count={run.pendingMedia} />}
      {run.qa && <QaSection qa={run.qa} />}
      {run.learnedShortcuts.length > 0 && <Learned ids={run.learnedShortcuts} />}
      {run.status === 'error' && run.error && <RunError run={run} />}
      {!summarized && run.summary && run.status !== 'error' && (
        <div class="sd-run__summary">
          <Markdown text={run.summary} />
        </div>
      )}
      <RunFooter tokens={tokens} cacheRead={run.usage.cacheRead} cost={run.costUsd} estimate={isActiveRun(run)} />
    </div>
  );
}

// ───────────── step track ─────────────

const stepsSignature = (steps: readonly RunStep[]) => steps.map((s) => `${s.id}:${s.state}:${s.label}`).join('|');

const StepTrack = memo(
  function StepTrack({ steps }: { steps: RunStep[] }) {
    return (
      <ol class="sd-steps" aria-label="Progress">
        {steps.map((s) => (
          <li key={s.id} class={cx('sd-step', `sd-step--${s.state}`)} aria-current={s.state === 'active' ? 'step' : undefined}>
            <span class="sd-step__bar" aria-hidden="true" />
            <span class="sd-step__label">{s.label}</span>
          </li>
        ))}
      </ol>
    );
  },
  (a, b) => stepsSignature(a.steps) === stepsSignature(b.steps),
);

// ───────────── decision ─────────────

const Decision = memo(
  function Decision({ decision }: { decision: RunDecision }) {
    const [open, setOpen] = useState(false);
    const models = activeModels.value;
    const summary = decisionSummary(decision, models);
    const needs = decisionNeeds(decision);
    return (
      <div class="sd-decision">
        <div class="sd-decision__chips">
          <span class={cx('sd-tag', 'sd-tag--wrap', summary.auto && 'sd-tag--accent')}>{summary.text}</span>
          <span class="sd-tag">{kindLabel(decision.kind)}</span>
          <span class="sd-tag">{decision.complexity}</span>
          {needs.map((n) => (
            <span key={n} class="sd-tag sd-tag--soft">
              {n}
            </span>
          ))}
        </div>
        {decision.reasoning && (
          <>
            <button type="button" class="sd-agent__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              Why this setup?
            </button>
            {open && <p class="sd-decision__why">{decision.reasoning}</p>}
          </>
        )}
      </div>
    );
  },
  (a, b) => a.decision.leadModel === b.decision.leadModel && a.decision.agents === b.decision.agents && a.decision.leadEffort === b.decision.leadEffort && a.decision.reasoning === b.decision.reasoning && a.decision.workerModel === b.decision.workerModel,
);

// ───────────── plan ─────────────

/** Status of the agent working on each plan task (matched by id, then title), joined for cheap memo checks. */
function taskStatuses(run: RunState): string {
  const tasks = run.plan?.tasks ?? [];
  return tasks
    .map((t) => run.agents.find((a) => a.id === t.id || a.id.endsWith(`:${t.id}`) || a.title === t.title)?.status ?? '')
    .join(',');
}

const Plan = memo(
  function Plan({ plan, statuses }: { plan: RunPlan; statuses: string }) {
    const [open, setOpen] = useState(true);
    const status = statuses.split(',');
    return (
      <section class="sd-plan">
        <button type="button" class="sd-plan__head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ListChecks size={16} aria-hidden="true" />
          <span class="sd-plan__title">{plan.title || 'Plan'}</span>
          <span class="sd-plan__count">{pluralize(plan.tasks.length, 'task')}</span>
          {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
        </button>
        {open && (
          <>
            {plan.summary && <p class="sd-plan__summary">{plan.summary}</p>}
            <ol class="sd-plan__tasks">
              {plan.tasks.map((t, i) => {
                const Icon = ROLE_ICONS[t.role] ?? ListChecks;
                const st = status[i];
                return (
                  <li key={t.id} class={cx('sd-task', st && `sd-task--${st}`)}>
                    <span class="sd-task__icon" aria-hidden="true">
                      {st === 'done' ? <Check size={13} /> : st === 'running' ? <Spinner size={11} label="" /> : st === 'error' ? <CircleX size={13} /> : <Icon size={13} />}
                    </span>
                    <span class="sd-task__title">{t.title}</span>
                    <span class="sd-task__role">{ROLE_LABELS[t.role] ?? t.role}</span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </section>
    );
  },
  (a, b) => a.plan.title === b.plan.title && a.plan.summary === b.plan.summary && a.plan.tasks.length === b.plan.tasks.length && a.statuses === b.statuses,
);

// ───────────── pending media ─────────────

const PendingMedia = memo(PendingMediaImpl);

function PendingMediaImpl({ projectId, count }: { projectId: ID; count: number }) {
  const pending = useComputed(() => {
    const p = currentProject.value;
    return p && p.id === projectId ? p.assets.filter((a) => a.status === 'pending') : [];
  }).value;
  if (!pending.length && !count) return null;
  return (
    <section class="sd-media" aria-label="Media being generated">
      <div class="sd-media__head">
        <ImagePlus size={16} aria-hidden="true" />
        Generating {pluralize(Math.max(count, pending.length), 'asset')}
      </div>
      {pending.map((a) => (
        <PendingItem key={a.id} asset={a} />
      ))}
    </section>
  );
}

function PendingItem({ asset }: { asset: AssetMeta }) {
  return (
    <div class="sd-media__item">
      <div class="sd-media__line">
        <span class="sd-media__name">{asset.name}</span>
        {asset.provider && <span class="sd-media__provider">{asset.provider.split(':')[0]}</span>}
      </div>
      <ProgressBar label={`Generating ${asset.name}`} />
    </div>
  );
}

// ───────────── learned shortcuts ─────────────

function Learned({ ids }: { ids: ID[] }) {
  const titles = useShortcutTitles(ids);
  return (
    <section class="sd-learned" aria-label="Learned shortcuts">
      <span class="sd-learned__label">
        <Zap size={14} aria-hidden="true" />
        Learned
      </span>
      <div class="sd-learned__chips">
        {ids.map((id) => (
          <button key={id} type="button" class="sd-learned__chip" onClick={() => actions.navigate({ name: 'shortcuts', shortcutId: id })}>
            {titles[id] ?? 'Shortcut'}
          </button>
        ))}
      </div>
    </section>
  );
}

// ───────────── error & footer ─────────────

function RunError({ run }: { run: RunState }) {
  const retry = () => {
    const r = run.request;
    actions.haptic('light');
    fireAndForget(() => actions.startRun({ prompt: r.prompt, kind: r.kind, style: r.style, aspect: r.aspect, durationSec: r.durationSec, attachments: r.attachments, prefs: r.prefs }));
  };
  return (
    <div class="sd-run__error" role="alert">
      <p>{run.error}</p>
      <Button size="sm" icon={RotateCw} onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

interface FooterProps {
  tokens: number;
  cacheRead: number;
  cost: number | undefined;
  /** Still running: the cost is an estimate. */
  estimate: boolean;
}

const RunFooter = memo(function RunFooter({ tokens, cacheRead, cost, estimate }: FooterProps) {
  if (!tokens && cost === undefined) return null;
  return (
    <footer class="sd-run__foot">
      <Coins size={13} aria-hidden="true" />
      <span>{formatTokens(tokens)} tokens</span>
      {cacheRead > 0 && <span class="sd-muted">· {formatTokens(cacheRead)} cached</span>}
      {cost !== undefined && (
        <span>
          · {estimate ? '~' : ''}
          {formatCost(cost)}
        </span>
      )}
    </footer>
  );
});
