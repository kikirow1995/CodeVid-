/** Home: brand header, "What do you want to make?" composer, ideas, and the project library. */
import { computed, signal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FileUp, FolderOpen, Search, X } from 'lucide-preact';
import { actions } from '../../app/actions';
import { accountStatus, activeRuns, projectList, savesToAccount } from '../../app/state';
import type { ProjectSummary } from '../../types';
import { Button, IconButton, Select } from '../kit';
import { AccountNotice } from '../shell/account';
import { BrandMark, Wordmark } from '../shell/Brand';
import { attempt, tick } from '../shell/guard';
import { openStudio } from '../shell/navigation';
import { CreateComposer } from './CreateComposer';
import { ExamplePrompts } from './ExamplePrompts';
import { freshProjectId, markFresh } from './fresh';
import { ProjectCard, ProjectCardSkeleton } from './ProjectCard';
import { openProjectMenu } from './ProjectMenu';
import { cardHeight, columnsForWidth, filterProjects, masonry, sortProjects, SORT_OPTIONS, type ProjectSort } from './project-list';
import './projects.css';

/** Sort choice survives tab switches. */
const sortPref = signal<ProjectSort>('recent');
/** Busy project ids as a stable key: changes only when the set changes, not on every streamed run update. */
const busyKey = computed(() => [...new Set(activeRuns.value.map((r) => r.projectId))].sort().join('\n'));

const open = (p: ProjectSummary) => {
  tick('light');
  void openStudio(p.id);
};
const menu = (p: ProjectSummary) => void openProjectMenu(p);

export function ProjectsScreen() {
  return (
    <div class="pj-screen">
      <header class="pj-header">
        <BrandMark size={30} />
        <Wordmark />
        <span class="pj-header__spacer" />
        <ImportButton />
      </header>
      <main class="pj-main">
        <section class="pj-hero" aria-labelledby="pj-hero-title">
          <h1 id="pj-hero-title" class="pj-hero__title">
            What do you want <span class="pj-hero__accent">to make?</span>
          </h1>
          <CreateComposer variant="hero" />
        </section>
        <section class="pj-ideas" aria-labelledby="pj-ideas-title">
          <h2 id="pj-ideas-title" class="pj-subhead">
            Need ideas? Tap one
          </h2>
          <ExamplePrompts variant="rail" />
        </section>
        <AccountNotice />
        <Library />
      </main>
    </div>
  );
}

function ImportButton() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const onFile = async (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const file = el.files?.[0];
    el.value = ''; // allow importing the same file again
    if (!file) return;
    setBusy(true);
    const project = await attempt(() => actions.importProjectFile(file), "Couldn't import that file");
    setBusy(false);
    // importProjectFile toasts the outcome itself; the new card is highlighted in the grid.
    if (project) {
      tick('success');
      markFresh(project.id);
    }
  };
  return (
    <>
      <IconButton icon={FileUp} label="Import a project file" loading={busy} onClick={() => input.current?.click()} />
      <input ref={input} type="file" accept=".json,.codevid,application/json" class="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={onFile} />
    </>
  );
}

function useColumns(): number {
  const [cols, setCols] = useState(() => (typeof window === 'undefined' ? 2 : columnsForWidth(window.innerWidth)));
  useEffect(() => {
    const onResize = () => setCols(columnsForWidth(window.innerWidth));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return cols;
}

/** Ticks every minute so "5 min ago" stays true. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function Library() {
  const list = projectList.value;
  const busyIds = useMemo(() => new Set(busyKey.value.split('\n').filter(Boolean)), [busyKey.value]);
  const [query, setQuery] = useState('');
  const sort = sortPref.value;
  const cols = useColumns();
  const now = useMinuteClock();
  // A short grace period so a list that arrives just after the screen doesn't flash the empty state.
  const [settled, setSettled] = useState(list.length > 0);
  useEffect(() => {
    if (settled) return;
    const t = setTimeout(() => setSettled(true), 450);
    return () => clearTimeout(t);
  }, []);

  const shown = useMemo(() => sortProjects(filterProjects(list, query), sort), [list, query, sort]);
  const columns = useMemo(() => masonry(shown, cols, cardHeight), [shown, cols]);
  const fresh = freshProjectId.value;
  useEffect(() => {
    if (!fresh) return;
    // A new copy/import may land off-screen (or be hidden by the search): bring it into view.
    if (query && !shown.some((p) => p.id === fresh)) setQuery('');
    const t = setTimeout(() => {
      document.querySelector(`[data-project-id="${CSS.escape(fresh)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
    return () => clearTimeout(t);
  }, [fresh]);

  if (list.length === 0) {
    if (!settled || accountStatus.value?.incoming) return <LibrarySkeleton cols={cols} />;
    return (
      <section class="pj-library" aria-label="Your projects">
        <div class="pj-empty">
          <div class="pj-empty__art" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <h2 class="pj-empty__title">Your studio is ready</h2>
          <p class="pj-empty__text">Describe something above or tap an idea. Everything you make is saved {savesToAccount.value ? 'to your Claude account' : 'on this device'}.</p>
        </div>
      </section>
    );
  }

  return (
    <section class="pj-library" aria-labelledby="pj-library-title">
      <div class="pj-library__head">
        <h2 id="pj-library-title" class="pj-library__title">
          Your projects <span class="pj-count">{list.length}</span>
        </h2>
      </div>
      <div class="pj-toolbar">
        <div class="pj-search">
          <Search size={18} class="pj-search__icon" aria-hidden="true" />
          <input
            class="k-input pj-search__input"
            type="search"
            value={query}
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            placeholder="Search projects"
            aria-label="Search projects"
            enterKeyHint="search"
            autoComplete="off"
          />
          {query && (
            <button type="button" class="pj-search__clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <div class="pj-sort">
          <label class="visually-hidden" for="pj-sort">
            Sort projects
          </label>
          <Select id="pj-sort" value={sort} options={SORT_OPTIONS} onChange={(v) => (sortPref.value = v)} />
        </div>
      </div>
      {shown.length === 0 ? (
        <div class="pj-nomatch">
          <FolderOpen size={22} aria-hidden="true" />
          <p>No projects match "{query.trim()}"</p>
          <Button size="sm" onClick={() => setQuery('')}>
            Clear search
          </Button>
        </div>
      ) : (
        <div class="pj-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {columns.map((col, i) => (
            <div class="pj-grid__col" key={i}>
              {col.map((p) => (
                <ProjectCard key={p.id} project={p} busy={busyIds.has(p.id)} fresh={p.id === fresh} now={now} onOpen={open} onMenu={menu} />
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function LibrarySkeleton({ cols }: { cols: number }) {
  const shapes: ProjectSummary['aspect'][] = ['16:9', '9:16', '1:1', '16:9', '4:5', '16:9'];
  const columns = masonry(shapes.slice(0, cols * 2), cols, (a) => cardHeight({ aspect: a }));
  return (
    <section class="pj-library" aria-busy="true" aria-label="Loading projects">
      <div class="pj-library__head">
        <span class="k-skeleton" style={{ width: 140, height: 18 }} />
      </div>
      <div class="pj-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {columns.map((col, i) => (
          <div class="pj-grid__col" key={i}>
            {col.map((a, j) => (
              <ProjectCardSkeleton key={j} aspect={a} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
