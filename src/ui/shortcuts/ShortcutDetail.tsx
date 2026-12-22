/** One shortcut: what it is, when Claude uses it, its content, versions and stats, with every action. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Archive, ArchiveArrowUp, Check, ChevronDown, ChevronLeft, CopyPlus, Ellipsis, FileCode2, Pencil, Play, RotateCcwClock, Trash, TriangleExclamationPoint } from 'lucide-preact';
import type { Shortcut } from '../../types';
import { actions } from '../../app/actions';
import { Badge, Button, CodeBlock, EmptyState, IconButton, Markdown, Skeleton, cx, formatBytes, formatRelative } from '../kit';
import { openMenu, type MenuItem } from '../studio/common/menu';
import { library, libraryStatus } from './library-store';
import { openShortcut } from './LibraryView';
import { deleteShortcut, duplicateShortcut, isImportedProposal, proposalTarget, restoreVersion, setStatus, startFromTemplate } from './shortcut-actions';
import { openShortcutEditor } from './ShortcutEditor';
import { contentMode, originLabel, shortcutKindLabel, winRate } from './shortcut-utils';
import './shortcuts.css';

function back(): void {
  actions.back();
}

export function ShortcutDetail({ id }: { id: string }) {
  const s = library.value.find((x) => x.id === id || x.name === id);
  const status = libraryStatus.value;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  if (!s) {
    if (status === 'error' || status === 'ready') {
      return (
        <div class="sc-screen">
          <DetailHeader title="Shortcut" />
          <main class="sc-main">
            <EmptyState
              icon={TriangleExclamationPoint}
              title="This shortcut isn’t in your library"
              action={
                <Button variant="primary" onClick={() => actions.navigate({ name: 'shortcuts' }, { replace: true })}>
                  Open the library
                </Button>
              }
            >
              It may have been deleted, or merged into another one.
            </EmptyState>
          </main>
        </div>
      );
    }
    return (
      <div class="sc-screen" aria-busy="true">
        <DetailHeader title="" />
        <main class="sc-main sc-detail">
          <Skeleton width="40%" height={14} />
          <Skeleton width="80%" height={30} />
          <Skeleton width="100%" height={14} />
          <Skeleton width="100%" height={180} radius={12} />
        </main>
      </div>
    );
  }
  return <Detail s={s} />;
}

function DetailHeader({ title, onMore, onEdit }: { title: string; onMore?(): void; onEdit?(): void }) {
  return (
    <header class="sc-header sc-header--detail">
      <IconButton icon={ChevronLeft} label="Back" onClick={back} />
      <span class="sc-header__crumb">{title}</span>
      {onEdit && <IconButton icon={Pencil} label="Edit" onClick={onEdit} />}
      {onMore && <IconButton icon={Ellipsis} label="More actions" onClick={onMore} />}
    </header>
  );
}

type DetailAction = 'edit' | 'duplicate' | 'archive' | 'unarchive' | 'approve' | 'delete';

function Detail({ s }: { s: Shortcut }) {
  const target = proposalTarget(s);
  const mode = contentMode(s.kind);
  const rate = winRate(s.stats);

  const edit = async () => {
    const res = await openShortcutEditor({ shortcut: s });
    if (res && res.shortcut.id !== s.id) openShortcut(res.shortcut);
  };

  const run = async (a: DetailAction) => {
    switch (a) {
      case 'edit':
        return edit();
      case 'duplicate': {
        const copy = await duplicateShortcut(s);
        if (copy) openShortcut(copy);
        return;
      }
      case 'approve': {
        const saved = await setStatus(s, 'active');
        // Approving a proposed update folds it into the shortcut it updates.
        if (saved && saved.id !== s.id) actions.navigate({ name: 'shortcuts', shortcutId: saved.id }, { replace: true });
        return;
      }
      case 'archive':
        await setStatus(s, 'archived');
        return;
      case 'unarchive':
        await setStatus(s, 'active');
        return;
      case 'delete':
        if (await deleteShortcut(s)) actions.navigate({ name: 'shortcuts' }, { replace: true });
        return;
    }
  };

  const more = async () => {
    const items: MenuItem<DetailAction>[] = [
      { id: 'edit', label: 'Edit', icon: Pencil },
      { id: 'duplicate', label: 'Duplicate', icon: CopyPlus, description: 'Make your own variation' },
    ];
    if (s.status === 'pending') items.push({ id: 'approve', label: 'Approve', icon: Check });
    if (s.status === 'archived') items.push({ id: 'unarchive', label: 'Unarchive', icon: ArchiveArrowUp, description: 'Claude can use it again' });
    else items.push({ id: 'archive', label: 'Archive', icon: Archive, description: 'Hide it from Claude without deleting it' });
    items.push({ id: 'delete', label: 'Delete', icon: Trash, danger: true });
    const choice = await openMenu(items, { title: s.title });
    if (choice) await run(choice);
  };

  const prettyContent = useMemo(() => {
    if (mode !== 'json') return s.content;
    try {
      return JSON.stringify(JSON.parse(s.content), null, 2);
    } catch {
      return s.content;
    }
  }, [s.content, mode]);

  return (
    <div class="sc-screen">
      <DetailHeader title={shortcutKindLabel(s.kind)} onEdit={() => void edit()} onMore={() => void more()} />
      <main class="sc-main sc-detail">
        <div class="sc-detail__badges">
          <Badge>{shortcutKindLabel(s.kind)}</Badge>
          <Badge tone={s.createdBy === 'ai' ? 'teal' : s.createdBy === 'user' ? 'accent' : 'neutral'}>{originLabel(s.createdBy)}</Badge>
          {s.status === 'pending' && <Badge tone="warn">Needs review</Badge>}
          {s.status === 'archived' && <Badge>Archived</Badge>}
          <span class="sc-detail__version">v{s.version}</span>
        </div>
        <h1 class="sc-detail__title">{s.title}</h1>
        <p class="sc-detail__desc">{s.description}</p>
        <code class="sc-detail__name">{s.kind === 'code' ? `CV.lib.${target ?? s.name}(…)` : target ?? s.name}</code>

        {s.status === 'pending' && (
          <div class="sc-review" role="region" aria-label="Review">
            <p>
              {target
                ? isImportedProposal(s)
                  ? `This came with a file you imported and would replace “${target}”${s.kind === 'code' ? ' in every project that uses it. Read the code before you approve it' : ''}. The old version stays in its history.`
                  : `Claude proposes this as an update to “${target}”. Approving replaces its content; the old version stays in its history.`
                : 'Claude learned this while working. Approve it to let Claude use it in future runs.'}
            </p>
            <div class="sc-review__actions">
              <Button variant="primary" icon={Check} onClick={() => void run('approve')}>
                Approve
              </Button>
              <Button icon={Archive} onClick={() => void run('archive')}>
                Archive
              </Button>
            </div>
          </div>
        )}
        {s.status === 'archived' && (
          <div class="sd-banner">
            <Archive size={18} aria-hidden="true" />
            <span class="sd-banner__text">Archived: Claude doesn’t see it.</span>
            <Button size="sm" onClick={() => void run('unarchive')}>
              Unarchive
            </Button>
          </div>
        )}

        {s.kind === 'template' && s.status !== 'archived' && (
          <Button variant="primary" size="lg" block icon={Play} onClick={() => void startFromTemplate(s)}>
            Start a project from this template
          </Button>
        )}

        <dl class="sc-stats">
          <div>
            <dt>Uses</dt>
            <dd>{s.stats.uses}</dd>
          </div>
          <div>
            <dt>Win rate</dt>
            <dd>{rate === undefined ? '—' : `${Math.round(rate * 100)}%`}</dd>
          </div>
          <div>
            <dt>Last used</dt>
            <dd>{s.stats.lastUsedAt ? formatRelative(s.stats.lastUsedAt) : 'Never'}</dd>
          </div>
        </dl>

        <section class="sc-block">
          <h2 class="sc-block__title">When Claude uses it</h2>
          <p class="sc-block__text">{s.whenToUse || 'Whenever it fits the request.'}</p>
          {s.tags.length > 0 && (
            <ul class="sc-tags" aria-label="Tags">
              {s.tags.map((t) => (
                <li key={t}>#{t}</li>
              ))}
            </ul>
          )}
        </section>

        {s.params && (
          <section class="sc-block">
            <h2 class="sc-block__title">Parameters</h2>
            <pre class="sc-params">{s.params}</pre>
          </section>
        )}

        {s.content.trim() && (
          <section class="sc-block">
            <h2 class="sc-block__title">{s.kind === 'code' ? 'Code' : s.kind === 'style' ? 'Style' : s.kind === 'template' ? 'About this template' : 'Content'}</h2>
            {mode === 'markdown' ? (
              <div class="sc-markdown">
                <Markdown text={s.content} />
              </div>
            ) : (
              <CodeBlock code={prettyContent} lang={mode === 'json' ? 'json' : 'js'} maxHeight={420} />
            )}
          </section>
        )}

        {s.example && (
          <section class="sc-block">
            <h2 class="sc-block__title">Example</h2>
            <CodeBlock code={s.example} lang="js" maxHeight={320} />
          </section>
        )}

        {s.files && Object.keys(s.files).length > 0 && <TemplateFiles files={s.files} />}

        <History s={s} />

        <p class="sc-detail__foot">
          Created {formatRelative(s.createdAt)} · Updated {formatRelative(s.updatedAt)}
        </p>
      </main>
    </div>
  );
}

function TemplateFiles({ files }: { files: Record<string, string> }) {
  const [open, setOpen] = useState<string | null>(null);
  const paths = Object.keys(files).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
  return (
    <section class="sc-block">
      <h2 class="sc-block__title">Files</h2>
      <ul class="sc-files">
        {paths.map((p) => (
          <li key={p}>
            <button type="button" class="sc-files__row" aria-expanded={open === p} onClick={() => setOpen(open === p ? null : p)}>
              <FileCode2 size={16} aria-hidden="true" />
              <span class="sc-files__path">{p}</span>
              <span class="sc-files__size">{formatBytes(new TextEncoder().encode(files[p]).length)}</span>
              <ChevronDown size={16} class={cx('sc-chev', open === p && 'sc-chev--open')} aria-hidden="true" />
            </button>
            {open === p && <CodeBlock code={files[p]} lang={p.split('.').pop()} maxHeight={360} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function History({ s }: { s: Shortcut }) {
  const [openVersion, setOpenVersion] = useState<number | null>(null);
  const entries = [...(s.history ?? [])].sort((a, b) => b.version - a.version);
  if (!entries.length) return null;
  return (
    <section class="sc-block">
      <h2 class="sc-block__title">
        <RotateCcwClock size={15} aria-hidden="true" /> Versions
      </h2>
      <ol class="sc-history">
        {entries.map((h) => {
          const current = h.version === s.version;
          return (
            <li key={h.version} class={cx('sc-history__item', current && 'sc-history__item--current')}>
              <div class="sc-history__row">
                <button type="button" class="sc-history__main" aria-expanded={openVersion === h.version} onClick={() => setOpenVersion(openVersion === h.version ? null : h.version)}>
                  <span class="sc-history__v">v{h.version}</span>
                  <span class="sc-history__text">
                    <span class="sc-history__note">{h.note || 'Updated'}</span>
                    <span class="sc-history__time">{formatRelative(h.updatedAt)}</span>
                  </span>
                </button>
                {current ? (
                  <Badge tone="success">Current</Badge>
                ) : (
                  <Button size="sm" onClick={() => void restoreVersion(s, h.version)}>
                    Restore
                  </Button>
                )}
              </div>
              {openVersion === h.version && <CodeBlock code={h.content} lang={contentMode(s.kind) === 'code' ? 'js' : contentMode(s.kind) === 'json' ? 'json' : 'md'} wrap maxHeight={280} />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
