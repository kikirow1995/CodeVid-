/**
 * OWNER: UI studio agent (A8). The Studio: watch Claude build live, play the result, edit, export.
 * Full screen (no app tab bar): top bar → player → tabs → tab panel → composer (chat tab).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, CodeXml, Images, MessageSquare, RotateCcwClock, SearchExclamationPoint } from 'lucide-preact';
import type { ID, Project } from '../../types';
import type { StudioTab } from '../../app/state';
import { actions } from '../../app/actions';
import { currentProject, route } from '../../app/state';
import { Button, EmptyState, IconButton, Skeleton, Tabs, type TabDef } from '../kit';
import { Player } from './player/Player';
import { StudioTopBar } from './StudioTopBar';
import { ChatTab } from './chat/ChatTab';
import { Composer, composerFocused } from './composer/Composer';
import { CodeTab } from './code/CodeTab';
import { AssetsTab } from './assets/AssetsTab';
import { HistoryTab } from './history/HistoryTab';
import { useVisualViewport, isCoarsePointer } from './lib/viewport';
import { runActivity } from './run-signals';
import { errorMessage } from './lib/safe';
import './StudioScreen.css';

type LoadState = 'loading' | 'ready' | 'missing';

export function StudioScreen({ projectId }: { projectId: ID }) {
  const project = currentProject.value;
  const [load, setLoad] = useState<LoadState>(() => (currentProject.peek()?.id === projectId ? 'ready' : 'loading'));

  useEffect(() => {
    if (currentProject.peek()?.id === projectId) {
      setLoad('ready');
      return;
    }
    let cancelled = false;
    setLoad('loading');
    (async () => {
      try {
        await actions.openProject(projectId);
      } catch (e) {
        console.error('[studio] openProject failed', errorMessage(e));
      }
      if (!cancelled) setLoad(currentProject.peek()?.id === projectId ? 'ready' : 'missing');
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (project && project.id === projectId) return <Studio project={project} />;
  if (load === 'missing') return <NotFound />;
  return <StudioSkeleton />;
}

function Studio({ project }: { project: Project }) {
  const rootRef = useRef<HTMLDivElement>(null);
  useVisualViewport(rootRef);
  const r = route.value;
  const tab: StudioTab = r.name === 'studio' && r.tab ? r.tab : 'chat';
  const activity = runActivity.value;
  const typing = composerFocused.value && isCoarsePointer();
  const fileCount = Object.keys(project.files).length;

  const tabs: TabDef<StudioTab>[] = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'code', label: 'Code', icon: CodeXml, count: fileCount },
    { id: 'assets', label: 'Assets', icon: Images, count: project.assets.length },
    { id: 'history', label: 'History', icon: RotateCcwClock },
  ];
  const setTab = (t: StudioTab) => {
    if (t === tab) return;
    actions.haptic('light');
    actions.navigate({ name: 'studio', projectId: project.id, tab: t }, { replace: true });
  };

  return (
    <div ref={rootRef} class="sd-studio" data-tab={tab} data-typing={typing ? '' : undefined}>
      <StudioTopBar project={project} />
      <Player project={project} running={activity.active} />
      <div class="sd-tabs">
        <Tabs<StudioTab> tabs={tabs} value={tab} onChange={setTab} label="Studio sections" />
      </div>
      <div class="sd-panel" role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label}>
        {tab === 'chat' && <ChatTab project={project} />}
        {tab === 'code' && <CodeTab project={project} writing={activity.writing} />}
        {tab === 'assets' && <AssetsTab project={project} />}
        {tab === 'history' && <HistoryTab project={project} writing={activity.writing} />}
      </div>
      {tab === 'chat' && <Composer project={project} />}
    </div>
  );
}

function StudioSkeleton() {
  return (
    <div class="sd-studio" aria-busy="true" aria-label="Loading project">
      <header class="k-topbar sd-topbar">
        <Skeleton width={44} height={44} radius={22} />
        <div class="sd-topbar__titles" style={{ gap: 6 }}>
          <Skeleton width="55%" height={16} />
          <Skeleton width="30%" height={11} />
        </div>
        <Skeleton width={84} height={34} radius={17} />
      </header>
      <div class="sd-skel-player">
        <div class="k-skeleton" />
      </div>
      <div class="sd-skel-tabs">
        {[56, 52, 64, 60].map((w, i) => (
          <Skeleton key={i} width={w} height={14} />
        ))}
      </div>
      <div class="sd-skel-feed">
        <Skeleton width="70%" height={40} radius={18} />
        <div class="sd-skel-card">
          <Skeleton width="40%" height={14} />
          <Skeleton width="100%" height={6} radius={3} />
          <Skeleton width="85%" height={12} />
          <Skeleton width="60%" height={12} />
        </div>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div class="sd-studio">
      <header class="k-topbar sd-topbar">
        <IconButton icon={ChevronLeft} label="Back" onClick={() => actions.back()} />
      </header>
      <div class="sd-studio__center">
        <EmptyState
          icon={SearchExclamationPoint}
          title="Project not found"
          action={
            <Button variant="primary" onClick={() => actions.navigate({ name: 'projects' }, { replace: true })}>
              Back to projects
            </Button>
          }
        >
          It may have been deleted, or it was created on another device. Projects live on the device that made them — move them with an exported project file.
        </EmptyState>
      </div>
    </div>
  );
}
