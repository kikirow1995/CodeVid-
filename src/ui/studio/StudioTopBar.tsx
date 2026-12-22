/** Studio top bar: back, tappable title (rename), live run status, Export and the overflow menu. */
import { useEffect } from 'preact/hooks';
import { ChevronLeft, CircleExclamationPoint, Copy, Ellipsis, FileDown, Pencil, Share, Trash } from 'lucide-preact';
import type { Project } from '../../types';
import { actions } from '../../app/actions';
import { exportJobs, savesToAccount } from '../../app/state';
import { IconButton, confirmDialog, promptDialog } from '../kit';
import { openMenu } from './common/menu';
import { openExportSheet } from './export/ExportSheet';
import { kindLabel } from './lib/run-format';
import { now, retainTicker, useStableComputed } from './lib/reactive';
import { runElapsedMs } from './lib/run-steps';
import { latestRunBrief } from './run-signals';
import { fireAndForget } from './lib/safe';
import { formatClock } from './lib/player-layout';
import { chatJumpRequest, chatScroll } from './store';

function Elapsed({ since }: { since: number }) {
  useEffect(() => retainTicker(), []);
  return <>{formatClock(runElapsedMs({ startedAt: since }, now.value) / 1000)}</>;
}

export function StudioTopBar({ project }: { project: Project }) {
  const brief = latestRunBrief.value;
  const exporting = useStableComputed(
    () => {
      const job = exportJobs.value.find((j) => j.projectId === project.id && j.status === 'running');
      return job ? Math.round(job.progress * 100) : -1;
    },
    (a, b) => a === b,
  ).value;
  const hasFiles = Object.keys(project.files).length > 0;

  const rename = async () => {
    const title = await promptDialog({
      title: 'Rename project',
      label: 'Title',
      initial: project.title,
      confirmLabel: 'Rename',
      validate: (v) => (v.trim() ? (v.trim().length > 80 ? 'Keep it under 80 characters' : null) : 'Enter a title'),
    });
    if (title === null || title.trim() === project.title) return;
    fireAndForget(() => actions.updateProject(project.id, { title: title.trim() }));
  };

  const more = async () => {
    const choice = await openMenu(
      [
        { id: 'rename', label: 'Rename', icon: Pencil },
        { id: 'duplicate', label: 'Duplicate', icon: Copy },
        { id: 'file', label: 'Export project file', icon: FileDown, description: 'Back up or move it to another device (.codevid.json)' },
        { id: 'delete', label: 'Delete project', icon: Trash, danger: true },
      ],
      { title: project.title },
    );
    if (choice === 'rename') return rename();
    if (choice === 'duplicate') {
      fireAndForget(async () => {
        const copy = await actions.duplicateProject(project.id);
        if (copy) actions.navigate({ name: 'studio', projectId: copy.id });
      });
    } else if (choice === 'file') {
      fireAndForget(() => actions.exportProjectFile(project.id));
    } else if (choice === 'delete') {
      const ok = await confirmDialog({
        title: 'Delete this project?',
        message: `“${project.title}” and its files, assets and history will be removed from ${savesToAccount.peek() ? 'your Claude account and all your devices' : 'this device'}. This can’t be undone.`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      actions.haptic('medium');
      fireAndForget(async () => {
        await actions.deleteProject(project.id);
        actions.navigate({ name: 'projects' }, { replace: true });
      });
    }
  };

  const showRun = () => {
    chatScroll.set(project.id, { top: 0, stick: true }); // if the chat tab mounts now, it opens at the latest
    actions.navigate({ name: 'studio', projectId: project.id, tab: 'chat' }, { replace: true });
    chatJumpRequest.value++;
  };

  return (
    <header class="k-topbar sd-topbar">
      <IconButton icon={ChevronLeft} label="Back" onClick={() => actions.back()} />
      <div class="sd-topbar__titles">
        <button type="button" class="sd-topbar__title" onClick={() => void rename()} aria-label={`Rename “${project.title}”`}>
          {project.title || 'Untitled'}
        </button>
        {brief?.active ? (
          <button type="button" class="sd-runpill" onClick={showRun} aria-label={`${brief.label} — show progress`}>
            <span class="sd-runpill__dot" aria-hidden="true" />
            {brief.label}
            <span class="sd-runpill__time">
              <Elapsed since={brief.startedAt} />
            </span>
          </button>
        ) : brief?.failed ? (
          <button type="button" class="sd-runpill sd-runpill--failed" onClick={showRun}>
            <CircleExclamationPoint size={12} aria-hidden="true" />
            Last run failed
          </button>
        ) : (
          <span class="sd-topbar__meta">
            {kindLabel(project.kind)} · {project.aspect}
            {project.durationSec && project.kind !== 'game' ? ` · ${project.durationSec}s` : ''}
          </span>
        )}
      </div>
      {(hasFiles || exporting >= 0) && (
      <button type="button" class="sd-export-btn" onClick={() => openExportSheet(project.id)} aria-label={exporting >= 0 ? `Exporting, ${exporting}%` : 'Export'}>
        {exporting >= 0 ? (
          <>
            <span class="sd-export-btn__ring" style={{ '--p': `${exporting}%` }} aria-hidden="true" />
            {exporting}%
          </>
        ) : (
          <>
            <Share size={16} aria-hidden="true" />
            Export
          </>
        )}
      </button>
      )}
      <IconButton icon={Ellipsis} label="More" onClick={() => void more()} />
    </header>
  );
}
