/** History tab: saved versions (restore) and past runs (expand to their run card). */
import { memo } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ChevronDown, CircleCheck, CircleSlash, CircleX, LoaderCircle, RotateCcwClock } from 'lucide-preact';
import type { ID, Project, ProjectVersion, RunState } from '../../../types';
import { actions } from '../../../app/actions';
import { currentRuns } from '../../../app/state';
import { Badge, Button, EmptyState, confirmDialog, cx, formatRelative } from '../../kit';
import { RunCard } from '../chat/RunCard';
import { changeCount, changeLabel, diffFiles, runHeadline, runMetaLine, versionRows, type VersionRow } from '../lib/history-utils';
import { now, retainTicker, shallowArrayEqual, useStableComputed } from '../lib/reactive';
import { isActiveRun } from '../lib/run-steps';
import { fireAndForget } from '../lib/safe';
import '../chat/chat.css';
import './history.css';

export function HistoryTab({ project, writing }: { project: Project; writing?: boolean }) {
  useEffect(() => retainTicker(), []);
  const rows = useMemo(() => versionRows(project.versions), [project.versions]);
  const runIds = useStableComputed(
    () =>
      currentRuns.value
        .filter((r) => r.projectId === project.id)
        .slice()
        .reverse()
        .map((r) => r.id),
    shallowArrayEqual,
  );
  // Read the ticker so relative times refresh.
  void now.value;

  return (
    <div class="sd-scroll">
      <div class="sd-pad sd-hist">
        <section aria-labelledby="sd-hist-versions">
          <h3 class="sd-section-title" id="sd-hist-versions">
            Versions
          </h3>
          {rows.length ? (
            <ol class="sd-hist__versions">
              {rows.map((row, i) => (
                <VersionItem key={row.version.id} row={row} project={project} latest={i === 0} disabled={!!writing} />
              ))}
            </ol>
          ) : (
            <EmptyState icon={RotateCcwClock} title="No versions yet">
              A version is saved each time Claude changes your project, so you can always go back.
            </EmptyState>
          )}
        </section>

        {runIds.value.length > 0 && (
          <section aria-labelledby="sd-hist-runs" class="sd-hist__runs-section">
            <h3 class="sd-section-title" id="sd-hist-runs">
              Runs
            </h3>
            <ol class="sd-hist__runs">
              {runIds.value.map((id) => (
                <RunItem key={id} runId={id} />
              ))}
            </ol>
          </section>
        )}
      </div>
    </div>
  );
}

function sameAsCurrent(version: ProjectVersion, project: Project): boolean {
  return changeCount(diffFiles(version.files, project.files)) === 0;
}

const VersionItem = memo(function VersionItem({ row, project, latest, disabled }: { row: VersionRow; project: Project; latest: boolean; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const { version, changes } = row;
  const current = sameAsCurrent(version, project);
  const n = changeCount(changes);

  const restore = () =>
    fireAndForget(async () => {
      const ok = await confirmDialog({
        title: 'Restore this version?',
        message: `Your files go back to “${version.label}” from ${formatRelative(version.createdAt)}. The current files are kept as a version, so you can switch back. Assets aren't affected.`,
        confirmLabel: 'Restore',
      });
      if (ok) await actions.restoreVersion(project.id, version.id);
    });

  return (
    <li class={cx('sd-ver', current && 'sd-ver--current', latest && 'sd-ver--latest')}>
      <span class="sd-ver__dot" aria-hidden="true" />
      <div class="sd-ver__body">
        <button type="button" class="sd-ver__main" aria-expanded={open} onClick={() => setOpen(!open)} disabled={row.initial ? false : n === 0}>
          <span class="sd-ver__label">{version.label}</span>
          <span class="sd-ver__meta">
            {changeLabel(row)} · {formatRelative(version.createdAt)}
            {(row.initial || n > 0) && <ChevronDown size={14} class={cx('sd-ver__chev', open && 'sd-ver__chev--open')} aria-hidden="true" />}
          </span>
        </button>
        {open && <FileChangeList row={row} />}
      </div>
      <div class="sd-ver__side">
        {current ? (
          <Badge tone="success">Current</Badge>
        ) : (
          <Button size="sm" onClick={restore} disabled={disabled} title={disabled ? 'Wait for Claude to finish' : undefined}>
            Restore
          </Button>
        )}
      </div>
    </li>
  );
});

function FileChangeList({ row }: { row: VersionRow }) {
  const items = row.initial
    ? Object.keys(row.version.files)
        .sort()
        .map((p) => ({ path: p, sign: '+', kind: 'added' }))
    : [
        ...row.changes.added.map((p) => ({ path: p, sign: '+', kind: 'added' })),
        ...row.changes.modified.map((p) => ({ path: p, sign: '~', kind: 'modified' })),
        ...row.changes.removed.map((p) => ({ path: p, sign: '−', kind: 'removed' })),
      ];
  return (
    <ul class="sd-ver__files">
      {items.map((it) => (
        <li key={it.path} class={`sd-ver__file sd-ver__file--${it.kind}`}>
          <span class="sd-ver__sign" aria-label={it.kind}>
            {it.sign}
          </span>
          <span class="sd-ver__path">{it.path}</span>
        </li>
      ))}
    </ul>
  );
}

function statusIcon(run: RunState) {
  if (isActiveRun(run)) return <LoaderCircle size={18} class="sd-spin sd-hrun__icon sd-hrun__icon--active" aria-label="Running" />;
  if (run.status === 'done') return <CircleCheck size={18} class="sd-hrun__icon sd-hrun__icon--done" aria-label="Done" />;
  if (run.status === 'cancelled') return <CircleSlash size={18} class="sd-hrun__icon" aria-label="Cancelled" />;
  return <CircleX size={18} class="sd-hrun__icon sd-hrun__icon--error" aria-label="Failed" />;
}

function RunItem({ runId }: { runId: ID }) {
  const [open, setOpen] = useState(false);
  // Only the brief (not the streamed text) drives this row; the expanded card subscribes on its own.
  const brief = useStableComputed(
    () => {
      const run = currentRuns.value.find((r) => r.id === runId);
      if (!run) return null;
      return {
        run,
        key: `${run.status}|${run.summary?.length ?? 0}|${run.error ?? ''}|${run.endedAt ?? 0}|${run.costUsd ?? ''}`,
      };
    },
    (a, b) => a?.key === b?.key,
  );
  const b = brief.value;
  if (!b) return null;
  const { run } = b;
  return (
    <li class={cx('sd-hrun', open && 'sd-hrun--open')}>
      <button type="button" class="sd-hrun__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {statusIcon(run)}
        <span class="sd-hrun__text">
          <span class="sd-hrun__title">{runHeadline(run)}</span>
          <span class="sd-hrun__meta">
            {formatRelative(run.startedAt)} · {runMetaLine(run, now.peek())}
          </span>
        </span>
        <ChevronDown size={18} class={cx('sd-hrun__chev', open && 'sd-hrun__chev--open')} aria-hidden="true" />
      </button>
      {open && (
        <div class="sd-hrun__card">
          <RunCard runId={runId} summarized={false} defaultOpen />
        </div>
      )}
    </li>
  );
}
