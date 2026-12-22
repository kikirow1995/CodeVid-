/** Per-project actions: open, rename, duplicate, export, delete. */
import type { LucideIcon } from 'lucide-preact';
import { Copy, FileDown, Pencil, Play, Trash2 } from 'lucide-preact';
import { actions } from '../../app/actions';
import { activeRuns, savesToAccount } from '../../app/state';
import type { ProjectSummary } from '../../types';
import { confirmDialog, cx, formatRelative, openSheet, pluralize, promptDialog } from '../kit';
import { attempt, tick } from '../shell/guard';
import { openStudio } from '../shell/navigation';
import { markFresh } from './fresh';
import { kindIcon, kindLabel } from './kinds';

type MenuChoice = 'open' | 'rename' | 'duplicate' | 'export' | 'delete';

const ITEMS: { id: MenuChoice; label: string; icon: LucideIcon; danger?: boolean }[] = [
  { id: 'open', label: 'Open in studio', icon: Play },
  { id: 'rename', label: 'Rename', icon: Pencil },
  { id: 'duplicate', label: 'Duplicate', icon: Copy },
  { id: 'export', label: 'Export project file', icon: FileDown },
  { id: 'delete', label: 'Delete', icon: Trash2, danger: true },
];

function MenuBody({ p, close }: { p: ProjectSummary; close: (c: MenuChoice | null) => void }) {
  const Icon = kindIcon(p.kind, p.aspect);
  return (
    <div class="pj-menu">
      <div class="pj-menu__head">
        <span class="pj-menu__thumb">{p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Icon size={20} aria-hidden="true" />}</span>
        <span class="pj-menu__meta">
          {kindLabel(p.kind, p.aspect)} · {p.aspect} · {pluralize(p.fileCount, 'file')}
          {p.assetCount ? ` · ${pluralize(p.assetCount, 'asset')}` : ''}
          <br />
          Edited {formatRelative(p.updatedAt)}
        </span>
      </div>
      <div class="k-list" role="menu" aria-label={`${p.title} actions`}>
        {ITEMS.map((item) => (
          <button key={item.id} type="button" role="menuitem" class={cx('k-list-item', item.danger && 'pj-menu__danger')} onClick={() => close(item.id)}>
            <item.icon size={20} aria-hidden="true" />
            <span class="k-list-item__main">
              <span class="k-list-item__title">{item.label}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export async function openProjectMenu(p: ProjectSummary): Promise<void> {
  const choice = await openSheet<MenuChoice | null>((close) => <MenuBody p={p} close={close} />, { title: p.title || 'Untitled project', dismissValue: null });
  switch (choice) {
    case 'open':
      await openStudio(p.id);
      return;
    case 'rename':
      return rename(p);
    case 'duplicate':
      return duplicate(p);
    case 'export':
      await attempt(() => actions.exportProjectFile(p.id), "Couldn't export the project");
      return;
    case 'delete':
      return remove(p);
    case null:
      return;
  }
}

async function rename(p: ProjectSummary) {
  const title = await promptDialog({
    title: 'Rename project',
    label: 'Name',
    initial: p.title,
    confirmLabel: 'Rename',
    validate: (v) => (v.trim() ? (v.trim().length > 120 ? 'Keep it under 120 characters' : null) : 'Enter a name'),
  });
  if (title === null || title.trim() === p.title) return;
  await attempt(() => actions.updateProject(p.id, { title: title.trim() }), "Couldn't rename the project");
}

async function duplicate(p: ProjectSummary) {
  // duplicateProject toasts the outcome itself; the new card is highlighted in the grid.
  const copy = await attempt(() => actions.duplicateProject(p.id), "Couldn't duplicate the project");
  if (!copy) return;
  tick('success');
  markFresh(copy.id);
}

async function remove(p: ProjectSummary) {
  const running = activeRuns.value.filter((r) => r.projectId === p.id);
  const ok = await confirmDialog({
    title: `Delete "${p.title || 'Untitled project'}"?`,
    message: `${running.length ? 'Its build will be stopped. ' : ''}The project, its files and generated media are removed from ${savesToAccount.peek() ? 'your Claude account and all your devices' : 'this device'}. This can't be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  // deleteProject stops the project's builds and toasts the outcome.
  tick('medium');
  await attempt(() => actions.deleteProject(p.id), "Couldn't delete the project");
}
