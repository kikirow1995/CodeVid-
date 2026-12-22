/** The library: search, kind filter, the learning inbox, recently learned, everything else, archived. */
import { memo } from 'preact/compat';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Archive, Check, ChevronDown, Download, Ellipsis, FileUp, Inbox, Plus, Search, Sparkles, Trash, WandSparkles, X } from 'lucide-preact';
import type { Shortcut } from '../../types';
import { actions } from '../../app/actions';
import { Badge, Button, Chip, ChipRow, EmptyState, IconButton, Select, Skeleton, cx, formatRelative } from '../kit';
import { openMenu } from '../studio/common/menu';
import { library, libraryError, libraryStatus, refreshLibrary, shortcutService } from './library-store';
import { deleteShortcut, exportLibrary, importLibrary, isImportedProposal, proposalTarget, setStatus } from './shortcut-actions';
import { openShortcutEditor } from './ShortcutEditor';
import { KIND_FILTERS, groupLibrary, localSearch, originLabel, resolveHits, shortcutKindLabel, statsLine, type KindFilter, type SortMode } from './shortcut-utils';
import './shortcuts.css';

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'recent', label: 'Recently updated' },
  { value: 'used', label: 'Most used' },
  { value: 'name', label: 'Name' },
];

/** View state survives going to a detail page and back. */
const viewState = { query: '', kind: 'all' as KindFilter, sort: 'recent' as SortMode, showArchived: false };

export function openShortcut(s: Pick<Shortcut, 'id'>): void {
  actions.navigate({ name: 'shortcuts', shortcutId: s.id });
}

export function LibraryView() {
  const [query, setQueryState] = useState(viewState.query);
  const [kind, setKindState] = useState<KindFilter>(viewState.kind);
  const [sort, setSortState] = useState<SortMode>(viewState.sort);
  const [showArchived, setShowArchived] = useState(viewState.showArchived);
  const [hits, setHits] = useState<Shortcut[] | null>(null);
  const [searching, setSearching] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const all = library.value;
  const status = libraryStatus.value;

  const setQuery = (q: string) => setQueryState((viewState.query = q));
  const setKind = (k: KindFilter) => setKindState((viewState.kind = k));
  const setSort = (s: SortMode) => setSortState((viewState.sort = s));

  const groups = useMemo(() => groupLibrary(all, kind, sort), [all, kind, sort]);
  const q = query.trim();

  // Debounced ranked search through the service, falling back to a local match.
  useEffect(() => {
    if (!q) {
      setHits(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      let found: Shortcut[];
      try {
        const svc = shortcutService();
        if (!svc) throw new Error('unavailable');
        const ranked = await svc.search(q, { includePending: true, limit: 60 });
        found = resolveHits(ranked, library.peek(), kind);
        // The index can lag right after an edit: add plain matches it missed.
        const extra = localSearch(library.peek(), q, kind).filter((s) => s.status !== 'archived' && !found.some((f) => f.id === s.id));
        found = [...found, ...extra];
      } catch {
        found = localSearch(library.peek(), q, kind).filter((s) => s.status !== 'archived');
      }
      if (!alive) return;
      setHits(found);
      setSearching(false);
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, kind, all]);

  const more = async () => {
    const choice = await openMenu(
      [
        { id: 'import', label: 'Import from file', icon: FileUp, description: 'A .json export from CodeVid' },
        { id: 'export', label: 'Export all', icon: Download, description: 'Back up or share your library as JSON' },
      ],
      { title: 'Library' },
    );
    if (choice === 'import') fileRef.current?.click();
    else if (choice === 'export') await exportLibrary();
  };

  const createNew = async () => {
    const res = await openShortcutEditor({ kind: kind !== 'all' && kind !== 'template' ? kind : undefined });
    if (res) openShortcut(res.shortcut);
  };

  return (
    <div class="sc-screen">
      <header class="sc-header">
        <h1 class="sc-header__title">Shortcuts</h1>
        <IconButton icon={Ellipsis} label="Import or export" onClick={() => void more()} />
        <Button size="sm" variant="primary" icon={Plus} onClick={() => void createNew()}>
          New
        </Button>
      </header>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const input = e.currentTarget as HTMLInputElement;
          const file = input.files?.[0];
          input.value = '';
          if (file) void importLibrary(file);
        }}
      />

      <main class="sc-main">
        <p class="sc-intro">Code, templates, recipes and styles Claude reaches for while it works. It learns new ones from what you make.</p>

        <div class="sc-search">
          <Search size={18} class="sc-search__icon" aria-hidden="true" />
          <input
            class="k-input sc-search__input"
            type="search"
            value={query}
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            placeholder="Search shortcuts"
            aria-label="Search shortcuts"
            autoComplete="off"
            autocapitalize="off"
            enterkeyhint="search"
          />
          {query && (
            <button type="button" class="sc-search__clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        <div class="sc-kinds">
          <ChipRow label="Filter by kind">
            {KIND_FILTERS.map((f) => (
              <Chip key={f.id} selected={kind === f.id} onClick={() => setKind(f.id)}>
                {f.label}
                {status === 'ready' && groups.counts[f.id] > 0 ? <span class="sc-kinds__n">{groups.counts[f.id]}</span> : null}
              </Chip>
            ))}
          </ChipRow>
        </div>

        {status === 'error' ? (
          <EmptyState
            icon={Sparkles}
            title="Couldn’t load your shortcuts"
            action={
              <Button onClick={() => void refreshLibrary()} variant="primary">
                Try again
              </Button>
            }
          >
            {libraryError.value || 'Something went wrong while opening the library.'}
          </EmptyState>
        ) : status !== 'ready' && !all.length ? (
          <LibrarySkeleton />
        ) : q ? (
          <SearchResults query={q} hits={hits} searching={searching} />
        ) : (
          <>
            {groups.inbox.length > 0 && <InboxSection items={groups.inbox} />}
            {groups.recent.length > 0 && <RecentSection items={groups.recent} />}
            <section class="sc-section" aria-labelledby="sc-all-title">
              <div class="sc-section__head">
                <h2 class="sc-section__title" id="sc-all-title">
                  {kind === 'all' ? 'Library' : KIND_FILTERS.find((f) => f.id === kind)?.label}
                  <span class="sc-count">{groups.main.length}</span>
                </h2>
                <div class="sc-sort">
                  <Select value={sort} options={SORT_OPTIONS} onChange={setSort} id="sc-sort" />
                </div>
              </div>
              {groups.main.length ? (
                <div class="sc-grid">
                  {groups.main.map((s) => (
                    <ShortcutCard key={s.id} s={s} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={WandSparkles}
                  title={kind === 'all' ? 'No shortcuts yet' : `No ${KIND_FILTERS.find((f) => f.id === kind)?.label.toLowerCase()} yet`}
                  action={
                    <Button icon={Plus} onClick={() => void createNew()}>
                      New shortcut
                    </Button>
                  }
                >
                  Claude saves useful techniques here as you make things. You can add your own too.
                </EmptyState>
              )}
            </section>
            {groups.archived.length > 0 && (
              <section class="sc-section">
                <button
                  type="button"
                  class="sc-archived-toggle"
                  aria-expanded={showArchived}
                  onClick={() => {
                    viewState.showArchived = !showArchived;
                    setShowArchived(!showArchived);
                  }}
                >
                  <Archive size={16} aria-hidden="true" />
                  Archived <span class="sc-count">{groups.archived.length}</span>
                  <ChevronDown size={16} class={cx('sc-chev', showArchived && 'sc-chev--open')} aria-hidden="true" />
                </button>
                {showArchived && (
                  <div class="sc-grid sc-grid--archived">
                    {groups.archived.map((s) => (
                      <ShortcutCard key={s.id} s={s} />
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function SearchResults({ query, hits, searching }: { query: string; hits: Shortcut[] | null; searching: boolean }) {
  if (!hits) return <LibrarySkeleton rows={2} />;
  if (!hits.length) {
    return (
      <EmptyState icon={Search} title={searching ? 'Searching…' : `Nothing matches “${query}”`}>
        Try fewer words, or another kind.
      </EmptyState>
    );
  }
  return (
    <section class="sc-section" aria-label="Search results">
      <div class="sc-section__head">
        <h2 class="sc-section__title">
          Results <span class="sc-count">{hits.length}</span>
        </h2>
      </div>
      <div class="sc-grid">
        {hits.map((s) => (
          <ShortcutCard key={s.id} s={s} />
        ))}
      </div>
    </section>
  );
}

function LibrarySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div class="sc-grid" aria-busy="true" aria-label="Loading shortcuts">
      {Array.from({ length: rows }, (_, i) => (
        <div class="sc-card sc-card--skeleton" key={i}>
          <Skeleton width="55%" height={18} />
          <Skeleton width="90%" height={12} />
          <Skeleton width="70%" height={12} />
        </div>
      ))}
    </div>
  );
}

// ───────────────────────────── inbox & recent ─────────────────────────────

function InboxSection({ items }: { items: Shortcut[] }) {
  return (
    <section class="sc-inbox" aria-labelledby="sc-inbox-title">
      <div class="sc-inbox__head">
        <span class="sc-inbox__icon" aria-hidden="true">
          <Inbox size={18} />
        </span>
        <div class="sc-inbox__titles">
          <h2 class="sc-inbox__title" id="sc-inbox-title">
            Learning inbox <span class="sc-count sc-count--accent">{items.length}</span>
          </h2>
          <p class="sc-inbox__sub">
            {items.every((s) => !isImportedProposal(s)) ? 'Claude learned these while working. Approve' : 'New from Claude’s work and from imported files. Approve'} the ones it should keep using.
          </p>
        </div>
      </div>
      <ul class="sc-inbox__list">
        {items.map((s) => (
          <InboxItem key={s.id} s={s} />
        ))}
      </ul>
    </section>
  );
}

function InboxItem({ s }: { s: Shortcut }) {
  const [busy, setBusy] = useState<'approve' | 'archive' | null>(null);
  const target = proposalTarget(s);
  const run = async (what: 'approve' | 'archive') => {
    setBusy(what);
    try {
      await setStatus(s, what === 'approve' ? 'active' : 'archived');
    } finally {
      setBusy(null);
    }
  };
  return (
    <li class="sc-inbox__item">
      <button type="button" class="sc-inbox__main" onClick={() => openShortcut(s)}>
        <span class="sc-inbox__name">{s.title}</span>
        <span class="sc-inbox__meta">
          <Badge>{shortcutKindLabel(s.kind)}</Badge>
          {target ? <span class="sc-inbox__update">Update to {target}</span> : <span>{formatRelative(s.createdAt)}</span>}
        </span>
        <span class="sc-inbox__desc">{s.description}</span>
      </button>
      <div class="sc-inbox__actions">
        <Button size="sm" variant="primary" icon={Check} loading={busy === 'approve'} disabled={!!busy} onClick={() => void run('approve')}>
          Approve
        </Button>
        <Button size="sm" icon={Archive} loading={busy === 'archive'} disabled={!!busy} onClick={() => void run('archive')}>
          Archive
        </Button>
        <IconButton icon={Trash} label={`Delete ${s.title}`} size="sm" disabled={!!busy} onClick={() => void deleteShortcut(s)} />
      </div>
    </li>
  );
}

function RecentSection({ items }: { items: Shortcut[] }) {
  return (
    <section class="sc-section" aria-labelledby="sc-recent-title">
      <div class="sc-section__head">
        <h2 class="sc-section__title" id="sc-recent-title">
          <Sparkles size={16} class="sc-sparkle" aria-hidden="true" /> Learned recently
        </h2>
      </div>
      <div class="sc-recent" role="list">
        {items.map((s) => (
          <button key={s.id} type="button" role="listitem" class="sc-recent__card" onClick={() => openShortcut(s)}>
            <span class="sc-recent__kind">{shortcutKindLabel(s.kind)}</span>
            <span class="sc-recent__title">{s.title}</span>
            <span class="sc-recent__desc">{s.description}</span>
            <span class="sc-recent__meta">{formatRelative(s.createdAt)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

// ───────────────────────────── cards ─────────────────────────────

const ORIGIN_TONE = { builtin: 'neutral', ai: 'teal', user: 'accent' } as const;

export const ShortcutCard = memo(function ShortcutCard({ s }: { s: Shortcut }) {
  return (
    <button type="button" class={cx('sc-card', s.status !== 'active' && `sc-card--${s.status}`)} onClick={() => openShortcut(s)}>
      <span class="sc-card__top">
        <span class="sc-card__title">{s.title}</span>
      </span>
      <span class="sc-card__badges">
        <Badge>{shortcutKindLabel(s.kind)}</Badge>
        <Badge tone={ORIGIN_TONE[s.createdBy]}>{originLabel(s.createdBy)}</Badge>
        {s.status === 'pending' && <Badge tone="warn">Needs review</Badge>}
        {s.status === 'archived' && <Badge>Archived</Badge>}
      </span>
      <span class="sc-card__desc">{s.description}</span>
      <span class="sc-card__foot">
        <span>{statsLine(s.stats)}</span>
        <span aria-hidden="true">·</span>
        <span>Updated {formatRelative(s.updatedAt)}</span>
      </span>
    </button>
  );
});
